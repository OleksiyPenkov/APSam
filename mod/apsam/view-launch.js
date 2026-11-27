import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, props, closeOverlay, pickFolder, spaces, focused } from "herdr";
import { normalizeFolder } from "./lib/paths.js";
import { listedPreset } from "./lib/launch.js";
import { suggestFolders } from "./lib/recent.js";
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
    target: spaces().length > 0 ? last.target ?? "space" : "space",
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
    this.folderInput.on("submit", (_e, cx) => this.submit(cx));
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
    cx.spawn(async (cx) => {
      this.ompPresets = await readOmpPresets();
      this.agyPresets = await readAgyPresets();
      this.ompPreset = listedPreset(this.ompPresets.presets, this.ompPreset);
      this.agyPreset = listedPreset(this.agyPresets.presets, this.agyPreset);
      this.globalSummary = await readAgyGlobalSummary();
      this.recent = await readRecentFile();
      cx.notify();
    });
    if (this.agent === "agy") this.loadModels(cx);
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
      folder: normalizeFolder(this.folderText) ?? "",
      agent: this.agent,
      preset: this.agent === "agy" ? this.agyPreset : this.ompPreset,
      agyConfig: this.agent === "agy" ? this.currentConfig() : defaultAgyConfig(),
    };
  }

  folderError() {
    if (this.folderText.trim() === "") return "Choose a folder";
    return normalizeFolder(this.folderText) === null ? "Not a valid absolute folder path" : "";
  }

  configError() {
    if (this.agent !== "agy" || this.mode === "default") return "";
    if (this.currentConfig().mode === "default") return this.modelsLoading ? "Loading agy models…" : "Select the models";
    return "";
  }

  canLaunch() {
    return !this.busy && this.folderError() === "" && this.configError() === "";
  }

  submit(cx) {
    if (!this.canLaunch()) return;
    const choice = this.choice();
    const target = spaces().length === 0 ? "space" : this.target;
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

  browse(cx) {
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Select" });
      if (!folder) return;
      this.setFolder(folder);
      cx.notify();
    });
  }

  suggestions() {
    if (!this.showSuggest) return null;
    const t = theme();
    const folders = suggestFolders(liveRecent() ?? this.recent, this.folderText);
    if (folders.length === 0) return null;
    return v_flex()
      .mt(4)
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
            .on_click((_e, cx) => {
              this.setFolder(folder);
              cx.notify();
            })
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

  render() {
    const t = theme();
    const hasSpace = spaces().length > 0;
    const presets = this.agent === "agy" ? this.agyPresets : this.ompPresets;
    const preset = this.agent === "agy" ? this.agyPreset : this.ompPreset;
    const folderError = this.folderError();
    const suggest = this.suggestions();
    const spaceName = spaces().find((s) => s.id === focused()?.space)?.name ?? "";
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
    return v_flex()
      .id("apsam-launch")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (!this.busy) closeOverlay(props()?.overlay);
      })
      .size_full()
      .min_h(0)
      .p(18)
      .bg(t.popover)
      .text_size(12.5)
      .text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child("New agent")).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(
        v_flex()
          .id("apsam-launch-body")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .child(this.label("Folder"))
          .child(
            h_flex()
              .gap(8)
              .child(Input.new(this.folderInput).flex_1().h(32).px(10).rounded(8).border_1().border_color(folderError ? t.ansi3 : t.input).bg(t.background))
              .child(button("browse", "Browse", false, true, (cx) => this.browse(cx))),
          )
          .when(folderError !== "" && this.folderText !== "", (el) => el.child(div().pt(4).text_color(t.ansi3).child(folderError)))
          .when(suggest !== null, (el) => el.child(suggest))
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
          .child(this.chips("target", TARGETS.map(([v, text]) => [v, v === "tab" && spaceName ? `New tab in ${spaceName}` : text]), hasSpace ? this.target : "space", (target) => (this.target = target), (v) => v === "space" || hasSpace)),
      )
      .when(this.error !== "", (el) => el.child(div().pt(8).text_color(t.ansi1).child(this.error)))
      .child(
        h_flex()
          .pt(14)
          .gap(8)
          .justify_end()
          .child(button("cancel", "Cancel", false, true, () => closeOverlay(props()?.overlay)))
          .child(button("launch", this.busy ? "Launching…" : "Launch", true, this.canLaunch(), (cx) => this.submit(cx))),
      );
  }
}
