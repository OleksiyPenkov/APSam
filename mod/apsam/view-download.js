import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup } from "gpui-base";
import { theme, props, openOverlay, closeOverlay, spaces, focused, machines, panes, notify } from "herdr";
import { normalizeFolder, joinPath } from "./lib/paths.js";
import { activeSpace } from "./lib/launch.js";
import { normalizeMachine, machineKey, listMachineOptions } from "./lib/remote.js";
import { resolveRemoteFilePath, fileNameFromPath, sanitizeFileName, formatByteSize } from "./lib/fileTransfer.js";
import {
  readDownloadDir,
  writeDownloadDir,
  chooseDownloadFolder,
  statRemoteFile,
  localFileExists,
  downloadRemoteFile,
  openLocalFile,
} from "./adapter.js";

const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;

export function openDownloadDialog(initial = null) {
  let machine = normalizeMachine(initial?.machine);
  let cwd = String(initial?.cwd ?? "");
  if (!machine) {
    const spaceList = spaces();
    const focus = focused();
    const currentSpace = activeSpace(spaceList, focus);
    const spaceMachine = normalizeMachine(currentSpace?.machine);
    if (spaceMachine) {
      machine = spaceMachine;
      if (!cwd) {
        const pane = focus?.pane ? panes().find((x) => x.pane === focus.pane) : null;
        cwd = normalizeFolder(pane?.cwd) ?? normalizeFolder(currentSpace?.folder) ?? "";
      }
    } else {
      const remotes = listMachineOptions(machines()).filter((m) => m.name !== null);
      machine = (remotes.find((m) => m.available) ?? remotes[0])?.name ?? null;
    }
  }
  openOverlay({
    mod: "apsam",
    kind: "dialog",
    modal: true,
    width: 560,
    height: 376,
    props: { view: "download", machine, remotePath: initial?.remotePath ?? "", cwd },
  });
}

export class DownloadView {
  init(cx) {
    const p = props() ?? {};
    this.machine = normalizeMachine(p.machine);
    if (!this.machine) {
      const remotes = listMachineOptions(machines()).filter((m) => m.name !== null);
      this.machine = (remotes.find((m) => m.available) ?? remotes[0])?.name ?? null;
    }
    this.cwd = String(p.cwd ?? "");
    this.destDir = readDownloadDir();
    const initialRemote = String(p.remotePath ?? "");
    const resolvedInit = resolveRemoteFilePath(initialRemote, this.cwd) ?? initialRemote;
    const initName = fileNameFromPath(resolvedInit);
    this.remoteText = resolvedInit;
    this.fileNameText = initName;
    this.fileNameEdited = false;
    this.remoteFocused = false;
    this.fileNameFocused = false;
    this.openMenu = null;
    this.closedMenu = null;
    this.stat = null;
    this.statPath = "";
    this.checking = false;
    this.statError = "";
    this.statSeq = 0;
    this.existsLocally = false;
    this.existsSeq = 0;
    this.busy = false;
    this.error = "";

    this.remoteInput = InputState.new({ value: resolvedInit, placeholder: "D:\\Projects\\file.png" });
    this.fileNameInput = InputState.new({ value: initName, placeholder: "filename.ext" });

    this.remoteInput.on("focus", (_e, cx) => {
      this.remoteFocused = true;
      cx.notify();
    });
    this.remoteInput.on("blur", (_e, cx) => {
      this.remoteFocused = false;
      this.inspect(cx);
      cx.notify();
    });
    this.remoteInput.on("change", (_e, cx) => {
      this.remoteText = this.remoteInput.value();
      this.stat = null;
      this.statPath = "";
      this.statError = "";
      this.error = "";
      if (!this.fileNameEdited) {
        const resolved = resolveRemoteFilePath(this.remoteText, this.cwd);
        const nextName = fileNameFromPath(resolved ?? this.remoteText);
        this.fileNameText = nextName;
        this.fileNameInput.set_value(nextName);
      }
      this.checkOverwrite(cx);
      cx.notify();
    });
    this.remoteInput.on("submit", (_e, cx) => this.inspect(cx));

    this.fileNameInput.on("focus", (_e, cx) => {
      this.fileNameFocused = true;
      cx.notify();
    });
    this.fileNameInput.on("blur", (_e, cx) => {
      this.fileNameFocused = false;
      cx.notify();
    });
    this.fileNameInput.on("change", (_e, cx) => {
      this.fileNameEdited = true;
      this.fileNameText = this.fileNameInput.value();
      this.error = "";
      this.checkOverwrite(cx);
      cx.notify();
    });
    this.fileNameInput.on("submit", (_e, cx) => {
      if (this.canSave()) this.save(cx, false);
    });

    this.handle = cx.focus_handle();
    this.handle.focus();
    if (this.machine && this.remoteText.trim() !== "") this.inspect(cx);
    this.checkOverwrite(cx);
  }

