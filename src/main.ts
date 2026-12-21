import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { readCustomImage } from "./custom-image";
import { cursorSettings } from "./cursor-settings";
import { keyboardSettings } from "./keyboard-settings";
import { soundSettings } from "./sound-settings";
import { defaultConfig, DEFAULT_CONFIG } from "./defaults";
import { activeClick, activeTrail, isTauri } from "./types";
import type { AppConfig, ClickPreset, ClickShape, EffectShape, TrailPreset, TrailShape } from "./types";
import "./style.css";

type Tab = "trail" | "click" | "sound" | "keyboard" | "cursor" | "general" | "about";
type SaveState = "saved" | "saving" | "error";

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <div class="shell">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-mark"><span></span><i></i></div>
        <div><strong>鼠标流光</strong><small>MOUSE GLOW</small></div>
      </div>
      <nav class="nav" aria-label="设置导航">
        <button class="nav-item active" data-tab="trail"><span class="nav-icon">✦</span>拖尾效果</button>
        <button class="nav-item" data-tab="click"><span class="nav-icon">◎</span>点击效果</button>
        <button class="nav-item" data-tab="sound"><span class="nav-icon">♫</span>点击音效</button>
        <button class="nav-item" data-tab="keyboard"><span class="nav-icon">⌨</span>键盘音效</button>
        <button class="nav-item" data-tab="cursor"><span class="nav-icon">↖</span>鼠标指针</button>
        <button class="nav-item" data-tab="general"><span class="nav-icon">⌁</span>通用设置</button>
        <button class="nav-item" data-tab="about"><span class="nav-icon">ⓘ</span>关于与更新</button>
      </nav>
      <div class="sidebar-note">
        <span class="status-dot"></span>
        <div><strong>轻盈运行</strong><small>空闲时自动停止绘制</small></div>
      </div>
      <div class="version" id="version">版本 0.2.0</div>
    </aside>
    <main class="main">
      <header class="topbar">
        <div><h1 id="page-title">拖尾效果</h1><p id="page-subtitle">让每一次移动，都留下恰到好处的光。</p></div>
        <div class="save-state saved" id="save-state"><span></span><b>已自动保存</b></div>
      </header>
      <div id="content" class="content"></div>
    </main>
  </div>
  <div class="toast" id="toast" role="status"></div>
`;

const content = document.querySelector<HTMLDivElement>("#content")!;
const saveState = document.querySelector<HTMLDivElement>("#save-state")!;
let config = defaultConfig();
let desktopPlatform = "web";
let activeTab: Tab = "trail";
let saveTimer = 0;
let toastTimer = 0;

const titles: Record<Tab, [string, string]> = {
  trail: ["拖尾效果", "让每一次移动，都留下恰到好处的光。"],
  click: ["点击效果", "为每一次按下，赋予清晰而轻盈的反馈。"],
  sound: ["点击音效", "为左键单击、左键双击、右击和中键搭配音效。"],
  keyboard: ["键盘音效", "统一设置全体按键，或为选中的按键搭配独立音效。"],
  cursor: ["鼠标指针", "导入喜欢的指针套装，整套使用或逐项自由搭配。"],
  general: ["通用设置", "调整运行方式，在效果与性能之间取得平衡。"],
  about: ["关于与更新", "保持鼠标流光始终处于最新状态。"],
};

const TRAIL_SHAPE_OPTIONS = [
  ["glow", "圆形光点"],
  ["petal", "樱花花瓣"],
  ["ribbon", "流动缎带"],
  ["spark", "四芒星火"],
  ["circuit", "电路光轨"],
  ["rune", "悬浮符文"],
  ["heart", "爱心"],
  ["snowflake", "雪花"],
  ["diamond", "菱形"],
  ["text", "字符 / Emoji"],
  ["image", "自定义图片"],
] as const;
const CLICK_SHAPE_OPTIONS = [
  ["ripple", "扩散圆环"],
  ["star", "五角星芒"],
  ["firefly", "漂浮萤火"],
  ["shard", "棱镜碎片"],
  ["hex", "六边形脉冲"],
  ["magic", "旋转魔法阵"],
  ["heart", "爱心"],
  ["snowflake", "雪花"],
  ["diamond", "菱形"],
  ["text", "字符 / Emoji"],
  ["image", "自定义图片"],
] as const;
const CUSTOM_SHAPE_LABELS = {
  heart: "爱心",
  snowflake: "雪花",
  diamond: "菱形",
  text: "字符 / Emoji",
  image: "自定义图片",
} as const;
const TRAIL_SHAPE_LABELS: Record<TrailShape, string> = {
  glow: "圆形光点",
  petal: "樱花花瓣",
  ribbon: "流动缎带",
  spark: "四芒星火",
  circuit: "电路光轨",
  rune: "悬浮符文",
  ...CUSTOM_SHAPE_LABELS,
};
const CLICK_SHAPE_LABELS: Record<ClickShape, string> = {
  ripple: "扩散圆环",
  star: "五角星芒",
  firefly: "漂浮萤火",
  shard: "棱镜碎片",
  hex: "六边形脉冲",
  magic: "旋转魔法阵",
  ...CUSTOM_SHAPE_LABELS,
};
const SHAPE_SYMBOLS: Record<EffectShape, string> = {
  glow: "●",
  petal: "❀",
  ribbon: "≈",
  spark: "✦",
  circuit: "⌁",
  rune: "ᚱ",
  ripple: "◎",
  star: "★",
  firefly: "•",
  shard: "◆",
  hex: "⬡",
  magic: "✥",
  heart: "♥",
  snowflake: "❄",
  diamond: "◆",
  text: "字",
  image: "▧",
};

function setSaveState(state: SaveState): void {
  saveState.className = `save-state ${state}`;
  saveState.querySelector("b")!.textContent = state === "saved" ? "已自动保存" : state === "saving" ? "正在保存…" : "保存失败";
}

function toast(message: string, error = false): void {
  const element = document.querySelector<HTMLDivElement>("#toast")!;
  element.textContent = message;
  element.className = `toast show${error ? " error" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (element.className = "toast"), 3200);
}

