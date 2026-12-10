import { div } from "gpui-kit";
import { focused, terminals, panes, run, hc } from "herdr";
import { resolveCtrlCAction } from "./lib/ctrlCGuard.js";
import { openDownloadDialog } from "./view-download.js";
import { openAgyPresetEditor } from "./view-agy-presets.js";

export class CtrlCGuardView {
  init() {}

  command(name) {
    if (name === "save-remote-file") {
      openDownloadDialog();
      return false;
    }
    if (name === "edit-agy-presets") {
      openAgyPresetEditor();
      return false;
    }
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
