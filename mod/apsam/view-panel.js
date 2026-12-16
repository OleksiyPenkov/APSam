import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, openOverlay, machines } from "herdr";
import { folderName, DEFAULT_PRESET } from "./lib/paths.js";
import { removeRecent, recentEntryKey } from "./lib/recent.js";
import { pillText } from "./lib/launch.js";
import { agyConfigSummaryLabel, defaultAgyConfig } from "./lib/agyModels.js";
import { machineKey, normalizeMachine, readMachineLast } from "./lib/remote.js";
import {
  readRecentFile,
  writeRecentFile,
  liveRecent,
  readCachedAgyModels,
  openInTotalCommander,
  launch,
  readLast,
  readLocalAgyProjects,
  readProjectPrefs,
  deleteLocalAgyProject,
  liveAgyProjectsSync,
} from "./adapter.js";
import { openDownloadDialog } from "./view-download.js";
import { openAgyProjectsEditor } from "./view-agy-projects.js";

const DIALOG = { mod: "apsam", kind: "dialog", modal: true, width: 920, height: 560 };

export function openLaunchDialog(prefill) {
  openOverlay({ ...DIALOG, props: prefill ? { view: "launch", prefill } : { view: "launch" } });
}

export class PanelView {
  init(cx) {
    this.tab = "recent";
    this.recent = [];
    this.projects = [];
    this.projectPrefs = {};
    this.seenProjectsSyncSeq = 0;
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
    cx.spawn(async (cx) => {
      try {
        const [projects, prefs] = await Promise.all([readLocalAgyProjects(), readProjectPrefs()]);
        this.projects = projects;
        this.projectPrefs = prefs;
        if (projects.length > 0) this.ensureModelsForEntries([{ machine: null }], cx);
      } catch {}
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

  projectLaunchChoice(project) {
    const pref = this.projectPrefs[project.id];
    const localLast = readMachineLast(readLast(), null) ?? {};
    const preset = pref?.preset ?? localLast.agyPreset ?? DEFAULT_PRESET;
    const agyConfig = pref?.agyConfig ?? localLast.agyConfig ?? defaultAgyConfig();
    return {
      machine: null,
      folder: project.folders[0] ?? "",
      agent: "agy",
      preset,
      agyConfig,
      projectId: project.id,
      projectName: project.name,
    };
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

  actionButton(id, text, t, onClick) {
    return div()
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
  }

  menuButton(id, text, color, t, onClick) {
    return h_flex()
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
  }

  row(entry, i, t) {
    const models = this.modelsByMachine.get(machineKey(entry.machine)) ?? [];
    const label = entry.agent === "agy" ? agyConfigSummaryLabel(models, entry.agyConfig) : "";
    const machine = normalizeMachine(entry.machine);
    const subtitle = [machine, entry.projectName, pillText(entry, label)].filter(Boolean).join(" · ");
    const entryKey = `r:${recentEntryKey(entry)}`;
    const open = this.menuKey === entryKey;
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
              .child(div().flex_1().truncate().text_color(t.foreground).child(entry.projectName || folderName(entry.folder)))
              .child(this.actionButton(`recent-go-${i}`, "▶", t, (cx) => this.quickLaunch(entry, cx))),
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
              el.child(this.menuButton(`recent-tc-${i}`, "Open in Total Commander", t.foreground, t, (cx) => this.run(cx, () => openInTotalCommander(entry.folder)))),
            )
            .child(this.menuButton(`recent-rm-${i}`, "Remove", t.ansi1, t, (cx) => this.run(cx, () => this.removeEntry(entry)))),
        ),
      );
  }

  projectRow(project, i, t) {
    const choice = this.projectLaunchChoice(project);
    const models = this.modelsByMachine.get(machineKey(null)) ?? [];
    const modelLabel = agyConfigSummaryLabel(models, choice.agyConfig);
    const folderCount = `${project.folders.length} ${project.folders.length === 1 ? "folder" : "folders"}`;
    const subtitle = [folderCount, choice.preset, modelLabel].filter(Boolean).join(" · ");
    const rowKey = `p:${project.id}`;
    const open = this.menuKey === rowKey;
    const primaryFolder = project.folders[0] ?? "";
    return v_flex()
      .child(
        v_flex()
          .id(`project-${i}`)
          .px(8)
          .py(3)
          .rounded(6)
          .cursor_pointer()
          .when(open, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => openLaunchDialog(choice))
          .on_mouse_down("right", (_e, cx) => {
            this.menuKey = open ? null : rowKey;
            cx.notify();
          })
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(div().flex_1().truncate().text_color(t.foreground).child(project.name))
              .child(this.actionButton(`project-go-${i}`, "▶", t, (cx) => this.quickLaunch(choice, cx))),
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
            .child(
              this.menuButton(`project-edit-${i}`, "Edit project", t.foreground, t, () => {
                this.menuKey = null;
                openAgyProjectsEditor({ initialProjectId: project.id });
              }),
            )
            .when(primaryFolder !== "", (box) =>
              box.child(
                this.menuButton(`project-tc-${i}`, "Open in Total Commander", t.foreground, t, (cx) =>
                  this.run(cx, () => openInTotalCommander(primaryFolder)),
                ),
              ),
            )
            .child(
              this.menuButton(`project-del-${i}`, "Delete", t.ansi1, t, (cx) =>
                this.run(cx, async () => {
                  const res = await deleteLocalAgyProject(project.id);
                  this.projects = res.projects;
                  this.projectPrefs = res.prefs;
                }),
              ),
            ),
        ),
      );
  }

