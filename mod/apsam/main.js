import { View, div } from "gpui-kit";
import { props, theme, nextCommand, checking } from "herdr";
import { QuotaView } from "./view-quota.js";
import { LaunchView } from "./view-launch.js";
import { PanelView } from "./view-panel.js";
import { CtrlCGuardView } from "./view-ctrl-c-guard.js";
import { DownloadView } from "./view-download.js";
import { AgyPresetEditorView } from "./view-agy-presets.js";
import { AgyProjectsEditorView } from "./view-agy-projects.js";
import { TabsView } from "./view-tabs.js";

const VIEWS = {
  quota: QuotaView,
  launch: LaunchView,
  panel: PanelView,
  guard: CtrlCGuardView,
  download: DownloadView,
  "agy-presets": AgyPresetEditorView,
  "agy-projects": AgyProjectsEditorView,
  tabs: TabsView,
};

function viewName() {
  return props()?.view ?? "launch";
}

export default class Apsam extends View {
  init(_props, cx) {
    const Impl = VIEWS[viewName()];
    this.impl = Impl ? new Impl() : null;
    if (!this.impl) return;
    this.impl.init(cx);
    if (!this.impl.command || checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const name = await nextCommand();
        if (this.impl.command(name, cx) !== false) cx.notify();
      }
    });
  }

  render(cx) {
    if (!this.impl) return div().p(8).text_color(theme().ansi1).child(`APSam: unknown view "${viewName()}"`);
    return this.impl.render(cx);
  }
}
