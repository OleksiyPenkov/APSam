import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup, ScrollHandle, h_resizable, resizable_panel } from "gpui-base";
import { theme, props, openOverlay, closeOverlay, checking } from "herdr";
import { normalizeFolder } from "./lib/paths.js";
import { suggestFolders } from "./lib/recent.js";
import {
  dedupeFolders,
  moveFolder,
  validateAgyProjectName,
  generateProjectId,
  findAgyProject,
} from "./lib/agyProjects.js";
import {
  readLocalAgyProjects,
  saveLocalAgyProject,
  deleteLocalAgyProject,
  chooseProjectFolder,
  readRecentFile,
  liveRecent,
} from "./adapter.js";

const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;

export function openAgyProjectsEditor(options = {}) {
  openOverlay({
    mod: "apsam",
    kind: "dialog",
    modal: true,
    width: 820,
    height: 600,
    props: {
      view: "agy-projects",
      initialProjectId: String(options?.initialProjectId ?? ""),
      createNew: Boolean(options?.createNew),
    },
  });
}

export class AgyProjectsEditorView {
  init(cx) {
    const p = props() ?? {};
    this.initialProjectId = String(p.initialProjectId ?? "");
    this.createNewOnOpen = Boolean(p.createNew);
    this.projects = [];
    this.recent = [];
    this.loading = true;
    this.saving = false;
    this.selectedId = "";
    this.isNew = false;
    this.draft = null;
    this.dirty = false;
    this.confirmDelete = false;
    this.status = "";
    this.statusLevel = "dim";
    this.nameFocused = false;
    this.folderFocused = false;
    this.showSuggest = false;
    this.folderText = "";
    this.listScroll = ScrollHandle.new();
    this.foldersScroll = ScrollHandle.new();

    this.nameInput = InputState.new({ value: "", placeholder: "Project name (e.g. Paper_XRR_2026)" });
    this.nameInput.on("focus", (_e, cx) => {
      this.nameFocused = true;
      cx.notify();
    });
    this.nameInput.on("blur", (_e, cx) => {
      this.nameFocused = false;
      cx.notify();
    });
    this.nameInput.on("change", (_e, cx) => {
      if (!this.draft) return;
      this.draft.name = this.nameInput.value();
      this.dirty = true;
      this.status = "";
      cx.notify();
    });

    this.folderInput = InputState.new({ value: "", placeholder: "Add folder path (e.g. D:\\MultilayerLab)" });
    this.folderInput.on("focus", (_e, cx) => {
      this.folderFocused = true;
      this.showSuggest = true;
      cx.notify();
    });
    this.folderInput.on("blur", (_e, cx) => {
      this.folderFocused = false;
      this.showSuggest = false;
      cx.notify();
    });
    this.folderInput.on("change", (_e, cx) => {
      this.folderText = this.folderInput.value();
      this.showSuggest = true;
      this.status = "";
      cx.notify();
    });
    this.folderInput.on("submit", (_e, cx) => this.addFolderFromInput(cx));

    this.handle = cx.focus_handle();
    this.handle.focus();

    if (!checking()) {
      cx.spawn(async (cx) => {
        try {
          const [projects, recent] = await Promise.all([readLocalAgyProjects(), readRecentFile()]);
          this.projects = projects;
          this.recent = recent;
          if (this.createNewOnOpen) {
            this.startNewProject(cx);
          } else {
            const match = findAgyProject(projects, this.initialProjectId) ?? projects[0] ?? null;
            if (match) this.selectProject(match, cx);
            else this.startNewProject(cx);
          }
        } catch (error) {
          this.status = error.message;
          this.statusLevel = "error";
        }
        this.loading = false;
        cx.notify();
      });
    } else {
      this.loading = false;
    }
  }

  selectProject(project, cx) {
    this.selectedId = project.id;
    this.isNew = false;
    this.draft = {
      id: project.id,
      name: project.name,
      folders: [...project.folders],
      raw: project.raw,
    };
    this.dirty = false;
    this.confirmDelete = false;
    this.status = "";
    this.folderText = "";
    this.nameInput.set_value(project.name, cx);
    this.folderInput.set_value("", cx);
  }

