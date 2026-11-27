import { View, div } from "gpui-kit";
import { props, theme, nextCommand } from "herdr";
import { QuotaView } from "./view-quota.js";

const VIEWS = { quota: QuotaView };

export default class Apsam extends View {
  init(_props, cx) {
    const Impl = VIEWS[props()?.view];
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
    if (!this.impl) return div().p(8).text_color(theme().ansi1).child(`APSam: unknown view "${props()?.view}"`);
    return this.impl.render(cx);
  }
}
