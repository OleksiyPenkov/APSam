const FIVE_HOURS_MS = 18_000_000;
const SEVEN_DAYS_MS = 604_800_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const RANK_LABELS = ['5h', '7d', 'month'];

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const text = (value, fallback = '') => (typeof value === 'string' ? value : fallback);
const timestamp = (value) => (finite(value) && value > 0 ? value : null);
const usableStatus = (status) => !status || status === 'ok' || status === 'warning' || status === 'exhausted';

function remaining(amount) {
  let fraction = null;
  if (finite(amount.remainingFraction)) fraction = amount.remainingFraction;
  else if (finite(amount.remaining) && finite(amount.limit) && amount.limit > 0) fraction = amount.remaining / amount.limit;
  else if (finite(amount.usedFraction)) fraction = 1 - amount.usedFraction;
  else if (finite(amount.used) && finite(amount.limit) && amount.limit > 0) fraction = 1 - amount.used / amount.limit;
  return fraction === null ? null : Math.max(0, Math.min(1, fraction));
}

function windowRank(limit) {
  const id = limit.windowId.toLowerCase();
  const label = limit.label.toLowerCase();
  if (limit.durationMs === FIVE_HOURS_MS || id === '5h' || /\b5h\b|5\s*hour/.test(label)) return 0;
  if (limit.durationMs === SEVEN_DAYS_MS || id === '7d' || id === 'weekly' || /\b7d\b|7\s*day|weekly/.test(label)) return 1;
  if (id.includes('month') || label.includes('month')) return 2;
  return 3;
}