async function loadConfig(): Promise<AppConfig> {
  if (isTauri) return invoke<AppConfig>("get_config");
  const saved = localStorage.getItem("mouse-glow-config");
  if (!saved) return defaultConfig();
  const parsed = JSON.parse(saved) as AppConfig;
  parsed.trails = (parsed.trails ?? []).map((preset) => {
    const fallback = DEFAULT_CONFIG.trails.find((item) => item.id === preset.id) ?? DEFAULT_CONFIG.trails[0];
    return { ...structuredClone(fallback), ...preset, shape: preset.shape ?? fallback.shape };
  });
  parsed.clicks = (parsed.clicks ?? []).map((preset) => {
    const fallback = DEFAULT_CONFIG.clicks.find((item) => item.id === preset.id) ?? DEFAULT_CONFIG.clicks[0];
    return { ...structuredClone(fallback), ...preset, shape: preset.shape ?? fallback.shape };
  });
  if (parsed.trails.length === 0) parsed.trails = structuredClone(DEFAULT_CONFIG.trails);
  if (parsed.clicks.length === 0) parsed.clicks = structuredClone(DEFAULT_CONFIG.clicks);
  parsed.cursor = {
    ...structuredClone(DEFAULT_CONFIG.cursor),
    ...parsed.cursor,
    activeCustomSchemeId: parsed.cursor?.activeCustomSchemeId ?? "",
    customSchemes: parsed.cursor?.customSchemes ?? [],
    disabledRoles: parsed.cursor?.disabledRoles ?? [],
    selections: parsed.cursor?.selections ?? {},
  };
  const keyboard = parsed.sound?.keyboard;
  const defaultKeyboardScheme = DEFAULT_CONFIG.sound.keyboard.schemes[0];
  const keyboardSchemes = (keyboard?.schemes ?? []).map((scheme) => ({
    ...structuredClone(defaultKeyboardScheme),
    ...scheme,
    defaultClip: { ...defaultKeyboardScheme.defaultClip, ...scheme.defaultClip },
    keyClips: Object.fromEntries(Object.entries(scheme.keyClips ?? {}).map(([code, clip]) => [
      code,
      { ...defaultKeyboardScheme.defaultClip, ...clip },
    ])),
  }));
  parsed.sound = {
    ...structuredClone(DEFAULT_CONFIG.sound),
    ...parsed.sound,
    single: { ...DEFAULT_CONFIG.sound.single, ...parsed.sound?.single },
    double: { ...DEFAULT_CONFIG.sound.double, ...parsed.sound?.double },
    right: { ...DEFAULT_CONFIG.sound.right, ...parsed.sound?.right },
    middle: { ...DEFAULT_CONFIG.sound.middle, ...parsed.sound?.middle },
    keyboard: {
      ...structuredClone(DEFAULT_CONFIG.sound.keyboard),
      ...keyboard,
      schemes: keyboardSchemes.length ? keyboardSchemes : structuredClone(DEFAULT_CONFIG.sound.keyboard.schemes),
    },
  };
  if (!parsed.sound.keyboard.schemes.some((scheme) => scheme.id === parsed.sound.keyboard.activeSchemeId)) {
    parsed.sound.keyboard.activeSchemeId = parsed.sound.keyboard.schemes[0].id;
  }
  return parsed;
}

async function persistConfig(): Promise<void> {
  setSaveState("saving");
  try {
    if (isTauri) {
      // 保留当前配置对象，避免保存响应替换配置后，已有控件继续修改旧对象。
      await invoke<AppConfig>("save_config", { config });
    } else {
      localStorage.setItem("mouse-glow-config", JSON.stringify(config));
    }
    setSaveState("saved");
  } catch (error) {
    console.error(error);
    setSaveState("error");
    toast(`设置保存失败：${String(error)}`, true);
  }
}

function changed(scheduleRender = false): void {
  clearTimeout(saveTimer);
  setSaveState("saving");
  saveTimer = window.setTimeout(() => void persistConfig(), 280);
  if (scheduleRender) render();
}

