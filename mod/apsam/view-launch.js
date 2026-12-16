import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle, Popup, h_resizable, resizable_panel } from "gpui-base";
import { theme, props, closeOverlay, spaces, focused, machines, panes } from "herdr";
import { normalizeFolder, folderName } from "./lib/paths.js";
import {
  listedPreset,
  activeSpace,
  focusedSpaceForMachine,
  resolveLaunchTarget,
  paneLabel,
  isHomeFolderInput,
  resolveLaunchFolder,
} from "./lib/launch.js";
import { normalizeMachine, machineKey, machineLabel, listMachineOptions, readMachineLast, writeMachineLast } from "./lib/remote.js";
import { suggestFolders } from "./lib/recent.js";
import {
  folderKey,
  createBrowserHistory,
  findRootForPath,
  expandPathInTree,
  collapseNode,
  buildTreeRows,
} from "./lib/folderBrowser.js";
import {
  defaultAgyConfig,
  normalizeAgyConfig,
  buildAgyModelFamilies,
  findAgyModelFamilyAndVariant,
  pickEffortVariantIndex,
  agyConfigSummaryLabel,
} from "./lib/agyModels.js";
import { applyAgyPresetRenamesToName, agyPresetConfigForName } from "./lib/agyPresets.js";
import { findAgyProject } from "./lib/agyProjects.js";
import {
  readOmpPresets,
  readAgyPresets,
  liveAgyPresetsSync,
  readAgyGlobalSummary,
  readCachedAgyModels,
  fetchAgyModels,
  readLast,
  writeLast,
  launch,
  liveRecent,
  readRecentFile,
  initFolderBrowser,
  listSubfolders,
  localHomeFolder,
  resolveMachineEnv,
  readLocalAgyProjects,
  readProjectPrefs,
  liveAgyProjectsSync,
} from "./adapter.js";
import { openAgyPresetEditor } from "./view-agy-presets.js";
import { openAgyProjectsEditor } from "./view-agy-projects.js";

const TARGETS = [
  ["space", "New space", "plus"],
  ["tab", "New tab", "layers"],
  ["right", "Split right", "panel-right"],
  ["down", "Split down", "panel-bottom"],
];
const MODES = [
  ["default", "Default"],
  ["single", "Single"],
  ["orchestrator", "Orchestrator"],
];
const EFFORT_SHORT = { medium: "Med", minimal: "Min", extra: "XHigh" };

const effortLabel = (variant) => EFFORT_SHORT[String(variant.effort ?? "").toLowerCase()] ?? (variant.effort || variant.name);
const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;

function focusedFolderForMachine(machine) {
  const space = focusedSpaceForMachine(spaces(), focused(), machine);
  if (!space) return "";
  const f = focused();
  const p = f?.pane ? panes().find((x) => x.pane === f.pane) : null;
  return normalizeFolder(p?.cwd) ?? normalizeFolder(space.folder) ?? "";
}

function initialChoice() {
  const prefill = props()?.prefill;
  const storedLast = readLast();
  const currentSpace = activeSpace(spaces(), focused());
  const machine = prefill ? normalizeMachine(prefill.machine) : normalizeMachine(currentSpace?.machine);
  const last = readMachineLast(storedLast, machine) ?? {};
  if (prefill) {
    return {
      machine,
      folder: prefill.folder,
      agent: prefill.agent,
      ompPreset: prefill.agent === "omp" ? prefill.preset : last.ompPreset ?? "default",
      agyPreset: prefill.agent === "agy" ? prefill.preset : last.agyPreset ?? "default",
      agyConfig: prefill.agent === "agy" ? prefill.agyConfig : last.agyConfig ?? defaultAgyConfig(),
      agyProjectId: prefill.agent === "agy" && !machine ? String(prefill.projectId ?? "") : "",
      target: "space",
    };
  }
  const folder = last.folder || focusedFolderForMachine(machine) || "";
  return {
    machine,
    folder,
    agent: last.agent ?? "omp",
    ompPreset: last.ompPreset ?? "default",
    agyPreset: last.agyPreset ?? "default",
    agyConfig: last.agyConfig ?? defaultAgyConfig(),
    agyProjectId: !machine ? String(last.agyProjectId ?? "") : "",
    target: resolveLaunchTarget(last.target, focusedSpaceForMachine(spaces(), focused(), machine)),
  };
}