function organizeLimits(limits) {
  const seen = new Set();
  const unique = limits.filter((limit) => {
    if (!limit.windowId && !limit.resetsAt) return true;
    const key = `${limit.label}|${limit.windowId}|${limit.durationMs}|${limit.remainingFraction}|${limit.resetsAt}|${limit.status}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return unique.sort((a, b) => windowRank(a) - windowRank(b));
}

function account(report, unsupported = false) {
  const metadata = report.metadata ?? {};
  const limits = Array.isArray(report.limits) ? report.limits : [];
  return {
    provider: text(report.provider, 'Unknown provider'),
    identity:
      text(metadata.email) || text(report.email) || text(metadata.accountId) || text(report.accountId) || text(limits[0]?.scope?.accountId) || 'Default account',
    plan: text(metadata.planType),
    fetchedAt: timestamp(report.fetchedAt),
    available: !unsupported && !report.error && limits.some((limit) => usableStatus(limit.status)),
    stale: false,
    unsupported: Boolean(unsupported),
    message: unsupported
      ? 'No usage reading was returned for this account.'
      : report.error
        ? 'Provider usage is unavailable.'
        : limits.length === 0
          ? 'No usage limits were returned.'
          : '',
    limits: organizeLimits(
      limits.map((limit, index) => {
        const amount = limit.amount ?? {};
        const usable = usableStatus(limit.status);
        return {
          id: text(limit.id, String(index)),
          label: text(limit.label) || text(limit.window?.label) || 'Usage window',
          remainingFraction: usable && !report.error ? remaining(amount) : null,
          remaining: finite(amount.remaining) ? amount.remaining : null,
          limit: finite(amount.limit) ? amount.limit : null,
          unit: text(amount.unit),
          resetsAt: timestamp(limit.window?.resetsAt),
          durationMs: timestamp(limit.window?.durationMs),
          windowId: text(limit.window?.id) || text(limit.scope?.windowId),
          status: usable ? 'ok' : 'unavailable',
        };
      }),
    ),
  };
}

export function normalizeUsage(raw) {
  if (!raw || !Array.isArray(raw.reports)) throw new Error('Invalid omp usage response');
  const accounts = raw.reports.filter((report) => report && typeof report === 'object').map((report) => account(report));
  for (const missing of raw.accountsWithoutUsage ?? []) {
    if (missing && typeof missing === 'object') accounts.push(account(missing, true));
  }
  return { generatedAt: timestamp(raw.generatedAt), accounts };
}

export function createUsageStore({ load, now = Date.now, ttlMs = 60000 }) {
  let snapshot = null;
  let nextReadAt = 0;
  let ordinary = null;
  let forced = null;

  async function read(fresh) {
    const startedAt = now();
    try {
      const data = normalizeUsage(await load(fresh));
      const previousAccounts = snapshot?.accounts ?? [];
      data.accounts = data.accounts.map((current) => {
        if (current.available) return current;
        const sameAccount = (candidate) => candidate.provider === current.provider && candidate.identity === current.identity;
        const previous = previousAccounts.filter(sameAccount);
        if (previous.length !== 1 || previous[0].limits.length === 0 || data.accounts.filter(sameAccount).length !== 1) return current;
        return {
          ...previous[0],
          available: false,
          stale: true,
          message: 'Stale reading: no new usage reading was returned. Last successful reading shown; remaining quota may have changed.',
        };
      });
      const checkedAt = now();
      const partial = data.accounts.some((current) => !current.available && (current.stale || !current.unsupported));
      snapshot = {
        ...data,
        checkedAt,
        stale: false,
        error: partial ? 'Some provider readings are unavailable. Any retained quotas are marked as stale.' : null,
      };
    } catch {
      if (!snapshot) throw new Error('Cannot read usage from omp. Check that omp usage works in a terminal.');
      snapshot = { ...snapshot, stale: true, error: 'Refresh failed. The last successful reading is shown; remaining quota may have changed.' };
    }
    nextReadAt = startedAt + ttlMs;
    return snapshot;
  }

  function get(fresh = false) {
    if (forced) return forced;
    if (fresh) {
      forced = (async () => {
        if (ordinary) await ordinary.catch(() => {});
        return read(true);
      })().finally(() => {
        forced = null;
      });
      return forced;
    }
    if (ordinary) return ordinary;
    if (snapshot && now() < nextReadAt) return Promise.resolve(snapshot);
    ordinary = read(false).finally(() => {
      ordinary = null;
    });
    return ordinary;
  }
  return { get };
}

const STANDARD_FAMILIES = [
  { prefix: 'gemini', label: 'Gemini' },
  { prefix: '3p', label: 'Claude & GPT (shared)' },
];

const WINDOWS = [
  { suffix: '5h', id: '5h', durationMs: FIVE_HOURS_MS },
  { suffix: 'weekly', id: 'weekly', durationMs: SEVEN_DAYS_MS },
  { suffix: '7d', id: 'weekly', durationMs: SEVEN_DAYS_MS },
];

function extraBucketLabel(prefix) {
  return prefix
    .replace(/-wtu$/i, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

function parseBucketEntries(snapshot) {
  const rawBuckets =
    snapshot?.buckets && typeof snapshot.buckets === 'object' ? snapshot.buckets : snapshot?.quota && typeof snapshot.quota === 'object' ? snapshot.quota : {};
  const map = new Map();
  for (const [key, bucket] of Object.entries(rawBuckets)) {
    if (!bucket || typeof bucket !== 'object' || bucket.disabled === true) continue;
    const remainingFraction = typeof bucket.remainingFraction === 'number' ? bucket.remainingFraction : bucket.remaining_fraction;
    if (!finite(remainingFraction)) continue;
    map.set(key.toLowerCase(), { bucket, remainingFraction });
  }
  return map;
}

function parseResetsAt(bucket, fetchedAt) {
  const rawTime = bucket.resetTime ?? bucket.reset_time;
  if (typeof rawTime === 'string' && rawTime) {
    const parsed = Date.parse(rawTime);
    if (Number.isFinite(parsed)) return parsed;
  }
  const secs = bucket.reset_in_seconds ?? bucket.resetInSeconds;
  if (finite(secs) && secs > 0 && Number.isFinite(fetchedAt)) return fetchedAt + secs * 1000;
  return null;
}

function buildLimit(key, label, windowMeta, entry, fetchedAt) {
  const resetsAt = parseResetsAt(entry.bucket, fetchedAt);
  return {
    id: `agy:${key}`,
    label,
    amount: { remainingFraction: entry.remainingFraction },
    window: { id: windowMeta.id, durationMs: windowMeta.durationMs, ...(Number.isFinite(resetsAt) ? { resetsAt } : {}) },
  };
}

export function agyReport(snapshot, fallbackFetchedAt) {
  const fetchedAt = finite(snapshot?.fetchedAt) ? snapshot.fetchedAt : fallbackFetchedAt;
  const email = typeof snapshot?.email === 'string' && snapshot.email ? snapshot.email : '';
  const plan = snapshot?.planTier ?? snapshot?.plan_tier;
  const planType = typeof plan === 'string' ? plan : '';
  const buckets = parseBucketEntries(snapshot);
  const consumed = new Set();
  const limits = [];

  for (const family of STANDARD_FAMILIES) {
    for (const windowMeta of WINDOWS) {
      const key = `${family.prefix}-${windowMeta.suffix}`;
      const entry = buckets.get(key);
      if (!entry || consumed.has(key)) continue;
      consumed.add(key);
      limits.push(buildLimit(key, family.label, windowMeta, entry, fetchedAt));
    }
  }
  for (const [key, entry] of buckets) {
    if (consumed.has(key)) continue;
    const match = /^(.+)-(5h|weekly|7d)$/.exec(key);
    if (!match) continue;
    const windowMeta = WINDOWS.find((w) => w.suffix === match[2]);
    const label = extraBucketLabel(match[1]);
    if (!windowMeta || !label) continue;
    consumed.add(key);
    limits.push(buildLimit(key, label, windowMeta, entry, fetchedAt));
  }
  return { provider: 'agy', fetchedAt, metadata: { ...(email ? { email } : {}), ...(planType ? { planType } : {}) }, limits };
}

function band(usedPercent) {
  if (usedPercent === null) return 'unknown';
  if (usedPercent >= 90) return 'high';
  if (usedPercent >= 70) return 'warn';
  return 'ok';
}

const pad2 = (n) => String(n).padStart(2, '0');

export function formatResetTime(resetsAt) {
  if (resetsAt === null || resetsAt === undefined) return '';
  const d = new Date(resetsAt);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function resetText(resetsAt, now) {
  if (resetsAt === null) return '—';
  const left = resetsAt - now;
  if (left <= 0) return 'refresh';
  if (left >= DAY_MS) return `${Math.floor(left / DAY_MS)}d ${Math.floor((left % DAY_MS) / HOUR_MS)}h`;
  const minutes = Math.floor(left / 60_000);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

export function quotaRows(snapshot, now) {
  return (snapshot?.accounts ?? []).map((acc) => {
    const ranks = acc.limits.map(windowRank);
    return {
      provider: acc.provider,
      identity: acc.identity,
      stale: Boolean(acc.stale),
      message: acc.message ?? '',
      windows: acc.limits.map((limit, i) => {
        const rank = ranks[i];
        const shared = ranks.filter((r) => r === rank).length > 1;
        const short = RANK_LABELS[rank];
        const label = short === undefined ? limit.label : shared ? `${short} ${limit.label}` : short;
        const usedPercent = limit.remainingFraction === null ? null : Math.round((1 - limit.remainingFraction) * 100);
        return { label, usedPercent, band: band(usedPercent), resetText: resetText(limit.resetsAt, now), resetsAt: limit.resetsAt };
      }),
    };
  });
}

const PANEL_LINE_PX = 20;
const PANEL_HEAD_PX = 36;
const PANEL_GAP_PX = 4;
const PANEL_MIN_PX = 80;
const PANEL_MAX_PX = 420;

export function quotaPanelHeight(rows, extraLines, folded = false) {
  if (folded) return PANEL_HEAD_PX;
  const lines = rows.reduce((sum, row) => sum + 1 + (row.windows.length > 0 ? row.windows.length : row.message ? 1 : 0), extraLines);
  const px = PANEL_HEAD_PX + lines * PANEL_LINE_PX + rows.length * PANEL_GAP_PX;
  return Math.min(PANEL_MAX_PX, Math.max(PANEL_MIN_PX, px));
}