function make<T extends HTMLElement>(tag: string, className = "", text = ""): T {
  const element = document.createElement(tag) as T;
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function rangeControl(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  unit: string,
  onChange: (value: number) => void,
): HTMLElement {
  const wrapper = make<HTMLDivElement>("div", "control range-control");
  const head = make<HTMLDivElement>("div", "control-label");
  head.append(make("label", "", label));
  const number = make<HTMLInputElement>("input", "number-input");
  number.type = "number";
  number.min = String(min);
  number.max = String(max);
  number.step = String(step);
  number.value = String(value);
  const suffix = make<HTMLSpanElement>("span", "unit", unit);
  const valueBox = make<HTMLDivElement>("div", "number-box");
  valueBox.append(number, suffix);
  head.append(valueBox);
  const range = make<HTMLInputElement>("input", "range-input");
  range.type = "range";
  range.min = String(min);
  range.max = String(max);
  range.step = String(step);
  range.value = String(value);
  const update = (raw: string) => {
    const next = Math.max(min, Math.min(max, Number(raw)));
    range.value = String(next);
    number.value = String(next);
    range.style.setProperty("--range-progress", `${((next - min) / (max - min)) * 100}%`);
    onChange(next);
  };
  range.addEventListener("input", () => update(range.value));
  number.addEventListener("change", () => update(number.value));
  range.style.setProperty("--range-progress", `${((value - min) / (max - min)) * 100}%`);
  wrapper.append(head, range);
  return wrapper;
}

function colorControl(label: string, value: string, onChange: (value: string) => void): HTMLElement {
  const wrapper = make<HTMLDivElement>("div", "control inline-control");
  wrapper.append(make("label", "", label));
  const picker = make<HTMLDivElement>("div", "color-picker");
  const input = make<HTMLInputElement>("input");
  input.type = "color";
  input.value = value;
  const code = make<HTMLSpanElement>("span", "color-code", value.toUpperCase());
  input.addEventListener("input", () => {
    code.textContent = input.value.toUpperCase();
    onChange(input.value);
  });
  picker.append(input, code);
  wrapper.append(picker);
  return wrapper;
}

function selectControl<T extends string>(
  label: string,
  value: T,
  options: ReadonlyArray<readonly [T, string]>,
  onChange: (value: T) => void,
): HTMLElement {
  const wrapper = make<HTMLDivElement>("div", "control inline-control");
  wrapper.append(make("label", "", label));
  const select = make<HTMLSelectElement>("select", "shape-select");
  for (const [optionValue, optionLabel] of options) {
    const option = make<HTMLOptionElement>("option", "", optionLabel);
    option.value = optionValue;
    option.selected = optionValue === value;
    select.append(option);
  }
  select.addEventListener("change", () => onChange(select.value as T));
  wrapper.append(select);
  return wrapper;
}

function toggleControl(
  label: string,
  description: string,
  value: boolean,
  onChange: (value: boolean) => void,
): HTMLElement {
  const wrapper = make<HTMLDivElement>("div", "toggle-row");
  const copy = make<HTMLDivElement>("div", "toggle-copy");
  copy.append(make("strong", "", label), make("small", "", description));
  const switchLabel = make<HTMLLabelElement>("label", "switch");
  const input = make<HTMLInputElement>("input");
  input.type = "checkbox";
  input.checked = value;
  input.addEventListener("change", () => onChange(input.checked));
  switchLabel.append(input, make("span", "slider"));
  wrapper.append(copy, switchLabel);
  return wrapper;
}

function particleTextControl(preset: TrailPreset | ClickPreset): HTMLElement {
  const wrapper = make<HTMLDivElement>("div", "control inline-control");
  wrapper.append(make("label", "", "字符 / Emoji"));
  const input = make<HTMLInputElement>("input", "particle-text-input");
  input.value = preset.customText;
  input.maxLength = 16;
  input.placeholder = "✦";
  input.setAttribute("aria-label", "自定义粒子字符，最多四个字符");
  input.addEventListener("input", () => {
    preset.customText = Array.from(input.value.trim()).slice(0, 4).join("") || "✦";
    changed();
  });
  input.addEventListener("change", () => {
    input.value = preset.customText;
  });
  wrapper.append(input);
  return wrapper;
}

function particleImageControl(preset: TrailPreset | ClickPreset): HTMLElement {
  const wrapper = make<HTMLDivElement>("div", "custom-asset");
  const row = make<HTMLDivElement>("div", "custom-asset-row");
  const thumbnail = make<HTMLDivElement>("div", "custom-asset-preview");
  if (preset.customImage) {
    const image = make<HTMLImageElement>("img");
    image.src = preset.customImage;
    image.alt = "当前粒子图案";
    thumbnail.append(image);
  } else {
    thumbnail.append(make("span", "", "▧"));
  }
  const copy = make<HTMLDivElement>("div", "custom-asset-copy");
  copy.append(
    make("strong", "", preset.customImage ? "已导入粒子图案" : "选择本地粒子图案"),
    make("small", "", "支持 SVG、PNG、WebP，最大 512 KB、1024 像素"),
  );
  const actions = make<HTMLDivElement>("div", "custom-asset-actions");
  const file = make<HTMLInputElement>("input", "visually-hidden");
  file.type = "file";
  file.accept = ".svg,.png,.webp,image/svg+xml,image/png,image/webp";
  const importButton = make<HTMLButtonElement>("button", "secondary-button", preset.customImage ? "替换" : "导入");
  importButton.type = "button";
  importButton.addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const selected = file.files?.[0];
    if (!selected) return;
    importButton.disabled = true;
    try {
      preset.customImage = await readCustomImage(selected);
      preset.shape = "image";
      changed(true);
      toast("粒子图案已导入并保存在本机");
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), true);
    } finally {
      importButton.disabled = false;
      file.value = "";
    }
  });
  actions.append(file, importButton);
  if (preset.customImage) {
    const remove = make<HTMLButtonElement>("button", "text-button", "删除");
    remove.type = "button";
    remove.addEventListener("click", () => {
      preset.customImage = "";
      changed(true);
    });
    actions.append(remove);
  }
  row.append(thumbnail, copy, actions);
  wrapper.append(row);
  if (preset.customImage) {
    wrapper.append(toggleControl(
      "保留原图颜色",
      "关闭后使用起始颜色和结束颜色为图片染色",
      preset.originalColor,
      (value) => { preset.originalColor = value; changed(); },
    ));
    if (!("startColor" in preset)) {
      wrapper.append(toggleControl(
        "单个图案显示",
        "在点击位置完整显示一张图案，适合魔法阵；关闭后散成多个粒子",
        preset.singleImage,
        (value) => { preset.singleImage = value; changed(true); },
      ));
    }
  }
  return wrapper;
}

