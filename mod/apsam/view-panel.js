import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, spaces, openOverlay } from "herdr";
import { folderName } from "./lib/paths.js";
import { recentForPanel, removeRecent } from "./lib/recent.js";
import { pillText, localSpaceFolders } from "./lib/launch.js";
import { agyConfigSummaryLabel } from "./lib/agyModels.js";
import { readRecentFile, writeRecentFile, liveRecent, readCachedAgyModels, openInTotalCommander, launch } from "./adapter.js";

const DIALOG = { mod: "apsam", kind: "dialog", modal: true, width: 960, height: 620 };

export function openLaunchDialog(prefill) {
  openOverlay({ ...DIALOG, props: prefill ? { view: "launch", prefill } : { view: "launch" } });
}

export class PanelView {
  init(cx) {
    this.recent = [];
    this.models = [];
    this.menuFolder = null;
    this.busy = false;
    this.error = "";
    cx.spawn(async (cx) => {
      this.models = (await readCachedAgyModels()) ?? [];
      this.recent = await readRecentFile();
      cx.notify();
    });
  }

  list() {
    return liveRecent() ?? this.recent;
  }

  async removeEntry(folder) {
    const list = this.list();
    await writeRecentFile(removeRecent(list, list.findIndex((e) => e.folder === folder)));
  }

  quickLaunch(entry, cx) {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    cx.spawn(async (cx) => {
      try {
        await launch(entry, "space", this.models, cx);
      } catch (error) {
        this.error = error.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  run(cx, task) {
    this.menuFolder = null;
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
    const label = entry.agent === "agy" ? agyConfigSummaryLabel(this.models, entry.agyConfig) : "";
    const open = this.menuFolder === entry.folder;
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
            this.menuFolder = open ? null : entry.folder;
            cx.notify();
          })
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(div().flex_1().truncate().text_color(t.foreground).child(folderName(entry.folder)))
              .child(action(`recent-go-${i}`, "▶", (cx) => this.quickLaunch(entry, cx))),
          )
          .child(div().truncate().text_size(10.5).text_color(t.dim).child(pillText(entry, label))),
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
            .child(menuButton(`recent-tc-${i}`, "Open in Total Commander", t.foreground, (cx) => this.run(cx, () => openInTotalCommander(entry.folder))))
            .child(menuButton(`recent-rm-${i}`, "Remove", t.ansi1, (cx) => this.run(cx, () => this.removeEntry(entry.folder)))),
        ),
      );
  }

  render() {
    const t = theme();
    const rows = recentForPanel(this.list(), localSpaceFolders(spaces()));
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
          .items_center()
          .child(div().flex_1().text_size(12).text_color(t.muted).child("Recent"))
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