  remoteOptions() {
    return listMachineOptions(machines(), this.machine).filter((m) => m.name !== null);
  }

  machineUnavailable() {
    if (!this.machine) return true;
    return this.remoteOptions().find((m) => machineKey(m.name) === machineKey(this.machine))?.available === false;
  }

  resolvedRemotePath() {
    return resolveRemoteFilePath(this.remoteText, this.cwd);
  }

  effectiveFileName() {
    return sanitizeFileName(this.fileNameText || fileNameFromPath(this.resolvedRemotePath() ?? ""));
  }

  localDestPath() {
    const name = this.effectiveFileName();
    if (!this.destDir || !name) return "";
    return joinPath(this.destDir, name);
  }

  selectMachine(nextMachine, cx) {
    if (machineKey(nextMachine) === machineKey(this.machine)) return;
    this.machine = normalizeMachine(nextMachine);
    this.openMenu = null;
    this.closedMenu = null;
    this.stat = null;
    this.statPath = "";
    this.statError = "";
    this.error = "";
    if (this.remoteText.trim() !== "") this.inspect(cx);
    cx.notify();
  }

  closeMenu(id = null) {
    this.openMenu = null;
    if (id) this.closedMenu = { id, at: Date.now() };
  }

  toggleMenu(id, cx) {
    if (this.openMenu === id) {
      this.openMenu = null;
      this.closedMenu = null;
      cx.notify();
      return;
    }
    if (this.closedMenu && this.closedMenu.id === id && Date.now() - this.closedMenu.at < 250) {
      this.closedMenu = null;
      return;
    }
    this.closedMenu = null;
    this.openMenu = id;
    cx.notify();
  }