function deletePreset(kind: "trail" | "click", id: string): void {
  const presets = kind === "trail" ? config.trails : config.clicks;
  if (presets.length <= 1) return;
  const index = presets.findIndex((preset) => preset.id === id);
  if (index < 0) return;
  if (!window.confirm(`确定删除预设“${presets[index].name}”吗？此操作不可撤销。`)) return;
  const activeId = kind === "trail" ? config.activeTrailId : config.activeClickId;
  const [removed] = presets.splice(index, 1);
  if (activeId === id) {
    const fallback = presets[Math.min(index, presets.length - 1)];
    if (kind === "trail") config.activeTrailId = fallback.id;
    else config.activeClickId = fallback.id;
  }
  changed(true);
  toast(`已删除预设“${removed.name}”`);
}

function presetEditor(kind: "trail" | "click"): HTMLElement {
  const section = make<HTMLDivElement>("div", "effect-layout");
  const presetPanel = make<HTMLDivElement>("div", "preset-panel");
  const presetHead = make<HTMLDivElement>("div", "panel-heading");
  const presetTitle = make<HTMLDivElement>("div");
  presetTitle.append(make("strong", "", "效果预设"), make("small", "", "选择一种风格，或复制后自由调整"));
  presetHead.append(presetTitle);
  const list = make<HTMLDivElement>("div", "preset-list");
  const presets = kind === "trail" ? config.trails : config.clicks;
  const activeId = kind === "trail" ? config.activeTrailId : config.activeClickId;
  for (const preset of presets) {
    const card = make<HTMLDivElement>("div", `preset-card${preset.id === activeId ? " active" : ""}`);
    const button = make<HTMLButtonElement>("button", "preset-select");
    button.type = "button";
    const colors = "startColor" in preset ? [preset.startColor, preset.endColor] : [preset.color, preset.endColor];
    const shapeLabel = "startColor" in preset ? TRAIL_SHAPE_LABELS[preset.shape] : CLICK_SHAPE_LABELS[preset.shape];
    const symbol = preset.shape === "text" ? preset.customText : SHAPE_SYMBOLS[preset.shape];
    const orb = make<HTMLSpanElement>("span", `preset-orb shape-${preset.shape}`, symbol);
    orb.style.background = `radial-gradient(circle at 35% 35%, ${colors[0]}, ${colors[1]} 65%, transparent 72%)`;
    if (preset.shape === "image" && preset.customImage) {
      orb.textContent = "";
      orb.classList.add("has-image");
      orb.style.backgroundImage = `url("${preset.customImage}")`;
    }
    const text = make<HTMLSpanElement>("span", "preset-name");
    const state = preset.id === activeId ? "正在使用" : "点击使用";
    text.append(make("strong", "", preset.name), make("small", "", `${shapeLabel} · ${state}`));
    button.append(orb, text, make("i", "preset-check", preset.id === activeId ? "✓" : ""));
    button.addEventListener("click", () => {
      if (kind === "trail") config.activeTrailId = preset.id;
      else config.activeClickId = preset.id;
      changed(true);
    });
    card.append(button);
    if (presets.length > 1) {
      const remove = make<HTMLButtonElement>("button", "preset-delete danger-button", "×");
      remove.type = "button";
      remove.title = `删除预设“${preset.name}”`;
      remove.setAttribute("aria-label", `删除预设${preset.name}`);
      remove.addEventListener("click", () => deletePreset(kind, preset.id));
      card.append(remove);
    }
    list.append(card);
  }
  const duplicate = make<HTMLButtonElement>("button", "secondary-button full", "＋ 复制当前预设");
  duplicate.addEventListener("click", () => {
    if (kind === "trail") {
      const copy = structuredClone(activeTrail(config));
      copy.id = `trail-custom-${Date.now()}`;
      copy.name = `${copy.name} 副本`;
      config.trails.push(copy);
      config.activeTrailId = copy.id;
    } else {
      const copy = structuredClone(activeClick(config));
      copy.id = `click-custom-${Date.now()}`;
      copy.name = `${copy.name} 副本`;
      config.clicks.push(copy);
      config.activeClickId = copy.id;
    }
    changed(true);
  });
  presetPanel.append(presetHead, list, duplicate);

  const editor = make<HTMLDivElement>("div", "editor-column");
  const panel = make<HTMLDivElement>("div", "parameters-panel");
  const heading = make<HTMLDivElement>("div", "panel-heading parameter-heading");
  const nameBox = make<HTMLDivElement>("div", "preset-title-edit");
  const name = make<HTMLInputElement>("input", "preset-title-input");
  const current = kind === "trail" ? activeTrail(config) : activeClick(config);
  name.value = current.name;
  name.maxLength = 16;
  name.addEventListener("change", () => {
    current.name = name.value.trim() || "未命名效果";
    changed(true);
  });
  nameBox.append(name, make("span", "edit-badge", "当前预设"));
  const reset = make<HTMLButtonElement>("button", "text-button", "恢复默认");
  reset.addEventListener("click", () => {
    if (kind === "trail") {
      const index = config.trails.findIndex((item) => item.id === config.activeTrailId);
      const original = DEFAULT_CONFIG.trails.find((item) => item.id === config.activeTrailId) ?? DEFAULT_CONFIG.trails[0];
      const replacement = { ...structuredClone(original), id: config.trails[index].id };
      config.trails[index] = replacement;
    } else {
      const index = config.clicks.findIndex((item) => item.id === config.activeClickId);
      const original = DEFAULT_CONFIG.clicks.find((item) => item.id === config.activeClickId) ?? DEFAULT_CONFIG.clicks[0];
      const replacement = { ...structuredClone(original), id: config.clicks[index].id };
      config.clicks[index] = replacement;
    }
    changed(true);
    toast("已恢复此预设的默认参数");
  });
  heading.append(nameBox, reset);
  const grid = make<HTMLDivElement>("div", "controls-grid");
  if (kind === "trail") {
    const preset = activeTrail(config);
    grid.append(
      selectControl<TrailShape>("粒子形状", preset.shape, TRAIL_SHAPE_OPTIONS, (value) => { preset.shape = value; changed(true); }),
      rangeControl("拖尾宽度", preset.width, 4, 64, 1, "px", (value) => { preset.width = value; changed(); }),
      rangeControl("存续时间", preset.lifetime, 150, 2500, 50, "ms", (value) => { preset.lifetime = value; changed(); }),
      rangeControl("辉光强度", preset.glow, 0.2, 2, 0.1, "×", (value) => { preset.glow = value; changed(); }),
      rangeControl("粒子间距", preset.spacing, 2, 40, 1, "px", (value) => { preset.spacing = value; changed(); }),
      rangeControl("扩散速度", preset.spreadSpeed, 0, 120, 1, "px/s", (value) => { preset.spreadSpeed = value; changed(); }),
      rangeControl("旋转速度", preset.rotationSpeed, 0, 12, 0.2, "rad/s", (value) => { preset.rotationSpeed = value; changed(); }),
      rangeControl("大小随机", Math.round(preset.sizeJitter * 100), 0, 75, 5, "%", (value) => { preset.sizeJitter = value / 100; changed(); }),
      rangeControl("重力", preset.gravity, -120, 240, 10, "px/s²", (value) => { preset.gravity = value; changed(); }),
      rangeControl("漂浮幅度", preset.wander, 0, 60, 1, "px", (value) => { preset.wander = value; changed(); }),
      rangeControl("淡出曲线", preset.fadePower, 0.6, 3, 0.1, "×", (value) => { preset.fadePower = value; changed(); }),
      colorControl("起始颜色", preset.startColor, (value) => { preset.startColor = value; changed(); }),
      colorControl("结束颜色", preset.endColor, (value) => { preset.endColor = value; changed(); }),
    );
    if (preset.shape === "text") grid.append(particleTextControl(preset));
  } else {
    const preset = activeClick(config);
    const singleImage = preset.shape === "image" && preset.singleImage;
    grid.append(
      selectControl<ClickShape>("点击形状", preset.shape, CLICK_SHAPE_OPTIONS, (value) => { preset.shape = value; changed(true); }),
      rangeControl(singleImage ? "图案大小" : "扩散范围", preset.radius, 30, 300, 5, "px", (value) => { preset.radius = value; changed(); }),
      rangeControl("持续时间", preset.duration, 150, 2000, 50, "ms", (value) => { preset.duration = value; changed(); }),
      rangeControl("辉光强度", preset.glow, 0.2, 2, 0.1, "×", (value) => { preset.glow = value; changed(); }),
    );
    if (singleImage) {
      grid.append(rangeControl("旋转速度", preset.singleImageRotationSpeed, -12, 12, 0.2, "rad/s", (value) => {
        preset.singleImageRotationSpeed = value;
        changed();
      }));
    } else {
      grid.append(
        rangeControl("元素数量", preset.count, 6, 96, 1, "个", (value) => { preset.count = value; changed(); }),
        rangeControl("大小随机", Math.round(preset.sizeJitter * 100), 0, 75, 5, "%", (value) => { preset.sizeJitter = value / 100; changed(); }),
        rangeControl("重力", preset.gravity, -120, 240, 10, "px/s²", (value) => { preset.gravity = value; changed(); }),
        rangeControl("漂浮幅度", preset.wander, 0, 60, 1, "px", (value) => { preset.wander = value; changed(); }),
      );
    }
    grid.append(
      rangeControl("淡出曲线", preset.fadePower, 0.6, 3, 0.1, "×", (value) => { preset.fadePower = value; changed(); }),
      colorControl("主题色", preset.color, (value) => { preset.color = value; changed(); }),
      colorControl("消散颜色", preset.endColor, (value) => { preset.endColor = value; changed(); }),
    );
    if (preset.shape === "text") grid.append(particleTextControl(preset));
  }
  panel.append(heading, grid);
  const currentPreset = kind === "trail" ? activeTrail(config) : activeClick(config);
  if (currentPreset.shape === "image") panel.append(particleImageControl(currentPreset));
  if (kind === "trail") {
    const preset = activeTrail(config);
    const follow = toggleControl(
      "跟随鼠标移动方向",
      "让粒子朝向跟随拖尾方向，关闭时使用随机角度",
      preset.followMovement,
      (value) => { preset.followMovement = value; changed(); },
    );
    follow.classList.add("particle-follow");
    panel.append(follow);
  }
  if (kind === "click") {
    const preset = activeClick(config);
    const buttons = make<HTMLDivElement>("div", "mouse-buttons");
    buttons.append(make("label", "section-label", "响应鼠标按键"));
    const group = make<HTMLDivElement>("div", "button-group");
    for (const [key, label, symbol] of [["left", "左键", "◖"], ["right", "右键", "◗"], ["middle", "中键", "●"]] as const) {
      const button = make<HTMLButtonElement>("button", `mouse-button${preset[key] ? " active" : ""}`);
      button.innerHTML = `<span>${symbol}</span>${label}<i>${preset[key] ? "✓" : ""}</i>`;
      button.addEventListener("click", () => {
        preset[key] = !preset[key];
        changed(true);
      });
      group.append(button);
    }
    buttons.append(group);
    panel.append(buttons);
  }
  editor.append(panel);
  section.append(presetPanel, editor);
  return section;
}

