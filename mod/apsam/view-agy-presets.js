import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup, h_resizable, resizable_panel } from "gpui-base";
import { theme, props, openOverlay, closeOverlay, checking } from "herdr";
import {
  validateAgyPresetName,
  buildPluginRows,
  trackPresetRename,
  trackPresetDelete,
} from "./lib/agyPresets.js";
import {
  defaultAgyConfig,
  normalizeAgyConfig,
  buildAgyModelFamilies,
  findAgyModelFamilyAndVariant,
  pickEffortVariantIndex,
  agyConfigSummaryLabel,
} from "./lib/agyModels.js";
import {
  readLocalAgyPresetsDocument,
  fetchLocalAgyPlugins,
  saveLocalAgyPresets,
  readAgyGlobalSummary,
  readCachedAgyModels,
  fetchAgyModels,
} from "./adapter.js";

const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;
const lower = (text) => String(text ?? "").toLowerCase();
const MODES = [
  ["default", "Default"],
  ["single", "Single"],
  ["orchestrator", "Orchestrator"],
];
const EFFORT_SHORT = { medium: "Med", minimal: "Min", extra: "XHigh" };
const effortLabel = (variant) => EFFORT_SHORT[String(variant.effort ?? "").toLowerCase()] ?? (variant.effort || variant.name);

export function openAgyPresetEditor(initialPreset = "") {
  openOverlay({
    mod: "apsam",
    kind: "dialog",
    modal: true,
    width: 820,
    height: 620,
    props: { view: "agy-presets", initialPreset: String(initialPreset ?? "") },
  });
}

export class AgyPresetEditorView {
  init(cx) {
    this.initialPreset = String(props()?.initialPreset ?? "");
    this.presets = [];
    this.originalNames = [];
    this.renames = [];
    this.editable = true;
    this.problem = "";
    this.presetsPath = "";
    this.selectedIndex = -1;
    this.catalog = [];
    this.loadingPresets = true;
    this.loadingCatalog = true;
    this.catalogError = "";
    this.dirty = false;
    this.saving = false;
    this.status = "Loading agy plugins…";
    this.statusLevel = "dim";
    this.prompt = null;
    this.confirmDelete = false;
    this.confirmClose = false;
    this.nameText = "";
    this.nameFocused = false;
    this.models = [];
    this.families = [];
    this.globalSummary = "";
    this.modelsLoading = false;
    this.modelError = "";
    this.selectedMode = "default";
    this.pick = { single: [-1, -1], planner: [-1, -1], executor: [-1, -1] };
    this.openMenu = null;
    this.closedMenu = null;
    this.nameInput = InputState.new({ value: "", placeholder: "Preset name" });
    this.nameInput.on("focus", (_e, cx) => {
      this.nameFocused = true;
      cx.notify();
    });
    this.nameInput.on("blur", (_e, cx) => {
      this.nameFocused = false;
      cx.notify();
    });
    this.nameInput.on("change", (_e, cx) => {
      this.nameText = this.nameInput.value();
      if (this.prompt) this.prompt.error = "";
      cx.notify();
    });
    this.nameInput.on("submit", (_e, cx) => this.commitPrompt(cx));
    this.handle = cx.focus_handle();
    this.handle.focus();

    if (!checking()) {
      cx.spawn(async (cx) => {
        try {
          const doc = await readLocalAgyPresetsDocument();
          this.presetsPath = doc.path;
          this.editable = doc.editable;
          this.problem = doc.problem;
          this.presets = doc.presets.map((p) => ({
            name: p.name,
            plugins: [...p.plugins],
            agyConfig: normalizeAgyConfig(p.agyConfig),
          }));
          this.originalNames = this.presets.map((p) => p.name);
          if (this.editable && this.presets.length > 0) {
            const target = lower(this.initialPreset.trim());
            const idx = target ? this.presets.findIndex((p) => lower(p.name) === target) : -1;
            this.selectedIndex = idx >= 0 ? idx : 0;
          } else {
            this.selectedIndex = -1;
          }
          this.syncModelUiFromSelected();
          if (!this.editable) {
            this.status = `agy-presets.json is invalid: ${this.problem}`;
            this.statusLevel = "error";
          }
        } catch (error) {
          this.editable = false;
          this.problem = error.message;
          this.status = `agy-presets.json is invalid: ${error.message}`;
          this.statusLevel = "error";
        }
        this.loadingPresets = false;
        cx.notify();
      });

      cx.spawn(async (cx) => {
        try {
          this.catalog = await fetchLocalAgyPlugins();
          this.catalogError = "";
          if (this.editable) {
            this.status = `${this.catalog.length} plugins loaded`;
            this.statusLevel = "dim";
          }
        } catch (error) {
          this.catalog = [];
          this.catalogError = error.message;
          if (this.editable) {
            this.status = `agy plugins: ${error.message}`;
            this.statusLevel = "warning";
          }
        }
        this.loadingCatalog = false;
        cx.notify();
      });

      this.modelsLoading = true;
      cx.spawn(async (cx) => {
        try {
          this.globalSummary = await readAgyGlobalSummary(null);
        } catch {}
        let cached = null;
        try {
          cached = await readCachedAgyModels(null);
        } catch {}
        if (cached) {
          this.applyLoadedModels(cached);
          cx.notify();
        }
        const loaded = await fetchAgyModels(cached, null);
        this.applyLoadedModels(loaded.models);
        this.modelError = loaded.error;
        this.modelsLoading = false;
        cx.notify();
      });
    }
  }