  startNewProject(cx) {
    const id = generateProjectId();
    this.selectedId = id;
    this.isNew = true;
    this.draft = { id, name: "", folders: [], raw: null };
    this.dirty = true;
    this.confirmDelete = false;
    this.status = "";
    this.folderText = "";
    this.nameInput.set_value("", cx);
    this.folderInput.set_value("", cx);
  }

  addFolderPath(rawPath, cx) {
    if (!this.draft) return;
    const norm = normalizeFolder(rawPath);
    if (!norm) {
      this.status = "Enter a valid Windows folder path (e.g. D:\\MultilayerLab)";
      this.statusLevel = "error";
      cx.notify();
      return;
    }
    const next = dedupeFolders([...this.draft.folders, norm]);
    if (next.length === this.draft.folders.length) {
      this.status = "Folder is already in this project";
      this.statusLevel = "dim";
    } else {
      this.draft.folders = next;
      this.dirty = true;
      this.status = "";
    }
    this.folderText = "";
    this.showSuggest = false;
    this.folderInput.set_value("", cx);
    cx.notify();
  }

  addFolderFromInput(cx) {
    this.addFolderPath(this.folderInput.value(), cx);
  }

  browseFolder(cx) {
    if (this.saving || !this.draft) return;
    cx.spawn(async (cx) => {
      try {
        const picked = await chooseProjectFolder();
        if (picked) this.addFolderPath(picked, cx);
      } catch (error) {
        this.status = error.message;
        this.statusLevel = "error";
        cx.notify();
      }
    });
  }

  reorderFolder(index, delta, cx) {
    if (!this.draft) return;
    this.draft.folders = moveFolder(this.draft.folders, index, delta);
    this.dirty = true;
    this.status = "";
    cx.notify();
  }

  removeFolder(index, cx) {
    if (!this.draft) return;
    this.draft.folders = this.draft.folders.filter((_, i) => i !== index);
    this.dirty = true;
    this.status = "";
    cx.notify();
  }

  saveDraft(cx) {
    if (this.saving || !this.draft) return;
    const err = validateAgyProjectName(this.draft.name, this.projects, this.isNew ? "" : this.draft.id);
    if (err) {
      this.status = err;
      this.statusLevel = "error";
      cx.notify();
      return;
    }
    if (this.draft.folders.length === 0) {
      this.status = "Add at least one folder to the project";
      this.statusLevel = "error";
      cx.notify();
      return;
    }
    this.saving = true;
    this.confirmDelete = false;
    this.status = "Saving…";
    this.statusLevel = "dim";
    cx.notify();

    const payload = {
      id: this.draft.id,
      name: this.draft.name.trim(),
      folders: [...this.draft.folders],
      raw: this.draft.raw,
    };
    cx.spawn(async (cx) => {
      try {
        const { projects } = await saveLocalAgyProject(payload);
        this.projects = projects;
        const saved = findAgyProject(projects, payload.id);
        if (saved) this.selectProject(saved, cx);
        this.status = `Saved "${payload.name}"`;
        this.statusLevel = "dim";
      } catch (error) {
        this.status = error.message;
        this.statusLevel = "error";
      }
      this.saving = false;
      cx.notify();
    });
  }