interface ConfigLocation {
  path: string;
  defaultPath: string;
  isCustom: boolean;
}

function configLocationCard(): HTMLElement {
  const card = make<HTMLDivElement>("div", "settings-card config-location-card");
  const heading = make<HTMLDivElement>("div", "settings-card-head");
  const title = make<HTMLDivElement>("div");
  title.append(make("strong", "", "配置文件"), make("small", "", "全部设置集中保存在一个 config.json 中"));
  heading.append(title, make("span", "settings-icon", "▧"));
  const path = make<HTMLElement>("code", "config-path", "正在读取配置路径…");
  const locationNote = make<HTMLDivElement>("div", "config-location-note");
  const actions = make<HTMLDivElement>("div", "config-location-actions");
  const openButton = make<HTMLButtonElement>("button", "secondary-button", "打开目录");
  const changeButton = make<HTMLButtonElement>("button", "secondary-button", "更改目录");
  const resetButton = make<HTMLButtonElement>("button", "secondary-button", "恢复默认");
  actions.append(openButton, changeButton, resetButton);
  const explanation = make<HTMLParagraphElement>("p", "config-location-explanation", "更改目录会复制当前全部配置并保留旧文件；路径记录和完整备份用于软件更新后自动恢复。");
  card.append(heading, path, locationNote, actions, explanation);

  let currentLocation: ConfigLocation | undefined;
  let busy = false;
  const updateButtons = (): void => {
    openButton.disabled = busy || !isTauri || !currentLocation;
    changeButton.disabled = busy || !isTauri;
    resetButton.disabled = busy || !isTauri || !currentLocation?.isCustom;
  };
  const showLocation = (location: ConfigLocation): void => {
    currentLocation = location;
    path.textContent = location.path;
    path.title = location.path;
    locationNote.textContent = location.isCustom
      ? "当前使用自定义目录，软件更新后会自动沿用此路径。"
      : "当前使用默认位置；程序目录无写入权限时会使用系统用户目录。";
    updateButtons();
  };
  const runAction = async (action: () => Promise<void>): Promise<void> => {
    busy = true;
    updateButtons();
    try {
      await action();
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), true);
    } finally {
      busy = false;
      updateButtons();
    }
  };

  openButton.addEventListener("click", () => runAction(async () => {
    if (!currentLocation) return;
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    await revealItemInDir(currentLocation.path);
  }));
  changeButton.addEventListener("click", () => runAction(async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({
      title: "选择配置文件保存目录",
      directory: true,
      multiple: false,
      canCreateDirectories: true,
      defaultPath: currentLocation?.path,
    });
    if (typeof selected !== "string") return;
    const location = await invoke<ConfigLocation>("set_config_directory", { directory: selected });
    showLocation(location);
    toast("全部配置已保存到新目录，软件更新后会自动沿用");
  }));
  resetButton.addEventListener("click", () => runAction(async () => {
    const location = await invoke<ConfigLocation>("reset_config_directory");
    showLocation(location);
    toast("已恢复默认配置目录，原配置文件仍保留");
  }));

  if (isTauri) {
    void invoke<ConfigLocation>("get_config_location")
      .then(showLocation)
      .catch((error) => {
        path.textContent = "无法读取配置路径";
        locationNote.textContent = String(error);
      });
  } else {
    path.textContent = "网页预览无法读取桌面配置路径";
    locationNote.textContent = "请在桌面应用中管理配置位置。";
  }
  updateButtons();
  return card;
}