  tabButton(id, label, t) {
    const active = this.tab === id;
    return div()
      .id(`apsam-tab-${id}`)
      .px(7)
      .h(20)
      .flex()
      .items_center()
      .rounded(5)
      .text_size(11.5)
      .cursor_pointer()
      .when(active, (el) => el.bg(t.raised).text_color(t.foreground).font_medium())
      .when(!active, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
      .on_click((_e, cx) => {
        if (this.tab === id) return;
        this.tab = id;
        this.menuKey = null;
        this.error = "";
        cx.notify();
      })
      .child(label);
  }

  render(cx) {
    const sync = liveAgyProjectsSync();
    if (sync && sync.seq !== this.seenProjectsSyncSeq) {
      this.seenProjectsSyncSeq = sync.seq;
      if (Array.isArray(sync.projects)) this.projects = sync.projects;
      if (sync.prefs && typeof sync.prefs === "object") this.projectPrefs = sync.prefs;
    }
    const t = theme();
    const rows = this.list();
    if (cx) this.ensureModelsForEntries(rows, cx);
    const onProjects = this.tab === "projects";
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .px(6)
      .pt(6)
      .pb(4)
      .gap(2)
      .text_size(12)
      .child(
        h_flex()
          .px(4)
          .gap(4)
          .items_center()
          .child(
            h_flex()
              .flex_1()
              .gap(2)
              .items_center()
              .child(this.tabButton("recent", "Recent", t))
              .child(this.tabButton("projects", "Projects", t)),
          )
          .when(!onProjects && machines().some((m) => Boolean(m.name)), (el) =>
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
              .id(onProjects ? "apsam-new-project" : "apsam-new")
              .px(8)
              .h(22)
              .flex()
              .items_center()
              .rounded(6)
              .cursor_pointer()
              .bg(t.raised)
              .text_color(t.foreground)
              .hover((s) => s.bg(t.hover))
              .on_click(() => {
                if (onProjects) openAgyProjectsEditor({ createNew: true });
                else openLaunchDialog(null);
              })
              .child(onProjects ? "+ New project" : this.busy ? "Starting…" : "+ New agent"),
          ),
      )
      .when(this.error !== "", (el) => el.child(div().px(6).text_size(11).text_color(t.ansi3).child(this.error)))
      .when(!onProjects, (el) =>
        el.child(
          v_flex()
            .id("apsam-recent")
            .flex_1()
            .min_h(0)
            .overflow_y_scrollbar()
            .when(rows.length === 0, (box) => box.child(div().px(8).text_color(t.dim).child("No recent folders")))
            .children(rows.map((entry, i) => this.row(entry, i, t))),
        ),
      )
      .when(onProjects, (el) =>
        el.child(
          v_flex()
            .id("apsam-projects")
            .flex_1()
            .min_h(0)
            .overflow_y_scrollbar()
            .when(this.projects.length === 0, (box) =>
              box.child(div().px(8).py(4).text_color(t.dim).child("No agy projects yet")),
            )
            .children(this.projects.map((proj, i) => this.projectRow(proj, i, t))),
        ),
      );
  }
}
