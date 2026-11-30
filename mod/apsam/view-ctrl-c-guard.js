import { div } from "gpui-kit";
import { focused, terminals, panes, run, hc } from "herdr";
import { resolveCtrlCAction } from "./lib/ctrlCGuard.js";

export class CtrlCGuardView {
  init() {}

  command(name) {
    if (name !== "ctrl-c") return false;
    const action = resolveCtrlCAction(focused(), terminals(), panes());
    if (action.type === "copy") {
      run("terminal.copy");
    } else if (action.type === "forward") {
      hc(["keys", action.terminal, "ctrl+c"]).catch(() => {});
    }
    return false;
  }

  render() {
    return div();
  }
}