function generalSettings(): HTMLElement {
  const wrapper = make<HTMLDivElement>("div", "general-layout");
  const performance = make<HTMLDivElement>("div", "settings-card");
  const performanceHead = make<HTMLDivElement>("div", "settings-card-head");
  const performanceTitle = make<HTMLDivElement>("div");
  performanceTitle.append(make("strong", "", "性能与效果"), make("small", "", "限制绘制帧率可进一步降低 GPU 与 CPU 占用"));
  performanceHead.append(performanceTitle, make("span", "settings-icon", "⌁"));
  performance.append(performanceHead);
  performance.append(
    toggleControl("启用鼠标特效", "关闭后立即清空粒子并停止绘制", config.masterEnabled, (value) => { config.masterEnabled = value; changed(); }),
    toggleControl("启用拖尾", "独立控制鼠标移动拖尾", config.trailEnabled, (value) => { config.trailEnabled = value; changed(); }),
    toggleControl("启用点击效果", "独立控制鼠标点击反馈", config.clickEnabled, (value) => { config.clickEnabled = value; changed(); }),
  );
  const fpsRow = make<HTMLDivElement>("div", "fps-row");
  const fpsCopy = make<HTMLDivElement>("div", "toggle-copy");
  fpsCopy.append(make("strong", "", "渲染帧率"), make("small", "", "日常推荐 60 FPS，低负载设备可选择 30 FPS"));
  const fpsGroup = make<HTMLDivElement>("div", "fps-options");
  for (const fps of [30, 45, 60, 90, 120]) {
    const button = make<HTMLButtonElement>("button", config.fps === fps ? "active" : "", String(fps));
    button.addEventListener("click", () => { config.fps = fps; changed(true); });
    fpsGroup.append(button);
  }
  fpsRow.append(fpsCopy, fpsGroup);
  performance.append(fpsRow);

  const startup = make<HTMLDivElement>("div", "settings-card");
  const startupHead = make<HTMLDivElement>("div", "settings-card-head");
  const startupTitle = make<HTMLDivElement>("div");
  startupTitle.append(make("strong", "", "启动与后台"), make("small", "", "关闭设置窗口不会退出，特效将继续在后台运行"));
  startupHead.append(startupTitle, make("span", "settings-icon", "↻"));
  startup.append(
    startupHead,
    toggleControl("开机自动启动", "登录系统后自动运行鼠标流光", config.launchAtStartup, (value) => { config.launchAtStartup = value; changed(); }),
    toggleControl("静默启动", "开机启动时不显示设置窗口，仅显示托盘图标", config.silentStart, (value) => { config.silentStart = value; changed(); }),
  );
  wrapper.append(performance, startup, configLocationCard());
  if (desktopPlatform === "macos") {
    const permission = make<HTMLDivElement>("div", "settings-card permission-card");
    const heading = make<HTMLDivElement>("div", "settings-card-head");
    const title = make<HTMLDivElement>("div");
    title.append(make("strong", "", "macOS 输入监控权限"), make("small", "", "只读监听鼠标移动、点击和键盘物理键位，不记录输入字符，也不会拦截系统事件"));
    heading.append(title, make("span", "settings-icon", "⌘"));
    const row = make<HTMLDivElement>("div", "permission-row");
    const status = make<HTMLDivElement>("div", "toggle-copy");
    status.append(make("strong", "", "正在检查权限…"), make("small", "", "授权后需要退出并重新打开鼠标流光"));
    const button = make<HTMLButtonElement>("button", "secondary-button", "打开权限设置");
    button.addEventListener("click", async () => {
      await invoke("open_input_settings");
      toast("请在“输入监控”中启用鼠标流光，然后重启应用");
    });
    row.append(status, button);
    permission.append(heading, row);
    wrapper.append(permission);
    void invoke<boolean>("input_permission_granted").then((granted) => {
      status.querySelector("strong")!.textContent = granted ? "权限已授予" : "需要输入监控权限";
    });
  }
  const tip = make<HTMLDivElement>("div", "performance-tip");
  tip.innerHTML = `<span>✦</span><div><strong>低开销设计</strong><p>鼠标事件按 120 Hz 合并，粒子使用固定对象池；无特效时没有绘制循环。高回报率鼠标也不会直接触发逐事件渲染。</p></div>`;
  wrapper.append(tip);
  return wrapper;
}

