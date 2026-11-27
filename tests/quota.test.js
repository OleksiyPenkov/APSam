import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUsage, createUsageStore, agyReport, quotaRows, formatResetTime, quotaPanelHeight } from '../mod/apsam/lib/quota.js';

// These tests catch invented headroom, leaked metadata, and misleading stale readings.
test('quota conversion preserves zero, derives ratios, and does not invent missing limits', () => {
  const result = normalizeUsage({ generatedAt: 1000, reports: [{
    provider: 'example', fetchedAt: 900,
    metadata: { email: 'person@example.com', accountId: 'account-1', accessToken: 'SECRET', nested: { secret: 'SECRET' } },
    limits: [
      { label: 'Exhausted', amount: { remainingFraction: 0 }, window: { id: '5h', durationMs: 18000000, resetsAt: 2000 } },
      { label: 'Credits', amount: { remaining: 25, limit: 200, unit: 'credits' } },
      { label: 'Used', amount: { usedFraction: 0.29 } },
      { label: 'Unknown', amount: {} },
      { label: 'Invalid', amount: { remainingFraction: '0.8' } },
      { label: 'No limit', amount: { remaining: 25, limit: 0 } },
    ],
  }] });
  assert.deepEqual(result.accounts[0].limits.map(row => row.remainingFraction), [0, 0.125, 0.71, null, null, null]);
  assert.equal(result.accounts[0].limits[0].resetsAt, 2000);
  assert.equal(result.accounts[0].limits[0].windowId, '5h');
  assert.equal(result.accounts[0].limits[0].durationMs, 18000000);
  assert.equal(result.accounts[0].fetchedAt, 900);
  assert.equal(JSON.stringify(result).includes('SECRET'), false);
  assert.equal(result.accounts[0].identity, 'person@example.com');
});

test('exhausted and warning quotas retain reported headroom instead of becoming unknown', () => {
  const result = normalizeUsage({ reports: [{ provider: 'kimi-code', limits: [
    { status: 'exhausted', amount: { remainingFraction: 0 } },
    { status: 'warning', amount: { remainingFraction: 0.1 } },
    { status: 'unavailable', amount: { remainingFraction: 0.8 } },
  ] }] });
  assert.deepEqual(result.accounts[0].limits.map(row => row.remainingFraction), [0, 0.1, null]);
});

test('provider failures and accounts with no usage are distinct from full quota', () => {
  const result = normalizeUsage({ reports: [
    { provider: 'broken', error: { message: 'Bearer SECRET' } },
  ], accountsWithoutUsage: [{ provider: 'unsupported', email: 'second@example.com' }] });
  assert.equal(result.accounts[0].available, false);
  assert.deepEqual(result.accounts[0].limits, []);
  assert.equal(result.accounts[1].provider, 'unsupported');
  assert.equal(result.accounts[1].available, false);
  assert.equal(JSON.stringify(result).includes('SECRET'), false);
  assert.throws(() => normalizeUsage({ arbitrary: true }), /usage/i);
});

test('failed refresh keeps last successful timestamp and marks the retained reading stale', async () => {
  let now = 1000;
  let fail = false;
  const store = createUsageStore({ now: () => now, load: async () => {
    if (fail) throw new Error('credentials SECRET');
    return { generatedAt: 900, reports: [{ provider: 'example', fetchedAt: 800, limits: [{ amount: { remainingFraction: 0.2 } }] }] };
  } });
  const initial = await store.get();
  assert.equal(initial.checkedAt, 1000);
  fail = true;
  now = 100000;
  const stale = await store.get(true);
  assert.equal(stale.stale, true);
  assert.equal(stale.checkedAt, 1000);
  assert.equal(stale.accounts[0].limits[0].remainingFraction, 0.2);
  assert.equal(JSON.stringify(stale).includes('SECRET'), false);
});

test('forced refresh during an ordinary read waits then fetches fresh data without duplicate work', async () => {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const store = createUsageStore({ load: async fresh => {
    if (!fresh) await waiting;
    return { reports: [{ provider: 'example', limits: [{ amount: { remainingFraction: fresh ? 0.4 : 0.8 } }] }] };
  } });
  const ordinary = store.get();
  const forced = store.get(true);
  const anotherForced = store.get(true);
  release();
  assert.equal((await ordinary).accounts[0].limits[0].remainingFraction, 0.8);
  assert.equal((await forced).accounts[0].limits[0].remainingFraction, 0.4);
  assert.equal((await anotherForced).accounts[0].limits[0].remainingFraction, 0.4);
  assert.equal((await store.get()).accounts[0].limits[0].remainingFraction, 0.4);
});

