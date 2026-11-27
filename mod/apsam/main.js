import { View, div } from "gpui-kit";
import { props, theme, nextCommand } from "herdr";
import { QuotaView } from "./view-quota.js";
import { LaunchView } from "./view-launch.js";
import { PanelView } from "./view-panel.js";

const VIEWS = { quota: QuotaView, launch: LaunchView, panel: PanelView };

function viewName() {
  return props()?.view ?? "launch";
}

export default class Apsam extends View {
  init(_props, cx) {
    const Impl = VIEWS[viewName()];
    this.impl = Impl ? new Impl() : null;
    if (!this.impl) return;
    this.impl.init(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const name = await nextCommand();
        this.impl.command?.(name, cx);
        cx.notify();
      }
    });
  }

  render(cx) {
    if (!this.impl) return div().p(8).text_color(theme().ansi1).child(`APSam: unknown view "${viewName()}"`);
    return this.impl.render(cx);
  }
}
