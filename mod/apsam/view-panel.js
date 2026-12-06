import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, openOverlay, machines } from "herdr";
import { folderName } from "./lib/paths.js";
import { removeRecent, recentEntryKey } from "./lib/recent.js";
import { pillText } from "./lib/launch.js";
import { agyConfigSummaryLabel } from "./lib/agyModels.js";
import { machineKey, normalizeMachine } from "./lib/remote.js";
import { readRecentFile, writeRecentFile, liveRecent, readCachedAgyModels, openInTotalCommander, launch } from "./adapter.js";
import { openDownloadDialog } from "./view-download.js";

const DIALOG = { mod: "apsam", kind: "dialog", modal: true, width: 920, height: 560 };

export function openLaunchDialog(prefill) {
  openOverlay({ ...DIALOG, props: prefill ? { view: "launch", prefill } : { view: "launch" } });
}

export class PanelView {
  init(cx) {
    this.recent = [];
    this.modelsByMachine = new Map();
    this.loadingModels = new Set();
    this.menuKey = null;
    this.busy = false;
    this.error = "";
    cx.spawn(async (cx) => {
      this.recent = await readRecentFile();
      this.ensureModelsForEntries(this.recent, cx);
      cx.notify();
    });
  }

  ensureModelsForEntries(entries, cx) {
    const seen = new Set();
    for (const entry of entries) {
      const machine = normalizeMachine(entry?.machine);
      const key = machineKey(machine);
      if (seen.has(key) || this.modelsByMachine.has(key) || this.loadingModels.has(key)) continue;
      seen.add(key);
      this.loadingModels.add(key);
      cx.spawn(async (cx) => {
        try {
          const models = (await readCachedAgyModels(machine, { localOnly: true })) ?? [];
          this.modelsByMachine.set(key, models);
        } catch {
          this.modelsByMachine.set(key, []);
        } finally {
          this.loadingModels.delete(key);
          cx.notify();
        }
      });
    }
  }

  list() {
    return liveRecent() ?? this.recent;
  }

  async removeEntry(entry) {
    const list = this.list();
    const targetKey = recentEntryKey(entry);
    await writeRecentFile(removeRecent(list, list.findIndex((e) => recentEntryKey(e) === targetKey)));
  }

  quickLaunch(entry, cx) {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    cx.spawn(async (cx) => {
      try {
        const key = machineKey(entry.machine);
        let models = this.modelsByMachine.get(key);
        if (!models) {
          models = (await readCachedAgyModels(entry.machine)) ?? [];
          this.modelsByMachine.set(key, models);
        }
        await launch(entry, "space", models, cx);
      } catch (error) {
        this.error = error.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  run(cx, task) {
    this.menuKey = null;
    cx.spawn(async (cx) => {
      try {
        await task();
      } catch (error) {
        this.error = error.message;
      }
      cx.notify();
    });
  }

  row(entry, i, t) {
    const models = this.modelsByMachine.get(machineKey(entry.machine)) ?? [];
    const label = entry.agent === "agy" ? agyConfigSummaryLabel(models, entry.agyConfig) : "";
    const machine = normalizeMachine(entry.machine);
    const subtitle = [machine, pillText(entry, label)].filter(Boolean).join(" · ");
    const entryKey = recentEntryKey(entry);
    const open = this.menuKey === entryKey;
    const action = (id, text, onClick) =>
      div()
        .id(id)
        .px(6)
        .rounded(4)
        .cursor_pointer()
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          onClick(cx);
          cx.notify();
        })
        .child(text);
    const menuButton = (id, text, color, onClick) =>
      h_flex()
        .id(id)
        .h(24)
        .px(10)
        .items_center()
        .rounded(6)
        .border_1()
        .border_color(t.input)
        .bg(t.raised)
        .text_color(color)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          onClick(cx);
          cx.notify();
        })
        .child(text);
    return v_flex()
      .child(
        v_flex()
          .id(`recent-${i}`)
          .px(8)
          .py(3)
          .rounded(6)
          .cursor_pointer()
          .when(open, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => openLaunchDialog(entry))
          .on_mouse_down("right", (_e, cx) => {
            this.menuKey = open ? null : entryKey;
            cx.notify();
          })
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(div().flex_1().truncate().text_color(t.foreground).child(folderName(entry.folder)))
              .child(action(`recent-go-${i}`, "▶", (cx) => this.quickLaunch(entry, cx))),
          )
          .child(div().truncate().text_size(10.5).text_color(t.dim).child(subtitle)),
      )
      .when(open, (el) =>
        el.child(
          h_flex()
            .mx(8)
            .mt(2)
            .mb(4)
            .p(4)
            .gap(6)
            .flex_wrap()
            .rounded(6)
            .bg(t.selected)
            .text_size(12)
            .when(!machine, (el) =>
              el.child(menuButton(`recent-tc-${i}`, "Open in Total Commander", t.foreground, (cx) => this.run(cx, () => openInTotalCommander(entry.folder)))),
            )
            .child(menuButton(`recent-rm-${i}`, "Remove", t.ansi1, (cx) => this.run(cx, () => this.removeEntry(entry)))),
        ),
      );
  }

  render(cx) {
    const t = theme();
    const rows = this.list();
    if (cx) this.ensureModelsForEntries(rows, cx);
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .px(6)
      .pt(6)
      .pb(4)
      .gap(2)
      .text_size(12)
      .child(
        h_flex()
          .px(6)
          .gap(4)
          .items_center()
          .child(div().flex_1().text_size(12).text_color(t.muted).child("Recent"))
          .when(machines().some((m) => Boolean(m.name)), (el) =>
            el.child(
              div()
                .id("apsam-download")
                .px(7)
                .h(22)
                .flex()
                .items_center()
                .rounded(6)
                .cursor_pointer()
                .bg(t.raised)
                .text_color(t.muted)
                .tooltip("Save remote file")
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(() => openDownloadDialog())
                .child("↓"),
            ),
          )
          .child(
            div()
              .id("apsam-new")
              .px(8)
              .h(22)
              .flex()
              .items_center()
              .rounded(6)
              .cursor_pointer()
              .bg(t.raised)
              .text_color(t.foreground)
              .hover((s) => s.bg(t.hover))
              .on_click(() => openLaunchDialog(null))
              .child(this.busy ? "Starting…" : "+ New agent"),
          ),
      )
      .when(this.error !== "", (el) => el.child(div().px(6).text_size(11).text_color(t.ansi3).child(this.error)))
      .child(
        v_flex()
          .id("apsam-recent")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .when(rows.length === 0, (el) => el.child(div().px(8).text_color(t.dim).child("No recent folders")))
          .children(rows.map((entry, i) => this.row(entry, i, t))),
      );
  }
}