  syncModelUiFromSelected() {
    const cur = this.currentPreset();
    const cfg = normalizeAgyConfig(cur?.agyConfig);
    this.selectedMode = cfg.mode;
    this.families = buildAgyModelFamilies(this.models, [cfg.model, cfg.planner, cfg.executor].filter(Boolean));
    for (const [role, id] of [
      ["single", cfg.model],
      ["planner", cfg.planner],
      ["executor", cfg.executor],
    ]) {
      const found = findAgyModelFamilyAndVariant(this.families, id);
      this.pick[role] =
        found.family >= 0
          ? [found.family, found.variant]
          : this.families.length > 0
            ? [0, pickEffortVariantIndex(this.families[0], "")]
            : [-1, -1];
    }
  }

  applyLoadedModels(models) {
    this.models = models;
    const cur = this.currentPreset();
    const curCfg = normalizeAgyConfig(cur?.agyConfig);
    const keepMode = this.selectedMode;
    const seed =
      keepMode === "single" && this.variantId("single")
        ? { mode: "single", model: this.variantId("single"), planner: "", executor: "" }
        : keepMode === "orchestrator" && this.variantId("planner") && this.variantId("executor")
          ? { mode: "orchestrator", model: "", planner: this.variantId("planner"), executor: this.variantId("executor") }
          : curCfg;
    this.families = buildAgyModelFamilies(models, [seed.model, seed.planner, seed.executor].filter(Boolean));
    for (const [role, id] of [
      ["single", seed.model],
      ["planner", seed.planner],
      ["executor", seed.executor],
    ]) {
      const found = findAgyModelFamilyAndVariant(this.families, id);
      this.pick[role] =
        found.family >= 0
          ? [found.family, found.variant]
          : this.families.length > 0
            ? [0, pickEffortVariantIndex(this.families[0], "")]
            : [-1, -1];
    }
    if (cur && keepMode !== "default" && curCfg.mode === "default") {
      this.commitModelToSelected();
    }
  }

  variantId(role) {
    const [f, v] = this.pick[role];
    return this.families[f]?.variants[v]?.id ?? "";
  }