test('partial provider failures preserve only the matching account and recover on the next reading', async () => {
  let raw = { reports: [
    { provider: 'anthropic', metadata: { email: 'first@example.com' }, fetchedAt: 800, limits: [{ amount: { remainingFraction: 0.7 } }] },
    { provider: 'anthropic', metadata: { email: 'second@example.com' }, fetchedAt: 800, limits: [{ amount: { remainingFraction: 0.3 } }] },
  ] };
  const store = createUsageStore({ load: async () => raw });
  await store.get();
  raw = { reports: [
    { provider: 'anthropic', metadata: { email: 'second@example.com' }, fetchedAt: 900, limits: [{ amount: { remainingFraction: 0.2 } }] },
  ], accountsWithoutUsage: [{ provider: 'anthropic', email: 'first@example.com' }] };
  const partial = await store.get(true);
  const retained = partial.accounts.find(a => a.identity === 'first@example.com');
  assert.equal(retained.limits[0]?.remainingFraction, 0.7);
  assert.equal(retained.fetchedAt, 800);
  assert.equal(retained.stale, true);
  assert.equal(partial.accounts[0].limits[0].remainingFraction, 0.2);
  assert.equal(partial.accounts[0].stale, false);
  assert.equal(typeof partial.error, 'string');
  raw = { reports: [
    { provider: 'anthropic', metadata: { email: 'first@example.com' }, fetchedAt: 1000, limits: [{ amount: { remainingFraction: 0.6 } }] },
  ] };
  const recovered = await store.get(true);
  assert.equal(recovered.accounts[0].limits[0].remainingFraction, 0.6);
  assert.equal(recovered.accounts[0].stale, false);
  assert.equal(recovered.error, null);
});

test('unavailable windows retain prior values but status-ok unknown quota does not', async () => {
  let status = 'ok';
  let amount = { remainingFraction: 0.7 };
  const store = createUsageStore({ load: async () => ({ reports: [
    { provider: 'example', limits: [{ status, amount }] },
  ] }) });
  await store.get();
  status = 'unavailable';
  const failed = await store.get(true);
  assert.equal(failed.accounts[0].stale, true);
  assert.equal(failed.accounts[0].limits[0].remainingFraction, 0.7);
  status = 'ok';
  amount = {};
  const unknown = await store.get(true);
  assert.equal(unknown.accounts[0].stale, false);
  assert.equal(unknown.accounts[0].limits[0].remainingFraction, null);
  assert.equal(unknown.error, null);
});

test('deduplicates identical shared windows and orders 5h before 7d before monthly', () => {
  const result = normalizeUsage({ reports: [{
    provider: 'google-antigravity',
    limits: [
      { id: 'ga:gemini-weekly', label: 'Gemini', amount: { remainingFraction: 0.98 }, window: { id: 'weekly', durationMs: 604800000, resetsAt: 5000 } },
      { id: 'ga:anthropic-weekly', label: 'Claude & GPT (shared)', amount: { remainingFraction: 1 }, window: { id: 'weekly', durationMs: 604800000, resetsAt: 6000 } },
      { id: 'ga:openai-weekly', label: 'Claude & GPT (shared)', amount: { remainingFraction: 1 }, window: { id: 'weekly', durationMs: 604800000, resetsAt: 6000 } },
      { id: 'ga:gemini-5h', label: 'Gemini', amount: { remainingFraction: 0.95 }, window: { id: '5h', durationMs: 18000000, resetsAt: 2000 } },
      { id: 'ga:anthropic-5h', label: 'Claude & GPT (shared)', amount: { remainingFraction: 1 }, window: { id: '5h', durationMs: 18000000, resetsAt: 3000 } },
      { id: 'ga:openai-5h', label: 'Claude & GPT (shared)', amount: { remainingFraction: 1 }, window: { id: '5h', durationMs: 18000000, resetsAt: 3000 } },
    ],
  }] });
  assert.deepEqual(
    result.accounts[0].limits.map(limit => `${limit.windowId}:${limit.label}`),
    ['5h:Gemini', '5h:Claude & GPT (shared)', 'weekly:Gemini', 'weekly:Claude & GPT (shared)'],
  );
});

test('unsupported accounts without prior readings do not trigger a global stale-quota error banner', async () => {
  const store = createUsageStore({ load: async () => ({
    reports: [{ provider: 'anthropic', limits: [{ amount: { remainingFraction: 0.75 } }] }],
    accountsWithoutUsage: [{ provider: 'zai', email: 'user@example.com' }],
  }) });
  const state = await store.get();
  assert.equal(state.accounts[1].available, false);
  assert.equal(state.error, null);
});