  deleteSelected(cx) {
    if (this.saving || !this.draft || this.isNew) return;
    if (!this.confirmDelete) {
      this.confirmDelete = true;
      cx.notify();
      return;
    }
    const id = this.draft.id;
    const name = this.draft.name;
    this.saving = true;
    this.confirmDelete = false;
    this.status = `Deleting "${name}"…`;
    this.statusLevel = "dim";
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const { projects } = await deleteLocalAgyProject(id);
        this.projects = projects;
        if (projects.length > 0) this.selectProject(projects[0], cx);
        else this.startNewProject(cx);
        this.status = `Deleted "${name}"`;
        this.statusLevel = "dim";
      } catch (error) {
        this.status = error.message;
        this.statusLevel = "error";
      }
      this.saving = false;
      cx.notify();
    });
  }

  suggestionCandidates() {
    const recent = liveRecent() ?? this.recent;
    const fromRecent = suggestFolders(recent, this.folderText, 6, null);
    const typed = this.folderText.trim().toLowerCase();
    const fromProjects = [];
    for (const proj of this.projects) {
      for (const f of proj.folders) {
        if (f.toLowerCase().includes(typed) && f.toLowerCase() !== typed) fromProjects.push(f);
      }
    }
    const existing = new Set((this.draft?.folders ?? []).map((f) => f.toLowerCase()));
    return dedupeFolders([...fromRecent, ...fromProjects])
      .filter((f) => !existing.has(f.toLowerCase()))
      .slice(0, 6);
  }

  listPane(t) {
    return v_flex()
      .size_full()
      .min_w(0)
      .min_h(0)
      .p(12)
      .gap(8)
      .bg(t.surface)
      .border_r(1)
      .border_color(t.border)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_size(12).font_medium().text_color(t.muted).child("Projects"))
          .child(
            div()
              .id("proj-new-btn")
              .px(8)
              .h(24)
              .flex()
              .items_center()
              .rounded(6)
              .border_1()
              .border_color(t.input)
              .bg(t.raised)
              .text_size(12)
              .text_color(t.foreground)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => {
                if (!this.saving) {
                  this.startNewProject(cx);
                  cx.notify();
                }
              })
              .child("+ New"),
          ),
      )
      .child(
        v_flex()
          .id("proj-list")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .track_scroll(this.listScroll)
          .gap(2)
          .when(this.isNew && this.draft, (el) =>
            el.child(
              h_flex()
                .id("proj-row-draft")
                .px(8)
                .py(6)
                .gap(6)
                .items_center()
                .rounded(6)
                .bg(t.selected)
                .child(div().flex_1().truncate().font_medium().text_color(t.foreground).child(this.draft.name.trim() || "New project"))
                .child(div().text_size(11).text_color(t.accent).child("new")),
            ),
          )
          .children(
            this.projects.map((proj, i) => {
              const selected = !this.isNew && this.selectedId === proj.id;
              return h_flex()
                .id(`proj-row-${i}`)
                .px(8)
                .py(6)
                .gap(6)
                .items_center()
                .rounded(6)
                .cursor_pointer()
                .when(selected, (el) => el.bg(t.selected))
                .hover((s) => s.bg(selected ? t.selected : t.hover))
                .on_click((_e, cx) => {
                  if (!this.saving) {
                    this.selectProject(proj, cx);
                    cx.notify();
                  }
                })
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .when(selected, (el) => el.font_medium())
                    .text_color(t.foreground)
                    .child(proj.name),
                )
                .child(div().flex_none().text_size(11).text_color(t.dim).child(String(proj.folders.length)));
            }),
          )
          .when(!this.loading && this.projects.length === 0 && !this.isNew, (el) =>
            el.child(div().p(8).text_size(12).text_color(t.dim).child("No projects yet")),
          ),
      );
  }

  editorPane(t) {
    const draft = this.draft;
    const suggestions = this.showSuggest && draft ? this.suggestionCandidates() : [];
    const btn = (id, text, primary, enabled, action, danger = false) =>
      h_flex()
        .id(id)
        .h(30)
        .px(12)
        .gap(6)
        .items_center()
        .rounded(7)
        .border_1()
        .border_color(danger ? t.ansi1 + "60" : primary ? t.solid : t.input)
        .bg(danger ? t.ansi1 + "18" : primary ? t.solid : t.raised)
        .text_color(danger ? t.ansi1 : primary ? t.solid_foreground : t.foreground)
        .font_medium()
        .when(!enabled, (el) => el.opacity(0.45))
        .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => action(cx)))
        .child(text);

    const smallBtn = (id, label, enabled, tip, action, danger = false) =>
      h_flex()
        .id(id)
        .w(24)
        .h(24)
        .items_center()
        .justify_center()
        .rounded(5)
        .text_size(12)
        .tooltip(tip)
        .text_color(danger ? t.ansi1 : enabled ? t.muted : t.dim)
        .when(!enabled, (el) => el.opacity(0.35))
        .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(danger ? t.ansi1 : t.foreground)).on_click((_e, cx) => action(cx)))
        .child(label);

    const folderInputBox = Input.new(this.folderInput)
      .w_full()
      .h(32)
      .px(10)
      .items_center()
      .rounded(8)
      .border_1()
      .border_color(this.folderFocused ? t.accent : t.input)
      .bg(t.background)
      .text_size(12.5)
      .text_color(t.foreground);

    const folderSuggestPopup = Popup.new("proj-folder-suggest-popup", folderInputBox)
      .flex_1()
      .min_w(0)
      .when(suggestions.length > 0, (el) =>
        el.content(
          v_flex()
            .id("proj-folder-suggest")
            .w(360)
            .mt(4)
            .p(4)
            .rounded(8)
            .border_1()
            .border_color(t.border)
            .bg(t.popover)
            .shadow_md()
            .on_mouse_down_out((_e, cx) => {
              this.showSuggest = false;
              cx.notify();
            })
            .on_scroll_wheel((_e, cx) => cx.stop_propagation())
            .children(
              suggestions.map((folder, i) =>
                h_flex()
                  .id(`proj-suggest-${i}`)
                  .px(8)
                  .py(5)
                  .gap(8)
                  .items_center()
                  .rounded(6)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_mouse_down("left", (_e, cx) => {
                    cx.stop_propagation();
                    this.addFolderPath(folder, cx);
                  })
                  .child(svg("mods/apsam/folder.svg").size(13).flex_none().text_color(t.muted))
                  .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(folder)),
              ),
            ),
        ),
      );

    return v_flex()
      .size_full()
      .min_w(0)
      .min_h(0)
      .bg(t.popover)
      .child(
        h_flex()
          .flex_none()
          .px(18)
          .pt(14)
          .pb(10)
          .items_center()
          .justify_between()
          .child(div().text_size(15).font_semibold().child("agy Projects"))
          .child(
            div()
              .id("proj-esc")
              .px(6)
              .py(2)
              .rounded(5)
              .text_size(11)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => {
                if (!this.saving) closeOverlay(props()?.overlay);
              })
              .child("Esc"),
          ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .px(18)
          .pb(12)
          .gap(12)
          .when(this.loading, (el) =>
            el.child(
              h_flex()
                .gap(8)
                .items_center()
                .text_color(t.dim)
                .child(svg(chromeIcon("spinner")).size(12).text_color(t.muted).spin(900))
                .child("Loading projects…"),
            ),
          )
          .when(!this.loading && Boolean(draft), (el) =>
            el
              .child(
                v_flex()
                  .gap(5)
                  .child(div().text_size(12).font_medium().text_color(t.muted).child("Project name"))
                  .child(
                    Input.new(this.nameInput)
                      .w_full()
                      .h(32)
                      .px(10)
                      .items_center()
                      .rounded(8)
                      .border_1()
                      .border_color(this.nameFocused ? t.accent : t.input)
                      .bg(t.background)
                      .text_size(12.5)
                      .text_color(t.foreground),
                  ),
              )
              .child(
                v_flex()
                  .flex_1()
                  .min_h(0)
                  .gap(6)
                  .child(
                    h_flex()
                      .items_center()
                      .justify_between()
                      .child(div().text_size(12).font_medium().text_color(t.muted).child("Folders"))
                      .child(div().text_size(11).text_color(t.dim).child("First folder is the default launch CWD")),
                  )
                  .child(
                    v_flex()
                      .id("proj-folders-list")
                      .flex_1()
                      .min_h(0)
                      .overflow_y_scrollbar()
                      .track_scroll(this.foldersScroll)
                      .rounded(9)
                      .border_1()
                      .border_color(t.border)
                      .bg(t.background)
                      .p(6)
                      .gap(4)
                      .when(draft.folders.length === 0, (box) =>
                        box.child(div().p(8).text_size(12).text_color(t.dim).child("No folders added yet. Add 1 or more folders below.")),
                      )
                      .children(
                        draft.folders.map((folder, i) =>
                          h_flex()
                            .id(`proj-folder-${i}`)
                            .px(8)
                            .py(5)
                            .gap(6)
                            .items_center()
                            .rounded(6)
                            .bg(t.surface)
                            .border_1()
                            .border_color(t.border)
                            .child(svg("mods/apsam/folder.svg").size(13).flex_none().text_color(i === 0 ? t.accent : t.muted))
                            .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).tooltip(folder).child(folder))
                            .when(i === 0, (row) =>
                              row.child(
                                div()
                                  .px(6)
                                  .py(1)
                                  .rounded(4)
                                  .bg(t.selected)
                                  .text_size(10.5)
                                  .text_color(t.accent)
                                  .child("Primary"),
                              ),
                            )
                            .child(smallBtn(`proj-up-${i}`, "↑", i > 0 && !this.saving, "Move up", (cx) => this.reorderFolder(i, -1, cx)))
                            .child(smallBtn(`proj-dn-${i}`, "↓", i < draft.folders.length - 1 && !this.saving, "Move down", (cx) => this.reorderFolder(i, 1, cx)))
                            .child(smallBtn(`proj-rm-${i}`, "×", !this.saving, "Remove folder", (cx) => this.removeFolder(i, cx), true)),
                        ),
                      ),
                  ),
              )
              .child(
                v_flex()
                  .gap(5)
                  .child(div().text_size(12).font_medium().text_color(t.muted).child("Add folder"))
                  .child(
                    h_flex()
                      .gap(6)
                      .items_center()
                      .child(folderSuggestPopup)
                      .child(btn("proj-browse", "Browse…", false, !this.saving, (cx) => this.browseFolder(cx)))
                      .child(btn("proj-add-folder", "Add", false, !this.saving && this.folderText.trim() !== "", (cx) => this.addFolderFromInput(cx))),
                  ),
              ),
          )
          .when(this.status !== "", (el) =>
            div()
              .px(10)
              .py(6)
              .rounded(7)
              .text_size(11.5)
              .when(this.statusLevel === "error", (b) => b.bg(t.ansi1 + "18").border_1().border_color(t.ansi1 + "50").text_color(t.ansi1))
              .when(this.statusLevel !== "error", (b) => b.text_color(t.dim))
              .child(this.status),
          ),
      )
      .child(
        h_flex()
          .flex_none()
          .px(18)
          .py(12)
          .gap(8)
          .items_center()
          .justify_between()
          .border_t(1)
          .border_color(t.border)
          .bg(t.surface)
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .when(Boolean(draft) && !this.isNew, (el) =>
                el.child(
                  btn(
                    "proj-delete",
                    this.confirmDelete ? "Confirm delete" : "Delete",
                    false,
                    !this.saving,
                    (cx) => this.deleteSelected(cx),
                    true,
                  ),
                ),
              ),
          )
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(btn("proj-close", "Close", false, !this.saving, () => closeOverlay(props()?.overlay)))
              .child(btn("proj-save", this.saving ? "Saving…" : "Save", true, !this.saving && Boolean(draft), (cx) => this.saveDraft(cx))),
          ),
      );
  }

  render() {
    const t = theme();
    return div()
      .id("apsam-agy-projects")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (this.showSuggest) {
          this.showSuggest = false;
          cx.notify();
          return;
        }
        if (this.confirmDelete) {
          this.confirmDelete = false;
          cx.notify();
          return;
        }
        if (!this.saving) closeOverlay(props()?.overlay);
      })
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_size(12.5)
      .text_color(t.foreground)
      .child(
        h_resizable("apsam-projects-split")
          .size_full()
          .child(resizable_panel().size(240).size_range(190, 340).child(this.listPane(t)))
          .child(resizable_panel().child(this.editorPane(t))),
      );
  }
}
