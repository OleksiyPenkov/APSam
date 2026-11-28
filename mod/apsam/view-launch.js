import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { theme, props, closeOverlay, spaces, focused } from "herdr";
import { normalizeFolder } from "./lib/paths.js";
import { listedPreset, activeSpace, focusedLocalSpace, resolveLaunchTarget } from "./lib/launch.js";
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
import {
  readOmpPresets,
  readAgyPresets,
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
} from "./adapter.js";

const TARGETS = [
  ["space", "New space"],
  ["tab", "New tab"],
  ["right", "Split right"],
  ["down", "Split down"],
];
const MODES = [
  ["default", "Default"],
  ["single", "Single"],
  ["orchestrator", "Orchestrator"],
];

function initialChoice() {
  const prefill = props()?.prefill;
  const last = readLast() ?? {};
  if (prefill) {
    return {
      folder: prefill.folder,
      agent: prefill.agent,
      ompPreset: prefill.agent === "omp" ? prefill.preset : last.ompPreset ?? "default",
      agyPreset: prefill.agent === "agy" ? prefill.preset : last.agyPreset ?? "default",
      agyConfig: prefill.agent === "agy" ? prefill.agyConfig : last.agyConfig ?? defaultAgyConfig(),
      target: "space",
    };
  }
  return {
    folder: last.folder ?? "",
    agent: last.agent ?? "omp",
    ompPreset: last.ompPreset ?? "default",
    agyPreset: last.agyPreset ?? "default",
    agyConfig: last.agyConfig ?? defaultAgyConfig(),
    target: resolveLaunchTarget(last.target, focusedLocalSpace(spaces(), focused())),
  };
}