export class LaunchView {
  init(cx) {
    const start = initialChoice();
    this.machine = start.machine;
    this.machineSeq = 0;
    this.agent = start.agent;
    this.ompPreset = start.ompPreset;
    this.agyPreset = start.agyPreset;
    this.agyProjectId = start.agyProjectId;
    this.agyProjects = [];
    this.projectPrefs = {};
    this.seenAgyProjectsSyncSeq = liveAgyProjectsSync()?.seq ?? 0;
    this.target = start.target;
    this.mode = normalizeAgyConfig(start.agyConfig).mode;
    this.startConfig = normalizeAgyConfig(start.agyConfig);
    this.folderText = start.folder;
    this.picked = start.folder;
    this.showSuggest = false;
    this.inputFocused = false;
    this.openMenu = null;
    this.closedMenu = null;
    this.recent = [];
    this.folderInput = InputState.new({ value: start.folder, placeholder: "~ (home folder)" });
    this.folderInput.on("focus", (_e, cx) => {
      this.inputFocused = true;
      cx.notify();
    });
    this.folderInput.on("blur", (_e, cx) => {
      this.inputFocused = false;
      cx.notify();
    });
    this.folderInput.on("change", (_e, cx) => {
      this.folderText = this.folderInput.value();
      this.showSuggest = this.folderText !== this.picked;
      cx.notify();
    });
    this.folderInput.on("submit", (_e, cx) => this.navigate(this.folderInput.value(), "new", cx));
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.ompPresets = { presets: ["default"], problem: "" };
    this.agyPresets = { presets: ["default"], configs: {}, problem: "" };
    this.machineHome = this.machine ? "" : localHomeFolder();
    this.seenAgyPresetsSyncSeq = liveAgyPresetsSync()?.seq ?? 0;
    this.globalSummary = "";
    this.models = [];
    this.families = [];
    this.pick = { single: [-1, -1], planner: [-1, -1], executor: [-1, -1] };
    this.modelsLoading = false;
    this.modelsLoaded = false;
    this.modelError = "";
    this.busy = false;
    this.error = "";
    this.browser = createBrowserHistory();
    this.roots = [];
    this.expanded = new Set();
    this.childrenByKey = new Map();
    this.pendingNodes = new Set();
    this.nodeErrors = new Map();
    this.browserLoading = true;
    this.browserStatus = "";
    this.treeScroll = ScrollHandle.new();
    this.fallbackPath = "";
    cx.spawn(async (cx) => {
      this.recent = await readRecentFile();
      cx.notify();
    });
    this.loadMachineData(cx, start.folder);
  }

  loadMachineData(cx, initialFolder) {
    const seq = ++this.machineSeq;
    const machine = this.machine;
    cx.spawn(async (cx) => {
      try {
        const [ompPresets, agyPresets, globalSummary, env] = await Promise.all([
          readOmpPresets(machine),
          readAgyPresets(machine),
          readAgyGlobalSummary(machine),
          resolveMachineEnv(machine),
        ]);
        if (this.machineSeq !== seq) return;
        this.machineHome = env.home;
        this.ompPresets = ompPresets;
        this.agyPresets = agyPresets;
        this.ompPreset = listedPreset(this.ompPresets.presets, this.ompPreset);
        this.agyPreset = listedPreset(this.agyPresets.presets, this.agyPreset);
        this.globalSummary = globalSummary;
      } catch (error) {
        if (this.machineSeq !== seq) return;
        this.error = error.message;
      }
      cx.notify();
    });
    if (!machine) {
      cx.spawn(async (cx) => {
        try {
          const [projects, prefs] = await Promise.all([readLocalAgyProjects(), readProjectPrefs()]);
          if (this.machineSeq !== seq) return;
          this.agyProjects = projects;
          this.projectPrefs = prefs;
          if (this.agyProjectId && !findAgyProject(projects, this.agyProjectId)) {
            this.agyProjectId = "";
          }
        } catch {}
        cx.notify();
      });
    } else {
      this.agyProjects = [];
      this.projectPrefs = {};
      this.agyProjectId = "";
    }
    this.initBrowser(cx, initialFolder, seq, machine);
    if (this.agent === "agy") this.loadModels(cx, seq, machine);
  }