function aboutSettings(): HTMLElement {
  const wrapper = make<HTMLDivElement>("div", "about-layout");
  const card = make<HTMLDivElement>("div", "about-card");
  const mark = make<HTMLDivElement>("div", "about-mark", "✦");
  const title = make<HTMLHeadingElement>("h2", "", "鼠标流光");
  const version = make<HTMLParagraphElement>("p", "about-version", `Mouse Glow · 版本 ${app.dataset.version ?? "0.2.0"}`);
  const description = make<HTMLParagraphElement>("p", "about-description", "一款轻盈、低占用的 Windows／macOS 鼠标拖尾与点击特效工具。设置保存在本机，不上传任何鼠标轨迹或点击数据。");
  const repository = make<HTMLAnchorElement>("a", "repository-link", "GitHub：github.com/duangdangding/my_mouse ↗");
  repository.href = "https://github.com/duangdangding/my_mouse";
  repository.target = "_blank";
  repository.rel = "noreferrer";
  repository.addEventListener("click", async (event) => {
    if (!isTauri) return;
    event.preventDefault();
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(repository.href);
    } catch (error) {
      console.error(error);
      toast("无法打开 GitHub 仓库，请稍后重试", true);
    }
  });
  const updateButton = make<HTMLButtonElement>("button", "primary-button", "检查更新");
  const status = make<HTMLDivElement>("div", "update-status", "更新由签名安装包保护，下载前会验证发布信息。");
  status.setAttribute("aria-live", "polite");
  const progress = make<HTMLDivElement>("div", "update-progress");
  progress.hidden = true;
  progress.setAttribute("role", "progressbar");
  progress.setAttribute("aria-label", "更新下载进度");
  progress.setAttribute("aria-valuemin", "0");
  progress.setAttribute("aria-valuemax", "100");
  const progressTrack = make<HTMLDivElement>("div", "update-progress-track");
  const progressFill = make<HTMLDivElement>("div", "update-progress-fill");
  progressTrack.append(progressFill);
  const progressMeta = make<HTMLDivElement>("div", "update-progress-meta");
  const progressText = make<HTMLSpanElement>("span", "update-progress-text");
  const progressValue = make<HTMLSpanElement>("span", "update-progress-value");
  progressMeta.append(progressText, progressValue);
  progress.append(progressTrack, progressMeta);

  const formatDownloadSize = (bytes: number): string => (bytes / 1024 / 1024).toFixed(1);
  const renderDownloadProgress = (downloaded: number, total: number): void => {
    const hasTotal = total > 0;
    progressFill.classList.toggle("indeterminate", !hasTotal);
    if (hasTotal) {
      const percent = Math.min(100, Math.max(0, (downloaded / total) * 100));
      progressFill.style.width = `${percent}%`;
      progressText.textContent = `${formatDownloadSize(downloaded)} / ${formatDownloadSize(total)} MB`;
      progressValue.textContent = `${Math.floor(percent)}%`;
      progress.setAttribute("aria-valuenow", String(Math.round(percent)));
    } else {
      progressFill.style.width = "";
      progressText.textContent = downloaded > 0 ? `已下载 ${formatDownloadSize(downloaded)} MB` : "正在准备下载…";
      progressValue.textContent = "";
      progress.removeAttribute("aria-valuenow");
    }
  };

  updateButton.addEventListener("click", async () => {
    if (!isTauri) {
      toast("网页预览不支持软件更新，请在桌面应用中使用");
      return;
    }
    updateButton.disabled = true;
    updateButton.textContent = "正在检查…";
    status.textContent = "正在检查更新…";
    progress.hidden = true;
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const update = await check();
      if (!update) {
        status.textContent = "当前已是最新版本。";
        return;
      }
      status.textContent = `发现新版本 ${update.version}，正在下载…`;
      updateButton.textContent = "正在下载…";
      progress.hidden = false;
      let downloaded = 0;
      let total = 0;
      renderDownloadProgress(downloaded, total);
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
          renderDownloadProgress(downloaded, total);
        }
        if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          renderDownloadProgress(downloaded, total);
        }
        if (event.event === "Finished") {
          if (total <= 0) total = downloaded;
          renderDownloadProgress(downloaded, total);
          status.textContent = "更新已下载，正在安装并重启…";
        }
      });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (error) {
      console.error(error);
      progress.hidden = true;
      status.textContent = `更新失败：${String(error)}`;
    } finally {
      updateButton.disabled = false;
      updateButton.textContent = "检查更新";
    }
  });
  card.append(mark, title, version, description, repository, updateButton, progress, status);
  const privacy = make<HTMLDivElement>("div", "privacy-card");
  privacy.innerHTML = `<strong>本地优先</strong><p>全部配置保存在本机所选目录，路径记录与备份保存在用户应用数据目录。程序不需要网络权限，只有手动检查更新时才会访问发布服务器。</p>`;
  wrapper.append(card, privacy);
  return wrapper;
}