export class LaunchView {
  init(cx) {
    const start = initialChoice();
    this.agent = start.agent;
    this.ompPreset = start.ompPreset;
    this.agyPreset = start.agyPreset;
    this.target = start.target;
    this.mode = normalizeAgyConfig(start.agyConfig).mode;
    this.startConfig = normalizeAgyConfig(start.agyConfig);
    this.folderText = start.folder;
    this.picked = start.folder;
    this.showSuggest = false;
    this.recent = [];
    this.folderInput = InputState.new({ value: start.folder, placeholder: "D:\\Projects\\Folder" });
    this.folderInput.on("change", (_e, cx) => {
      this.folderText = this.folderInput.value();
      this.showSuggest = this.folderText !== this.picked;
      cx.notify();
    });
    this.folderInput.on("submit", (_e, cx) => this.navigate(this.folderInput.value(), "new", cx));
    this.handle = cx.focus_handle();
    this.ompPresets = { presets: ["default"], problem: "" };
    this.agyPresets = { presets: ["default"], problem: "" };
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
      this.ompPresets = await readOmpPresets();
      this.agyPresets = await readAgyPresets();
      this.ompPreset = listedPreset(this.ompPresets.presets, this.ompPreset);
      this.agyPreset = listedPreset(this.agyPresets.presets, this.agyPreset);
      this.globalSummary = await readAgyGlobalSummary();
      this.recent = await readRecentFile();
      cx.notify();
    });
    this.initBrowser(cx, start.folder);
    if (this.agent === "agy") this.loadModels(cx);
  }

  initBrowser(cx, initialFolder) {
    this.browserLoading = true;
    this.browserStatus = "";
    cx.spawn(async (cx) => {
      try {
        const init = await initFolderBrowser(initialFolder);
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
          const docs = this.roots.find((r) => r.label === "Documents") ?? this.roots[0];
          if (docs) {
            this.navigate(docs.path, "new", cx);
            return;
          }
        }
      } catch (error) {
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
    const path = normalizeFolder(rawPath);
    if (!path) {
      this.browserStatus = "Not a valid absolute folder path";
      cx.notify();
      return;
    }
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
        const listing = await listSubfolders(path);
        const match = findRootForPath(this.roots, path);
        const missing = match ? match.relativeAncestors.filter((anc) => !this.childrenByKey.has(folderKey(anc))) : [];
        const ancResults = await Promise.all(
          missing.map((anc) =>
            listSubfolders(anc)
              .then((res) => [folderKey(anc), res])
              .catch(() => null),
          ),
        );
        if (!this.browser.completeRequest(token, true)) return;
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
        if (!this.browser.completeRequest(token, false)) return;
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
    this.pendingNodes.add(row.nodeId);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const listing = await listSubfolders(row.path);
        this.childrenByKey.set(row.key, listing);
      } catch (error) {
        this.nodeErrors.set(row.nodeId, error.message);
      } finally {
        this.pendingNodes.delete(row.nodeId);
        cx.notify();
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

  loadModels(cx) {
    if (this.modelsLoaded || this.modelsLoading) return;
    this.modelsLoading = true;
    cx.spawn(async (cx) => {
      const cached = await readCachedAgyModels();
      if (cached) this.setModels(cached);
      cx.notify();
      const loaded = await fetchAgyModels(cached);
      this.setModels(loaded.models);
      this.modelError = loaded.error;
      this.modelsLoading = false;
      this.modelsLoaded = true;
      cx.notify();
    });
  }

  setModels(models) {
    const keep = this.currentConfig();
    const seed = keep.mode === "default" ? this.startConfig : keep;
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
    return {
      folder: normalizeFolder(this.browser.current() || this.folderText) ?? "",
      agent: this.agent,
      preset: this.agent === "agy" ? this.agyPreset : this.ompPreset,
      agyConfig: this.agent === "agy" ? this.currentConfig() : defaultAgyConfig(),
    };
  }

  folderError() {
    if (this.folderText.trim() === "") return "Choose a folder";
    return normalizeFolder(this.folderText) === null ? "Not a valid absolute folder path" : "";
  }

  folderPendingNav() {
    return this.folderError() === "" && folderKey(this.folderText) !== folderKey(this.browser.current());
  }

  configError() {
    if (this.agent !== "agy" || this.mode === "default") return "";
    if (this.currentConfig().mode === "default") return this.modelsLoading ? "Loading agy models…" : "Select the models";
    return "";
  }

  canLaunch() {
    return !this.busy && !this.browserLoading && this.folderError() === "" && !this.folderPendingNav() && this.browser.current() !== "" && this.configError() === "";
  }

  submit(cx) {
    if (!this.canLaunch()) return;
    const choice = this.choice();
    const target = resolveLaunchTarget(this.target, focusedLocalSpace(spaces(), focused()));
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await launch(choice, target, this.models, cx);
        writeLast({ folder: choice.folder, agent: this.agent, ompPreset: this.ompPreset, agyPreset: this.agyPreset, agyConfig: this.currentConfig(), target: this.target });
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

  suggestions() {
    if (!this.showSuggest) return null;
    const t = theme();
    const folders = suggestFolders(liveRecent() ?? this.recent, this.folderText);
    if (folders.length === 0) return null;
    return v_flex()
      .p(4)
      .rounded(8)
      .border_1()
      .border_color(t.input)
      .bg(t.raised)
      .children(
        folders.map((folder, i) =>
          div()
            .id(`suggest-${i}`)
            .px(8)
            .py(3)
            .rounded(6)
            .truncate()
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.navigate(folder, "new", cx))
            .child(folder),
        ),
      );
  }

  chip(id, text, selected, onClick, enabled = true) {
    const t = theme();
    return div()
      .id(id)
      .h(26)
      .px(9)
      .flex()
      .items_center()
      .rounded(6)
      .border_1()
      .border_color(selected ? t.accent : t.input)
      .bg(selected ? t.selected : t.raised)
      .text_color(enabled ? t.foreground : t.dim)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => {
        onClick(cx);
        cx.notify();
      }))
      .child(text);
  }

  label(text) {
    return div().pt(10).pb(5).text_size(11.5).text_color(theme().dim).child(text);
  }

  chips(prefix, items, selected, onPick, enabled = () => true) {
    return h_flex()
      .flex_wrap()
      .gap(6)
      .children(items.map(([value, text], i) => this.chip(`${prefix}-${i}`, text, value === selected, (cx) => onPick(value, cx), enabled(value))));
  }

  modelPicker(role, title) {
    const [f, v] = this.pick[role];
    const family = this.families[f];
    const pickFamily = (index) => {
      const effort = this.families[f]?.variants[v]?.effort ?? "";
      this.pick[role] = [index, pickEffortVariantIndex(this.families[index], effort)];
    };
    return v_flex()
      .gap(4)
      .child(div().pt(4).text_size(11.5).text_color(theme().muted).child(title))
      .child(this.chips(`${role}-fam`, this.families.map((fam, i) => [i, fam.name]), f, (i) => pickFamily(i)))
      .when(Boolean(family), (el) =>
        el.child(this.chips(`${role}-eff`, family.variants.map((variant, i) => [i, variant.effort || variant.name]), v, (i) => {
          this.pick[role] = [f, i];
        })),
      );
  }

  agySection() {
    const t = theme();
    const section = v_flex()
      .child(this.label("agy model"))
      .child(this.chips("mode", MODES, this.mode, (mode) => (this.mode = mode)));
    if (this.mode === "default") return section.child(div().pt(6).text_color(t.muted).child(this.globalSummary || "Uses global settings.json defaults"));
    const body = v_flex().pt(4).gap(4);
    if (this.models.length === 0 && this.modelsLoading) body.child(div().text_color(t.dim).child("Loading agy models…"));
    if (this.mode === "single") body.child(this.modelPicker("single", "Model"));
    else body.child(this.modelPicker("planner", "Planner")).child(this.modelPicker("executor", "Executor"));
    const summary = agyConfigSummaryLabel(this.models, this.currentConfig());
    return section
      .child(body)
      .when(summary !== "", (el) => el.child(div().pt(6).text_color(t.muted).child(summary)))
      .when(this.modelError !== "", (el) => el.child(div().pt(4).text_color(t.ansi3).child(this.modelError)));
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
    const suggest = this.suggestions();
    const { rows } = this.treeModel();
    const back = this.browser.backPath();
    const forward = this.browser.forwardPath();
    const parent = this.browser.parentPath();
    const navButton = (id, symbol, enabled, onClick) =>
      h_flex()
        .id(id)
        .w(26)
        .h(26)
        .justify_center()
        .items_center()
        .rounded(6)
        .border_1()
        .border_color(t.input)
        .bg(t.raised)
        .text_color(enabled ? t.foreground : t.dim)
        .when(!enabled, (el) => el.opacity(0.45))
        .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx)))
        .child(symbol);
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

    return v_flex()
      .w(340)
      .h_full()
      .flex_none()
      .min_h(0)
      .p(14)
      .gap(8)
      .bg(t.surface)
      .border_r(1)
      .border_color(t.border)
      .child(
        h_flex()
          .items_center()
          .gap(4)
          .child(div().flex_1().text_size(11.5).text_color(t.dim).child("Folder"))
          .child(navButton("nav-back", "←", Boolean(back), (cx) => this.navigate(back, "back", cx)))
          .child(navButton("nav-forward", "→", Boolean(forward), (cx) => this.navigate(forward, "forward", cx)))
          .child(navButton("nav-up", "↑", Boolean(parent), (cx) => this.navigate(parent, "new", cx)))
          .child(navButton("nav-refresh", "↻", !this.browserLoading, (cx) => this.refreshBrowser(cx))),
      )
      .child(
        Input.new(this.folderInput)
          .h(30)
          .px(10)
          .rounded(8)
          .border_1()
          .border_color(folderError || this.browserStatus ? t.ansi3 : t.input)
          .bg(t.background),
      )
      .when(suggest !== null, (el) => el.child(suggest))
      .when(statusText !== "", (el) => el.child(div().text_size(11.5).truncate().text_color(statusColor).child(statusText)))
      .child(
        v_flex()
          .id("apsam-folder-tree")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .track_scroll(this.treeScroll)
          .rounded(8)
          .border_1()
          .border_color(t.border)
          .bg(t.background)
          .p(4)
          .children(rows.map((row) => this.treeRow(row, t)))
          .when(rows.length === 0, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.browserLoading ? "Loading folders…" : "No folders"))),
      );
  }

  render() {
    const t = theme();
    const currentSpace = activeSpace(spaces(), focused());
    const localSpace = focusedLocalSpace(spaces(), focused());
    const hasLocalSpace = localSpace !== null;
    const presets = this.agent === "agy" ? this.agyPresets : this.ompPresets;
    const preset = this.agent === "agy" ? this.agyPreset : this.ompPreset;
    const spaceName = localSpace?.name ?? "";
    const shownTarget = resolveLaunchTarget(this.target, localSpace);
    const remoteMachine = currentSpace?.machine ?? "";
    const button = (id, text, primary, enabled, action) =>
      h_flex()
        .id(id)
        .h(32)
        .px(14)
        .items_center()
        .rounded(8)
        .border_1()
        .border_color(primary ? t.solid : t.input)
        .bg(primary ? t.solid : t.raised)
        .text_color(primary ? t.solid_foreground : t.foreground)
        .when(!enabled, (el) => el.opacity(0.5))
        .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => action(cx)))
        .child(text);
    return h_flex()
      .id("apsam-launch")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (!this.busy) closeOverlay(props()?.overlay);
      })
      .size_full()
      .min_h(0)
      .items_stretch()
      .bg(t.popover)
      .text_size(12.5)
      .text_color(t.foreground)
      .child(this.browserPane(t))
      .child(
        v_flex()
          .flex_1()
          .h_full()
          .min_w(0)
          .min_h(0)
          .p(18)
          .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child("New agent")).child(div().text_size(11).text_color(t.dim).child("Esc")))
          .child(
            v_flex()
              .id("apsam-launch-body")
              .flex_1()
              .min_h(0)
              .overflow_y_scrollbar()
              .child(this.label("Agent"))
              .child(
                this.chips("agent", [["omp", "omp"], ["agy", "agy"]], this.agent, (agent, cx) => {
                  this.agent = agent;
                  if (agent === "agy") this.loadModels(cx);
                }),
              )
              .child(this.label(this.agent === "agy" ? "Plugin preset" : "Model preset"))
              .child(
                this.chips("preset", presets.presets.map((p) => [p, p]), preset, (p) => {
                  if (this.agent === "agy") this.agyPreset = p;
                  else this.ompPreset = p;
                }),
              )
              .when(presets.problem !== "", (el) => el.child(div().pt(4).text_color(t.ansi3).child(presets.problem)))
              .when(this.agent === "agy", (el) => el.child(this.agySection()))
              .child(this.label("Open as"))
              .child(this.chips("target", TARGETS.map(([v, text]) => [v, v === "tab" && spaceName ? `New tab in ${spaceName}` : text]), shownTarget, (target) => (this.target = target), (v) => v === "space" || hasLocalSpace))
              .when(remoteMachine !== "", (el) => el.child(div().pt(4).text_size(11.5).text_color(t.dim).child(`Focused space is on ${remoteMachine}. New agents start on this computer.`))),
          )
          .when(this.error !== "", (el) => el.child(div().pt(8).text_color(t.ansi1).child(this.error)))
          .child(
            h_flex()
              .pt(14)
              .gap(8)
              .justify_end()
              .child(button("cancel", "Cancel", false, true, () => closeOverlay(props()?.overlay)))
              .child(button("launch", this.busy ? "Launching…" : "Launch", true, this.canLaunch(), (cx) => this.submit(cx))),
          ),
      );
  }
}