test('agyReport maps dashboard-quota buckets and normalizeUsage preserves order and identity', () => {
  const snapshot = {
    fetchedAt: 1_794_624_000_000,
    email: 'dev@example.com',
    planTier: 'Pro',
    buckets: {
      'gemini-weekly': { remainingFraction: 0.41, resetTime: '2026-11-13T23:42:41Z' },
      'gemini-5h': { remainingFraction: 0.95, resetTime: '2026-11-10T09:51:29Z' },
      '3p-weekly': { remainingFraction: 1, resetTime: '2026-11-12T03:30:24Z' },
      '3p-5h': { remainingFraction: 0, resetTime: '2026-11-10T13:35:20Z' },
      'gemini-argon-wtu-weekly': { remainingFraction: 0.88, resetTime: '2026-11-15T00:00:00Z' },
      'gemini-extra': { remainingFraction: 0.5, disabled: true },
    },
  };
  const { accounts } = normalizeUsage({ reports: [agyReport(snapshot)] });
  assert.equal(accounts[0].provider, 'agy');
  assert.equal(accounts[0].identity, 'dev@example.com');
  assert.equal(accounts[0].plan, 'Pro');
  assert.equal(accounts[0].fetchedAt, 1_794_624_000_000);
  assert.deepEqual(
    accounts[0].limits.map(limit => `${limit.windowId}:${limit.label}:${limit.remainingFraction}`),
    [
      '5h:Gemini:0.95',
      '5h:Claude & GPT (shared):0',
      'weekly:Gemini:0.41',
      'weekly:Claude & GPT (shared):1',
      'weekly:Gemini Argon:0.88',
    ],
  );
  assert.equal(accounts[0].limits[0].resetsAt, Date.parse('2026-11-10T09:51:29Z'));
  assert.equal(accounts[0].limits[0].durationMs, 18_000_000);
});

const HOUR = 3_600_000;
const usage = (limits, extra = {}) => ({ accounts: [{ provider: 'p', identity: 'me', stale: false, message: '', limits, ...extra }] });
const limit = (remainingFraction, resetsAt, windowId = '5h', label = '5 hours') => ({ remainingFraction, resetsAt, windowId, label, durationMs: null });

test('quotaRows turns remaining fractions into used percent and colour bands', () => {
  const now = 1_000_000;
  const [row] = quotaRows(usage([limit(0.29, null), limit(0.05, null, '7d', '7 days'), limit(null, null, 'month', 'Monthly'), limit(0.5, null, 'x', 'Credits')]), now);
  assert.deepEqual(
    row.windows.map((w) => [w.label, w.usedPercent, w.band]),
    [
      ['5h', 71, 'warn'],
      ['7d', 95, 'high'],
      ['month', null, 'unknown'],
      ['Credits', 50, 'ok'],
    ],
  );
  assert.deepEqual([row.provider, row.identity, row.stale], ['p', 'me', false]);
});

test('quotaRows formats the reset countdown', () => {
  const now = 1_000_000;
  const resets = [now + 2 * HOUR + 13 * 60_000, now + 76 * HOUR, now - 1, null];
  const [row] = quotaRows(usage(resets.map((at) => limit(0.5, at))), now);
  assert.deepEqual(row.windows.map((w) => w.resetText), ['2:13', '3d 4h', 'refresh', '—']);
});

test('quotaRows names windows that share a period by their label', () => {
  const now = Date.parse('2026-11-01T00:00:00Z');
  const { accounts } = normalizeUsage({ reports: [agyReport({ fetchedAt: now, buckets: { 'gemini-5h': { remainingFraction: 0.9 }, '3p-5h': { remainingFraction: 0.2 }, 'gemini-weekly': { remainingFraction: 0.5 } } })] });
  assert.deepEqual(quotaRows({ accounts }, now)[0].windows.map((w) => w.label), ['5h Gemini', '5h Claude & GPT (shared)', '7d']);
});

test('createUsageStore reads again one TTL after the read started', async () => {
  let now = 0;
  let loads = 0;
  const store = createUsageStore({
    now: () => now,
    ttlMs: 60000,
    load: async () => {
      loads += 1;
      now += 3000;
      return { reports: [] };
    },
  });
  await store.get();
  now = 60000;
  await store.get();
  assert.equal(loads, 2);
});

test('formatResetTime shows the local date and time', () => {
  assert.equal(formatResetTime(new Date(2026, 10, 27, 14, 5).getTime()), '2026-11-27 14:05');
  assert.equal(formatResetTime(null), '');
});

test('quotaPanelHeight fits every account and window line', () => {
  const row = (windows, message = '') => ({ windows: Array.from({ length: windows }, () => ({})), message });
  assert.equal(quotaPanelHeight([row(2), row(3), row(4)], 0), 288);
  assert.equal(quotaPanelHeight([row(2), row(3), row(4)], 1), 308);
  assert.equal(quotaPanelHeight([row(0, 'No usage limits were returned.')], 0), 80);
  assert.equal(quotaPanelHeight([row(0, 'x'), row(0, 'y'), row(1)], 0), 36 + 6 * 20 + 12);
  assert.equal(quotaPanelHeight([], 0), 80);
  assert.equal(quotaPanelHeight(Array.from({ length: 10 }, () => row(4)), 0), 420);
});

test('quotaPanelHeight is the header height when folded', () => {
  const rows = [{ windows: [{}, {}], message: '' }];
  assert.equal(quotaPanelHeight(rows, 1, true), 36);
  assert.equal(quotaPanelHeight([], 0, true), 36);
});