  inspect(cx) {
    const seq = ++this.statSeq;
    const path = this.resolvedRemotePath();
    const machine = this.machine;
    if (!machine || !path || this.machineUnavailable()) {
      this.stat = null;
      this.statPath = "";
      this.checking = false;
      this.statError = "";
      cx.notify();
      return;
    }
    this.checking = true;
    this.statError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const stat = await statRemoteFile(path, machine);
        if (this.statSeq !== seq) return;
        this.stat = stat;
        this.statPath = path;
        this.checking = false;
        if (!this.fileNameEdited && stat?.name) {
          this.fileNameText = stat.name;
          this.fileNameInput.set_value(stat.name);
          this.checkOverwrite(cx);
        }
      } catch (error) {
        if (this.statSeq !== seq) return;
        this.stat = null;
        this.statPath = "";
        this.checking = false;
        this.statError = error.message;
      }
      cx.notify();
    });
  }

  checkOverwrite(cx) {
    const seq = ++this.existsSeq;
    const dest = this.localDestPath();
    if (!dest) {
      this.existsLocally = false;
      return;
    }
    cx.spawn(async (cx) => {
      const exists = await localFileExists(dest);
      if (this.existsSeq !== seq) return;
      this.existsLocally = exists;
      cx.notify();
    });
  }

  pickDestFolder(cx) {
    if (this.busy) return;
    cx.spawn(async (cx) => {
      try {
        const picked = await chooseDownloadFolder();
        if (picked) {
          this.destDir = picked;
          writeDownloadDir(picked);
          this.checkOverwrite(cx);
          cx.notify();
        }
      } catch (error) {
        this.error = error.message;
        cx.notify();
      }
    });
  }

  canSave() {
    if (this.busy || !this.machine || this.machineUnavailable()) return false;
    const remotePath = this.resolvedRemotePath();
    if (!remotePath || !this.effectiveFileName() || !this.destDir) return false;
    if (this.stat && this.statPath === remotePath) return this.stat.exists && !this.stat.isDir;
    return true;
  }

  save(cx, openAfter = false) {
    if (!this.canSave()) return;
    const machine = this.machine;
    const remotePath = this.resolvedRemotePath();
    const localPath = this.localDestPath();
    const destDir = this.destDir;
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        let stat = this.stat && this.statPath === remotePath ? this.stat : null;
        if (!stat) {
          stat = await statRemoteFile(remotePath, machine);
          this.stat = stat;
          this.statPath = remotePath;
        }
        if (!stat?.exists) throw new Error(`File not found on ${machine}`);
        if (stat.isDir) throw new Error("Cannot save a folder — choose a single file");
        await downloadRemoteFile({ machine, remotePath: stat.fullPath || remotePath, localPath });
        writeDownloadDir(destDir);
        notify({ title: `Saved from ${machine}`, body: localPath, level: "success" });
        if (openAfter) await openLocalFile(localPath);
        closeOverlay(props()?.overlay);
      } catch (error) {
        this.error = error.message;
        this.busy = false;
        cx.notify();
      }
    });
  }

  segmented(id, items, selected, onPick, t) {
    return h_flex()
      .p(2)
      .gap(2)
      .rounded(8)
      .border_1()
      .border_color(t.border)
      .bg(t.background)
      .children(
        items.map(([value, text], i) => {
          const on = value === selected;
          return div()
            .id(`${id}-${i}`)
            .px(10)
            .py(4)
            .rounded(6)
            .text_size(12)
            .cursor_pointer()
            .when(on, (el) => el.bg(t.raised).border_1().border_color(t.border).text_color(t.foreground).font_medium())
            .when(!on, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
            .on_click((_e, cx) => {
              onPick(value, cx);
              cx.notify();
            })
            .child(text);
        }),
      );
  }

  dropdown(menuId, label, items, selected, onPick, t, width = 220) {
    const open = this.openMenu === menuId;
    const trigger = h_flex()
      .id(`dd-${menuId}`)
      .w_full()
      .h(30)
      .px(10)
      .gap(8)
      .items_center()
      .justify_between()
      .rounded(7)
      .border_1()
      .border_color(open ? t.accent : t.input)
      .bg(t.raised)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.toggleMenu(menuId, cx))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(label))
      .child(svg("mods/apsam/chevron-down.svg").size(12).flex_none().text_color(t.muted));
    return Popup.new(`pop-${menuId}`, trigger)
      .when(open, (el) =>
        el.content(
          v_flex()
            .id(`menu-${menuId}`)
            .min_w(width)
            .mt(4)
            .p(4)
            .rounded(8)
            .border_1()
            .border_color(t.border)
            .bg(t.popover)
            .shadow_md()
            .on_mouse_down_out((_e, cx) => {
              this.closeMenu(menuId);
              cx.notify();
            })
            .on_scroll_wheel((_e, cx) => cx.stop_propagation())
            .child(
              v_flex()
                .id(`menu-list-${menuId}`)
                .w_full()
                .max_h(320)
                .overflow_y_scrollbar()
                .children(
                  items.map(([value, text], i) => {
                    const on = value === selected;
                    return h_flex()
                      .id(`opt-${menuId}-${i}`)
                      .flex_none()
                      .px(10)
                      .py(6)
                      .gap(10)
                      .items_center()
                      .justify_between()
                      .rounded(6)
                      .cursor_pointer()
                      .hover((s) => s.bg(t.hover))
                      .on_click((_e, cx) => {
                        onPick(value, cx);
                        this.closeMenu();
                        cx.notify();
                      })
                      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(on ? t.foreground : t.muted).child(text))
                      .when(on, (el) => el.child(svg(chromeIcon("check")).size(12).flex_none().text_color(t.accent)));
                  }),
                ),
            ),
        ),
      );
  }

  remoteStatus() {
    if (!this.machine) return { text: "", color: "dim" };
    const resolved = this.resolvedRemotePath();
    if (this.remoteText.trim() !== "" && !resolved) return { text: "Not a valid remote file path", color: "ansi3" };
    if (this.checking) return { text: "Checking…", color: "dim" };
    if (this.statError) return { text: this.statError, color: "ansi3" };
    if (this.stat && this.statPath === resolved) {
      if (!this.stat.exists) return { text: `Not found on ${this.machine}`, color: "ansi1" };
      if (this.stat.isDir) return { text: "Path is a folder — choose a single file", color: "ansi1" };
      return { text: `Found · ${formatByteSize(this.stat.size)}`, color: "ansi2" };
    }
    return { text: "", color: "dim" };
  }

  render() {
    const t = theme();
    const remoteOpts = this.remoteOptions();
    const unavailable = Boolean(this.machine) && this.machineUnavailable();
    const status = this.remoteStatus();
    const nameInvalid = this.fileNameText.trim() !== "" && !this.effectiveFileName();
    const errorBanner =
      remoteOpts.length === 0
        ? "No remote machines connected"
        : unavailable
          ? `Machine "${this.machine}" is offline`
          : this.error;

    const machineItems = remoteOpts.map((m) => [m.name, m.available ? m.label : `${m.label} (offline)`]);
    const machineControl =
      remoteOpts.length === 0
        ? div().text_size(12).text_color(t.dim).child("None")
        : remoteOpts.length === 1
          ? div()
              .px(10)
              .py(4)
              .rounded(6)
              .border_1()
              .border_color(t.border)
              .bg(t.background)
              .text_size(12)
              .text_color(remoteOpts[0].available ? t.foreground : t.ansi3)
              .child(remoteOpts[0].available ? remoteOpts[0].label : `${remoteOpts[0].label} (offline)`)
          : remoteOpts.length <= 4
            ? this.segmented("dl-machine", machineItems, this.machine ?? "", (val, cx) => this.selectMachine(val, cx), t)
            : this.dropdown("dl-machine", this.machine ?? "", machineItems, this.machine ?? "", (val, cx) => this.selectMachine(val, cx), t, 220).w(220);

    const button = (id, text, primary, enabled, action, spinning = false) =>
      h_flex()
        .id(id)
        .h(32)
        .px(14)
        .gap(7)
        .items_center()
        .rounded(8)
        .border_1()
        .border_color(primary ? t.solid : t.input)
        .bg(primary ? t.solid : t.raised)
        .text_color(primary ? t.solid_foreground : t.foreground)
        .font_medium()
        .when(!enabled, (el) => el.opacity(0.45))
        .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => action(cx)))
        .when(spinning, (el) => el.child(svg(chromeIcon("spinner")).size(12).text_color(t.solid_foreground).spin(900)))
        .child(text);

    return v_flex()
      .id("apsam-download-dialog")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          if (this.openMenu !== null) {
            this.openMenu = null;
            cx.notify();
            return;
          }
          if (!this.busy) closeOverlay(props()?.overlay);
        } else if (e.key === "enter" && !this.remoteFocused && !this.fileNameFocused && this.canSave()) {
          cx.stop_propagation();
          this.save(cx, false);
        }
      })
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_size(12.5)
      .text_color(t.foreground)
      .child(
        h_flex()
          .flex_none()
          .px(20)
          .pt(16)
          .pb(12)
          .items_center()
          .justify_between()
          .child(div().text_size(15).font_semibold().child("Save remote file"))
          .child(
            div()
              .id("dl-esc")
              .px(6)
              .py(2)
              .rounded(5)
              .text_size(11)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => {
                if (!this.busy) closeOverlay(props()?.overlay);
              })
              .child("Esc"),
          ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .px(20)
          .pb(14)
          .gap(12)
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_between()
              .gap(12)
              .child(div().w(84).flex_none().text_size(12).text_color(t.muted).child("Machine"))
              .child(machineControl),
          )
          .child(
            v_flex()
              .w_full()
              .gap(4)
              .child(
                h_flex()
                  .w_full()
                  .items_center()
                  .gap(12)
                  .child(div().w(84).flex_none().text_size(12).text_color(t.muted).child("Remote file"))
                  .child(
                    Input.new(this.remoteInput)
                      .flex_1()
                      .min_w(0)
                      .h(32)
                      .px(10)
                      .items_center()
                      .rounded(8)
                      .border_1()
                      .border_color(this.remoteFocused ? t.accent : t.input)
                      .bg(t.background)
                      .text_size(12.5)
                      .text_color(t.foreground),
                  ),
              )
              .when(status.text !== "", (el) =>
                el.child(div().pl(96).text_size(11.5).truncate().text_color(t[status.color] ?? t.dim).child(status.text)),
              ),
          )
          .child(
            v_flex()
              .w_full()
              .gap(4)
              .child(
                h_flex()
                  .w_full()
                  .items_center()
                  .gap(12)
                  .child(div().w(84).flex_none().text_size(12).text_color(t.muted).child("File name"))
                  .child(
                    Input.new(this.fileNameInput)
                      .flex_1()
                      .min_w(0)
                      .h(32)
                      .px(10)
                      .items_center()
                      .rounded(8)
                      .border_1()
                      .border_color(nameInvalid ? t.ansi1 : this.fileNameFocused ? t.accent : t.input)
                      .bg(t.background)
                      .text_size(12.5)
                      .text_color(t.foreground),
                  ),
              )
              .when(nameInvalid, (el) => el.child(div().pl(96).text_size(11.5).text_color(t.ansi1).child("Invalid file name"))),
          )
          .child(
            v_flex()
              .w_full()
              .gap(4)
              .child(
                h_flex()
                  .w_full()
                  .items_center()
                  .gap(12)
                  .child(div().w(84).flex_none().text_size(12).text_color(t.muted).child("Save to"))
                  .child(
                    h_flex()
                      .flex_1()
                      .min_w(0)
                      .h(32)
                      .pl(10)
                      .pr(4)
                      .gap(8)
                      .items_center()
                      .rounded(8)
                      .border_1()
                      .border_color(t.border)
                      .bg(t.background)
                      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).tooltip(this.destDir).child(this.destDir))
                      .child(
                        h_flex()
                          .id("dl-change-dir")
                          .h(24)
                          .px(8)
                          .items_center()
                          .rounded(6)
                          .border_1()
                          .border_color(t.input)
                          .bg(t.raised)
                          .text_size(11.5)
                          .text_color(t.foreground)
                          .when(!this.busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pickDestFolder(cx)))
                          .child("Change…"),
                      ),
                  ),
              )
              .when(this.existsLocally, (el) =>
                el.child(div().pl(96).text_size(11.5).text_color(t.ansi3).child("Already exists · will overwrite")),
              ),
          )
          .when(errorBanner !== "", (el) =>
            div()
              .px(12)
              .py(8)
              .rounded(8)
              .bg(t.ansi1 + "18")
              .border_1()
              .border_color(t.ansi1 + "50")
              .text_size(12)
              .text_color(t.ansi1)
              .child(errorBanner),
          ),
      )
      .child(
        h_flex()
          .flex_none()
          .px(20)
          .py(12)
          .gap(8)
          .items_center()
          .justify_end()
          .border_t(1)
          .border_color(t.border)
          .bg(t.surface)
          .child(button("dl-cancel", "Cancel", false, !this.busy, () => closeOverlay(props()?.overlay)))
          .child(button("dl-save-open", "Save & open", false, this.canSave(), (cx) => this.save(cx, true)))
          .child(button("dl-save", this.busy ? "Saving…" : "Save", true, this.canSave(), (cx) => this.save(cx, false), this.busy)),
      );
  }
}
