import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, window, props, run, settings, shared, setShared } from "herdr";
import { createUsageStore, quotaRows, formatResetTime, quotaPanelHeight } from "./lib/quota.js";
import { ompUsage, agyQuotaReport } from "./adapter.js";

const POLL_MS = 60000;
const TTL_MS = POLL_MS - 5000;
const BAR_PX = 56;
const BAR_COLORS = { ok: "#2e7d4f", warn: "#b07418", high: "#b3362b" };
const FOLD_KEY = "apsam.quotaFolded";

async function loadAgyUsage() {
  const agy = await agyQuotaReport(Date.now());
  return { reports: agy ? [agy] : [] };
}

export class QuotaView {
  init(cx) {
    this.ompStore = createUsageStore({ load: ompUsage, ttlMs: TTL_MS });
    this.agyStore = createUsageStore({ load: loadAgyUsage, ttlMs: TTL_MS });
    this.ompSnapshot = null;
    this.agySnapshot = null;
    this.error = "";
    this.busy = false;
    if (!this.folded()) this.refresh(cx, false);
    cx.timer.every(POLL_MS, (cx) => {
      if (window()?.visible && !this.folded()) this.refresh(cx, false);
    });
  }

  folded() {
    return shared(FOLD_KEY) === true;
  }

  toggleFold(cx) {
    const fold = !this.folded();
    setShared(FOLD_KEY, fold);
    if (!fold) this.refresh(cx, false);
    this.fitBlock();
    cx.notify();
  }

  command(name, cx) {
    if (name === "refresh-quota") this.refresh(cx, true);
  }

  refresh(cx, fresh) {
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const errors = [];
      try {
        this.ompSnapshot = await this.ompStore.get(fresh);
        if (this.ompSnapshot.error) errors.push(this.ompSnapshot.error);
      } catch (error) {
        errors.push(error.message);
      }
      try {
        this.agySnapshot = await this.agyStore.get(fresh);
      } catch (error) {
        errors.push(error.message);
      }
      this.error = errors.join(" ");
      this.busy = false;
      this.fitBlock();
      cx.notify();
    });
  }

  rows(now) {
    return [...(this.ompSnapshot ? quotaRows(this.ompSnapshot, now) : []), ...(this.agySnapshot ? quotaRows(this.agySnapshot, now) : [])];
  }

  fitBlock() {
    const block = props()?.block;
    if (!block || this.height === undefined) return;
    const px = quotaPanelHeight(this.rows(Date.now()), this.error ? 1 : 0, this.folded());
    if (Math.abs(this.height - px) < 2 || px === this.requestedPx) return;
    this.requestedPx = px;
    run("layout.resize", { id: block, px });
  }

  measured(size) {
    this.height = size.height / (Number(settings().zoom) || 1);
    this.requestedPx = undefined;
    this.fitBlock();
  }

  bandColor(band, t) {
    if (band === "high") return t.ansi1;
    if (band === "warn") return t.ansi3;
    if (band === "unknown") return t.dim;
    return t.foreground;
  }

  barColor(band, t) {
    return BAR_COLORS[band] ?? t.dim;
  }

  windowRow(w, key, t) {
    const pct = w.usedPercent;
    const fill = pct === null ? 0 : Math.round((BAR_PX * Math.min(100, Math.max(0, pct))) / 100);
    const color = this.bandColor(w.band, t);
    return h_flex()
      .id(key)
      .gap(6)
      .items_center()
      .child(div().w(70).truncate().text_color(t.muted).child(w.label))
      .child(div().w(BAR_PX).h(4).rounded(2).bg(t.border).child(div().w(fill).h(4).rounded(2).bg(this.barColor(w.band, t))))
      .child(div().w(34).text_color(color).child(pct === null ? "?" : `${pct}%`))
      .child(div().id(`${key}-reset`).text_color(t.dim).when(w.resetsAt !== null, (el) => el.tooltip(`Resets ${formatResetTime(w.resetsAt)}`)).child(`↻ ${w.resetText}`));
  }

  render() {
    const t = theme();
    const now = Date.now();
    const folded = this.folded();
    if (folded !== this.renderedFolded) {
      this.renderedFolded = folded;
      this.fitBlock();
    }
    const rows = folded ? [] : this.rows(now);
    return v_flex()
      .id("quota-root")
      .on_size_change((size) => this.measured(size))
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .px(12)
      .py(6)
      .gap(4)
      .text_size(11.5)
      .child(
        h_flex()
          .items_center()
          .child(
            h_flex()
              .id("quota-fold")
              .flex_1()
              .gap(6)
              .items_center()
              .cursor_pointer()
              .text_size(12)
              .text_color(t.muted)
              .hover((s) => s.text_color(t.foreground))
              .on_click((_e, cx) => this.toggleFold(cx))
              .child(div().w(10).text_size(9).child(folded ? "▶" : "▼"))
              .child("Quota"),
          )
          .when(!folded, (el) =>
            el.child(
              div()
                .id("quota-refresh")
                .px(6)
                .rounded(4)
                .cursor_pointer()
                .text_color(this.busy ? t.dim : t.muted)
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => this.refresh(cx, true))
                .child(this.busy ? "…" : "⟳"),
            ),
          ),
      )
      .when(!folded && this.error !== "", (el) => el.child(div().text_color(t.ansi3).child(this.error)))
      .child(
        v_flex()
          .id("quota-rows")
          .flex_1()
          .min_h(0)
          .gap(4)
          .overflow_y_scrollbar()
          .children(
            rows.map((row, r) =>
              v_flex()
                .gap(1)
                .child(
                  h_flex()
                    .gap(6)
                    .child(div().text_color(t.foreground).child(row.provider))
                    .child(div().flex_1().truncate().text_color(t.dim).child(row.identity))
                    .when(row.stale, (el) => el.child(div().text_color(t.ansi3).child("stale"))),
                )
                .when(row.windows.length === 0 && row.message !== "", (el) => el.child(div().text_color(t.dim).child(row.message)))
                .children(row.windows.map((w, i) => this.windowRow(w, `q-${r}-${i}`, t))),
            ),
          ),
      );
  }
}