function render(): void {
  const scrollTop = content.scrollTop;
  document.querySelectorAll<HTMLButtonElement>(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.tab === activeTab);
  });
  document.querySelector("#page-title")!.textContent = titles[activeTab][0];
  document.querySelector("#page-subtitle")!.textContent = titles[activeTab][1];
  content.replaceChildren();
  if (activeTab === "trail" || activeTab === "click") content.append(presetEditor(activeTab));
  else if (activeTab === "sound") {
    content.append(soundSettings({ config, changed: () => changed(), toast }));
  } else if (activeTab === "keyboard") {
    content.append(keyboardSettings({ config, changed: () => changed(), toast }));
  } else if (activeTab === "cursor") {
    content.append(cursorSettings({ config, changed: () => changed(), toast }));
  } else if (activeTab === "general") content.append(generalSettings());
  else content.append(aboutSettings());
  content.scrollTop = scrollTop;
}

document.querySelectorAll<HTMLButtonElement>(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    activeTab = button.dataset.tab as Tab;
    render();
  });
});

addEventListener("beforeunload", () => {
  clearTimeout(saveTimer);
  if (isTauri) void invoke("save_config", { config });
});

config = await loadConfig();
if (isTauri) {
  [app.dataset.version, desktopPlatform] = await Promise.all([
    getVersion(),
    invoke<string>("get_platform"),
  ]);
  document.querySelector("#version")!.textContent = `版本 ${app.dataset.version}`;
  await listen("input-permission-required", () => {
    toast("请在 macOS“输入监控”中授权，然后重启鼠标流光", true);
  });
}
render();
if (isTauri) await invoke("main_window_ready");