  commitModelToSelected() {
    const cur = this.currentPreset();
    if (!cur) return;
    if (this.selectedMode === "single") {
      const id = this.variantId("single");
      if (id) {
        cur.agyConfig = normalizeAgyConfig({ mode: "single", model: id, planner: "", executor: "" });
        this.dirty = true;
      }
      return;
    }
    if (this.selectedMode === "orchestrator") {
      const planner = this.variantId("planner");
      const executor = this.variantId("executor");
      if (planner && executor) {
        cur.agyConfig = normalizeAgyConfig({ mode: "orchestrator", model: "", planner, executor });
        this.dirty = true;
      }
      return;
    }
    cur.agyConfig = defaultAgyConfig();
    this.dirty = true;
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

  currentPreset() {
    if (this.selectedIndex < 0 || this.selectedIndex >= this.presets.length) return null;
    return this.presets[this.selectedIndex];
  }

  otherPresetNames(exceptIndex) {
    return this.presets.filter((_, i) => i !== exceptIndex).map((p) => p.name);
  }

  openPrompt(mode, cx) {
    if (!this.editable || this.saving) return;
    const current = this.currentPreset();
    if ((mode === "copy" || mode === "rename") && !current) return;
    this.confirmDelete = false;
    this.confirmClose = false;
    let title = "New preset";
    let defaultValue = "";
    let exceptIndex = -1;
    if (mode === "copy") {
      title = "Copy preset";
      defaultValue = `${current.name} copy`;
    } else if (mode === "rename") {
      title = "Rename preset";
      defaultValue = current.name;
      exceptIndex = this.selectedIndex;
    }
    this.prompt = { mode, title, exceptIndex, error: "" };
    this.nameText = defaultValue;
    this.nameInput.set_value(defaultValue);
    if (defaultValue.length > 0) {
      this.nameInput.set_selected_range({ start: 0, end: defaultValue.length });
    }
    this.nameInput.focus();
    cx.notify();
  }

  cancelPrompt(cx) {
    this.prompt = null;
    this.handle.focus();
    cx.notify();
  }

  commitPrompt(cx) {
    if (!this.prompt) return;
    const { mode, exceptIndex } = this.prompt;
    const err = validateAgyPresetName(this.nameText, this.otherPresetNames(exceptIndex));
    if (err) {
      this.prompt.error = err;
      cx.notify();
      return;
    }
    const name = this.nameText;
    if (mode === "new") {
      this.presets.push({ name, plugins: [], agyConfig: defaultAgyConfig() });
      this.selectedIndex = this.presets.length - 1;
      this.openMenu = null;
      this.syncModelUiFromSelected();
      this.dirty = true;
    } else if (mode === "copy") {
      const src = this.currentPreset();
      if (src) {
        this.presets.splice(this.selectedIndex + 1, 0, {
          name,
          plugins: [...src.plugins],
          agyConfig: normalizeAgyConfig(src.agyConfig),
        });
        this.selectedIndex += 1;
        this.openMenu = null;
        this.syncModelUiFromSelected();
        this.dirty = true;
      }
    } else if (mode === "rename") {
      const cur = this.currentPreset();
      if (cur && cur.name !== name) {
        this.renames = trackPresetRename(this.renames, this.originalNames, cur.name, name);
        cur.name = name;
        this.dirty = true;
      }
    }
    this.prompt = null;
    this.handle.focus();
    cx.notify();
  }

  deleteSelected(cx) {
    const cur = this.currentPreset();
    if (!cur) return;
    this.renames = trackPresetDelete(this.renames, cur.name);
    this.presets.splice(this.selectedIndex, 1);
    if (this.presets.length === 0) this.selectedIndex = -1;
    else if (this.selectedIndex >= this.presets.length) this.selectedIndex = this.presets.length - 1;
    this.confirmDelete = false;
    this.openMenu = null;
    this.syncModelUiFromSelected();
    this.dirty = true;
    cx.notify();
  }

  togglePlugin(dir, cx) {
    if (!this.editable || this.saving) return;
    const cur = this.currentPreset();
    if (!cur) return;
    const key = lower(dir);
    const idx = cur.plugins.findIndex((p) => lower(p) === key);
    if (idx >= 0) cur.plugins.splice(idx, 1);
    else cur.plugins.push(dir);
    this.dirty = true;
    cx.notify();
  }

  setAllChecked(checked, cx) {
    if (!this.editable || this.saving) return;
    const cur = this.currentPreset();
    if (!cur) return;
    if (checked) {
      const rows = buildPluginRows(this.catalog, this.presets, this.selectedIndex);
      cur.plugins = rows.map((r) => r.dir);
    } else {
      cur.plugins = [];
    }
    this.dirty = true;
    cx.notify();
  }

  save(cx, closeAfter = false) {
    if (!this.editable || !this.dirty || this.saving) return;
    this.saving = true;
    this.confirmClose = false;
    cx.notify();
    const snapshot = this.presets.map((p) => ({
      name: p.name,
      plugins: [...p.plugins],
      agyConfig: normalizeAgyConfig(p.agyConfig),
    }));
    const renames = this.renames.map((r) => ({ ...r }));
    cx.spawn(async (cx) => {
      try {
        const res = await saveLocalAgyPresets(snapshot, renames);
        this.presets = res.presets.map((p) => ({
          name: p.name,
          plugins: [...p.plugins],
          agyConfig: normalizeAgyConfig(p.agyConfig),
        }));
        this.originalNames = this.presets.map((p) => p.name);
        this.renames = [];
        this.dirty = false;
        this.saving = false;
        this.status = `Saved ${res.path}`;
        this.statusLevel = "dim";
        if (this.presets.length === 0) this.selectedIndex = -1;
        else if (this.selectedIndex >= this.presets.length) this.selectedIndex = this.presets.length - 1;
        this.syncModelUiFromSelected();
        if (closeAfter) {
          closeOverlay(props()?.overlay);
          return;
        }
      } catch (error) {
        this.saving = false;
        this.status = error.message;
        this.statusLevel = "error";
      }
      cx.notify();
    });
  }

  requestClose(cx) {
    if (this.saving) return;
    if (this.dirty) {
      this.prompt = null;
      this.confirmDelete = false;
      this.confirmClose = true;
      cx.notify();
      return;
    }
    closeOverlay(props()?.overlay);
  }

  button(id, text, primary, enabled, action, t, spinning = false, danger = false) {
    const border = danger ? t.ansi1 + "80" : primary ? t.solid : t.input;
    const bg = danger ? t.ansi1 + "18" : primary ? t.solid : t.raised;
    const fg = danger ? t.ansi1 : primary ? t.solid_foreground : t.foreground;
    return h_flex()
      .id(id)
      .h(28)
      .px(11)
      .gap(6)
      .items_center()
      .justify_center()
      .rounded(7)
      .border_1()
      .border_color(border)
      .bg(bg)
      .text_size(12)
      .text_color(fg)
      .font_medium()
      .when(!enabled, (el) => el.opacity(0.4))
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => action(cx)))
      .when(spinning, (el) => el.child(svg(chromeIcon("spinner")).size(12).text_color(fg).spin(900)))
      .child(text);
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
      this.commitModelToSelected();
    };
    const familyItems = this.families.map((fam, i) => [i, fam.name]);
    const familyTrigger = this.dropdown(
      `agy-ed-fam-${role}`,
      family?.name ?? "Select model",
      familyItems,
      f,
      (i) => pickFamily(i),
      t,
      240,
    )
      .flex_1()
      .min_w(0);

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
                  .id(`agy-ed-${role}-eff-${i}`)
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
                    this.commitModelToSelected();
                    cx.notify();
                  })
                  .child(effortLabel(variant));
              }),
            ),
        ),
      );
  }

  modelCard(t) {
    const details = v_flex().w_full().px(12).py(8).gap(8).border_t(1).border_color(t.border);
    if (this.selectedMode === "default") {
      details.child(div().text_size(11.5).line_height("16px").text_color(t.muted).child(this.globalSummary || "Uses global settings.json defaults"));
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
    } else if (this.selectedMode === "single") {
      details.child(this.modelRow("single", "Model", t));
    } else {
      details.child(this.modelRow("planner", "Planner", t)).child(this.modelRow("executor", "Executor", t));
    }
    if (this.modelError !== "") details.child(div().text_size(11.5).text_color(t.ansi3).child(this.modelError));

    return v_flex()
      .w_full()
      .rounded(9)
      .border_1()
      .border_color(t.border)
      .bg(t.surface)
      .child(
        h_flex()
          .w_full()
          .px(12)
          .py(8)
          .gap(12)
          .items_center()
          .justify_between()
          .child(div().flex_none().text_size(12).text_color(t.muted).child("Model mode"))
          .child(
            this.segmented("agy-ed-mode", MODES, this.selectedMode, (mode) => {
              this.selectedMode = mode;
              this.openMenu = null;
              this.commitModelToSelected();
            }, t),
          ),
      )
      .child(details);
  }

  presetsPane(t) {
    const hasPreset = this.selectedIndex >= 0 && this.selectedIndex < this.presets.length;
    const current = this.currentPreset();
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
          .h(22)
          .items_center()
          .justify_between()
          .child(div().text_size(12).font_medium().text_color(t.muted).child("Presets"))
          .child(div().text_size(11).text_color(t.dim).child(`${this.presets.length}`)),
      )
      .child(
        v_flex()
          .id("agy-presets-list")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(4)
          .gap(2)
          .rounded(9)
          .border_1()
          .border_color(t.border)
          .bg(t.background)
          .when(this.loadingPresets, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child("Loading…")))
          .when(!this.loadingPresets && this.presets.length === 0, (el) =>
            el.child(div().p(8).text_size(12).text_color(t.dim).child("No presets yet")),
          )
          .children(
            this.presets.map((preset, i) => {
              const on = i === this.selectedIndex;
              const modelSummary = agyConfigSummaryLabel(this.models, preset.agyConfig);
              return h_flex()
                .id(`agy-preset-item-${i}`)
                .px(8)
                .py(5)
                .gap(6)
                .items_center()
                .justify_between()
                .rounded(6)
                .cursor_pointer()
                .when(on, (el) => el.bg(t.selected))
                .hover((s) => s.bg(on ? t.selected : t.hover))
                .on_click((_e, cx) => {
                  this.selectedIndex = i;
                  this.confirmDelete = false;
                  this.openMenu = null;
                  this.syncModelUiFromSelected();
                  cx.notify();
                })
                .child(
                  v_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(1)
                    .child(div().truncate().text_size(12.5).text_color(on ? t.foreground : t.muted).child(preset.name))
                    .when(modelSummary !== "", (el) =>
                      el.child(div().truncate().text_size(10.5).text_color(t.dim).child(modelSummary)),
                    ),
                )
                .child(div().flex_none().text_size(11).text_color(t.dim).child(`${preset.plugins.length}`));
            }),
          ),
      )
      .when(Boolean(this.prompt), (el) =>
        el.child(
          v_flex()
            .p(10)
            .gap(6)
            .rounded(8)
            .border_1()
            .border_color(t.border)
            .bg(t.popover)
            .child(div().text_size(11.5).font_medium().text_color(t.muted).child(this.prompt.title))
            .child(
              Input.new(this.nameInput)
                .w_full()
                .h(30)
                .px(8)
                .items_center()
                .rounded(7)
                .border_1()
                .border_color(this.prompt.error ? t.ansi1 : this.nameFocused ? t.accent : t.input)
                .bg(t.background)
                .text_size(12.5)
                .text_color(t.foreground),
            )
            .when(this.prompt.error !== "", (el2) =>
              el2.child(div().text_size(11).text_color(t.ansi1).child(this.prompt.error)),
            )
            .child(
              h_flex()
                .gap(6)
                .justify_end()
                .child(this.button("agy-prompt-cancel", "Cancel", false, true, (cx) => this.cancelPrompt(cx), t))
                .child(this.button("agy-prompt-ok", "OK", true, true, (cx) => this.commitPrompt(cx), t)),
            ),
        ),
      )
      .when(this.confirmDelete && Boolean(current), (el) =>
        el.child(
          v_flex()
            .p(10)
            .gap(8)
            .rounded(8)
            .border_1()
            .border_color(t.ansi1 + "60")
            .bg(t.ansi1 + "12")
            .child(div().text_size(12).text_color(t.foreground).child(`Delete preset "${current.name}"?`))
            .child(
              h_flex()
                .gap(6)
                .justify_end()
                .child(
                  this.button("agy-del-no", "Cancel", false, true, (cx) => {
                    this.confirmDelete = false;
                    cx.notify();
                  }, t),
                )
                .child(this.button("agy-del-yes", "Delete", false, true, (cx) => this.deleteSelected(cx), t, false, true)),
            ),
        ),
      )
      .child(
        v_flex()
          .gap(6)
          .child(
            h_flex()
              .gap(6)
              .child(this.button("agy-btn-new", "New", false, this.editable && !this.saving, (cx) => this.openPrompt("new", cx), t).flex_1().min_w(0))
              .child(this.button("agy-btn-copy", "Copy", false, this.editable && hasPreset && !this.saving, (cx) => this.openPrompt("copy", cx), t).flex_1().min_w(0)),
          )
          .child(
            h_flex()
              .gap(6)
              .child(this.button("agy-btn-rename", "Rename", false, this.editable && hasPreset && !this.saving, (cx) => this.openPrompt("rename", cx), t).flex_1().min_w(0))
              .child(
                this.button(
                  "agy-btn-delete",
                  "Delete",
                  false,
                  this.editable && hasPreset && !this.saving,
                  (cx) => {
                    this.prompt = null;
                    this.confirmClose = false;
                    this.confirmDelete = true;
                    cx.notify();
                  },
                  t,
                  false,
                  true,
                ).flex_1().min_w(0),
              ),
          ),
      );
  }

  pluginsPane(t) {
    const current = this.currentPreset();
    const rows = this.editable ? buildPluginRows(this.catalog, this.presets, this.selectedIndex) : [];
    const hasRows = this.editable && Boolean(current) && rows.length > 0 && !this.saving;

    return v_flex()
      .size_full()
      .min_w(0)
      .min_h(0)
      .p(12)
      .gap(8)
      .bg(t.popover)
      .when(this.editable && Boolean(current), (el) => el.child(this.modelCard(t)))
      .child(
        h_flex()
          .h(26)
          .gap(8)
          .items_center()
          .justify_between()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(12.5)
              .font_medium()
              .text_color(t.foreground)
              .child(current ? `Plugins in ${current.name}` : "Plugins"),
          )
          .child(
            h_flex()
              .flex_none()
              .gap(6)
              .child(this.button("agy-select-all", "Select all", false, hasRows, (cx) => this.setAllChecked(true, cx), t))
              .child(this.button("agy-clear-all", "Clear all", false, hasRows, (cx) => this.setAllChecked(false, cx), t)),
          ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .rounded(9)
          .overflow_hidden()
          .border_1()
          .border_color(t.border)
          .bg(t.background)
          .child(
            h_flex()
              .h(28)
              .px(10)
              .gap(8)
              .items_center()
              .border_b(1)
              .border_color(t.border)
              .bg(t.surface)
              .text_size(11.5)
              .font_medium()
              .text_color(t.dim)
              .child(div().w(18).flex_none())
              .child(div().w(160).flex_none().child("Plugin"))
              .child(div().flex_1().min_w(0).child("Components"))
              .child(div().w(118).flex_none().child("Status")),
          )
          .child(
            v_flex()
              .id("agy-plugins-list")
              .flex_1()
              .min_h(0)
              .overflow_y_scrollbar()
              .p(4)
              .gap(2)
              .when(!this.editable, (el) =>
                el.child(div().p(10).text_size(12).text_color(t.ansi1).child(this.problem || "agy-presets.json is invalid")),
              )
              .when(this.editable && !current, (el) =>
                el.child(
                  div()
                    .p(10)
                    .text_size(12)
                    .text_color(t.dim)
                    .child(this.loadingPresets ? "Loading presets…" : "Select or create a preset to edit plugins"),
                ),
              )
              .when(this.editable && Boolean(current) && rows.length === 0, (el) =>
                el.child(
                  div()
                    .p(10)
                    .text_size(12)
                    .text_color(t.dim)
                    .child(this.loadingCatalog ? "Loading agy plugins…" : this.catalogError || "No plugins found"),
                ),
              )
              .children(
                rows.map((row, i) => {
                  const statusText =
                    row.status === "enabled"
                      ? "enabled"
                      : row.status === "disabled"
                        ? "⚠ disabled globally"
                        : "⚠ not installed";
                  const statusColor = row.status === "enabled" ? t.ansi2 : t.ansi3;
                  return h_flex()
                    .id(`agy-plugin-row-${i}`)
                    .h(28)
                    .px(6)
                    .gap(8)
                    .items_center()
                    .rounded(6)
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover))
                    .on_click((_e, cx) => this.togglePlugin(row.dir, cx))
                    .child(
                      h_flex()
                        .w(16)
                        .h(16)
                        .flex_none()
                        .items_center()
                        .justify_center()
                        .rounded(4)
                        .border_1()
                        .border_color(row.checked ? t.solid : t.input)
                        .bg(row.checked ? t.solid : t.surface)
                        .when(row.checked, (el) => el.child(svg(chromeIcon("check")).size(11).text_color(t.solid_foreground))),
                    )
                    .child(div().w(160).flex_none().truncate().text_size(12).text_color(t.foreground).tooltip(row.dir).child(row.dir))
                    .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).tooltip(row.components).child(row.components))
                    .child(div().w(118).flex_none().truncate().text_size(11.5).text_color(statusColor).child(statusText));
                }),
              ),
          ),
      );
  }

  render() {
    const t = theme();
    const statusColor =
      this.statusLevel === "error" ? t.ansi1 : this.statusLevel === "warning" ? t.ansi3 : t.dim;

    return v_flex()
      .id("apsam-agy-presets")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (this.openMenu !== null) {
          this.openMenu = null;
          cx.notify();
          return;
        }
        if (this.prompt) {
          this.cancelPrompt(cx);
          return;
        }
        if (this.confirmDelete) {
          this.confirmDelete = false;
          cx.notify();
          return;
        }
        if (this.confirmClose) {
          this.confirmClose = false;
          cx.notify();
          return;
        }
        this.requestClose(cx);
      })
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_size(12.5)
      .text_color(t.foreground)
      .child(
        h_flex()
          .flex_none()
          .px(16)
          .py(12)
          .items_center()
          .justify_between()
          .border_b(1)
          .border_color(t.border)
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(div().text_size(15).font_semibold().child("Agy plugin presets"))
              .when(this.dirty, (el) =>
                el.child(div().px(6).py(1).rounded(4).bg(t.ansi3 + "22").text_size(11).text_color(t.ansi3).child("Unsaved")),
              ),
          )
          .child(
            div()
              .id("agy-presets-esc")
              .px(6)
              .py(2)
              .rounded(5)
              .text_size(11)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => this.requestClose(cx))
              .child("Esc"),
          ),
      )
      .child(
        div()
          .flex_1()
          .min_h(0)
          .child(
            h_resizable("apsam-agy-presets-split")
              .size_full()
              .child(resizable_panel().size(240).size_range(200, 340).child(this.presetsPane(t)))
              .child(resizable_panel().child(this.pluginsPane(t))),
          ),
      )
      .when(this.confirmClose, (el) =>
        el.child(
          h_flex()
            .flex_none()
            .px(16)
            .py(10)
            .gap(10)
            .items_center()
            .justify_between()
            .border_t(1)
            .border_color(t.ansi3 + "60")
            .bg(t.ansi3 + "16")
            .child(div().text_size(12.5).text_color(t.foreground).child("Save changes to the agy plugin presets?"))
            .child(
              h_flex()
                .gap(8)
                .child(this.button("agy-close-save", "Save", true, !this.saving, (cx) => this.save(cx, true), t, this.saving))
                .child(this.button("agy-close-discard", "Discard", false, !this.saving, () => closeOverlay(props()?.overlay), t, false, true))
                .child(
                  this.button(
                    "agy-close-cancel",
                    "Cancel",
                    false,
                    !this.saving,
                    (cx) => {
                      this.confirmClose = false;
                      cx.notify();
                    },
                    t,
                  ),
                ),
            ),
        ),
      )
      .child(
        h_flex()
          .flex_none()
          .px(16)
          .py(10)
          .gap(12)
          .items_center()
          .justify_between()
          .border_t(1)
          .border_color(t.border)
          .bg(t.surface)
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(statusColor).tooltip(this.status).child(this.status))
          .child(
            h_flex()
              .flex_none()
              .gap(8)
              .child(this.button("agy-btn-close", "Close", false, !this.saving, (cx) => this.requestClose(cx), t))
              .child(
                this.button(
                  "agy-btn-save",
                  this.saving ? "Saving…" : "Save",
                  true,
                  this.editable && this.dirty && !this.saving,
                  (cx) => this.save(cx, false),
                  t,
                  this.saving,
                ),
              ),
          ),
      );
  }
}