  selectMachine(nextMachine, cx) {
    if (machineKey(nextMachine) === machineKey(this.machine)) return;
    this.machine = normalizeMachine(nextMachine);
    this.openMenu = null;
    this.closedMenu = null;
    this.showSuggest = false;
    this.error = "";
    const last = readMachineLast(readLast(), this.machine) ?? {};
    this.agent = last.agent ?? this.agent;
    this.ompPreset = last.ompPreset ?? "default";
    this.agyPreset = last.agyPreset ?? "default";
    this.agyProjectId = this.machine ? "" : String(last.agyProjectId ?? "");
    this.startConfig = normalizeAgyConfig(last.agyConfig);
    this.mode = this.startConfig.mode;
    this.target = resolveLaunchTarget(last.target, focusedSpaceForMachine(spaces(), focused(), this.machine));
    const nextFolder = last.folder || focusedFolderForMachine(this.machine) || "";
    this.browser = createBrowserHistory();
    this.roots = [];
    this.expanded = new Set();
    this.childrenByKey = new Map();
    this.pendingNodes = new Set();
    this.nodeErrors = new Map();
    this.fallbackPath = "";
    this.browserStatus = "";
    this.setFolder(nextFolder);
    this.ompPresets = { presets: ["default"], problem: "" };
    this.agyPresets = { presets: ["default"], configs: {}, problem: "" };
    this.machineHome = this.machine ? "" : localHomeFolder();
    this.seenAgyPresetsSyncSeq = liveAgyPresetsSync()?.seq ?? 0;
    this.globalSummary = "";
    this.models = [];
    this.families = [];
    this.pick = { single: [-1, -1], planner: [-1, -1], executor: [-1, -1] };
    this.modelsLoading = false;
    this.modelsLoaded = false;
    this.modelError = "";
    this.loadMachineData(cx, nextFolder);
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

  initBrowser(cx, initialFolder, seq = this.machineSeq, machine = this.machine) {
    this.browserLoading = true;
    this.browserStatus = "";
    cx.spawn(async (cx) => {
      try {
        const init = await initFolderBrowser(initialFolder, machine);
        if (this.machineSeq !== seq) return;
        this.roots = init.roots;
        for (const [k, v] of init.listings) this.childrenByKey.set(k, v);
        this.browserLoading = false;
        const norm = normalizeFolder(initialFolder);
        if (norm) {
          if (init.targetExists) {
            const token = this.browser.beginRequest(norm, "new");
            this.browser.completeRequest(token, true);
            this.expanded = expandPathInTree(this.roots, this.expanded, norm);
            this.fallbackPath = findRootForPath(this.roots, norm) ? "" : norm;
            this.setFolder(norm);
            this.scrollToSelected();
            cx.notify();
            return;
          }
          this.browserStatus = `Folder not found: ${norm}`;
        } else {
          this.folderText = "";
          this.picked = "";
        }
      } catch (error) {
        if (this.machineSeq !== seq) return;
        this.browserLoading = false;
        this.browserStatus = error.message;
      }
      cx.notify();
    });
  }

  treeModel() {
    return buildTreeRows({
      roots: this.roots,
      expanded: this.expanded,
      childrenByKey: this.childrenByKey,
      pendingNodes: this.pendingNodes,
      nodeErrors: this.nodeErrors,
      selectedPath: this.browser.current(),
      fallbackPath: this.fallbackPath,
    });
  }

  scrollToSelected() {
    const { selectedIndex } = this.treeModel();
    if (selectedIndex >= 0) this.treeScroll.scroll_to_item(selectedIndex);
  }

  navigate(rawPath, kind, cx) {
    const raw = String(rawPath ?? "").trim();
    if (raw === "") {
      this.folderText = "";
      this.picked = "";
      this.browserStatus = "";
      this.showSuggest = false;
      cx.notify();
      return;
    }
    const targetRaw = raw === "~" && this.machineHome ? this.machineHome : raw;
    const path = normalizeFolder(targetRaw);
    if (!path) {
      this.browserStatus = "Not a valid absolute folder path";
      cx.notify();
      return;
    }
    const seq = this.machineSeq;
    const machine = this.machine;
    const token = this.browser.beginRequest(path, kind);
    this.browserLoading = true;
    this.browserStatus = "";
    this.showSuggest = false;
    this.picked = path;
    this.folderText = path;
    this.folderInput.set_value(path);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const listing = await listSubfolders(path, machine);
        const match = findRootForPath(this.roots, path);
        const missing = match ? match.relativeAncestors.filter((anc) => !this.childrenByKey.has(folderKey(anc))) : [];
        const ancResults = await Promise.all(
          missing.map((anc) =>
            listSubfolders(anc, machine)
              .then((res) => [folderKey(anc), res])
              .catch(() => null),
          ),
        );
        if (this.machineSeq !== seq || !this.browser.completeRequest(token, true)) return;
        this.childrenByKey.set(folderKey(path), listing);
        for (const item of ancResults) {
          if (item) this.childrenByKey.set(item[0], item[1]);
        }
        this.expanded = expandPathInTree(this.roots, this.expanded, path);
        this.fallbackPath = match ? "" : path;
        this.browserLoading = false;
        this.browserStatus = "";
        this.setFolder(this.browser.current());
        this.scrollToSelected();
        cx.notify();
      } catch (error) {
        if (this.machineSeq !== seq || !this.browser.completeRequest(token, false)) return;
        this.browserLoading = false;
        this.browserStatus = error.message;
        if (kind === "back" || kind === "forward" || kind === "refresh") {
          const cur = this.browser.current();
          if (cur) this.setFolder(cur);
        }
        cx.notify();
      }
    });
  }

  toggleExpand(row, cx) {
    if (this.expanded.has(row.nodeId)) {
      this.expanded = collapseNode(this.expanded, row.rootIndex, row.path);
      cx.notify();
      return;
    }
    this.expanded.add(row.nodeId);
    this.nodeErrors.delete(row.nodeId);
    if (this.childrenByKey.has(row.key) || this.pendingNodes.has(row.nodeId)) {
      cx.notify();
      return;
    }
    const seq = this.machineSeq;
    const machine = this.machine;
    this.pendingNodes.add(row.nodeId);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const listing = await listSubfolders(row.path, machine);
        if (this.machineSeq !== seq) return;
        this.childrenByKey.set(row.key, listing);
      } catch (error) {
        if (this.machineSeq !== seq) return;
        this.nodeErrors.set(row.nodeId, error.message);
      } finally {
        if (this.machineSeq === seq) {
          this.pendingNodes.delete(row.nodeId);
          cx.notify();
        }
      }
    });
  }

  refreshBrowser(cx) {
    const target = this.browser.current() || normalizeFolder(this.folderText);
    if (!target || this.roots.length === 0) {
      this.childrenByKey.clear();
      this.nodeErrors.clear();
      this.initBrowser(cx, target || "");
      return;
    }
    this.childrenByKey.delete(folderKey(target));
    this.nodeErrors.clear();
    this.navigate(target, "refresh", cx);
  }

  loadModels(cx, seq = this.machineSeq, machine = this.machine) {
    if (this.modelsLoaded || this.modelsLoading) return;
    this.modelsLoading = true;
    cx.spawn(async (cx) => {
      let cached = null;
      try {
        cached = await readCachedAgyModels(machine);
      } catch {}
      if (this.machineSeq !== seq) return;
      if (cached) this.setModels(cached);
      cx.notify();
      const loaded = await fetchAgyModels(cached, machine);
      if (this.machineSeq !== seq) return;
      this.setModels(loaded.models);
      this.modelError = loaded.error;
      this.modelsLoading = false;
      this.modelsLoaded = true;
      cx.notify();
    });
  }

  setModels(models, explicitSeed = null) {
    const keep = this.currentConfig();
    const seed = explicitSeed ?? (keep.mode === "default" ? this.startConfig : keep);
    this.models = models;
    this.families = buildAgyModelFamilies(models, [seed.model, seed.planner, seed.executor].filter(Boolean));
    for (const [role, id] of [
      ["single", seed.model],
      ["planner", seed.planner],
      ["executor", seed.executor],
    ]) {
      const found = findAgyModelFamilyAndVariant(this.families, id);
      this.pick[role] = found.family >= 0 ? [found.family, found.variant] : this.families.length > 0 ? [0, pickEffortVariantIndex(this.families[0], "")] : [-1, -1];
    }
  }

  applyAgyConfig(config) {
    const normalized = normalizeAgyConfig(config);
    this.startConfig = normalized;
    this.mode = normalized.mode;
    this.openMenu = null;
    this.setModels(this.models, normalized);
  }

  selectAgyPreset(name) {
    this.agyPreset = name;
    this.applyAgyConfig(agyPresetConfigForName(this.agyPresets.configs, name));
  }

  selectedAgyProject() {
    if (this.agent !== "agy" || this.machine || !this.agyProjectId) return null;
    return findAgyProject(this.agyProjects, this.agyProjectId);
  }

  selectAgyProject(projectId, cx) {
    this.agyProjectId = String(projectId ?? "");
    this.openMenu = null;
    const proj = this.selectedAgyProject();
    if (proj) {
      const pref = this.projectPrefs[proj.id];
      if (pref) {
        this.agyPreset = listedPreset(this.agyPresets.presets, pref.preset);
        this.applyAgyConfig(pref.agyConfig);
      }
      if (proj.folders.length > 0) {
        this.navigate(proj.folders[0], "new", cx);
      }
    }
    cx.notify();
  }

  variantId(role) {
    const [f, v] = this.pick[role];
    return this.families[f]?.variants[v]?.id ?? "";
  }

  currentConfig() {
    if (this.mode === "single") return normalizeAgyConfig({ mode: "single", model: this.variantId("single"), planner: "", executor: "" });
    if (this.mode === "orchestrator") return normalizeAgyConfig({ mode: "orchestrator", model: "", planner: this.variantId("planner"), executor: this.variantId("executor") });
    return defaultAgyConfig();
  }

  choice() {
    const project = this.selectedAgyProject();
    const base = {
      machine: this.machine,
      folder: resolveLaunchFolder(this.folderText, this.browser.current(), this.machineHome),
      agent: this.agent,
      preset: this.agent === "agy" ? this.agyPreset : this.ompPreset,
      agyConfig: this.agent === "agy" ? this.currentConfig() : defaultAgyConfig(),
    };
    if (project) {
      base.projectId = project.id;
      base.projectName = project.name;
    }
    return base;
  }

  selectedMachineUnavailable() {
    return (
      listMachineOptions(machines(), this.machine).find((m) => machineKey(m.name) === machineKey(this.machine))
        ?.available === false
    );
  }

  folderError() {
    if (isHomeFolderInput(this.folderText)) return "";
    return normalizeFolder(this.folderText) === null ? "Not a valid absolute folder path" : "";
  }

  folderPendingNav() {
    if (isHomeFolderInput(this.folderText)) return false;
    return this.folderError() === "" && folderKey(this.folderText) !== folderKey(this.browser.current());
  }

  configError() {
    if (this.agent !== "agy" || this.mode === "default") return "";
    if (this.currentConfig().mode === "default") return this.modelsLoading ? "Loading agy models…" : "Select the models";
    return "";
  }

  canLaunch() {
    const folderReady = isHomeFolderInput(this.folderText)
      ? this.machineHome !== "" || !this.machine
      : this.browser.current() !== "";
    return (
      !this.busy &&
      !this.browserLoading &&
      !this.selectedMachineUnavailable() &&
      this.folderError() === "" &&
      !this.folderPendingNav() &&
      folderReady &&
      this.configError() === ""
    );
  }

  submit(cx) {
    if (!this.canLaunch()) return;
    const choice = this.choice();
    const target = resolveLaunchTarget(this.target, focusedSpaceForMachine(spaces(), focused(), this.machine));
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await launch(choice, target, this.models, cx);
        writeLast(
          writeMachineLast(readLast(), this.machine, {
            folder: isHomeFolderInput(this.folderText) ? "" : choice.folder,
            agent: this.agent,
            ompPreset: this.ompPreset,
            agyPreset: this.agyPreset,
            agyConfig: this.currentConfig(),
            agyProjectId: this.machine ? "" : this.agyProjectId,
            target: this.target,
          }),
        );
        closeOverlay(props()?.overlay);
      } catch (error) {
        this.error = error.message;
        this.busy = false;
        cx.notify();
      }
    });
  }

  setFolder(folder) {
    this.picked = folder;
    this.folderText = folder;
    this.showSuggest = false;
    this.folderInput.set_value(folder);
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

  modelRow(role, title, t) {
    const [f, v] = this.pick[role];
    const family = this.families[f];
    const pickFamily = (index) => {
      const effort = this.families[f]?.variants[v]?.effort ?? "";
      this.pick[role] = [index, pickEffortVariantIndex(this.families[index], effort)];
    };
    const familyItems = this.families.map((fam, i) => [i, fam.name]);
    const familyTrigger = this.dropdown(
      `fam-${role}`,
      family?.name ?? "Select model",
      familyItems,
      f,
      (i) => pickFamily(i),
      t,
      240,
    ).flex_1().min_w(0);

    return h_flex()
      .w_full()
      .gap(8)
      .items_center()
      .child(div().w(62).flex_none().text_size(12).text_color(t.dim).child(title))
      .child(familyTrigger)
      .when(Boolean(family), (el) =>
        el.child(
          h_flex()
            .flex_none()
            .p(2)
            .gap(2)
            .rounded(7)
            .border_1()
            .border_color(t.border)
            .bg(t.background)
            .children(
              family.variants.map((variant, i) => {
                const on = i === v;
                return div()
                  .id(`${role}-eff-${i}`)
                  .h(24)
                  .px(8)
                  .flex()
                  .items_center()
                  .rounded(5)
                  .text_size(11.5)
                  .tooltip(variant.name)
                  .cursor_pointer()
                  .when(on, (el) => el.bg(t.raised).border_1().border_color(t.border).text_color(t.foreground).font_medium())
                  .when(!on, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
                  .on_click((_e, cx) => {
                    this.pick[role] = [f, i];
                    cx.notify();
                  })
                  .child(effortLabel(variant));
              }),
            ),
        ),
      );
  }

  configCard(presets, preset, t) {
    const presetItems = presets.presets.map((p) => [p, p]);
    const useSegmented =
      presets.presets.length <= 5 && presets.presets.reduce((n, p) => n + p.length, 0) <= 44;
    const presetControl = useSegmented
      ? this.segmented("preset", presetItems, preset, (p) => {
          if (this.agent === "agy") this.selectAgyPreset(p);
          else this.ompPreset = p;
        }, t)
      : this.dropdown(
          "preset",
          preset,
          presetItems,
          preset,
          (p) => {
            if (this.agent === "agy") this.selectAgyPreset(p);
            else this.ompPreset = p;
          },
          t,
          200,
        ).w(200);
    const presetRowControl =
      this.agent === "agy" && !this.machine
        ? h_flex()
            .gap(6)
            .items_center()
            .child(presetControl)
            .child(
              h_flex()
                .id("edit-agy-presets")
                .h(28)
                .px(9)
                .items_center()
                .rounded(7)
                .border_1()
                .border_color(t.input)
                .bg(t.raised)
                .text_size(12)
                .text_color(t.foreground)
                .cursor_pointer()
                .tooltip("Edit agy plugin presets")
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => {
                  this.closeMenu();
                  cx.notify();
                  openAgyPresetEditor(this.agyPreset);
                })
                .child("Edit…"),
            )
        : presetControl;

    const card = v_flex()
      .w_full()
      .rounded(10)
      .border_1()
      .border_color(t.border)
      .bg(t.surface);

    if (this.agent === "agy" && !this.machine) {
      const activeProject = this.selectedAgyProject();
      const projectItems = [
        ["", "None (folder only)"],
        ...this.agyProjects.map((p) => [p.id, `${p.name} (${p.folders.length})`]),
      ];
      const projectLabel = activeProject ? `${activeProject.name} (${activeProject.folders.length})` : "None (folder only)";
      card.child(
        v_flex()
          .px(14)
          .py(10)
          .gap(4)
          .border_b(1)
          .border_color(t.border)
          .child(
            h_flex()
              .w_full()
              .gap(12)
              .items_center()
              .justify_between()
              .child(div().flex_none().text_size(12.5).text_color(t.muted).child("Project"))
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .child(
                    this.dropdown(
                      "project",
                      projectLabel,
                      projectItems,
                      activeProject?.id ?? "",
                      (val, cx) => this.selectAgyProject(val, cx),
                      t,
                      220,
                    ).w(220),
                  )
                  .child(
                    h_flex()
                      .id("manage-agy-projects")
                      .h(28)
                      .px(9)
                      .items_center()
                      .rounded(7)
                      .border_1()
                      .border_color(t.input)
                      .bg(t.raised)
                      .text_size(12)
                      .text_color(t.foreground)
                      .cursor_pointer()
                      .tooltip("Create or edit agy projects")
                      .hover((s) => s.bg(t.hover))
                      .on_click((_e, cx) => {
                        this.closeMenu();
                        cx.notify();
                        openAgyProjectsEditor({ initialProjectId: this.agyProjectId });
                      })
                      .child("Manage…"),
                  ),
              ),
          )
          .when(Boolean(activeProject) && activeProject.folders.length > 0, (el) =>
            el.child(
              div()
                .text_size(11)
                .truncate()
                .text_color(t.dim)
                .tooltip(activeProject.folders.join("\n"))
                .child(activeProject.folders.join(" · ")),
            ),
          ),
      );
    }

    card.child(
      v_flex()
        .px(14)
        .py(10)
        .gap(6)
        .child(
          h_flex()
            .w_full()
            .gap(12)
            .items_center()
            .justify_between()
            .child(div().flex_none().text_size(12.5).text_color(t.muted).child(this.agent === "agy" ? "Plugin preset" : "Model preset"))
            .child(presetRowControl),
        )
        .when(presets.problem !== "", (el) => el.child(div().text_size(11.5).text_color(t.ansi3).child(presets.problem))),
    );

    if (this.agent !== "agy") return card;

    const details = v_flex().w_full().px(14).py(10).gap(8).border_t(1).border_color(t.border);
    if (this.mode === "default") {
      details.child(div().text_size(12).line_height("18px").text_color(t.muted).child(this.globalSummary || "Uses global settings.json defaults"));
    } else if (this.models.length === 0 && this.modelsLoading) {
      details.child(
        h_flex()
          .gap(8)
          .items_center()
          .text_size(12)
          .text_color(t.dim)
          .child(svg(chromeIcon("spinner")).size(12).text_color(t.muted).spin(900))
          .child("Loading agy models…"),
      );
    } else if (this.mode === "single") {
      details.child(this.modelRow("single", "Model", t));
    } else {
      details.child(this.modelRow("planner", "Planner", t)).child(this.modelRow("executor", "Executor", t));
    }
    if (this.modelError !== "") details.child(div().text_size(11.5).text_color(t.ansi3).child(this.modelError));

    return card
      .child(
        h_flex()
          .w_full()
          .px(14)
          .py(10)
          .gap(12)
          .items_center()
          .justify_between()
          .border_t(1)
          .border_color(t.border)
          .child(div().flex_none().text_size(12.5).text_color(t.muted).child("Model mode"))
          .child(
            this.segmented("mode", MODES, this.mode, (mode) => {
              this.mode = mode;
              this.openMenu = null;
            }, t),
          ),
      )
      .child(details);
  }

  treeRow(row, t) {
    if (row.kind === "info") {
      return div()
        .id(`tree-info-${row.nodeId}`)
        .h(24)
        .flex_none()
        .flex()
        .items_center()
        .pl(26 + row.depth * 16)
        .pr(8)
        .truncate()
        .text_size(11.5)
        .text_color(row.isError ? t.ansi3 : t.dim)
        .child(row.label);
    }
    return h_flex()
      .id(`tree-${row.nodeId}`)
      .h(26)
      .flex_none()
      .pl(6 + row.depth * 16)
      .pr(8)
      .gap(5)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .when(row.selected, (el) => el.bg(t.selected))
      .hover((s) => s.bg(row.selected ? t.selected : t.hover))
      .on_click((e, cx) => {
        if (folderKey(this.folderText) !== row.key || folderKey(this.browser.current()) !== row.key) {
          this.navigate(row.path, "new", cx);
        }
        if (e.click_count >= 2 && row.hasChildren) this.toggleExpand(row, cx);
      })
      .child(
        row.hasChildren
          ? h_flex()
              .id(`chev-${row.nodeId}`)
              .w(16)
              .h(22)
              .flex_none()
              .items_center()
              .justify_center()
              .rounded(4)
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.toggleExpand(row, cx);
              })
              .child(svg(`mods/apsam/chevron-${row.expanded ? "down" : "right"}.svg`).size(12).text_color(t.dim))
          : div().w(16).flex_none(),
      )
      .child(svg("mods/apsam/folder.svg").size(14).flex_none().text_color(row.selected ? t.accent : t.muted))
      .child(div().flex_1().min_w(0).truncate().child(row.label));
  }

  browserPane(t) {
    const folderError = this.folderError();
    const folders = this.showSuggest ? suggestFolders(liveRecent() ?? this.recent, this.folderText, 5, this.machine) : [];
    const { rows } = this.treeModel();
    const back = this.browser.backPath();
    const forward = this.browser.forwardPath();
    const parent = this.browser.parentPath();
    const navButton = (id, symbol, label, enabled, onClick, spinning = false) =>
      h_flex()
        .id(id)
        .w(24)
        .h(24)
        .justify_center()
        .items_center()
        .rounded(6)
        .text_size(12.5)
        .text_color(enabled ? t.muted : t.dim)
        .tooltip(label)
        .when(!enabled, (el) => el.opacity(0.35))
        .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => onClick(cx)))
        .child(spinning ? svg(chromeIcon("spinner")).size(12).text_color(t.muted).spin(900) : symbol);
    const statusText = folderError && this.folderText !== ""
      ? folderError
      : this.browserStatus
        ? this.browserStatus
        : this.browserLoading
          ? "Loading…"
          : this.folderPendingNav()
            ? "Press Enter to open folder"
            : "";
    const statusColor = folderError || this.browserStatus ? t.ansi3 : t.dim;
    const inputBox = Input.new(this.folderInput)
      .w_full()
      .h(32)
      .px(10)
      .items_center()
      .rounded(8)
      .border_1()
      .border_color(folderError || this.browserStatus ? t.ansi3 : this.inputFocused ? t.accent : t.input)
      .bg(t.background)
      .text_size(12.5)
      .text_color(t.foreground);
    const suggestPopup = Popup.new("apsam-folder-suggest-popup", inputBox)
      .w_full()
      .when(folders.length > 0, (el) =>
        el.content(
          v_flex()
            .id("apsam-folder-suggest")
            .w(292)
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
              folders.map((folder, i) =>
                h_flex()
                  .id(`suggest-${i}`)
                  .px(8)
                  .py(5)
                  .gap(8)
                  .items_center()
                  .rounded(6)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_mouse_down("left", (_e, cx) => {
                    cx.stop_propagation();
                    this.navigate(folder, "new", cx);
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
      .p(14)
      .gap(8)
      .bg(t.surface)
      .border_r(1)
      .border_color(t.border)
      .child(
        h_flex()
          .h(24)
          .items_center()
          .gap(2)
          .child(div().flex_1().text_size(12).font_medium().text_color(t.muted).child(this.machine ? `Folder · ${this.machine}` : "Folder"))
          .child(navButton("nav-back", "←", "Back", Boolean(back), (cx) => this.navigate(back, "back", cx)))
          .child(navButton("nav-forward", "→", "Forward", Boolean(forward), (cx) => this.navigate(forward, "forward", cx)))
          .child(navButton("nav-up", "↑", "Parent folder", Boolean(parent), (cx) => this.navigate(parent, "new", cx)))
          .child(navButton("nav-refresh", "↻", "Refresh", !this.browserLoading, (cx) => this.refreshBrowser(cx), this.browserLoading)),
      )
      .child(suggestPopup)
      .when(statusText !== "", (el) => el.child(div().text_size(11.5).truncate().text_color(statusColor).child(statusText)))
      .child(
        v_flex()
          .id("apsam-folder-tree")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .track_scroll(this.treeScroll)
          .rounded(9)
          .border_1()
          .border_color(t.border)
          .bg(t.background)
          .p(4)
          .children(rows.map((row) => this.treeRow(row, t)))
          .when(rows.length === 0, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.browserLoading ? "Loading folders…" : "No folders"))),
      );
  }

  formPane(t) {
    const currentSpace = activeSpace(spaces(), focused());
    const matchingSpace = focusedSpaceForMachine(spaces(), focused(), this.machine);
    const hasMatchingSpace = matchingSpace !== null;
    const presets = this.agent === "agy" ? this.agyPresets : this.ompPresets;
    const preset = this.agent === "agy" ? this.agyPreset : this.ompPreset;
    const spaceName = matchingSpace?.name ?? "";
    const shownTarget = resolveLaunchTarget(this.target, matchingSpace);
    const choice = this.choice();
    const modelLabel = this.agent === "agy" ? agyConfigSummaryLabel(this.models, choice.agyConfig) : "";
    const folderLabel = isHomeFolderInput(this.folderText) ? "~" : folderName(choice.folder);
    const summaryText = [this.machine, choice.projectName || folderLabel, paneLabel(choice, modelLabel)].filter(Boolean).join(" · ");
    const targetHint =
      currentSpace && !hasMatchingSpace
        ? `Focused space is on ${machineLabel(currentSpace.machine)} · opens new space`
        : hasMatchingSpace && spaceName && shownTarget !== "space"
          ? `in ${spaceName}`
          : "";
    const machineOpts = listMachineOptions(machines(), this.machine);
    const machineItems = machineOpts.map((m) => [m.name ?? "", m.available ? m.label : `${m.label} (offline)`]);
    const selectedMachineValue = this.machine ?? "";
    const unavailable = this.selectedMachineUnavailable();
    const errorBanner = unavailable ? `Machine "${this.machine}" is offline` : this.error;
    const machineRow =
      machineOpts.length <= 1
        ? null
        : h_flex()
            .w_full()
            .px(14)
            .py(8)
            .gap(12)
            .items_center()
            .justify_between()
            .rounded(10)
            .border_1()
            .border_color(t.border)
            .bg(t.surface)
            .child(div().flex_none().text_size(12.5).text_color(t.muted).child("Machine"))
            .child(
              machineOpts.length <= 4
                ? this.segmented("machine", machineItems, selectedMachineValue, (val, cx) => this.selectMachine(val, cx), t)
                : this.dropdown(
                    "machine",
                    machineLabel(this.machine),
                    machineItems,
                    selectedMachineValue,
                    (val, cx) => this.selectMachine(val, cx),
                    t,
                    240,
                  ).w(240),
            );
    const agentTab = (id, label, icon) => {
      const on = this.agent === id;
      return h_flex()
        .id(`agent-${id}`)
        .flex_1()
        .h(34)
        .px(12)
        .gap(8)
        .items_center()
        .justify_center()
        .rounded(7)
        .cursor_pointer()
        .when(on, (el) => el.bg(t.raised).border_1().border_color(t.input).text_color(t.foreground).font_medium())
        .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => {
          this.agent = id;
          this.openMenu = null;
          if (id === "agy") this.loadModels(cx);
          cx.notify();
        })
        .child(icon(on))
        .child(label);
    };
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
      .size_full()
      .min_w(0)
      .min_h(0)
      .bg(t.popover)
      .child(
        h_flex()
          .flex_none()
          .px(20)
          .pt(16)
          .pb(12)
          .items_center()
          .justify_between()
          .child(div().text_size(15).font_semibold().child("New agent"))
          .child(
            div()
              .id("apsam-esc")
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
          .id("apsam-launch-body")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .px(20)
          .pb(14)
          .gap(14)
          .when(Boolean(machineRow), (el) => el.child(machineRow))
          .child(
            h_flex()
              .w_full()
              .p(3)
              .gap(4)
              .rounded(10)
              .border_1()
              .border_color(t.border)
              .bg(t.background)
              .child(agentTab("omp", "omp", (on) => svg("icons/omp.svg").size(15).text_color(on ? t.foreground : t.muted)))
              .child(agentTab("agy", "agy", () => image("icons/antigravity.svg").size(15))),
          )
          .child(this.configCard(presets, preset, t))
          .child(
            v_flex()
              .w_full()
              .gap(6)
              .child(
                h_flex()
                  .px(2)
                  .items_center()
                  .justify_between()
                  .child(div().text_size(12).font_medium().text_color(t.muted).child("Open as"))
                  .when(targetHint !== "", (el) => el.child(div().text_size(11.5).text_color(t.dim).truncate().child(targetHint))),
              )
              .child(
                h_flex()
                  .w_full()
                  .p(3)
                  .gap(3)
                  .rounded(10)
                  .border_1()
                  .border_color(t.border)
                  .bg(t.background)
                  .children(
                    TARGETS.map(([value, text, icon], i) => {
                      const on = value === shownTarget;
                      const enabled = value === "space" || hasMatchingSpace;
                      const tip = value === "tab" ? (spaceName ? `New tab in ${spaceName}` : "New tab") : text;
                      return h_flex()
                        .id(`target-${i}`)
                        .flex_1()
                        .h(28)
                        .px(8)
                        .gap(6)
                        .items_center()
                        .justify_center()
                        .rounded(7)
                        .text_size(12)
                        .tooltip(tip)
                        .when(!enabled, (el) => el.opacity(0.38).text_color(t.dim))
                        .when(enabled && on, (el) => el.bg(t.raised).border_1().border_color(t.border).text_color(t.foreground).font_medium().cursor_pointer())
                        .when(enabled && !on, (el) => el.text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)))
                        .when(enabled, (el) =>
                          el.on_click((_e, cx) => {
                            this.target = value;
                            cx.notify();
                          }),
                        )
                        .child(svg(chromeIcon(icon)).size(13).flex_none().text_color(on && enabled ? t.accent : t.muted))
                        .child(div().truncate().child(text));
                    }),
                  ),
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
          .gap(12)
          .items_center()
          .justify_between()
          .border_t(1)
          .border_color(t.border)
          .bg(t.surface)
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).tooltip(summaryText).child(summaryText))
          .child(
            h_flex()
              .flex_none()
              .gap(8)
              .items_center()
              .child(button("cancel", "Cancel", false, !this.busy, () => closeOverlay(props()?.overlay)))
              .child(button("launch", this.busy ? "Launching…" : "Launch", true, this.canLaunch(), (cx) => this.submit(cx), this.busy)),
          ),
      );
  }

  render() {
    const sync = liveAgyPresetsSync();
    if (sync && sync.seq !== this.seenAgyPresetsSyncSeq) {
      this.seenAgyPresetsSyncSeq = sync.seq;
      if (!this.machine) {
        this.agyPresets = { presets: sync.presets, configs: sync.configs ?? {}, problem: sync.problem };
        const nextPreset = listedPreset(
          this.agyPresets.presets,
          applyAgyPresetRenamesToName(this.agyPreset, sync.renames),
        );
        this.selectAgyPreset(nextPreset);
      }
    }
    const projSync = liveAgyProjectsSync();
    if (projSync && projSync.seq !== this.seenAgyProjectsSyncSeq) {
      this.seenAgyProjectsSyncSeq = projSync.seq;
      if (!this.machine) {
        if (Array.isArray(projSync.projects)) this.agyProjects = projSync.projects;
        if (projSync.prefs && typeof projSync.prefs === "object") this.projectPrefs = projSync.prefs;
        if (this.agyProjectId && !findAgyProject(this.agyProjects, this.agyProjectId)) {
          this.agyProjectId = "";
        }
      }
    }
    const t = theme();
    return div()
      .id("apsam-launch")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (this.openMenu !== null) {
          this.openMenu = null;
          cx.notify();
          return;
        }
        if (this.showSuggest) {
          this.showSuggest = false;
          cx.notify();
          return;
        }
        if (!this.busy) closeOverlay(props()?.overlay);
      })
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_size(12.5)
      .text_color(t.foreground)
      .child(
        h_resizable("apsam-launch-split")
          .size_full()
          .child(resizable_panel().size(320).size_range(240, 480).child(this.browserPane(t)))
          .child(resizable_panel().child(this.formPane(t))),
      );
  }
}
