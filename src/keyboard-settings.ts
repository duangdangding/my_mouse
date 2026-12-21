import { invoke } from "@tauri-apps/api/core";
import { KEYBOARD_KEY_GROUPS, keyboardKeyLabel } from "./keyboard-keys";
import { preserveContentScroll } from "./scroll";
import { settingsSoundEngine } from "./sound";
import { isTauri } from "./types";
import type {
  AppConfig,
  KeyboardSoundScheme,
  SoundClip,
  SoundImportResult,
  SoundLibrary,
} from "./types";

interface KeyboardSettingsOptions {
  config: AppConfig;
  changed: () => void;
  toast: (message: string, error?: boolean) => void;
}

const MAX_CLIP_MS = 3000;
const MAX_SCHEMES = 24;

function make<T extends HTMLElement>(tag: string, className = "", text = ""): T {
  const element = document.createElement(tag) as T;
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function toggle(value: boolean, label: string, onChange: (value: boolean) => void): HTMLLabelElement {
  const wrapper = make<HTMLLabelElement>("label", "switch");
  wrapper.title = label;
  wrapper.setAttribute("aria-label", label);
  const input = make<HTMLInputElement>("input");
  input.type = "checkbox";
  input.checked = value;
  input.addEventListener("change", () => onChange(input.checked));
  wrapper.append(input, make("span", "slider"));
  return wrapper;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

function emptyClip(): SoundClip {
  return { file: "", startMs: 0, endMs: MAX_CLIP_MS, volume: 0.8 };
}

export function keyboardSettings(options: KeyboardSettingsOptions): HTMLElement {
  const page = make<HTMLDivElement>("div", "sound-page keyboard-page");
  const sound = options.config.sound;
  const keyboard = sound.keyboard;
  const engine = settingsSoundEngine;
  const durations = new Map<string, number>();
  const selectedKeys = new Set<string>();
  let library: SoundLibrary | undefined;
  let loading = false;
  let busy = false;
  let loadError = "";
  let requestSequence = 0;
  let groupFilter = "all";
  let customizedOnly = false;
  let schemeFormMode: "create" | "rename" | undefined;
  let schemeNameDraft = "";
  let focusSchemeName = false;

  const activeScheme = (): KeyboardSoundScheme => keyboard.schemes.find((scheme) => scheme.id === keyboard.activeSchemeId)
    ?? keyboard.schemes[0];
  let groupDraft = structuredClone(activeScheme().defaultClip);

  const update = (): void => {
    options.changed();
    render();
  };

  const refresh = async (): Promise<void> => {
    if (!isTauri) {
      loadError = "网页预览仅展示键盘声音设置，请在桌面应用中导入、试听和使用全局按键声音。";
      render();
      return;
    }
    const sequence = ++requestSequence;
    loading = true;
    loadError = "";
    render();
    try {
      const next = await invoke<SoundLibrary>("get_sound_library", { rootDirectory: sound.rootDirectory });
      if (sequence !== requestSequence) return;
      library = next;
    } catch (error) {
      if (sequence !== requestSequence) return;
      loadError = error instanceof Error ? error.message : String(error);
    } finally {
      if (sequence === requestSequence) {
        loading = false;
        render();
      }
    }
  };

  const runAction = async (action: () => Promise<void>): Promise<void> => {
    if (busy || !isTauri) return;
    busy = true;
    render();
    try {
      await action();
    } catch (error) {
      options.toast(error instanceof Error ? error.message : String(error), true);
    } finally {
      busy = false;
      render();
    }
  };

  const durationKey = (file: string): string => `${sound.rootDirectory}\0${file}`;
  const inspect = async (file: string): Promise<number> => {
    const key = durationKey(file);
    const cached = durations.get(key);
    if (cached) return cached;
    const duration = await engine.durationMs(sound.rootDirectory, file);
    durations.set(key, duration);
    return duration;
  };

  const syncGroupDraft = (): void => {
    const first = selectedKeys.values().next().value as string | undefined;
    const scheme = activeScheme();
    groupDraft = structuredClone(first ? scheme.keyClips[first] ?? scheme.defaultClip : scheme.defaultClip);
  };

  const changeSelection = (code: string): void => {
    if (selectedKeys.has(code)) selectedKeys.delete(code);
    else selectedKeys.add(code);
    syncGroupDraft();
    render();
  };

  const chooseFile = (clip: SoundClip, file: string, save: boolean): void => {
    void runAction(async () => {
      if (!file) {
        Object.assign(clip, emptyClip(), { volume: clip.volume });
      } else {
        const duration = await inspect(file);
        clip.file = file;
        clip.startMs = 0;
        clip.endMs = Math.min(MAX_CLIP_MS, Math.max(1, duration));
        if (save) keyboard.enabled = true;
      }
      if (save) options.changed();
      if (save && file && clip.endMs === MAX_CLIP_MS) {
        const duration = durations.get(durationKey(file)) ?? 0;
        if (duration > MAX_CLIP_MS) options.toast("声音已选择，并自动截取前 3 秒");
      }
    });
  };

  const importInto = (clip: SoundClip, save: boolean): void => {
    void runAction(async () => {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        title: "选择键盘按键声音",
        multiple: false,
        defaultPath: library?.rootDirectory,
        filters: [{ name: "声音文件", extensions: ["wav", "mp3", "m4a", "aac"] }],
      });
      if (typeof selected !== "string") return;
      const result = await invoke<SoundImportResult>("import_sound", {
        rootDirectory: sound.rootDirectory,
        sourcePath: selected,
      });
      library = result.library;
      const duration = await inspect(result.file);
      clip.file = result.file;
      clip.startMs = 0;
      clip.endMs = Math.min(MAX_CLIP_MS, Math.max(1, duration));
      if (save) {
        keyboard.enabled = true;
        options.changed();
      }
      options.toast(duration > MAX_CLIP_MS ? "声音已导入，并自动截取前 3 秒" : "声音已导入");
    });
  };

  const changeStart = (clip: SoundClip, value: number, save: boolean): void => {
    const duration = clip.file ? durations.get(durationKey(clip.file)) ?? Math.max(clip.endMs, MAX_CLIP_MS) : MAX_CLIP_MS;
    const minimum = Math.min(10, Math.max(1, duration));
    const start = clamp(Math.round((Number.isFinite(value) ? value : 0) / 10) * 10, 0, Math.max(0, duration - minimum));
    clip.startMs = start;
    clip.endMs = clamp(clip.endMs, start + minimum, Math.min(duration, start + MAX_CLIP_MS));
    if (save) update();
    else render();
  };

  const changeEnd = (clip: SoundClip, value: number, save: boolean): void => {
    const duration = clip.file ? durations.get(durationKey(clip.file)) ?? Math.max(clip.endMs, MAX_CLIP_MS) : MAX_CLIP_MS;
    const minimum = Math.min(10, Math.max(1, duration));
    clip.endMs = clamp(
      Math.round((Number.isFinite(value) ? value : clip.startMs + MAX_CLIP_MS) / 10) * 10,
      clip.startMs + minimum,
      Math.min(duration, clip.startMs + MAX_CLIP_MS),
    );
    if (save) update();
    else render();
  };

  const clipEditor = (clip: SoundClip, title: string, description: string, save: boolean): HTMLElement => {
    const card = make<HTMLDivElement>("section", "sound-slot keyboard-clip-editor");
    const heading = make<HTMLDivElement>("div", "sound-slot-heading");
    const copy = make<HTMLDivElement>("div");
    copy.append(make("strong", "", title), make("small", "", description));
    heading.append(copy, make("span", "keyboard-clip-limit", "≤ 3 秒"));
    card.append(heading);

    const fileRow = make<HTMLDivElement>("div", "sound-file-row");
    const select = make<HTMLSelectElement>("select", "sound-file-select");
    select.setAttribute("aria-label", `${title}声音文件`);
    select.disabled = busy || loading || !isTauri;
    const empty = make<HTMLOptionElement>("option", "", library?.files.length ? "无声" : "声音库为空，请先导入");
    empty.value = "";
    select.append(empty);
    for (const file of library?.files ?? []) {
      const option = make<HTMLOptionElement>("option", "", `${file.name} · ${formatSize(file.size)}`);
      option.value = file.file;
      option.selected = clip.file === file.file;
      select.append(option);
    }
    if (clip.file && !library?.files.some((file) => file.file === clip.file)) {
      const missing = make<HTMLOptionElement>("option", "", `找不到：${clip.file}`);
      missing.value = clip.file;
      missing.selected = true;
      select.append(missing);
    }
    select.addEventListener("change", () => chooseFile(clip, select.value, save));
    const importButton = make<HTMLButtonElement>("button", "secondary-button", "导入");
    importButton.type = "button";
    importButton.disabled = busy || !isTauri;
    importButton.addEventListener("click", () => importInto(clip, save));
    fileRow.append(select, importButton);
    card.append(fileRow);

    const duration = clip.file ? durations.get(durationKey(clip.file)) : undefined;
    const trim = make<HTMLDivElement>("div", "sound-trim-grid");
    for (const [label, value, handler] of [
      ["开始时间", clip.startMs / 1000, changeStart],
      ["结束时间", clip.endMs / 1000, changeEnd],
    ] as const) {
      const field = make<HTMLLabelElement>("label", "sound-time-field");
      field.append(make("span", "", label));
      const box = make<HTMLDivElement>("div", "sound-time-input");
      const input = make<HTMLInputElement>("input");
      input.type = "number";
      input.min = "0";
      input.step = "0.01";
      input.value = value.toFixed(2);
      input.disabled = busy || !clip.file || !isTauri;
      input.setAttribute("aria-label", `${title}${label}，单位秒`);
      input.addEventListener("change", () => handler(clip, Number(input.value) * 1000, save));
      box.append(input, make("span", "", "秒"));
      field.append(box);
      trim.append(field);
    }
    card.append(trim);
    const detail = make<HTMLDivElement>("div", "sound-clip-detail");
    detail.append(
      make("span", "", duration ? `原声 ${(duration / 1000).toFixed(2)} 秒` : clip.file ? "原声时长将在选择后读取" : "未选择声音"),
      make("strong", "", `播放 ${(Math.max(0, clip.endMs - clip.startMs) / 1000).toFixed(2)} 秒`),
    );
    card.append(detail);

    const volumeRow = make<HTMLDivElement>("div", "sound-volume-row");
    volumeRow.append(make("label", "", "音效音量"));
    const volume = make<HTMLInputElement>("input", "range-input");
    volume.type = "range";
    volume.min = "0";
    volume.max = "100";
    volume.step = "1";
    volume.value = String(Math.round(clip.volume * 100));
    volume.disabled = busy || !clip.file;
    const volumeValue = make("span", "sound-volume-value", `${volume.value}%`);
    volume.style.setProperty("--range-progress", `${volume.value}%`);
    volume.addEventListener("input", () => {
      clip.volume = Number(volume.value) / 100;
      volumeValue.textContent = `${volume.value}%`;
      volume.style.setProperty("--range-progress", `${volume.value}%`);
      if (save) options.changed();
    });
    volumeRow.append(volume, volumeValue);
    card.append(volumeRow);

    const actions = make<HTMLDivElement>("div", "sound-slot-actions");
    const preview = make<HTMLButtonElement>("button", "secondary-button", "▶ 试听裁剪片段");
    preview.type = "button";
    preview.disabled = busy || !clip.file || !isTauri;
    preview.addEventListener("click", () => void runAction(async () => {
      await engine.previewKeyboard(sound, clip);
    }));
    const clear = make<HTMLButtonElement>("button", "text-button", "设为无声");
    clear.type = "button";
    clear.disabled = busy || !clip.file;
    clear.title = save ? "所有未单独设置的按键将不再播放声音" : "应用后，选中的按键将单独保持静音";
    clear.addEventListener("click", () => chooseFile(clip, "", save));
    actions.append(preview, clear);
    card.append(actions);
    return card;
  };

  const resourceCard = (): HTMLElement => {
    const card = make<HTMLDivElement>("div", "settings-card sound-resource-card");
    const heading = make<HTMLDivElement>("div", "settings-card-head");
    const title = make<HTMLDivElement>("div");
    title.append(make("strong", "", "共享声音资源目录"), make("small", "", "鼠标和键盘共用 WAV、MP3、M4A、AAC 声音库；单个文件最大 32 MB"));
    heading.append(title, make("span", "settings-icon", "♫"));
    const path = make<HTMLElement>("code", "config-path", loading ? "正在读取声音目录…" : library?.rootDirectory ?? "网页预览无法读取桌面声音目录");
    path.title = library?.rootDirectory ?? "";
    const note = make<HTMLParagraphElement>("p", "sound-resource-note", library
      ? `已发现 ${library.files.length} 个声音文件${library.isCustom ? "，当前使用自定义目录。" : "，当前使用默认目录。"}`
      : "导入时会复制音频并保留原文件，所有声音和按键配置仅保存在本机。");
    const actions = make<HTMLDivElement>("div", "sound-resource-actions");
    const openButton = make<HTMLButtonElement>("button", "secondary-button", "打开目录");
    const changeButton = make<HTMLButtonElement>("button", "secondary-button", "更改目录");
    const resetButton = make<HTMLButtonElement>("button", "secondary-button", "恢复默认");
    const refreshButton = make<HTMLButtonElement>("button", "text-button", "刷新列表");
    for (const button of [openButton, changeButton, refreshButton]) {
      button.type = "button";
      button.disabled = busy || !isTauri;
    }
    openButton.disabled ||= !library;
    resetButton.type = "button";
    resetButton.disabled = busy || !isTauri || !library?.isCustom;
    openButton.addEventListener("click", () => void runAction(async () => {
      if (!library) return;
      const { openPath } = await import("@tauri-apps/plugin-opener");
      await openPath(library.rootDirectory);
    }));
    changeButton.addEventListener("click", () => void runAction(async () => {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        title: "选择共享声音资源目录",
        directory: true,
        multiple: false,
        canCreateDirectories: true,
        defaultPath: library?.rootDirectory,
      });
      if (typeof selected !== "string") return;
      sound.rootDirectory = selected;
      library = await invoke<SoundLibrary>("get_sound_library", { rootDirectory: selected });
      loadError = "";
      update();
      options.toast("共享声音资源目录已更改");
    }));
    resetButton.addEventListener("click", () => void runAction(async () => {
      sound.rootDirectory = "";
      library = await invoke<SoundLibrary>("get_sound_library", { rootDirectory: "" });
      loadError = "";
      update();
      options.toast("已恢复默认声音目录，原目录和文件仍保留");
    }));
    refreshButton.addEventListener("click", () => void refresh());
    actions.append(openButton, changeButton, resetButton, refreshButton);
    card.append(heading, path, note, actions);
    return card;
  };

  const masterCard = (): HTMLElement => {
    const card = make<HTMLDivElement>("div", "settings-card sound-master-card");
    const row = make<HTMLDivElement>("div", "sound-master-row");
    const copy = make<HTMLDivElement>("div", "toggle-copy");
    copy.append(make("strong", "", "启用键盘按键声音"), make("small", "", "独立于鼠标声音；受“通用设置 → 启用鼠标特效”总开关控制"));
    row.append(copy, toggle(keyboard.enabled, "启用键盘按键声音", (value) => {
      keyboard.enabled = value;
      update();
    }));
    const volumeLabel = make<HTMLLabelElement>("label", "sound-master-setting keyboard-master-volume");
    volumeLabel.append(make("span", "", "键盘总音量"));
    const volume = make<HTMLInputElement>("input", "range-input");
    volume.type = "range";
    volume.min = "0";
    volume.max = "100";
    volume.value = String(Math.round(keyboard.volume * 100));
    volume.style.setProperty("--range-progress", `${keyboard.volume * 100}%`);
    const value = make("b", "", `${volume.value}%`);
    volume.addEventListener("input", () => {
      keyboard.volume = Number(volume.value) / 100;
      value.textContent = `${volume.value}%`;
      volume.style.setProperty("--range-progress", `${volume.value}%`);
      options.changed();
    });
    volumeLabel.append(volume, value);
    card.append(row, volumeLabel);
    return card;
  };

  const uniqueSchemeId = (): string => {
    const base = `keyboard-scheme-${Date.now().toString(36)}`;
    let id = base;
    let suffix = 2;
    while (keyboard.schemes.some((scheme) => scheme.id === id)) id = `${base}-${suffix++}`;
    return id;
  };

  const schemeCard = (): HTMLElement => {
    const card = make<HTMLDivElement>("div", "settings-card keyboard-scheme-card");
    const head = make<HTMLDivElement>("div", "settings-card-head");
    const title = make<HTMLDivElement>("div");
    title.append(make("strong", "", "声音方案"), make("small", "", "每套方案独立保存全体声音和按键覆盖，修改会自动保存到当前方案"));
    head.append(title, make("span", "keyboard-scheme-count", `${keyboard.schemes.length} / ${MAX_SCHEMES}`));
    const controls = make<HTMLDivElement>("div", "keyboard-scheme-controls");
    const select = make<HTMLSelectElement>("select", "cursor-custom-scheme-select");
    select.setAttribute("aria-label", "当前键盘声音方案");
    select.disabled = busy;
    for (const scheme of keyboard.schemes) {
      const option = make<HTMLOptionElement>("option", "", scheme.name);
      option.value = scheme.id;
      option.selected = scheme.id === activeScheme().id;
      select.append(option);
    }
    select.addEventListener("change", () => {
      keyboard.activeSchemeId = select.value;
      selectedKeys.clear();
      schemeFormMode = undefined;
      syncGroupDraft();
      update();
    });
    const actions = make<HTMLDivElement>("div", "cursor-custom-scheme-actions");
    const create = make<HTMLButtonElement>("button", "secondary-button", "复制为新方案");
    const rename = make<HTMLButtonElement>("button", "secondary-button", "重命名");
    const remove = make<HTMLButtonElement>("button", "text-button danger-button", "删除");
    for (const button of [create, rename, remove]) button.type = "button";
    create.disabled = busy || keyboard.schemes.length >= MAX_SCHEMES;
    rename.disabled = busy;
    remove.disabled = busy || keyboard.schemes.length <= 1;
    create.addEventListener("click", () => {
      schemeFormMode = "create";
      schemeNameDraft = `${activeScheme().name} 副本`.slice(0, 16);
      focusSchemeName = true;
      render();
    });
    rename.addEventListener("click", () => {
      schemeFormMode = "rename";
      schemeNameDraft = activeScheme().name;
      focusSchemeName = true;
      render();
    });
    remove.addEventListener("click", () => {
      if (keyboard.schemes.length <= 1 || !window.confirm(`确定删除声音方案“${activeScheme().name}”吗？`)) return;
      const index = keyboard.schemes.findIndex((scheme) => scheme.id === activeScheme().id);
      keyboard.schemes.splice(index, 1);
      keyboard.activeSchemeId = keyboard.schemes[Math.max(0, index - 1)].id;
      selectedKeys.clear();
      syncGroupDraft();
      update();
      options.toast("声音方案已删除");
    });
    actions.append(create, rename, remove);
    controls.append(select, actions);
    card.append(head, controls);
    const status = make<HTMLDivElement>("div", "keyboard-scheme-status");
    status.append(
      make("span", "", `当前方案：${activeScheme().name}`),
      make("small", "", `${Object.keys(activeScheme().keyClips).length} 个按键有独立设置`),
    );
    card.append(status);
    if (schemeFormMode) {
      const form = make<HTMLFormElement>("form", "cursor-custom-scheme-form");
      const input = make<HTMLInputElement>("input", "cursor-scheme-name-input");
      input.value = schemeNameDraft;
      input.maxLength = 16;
      input.placeholder = "输入方案名称";
      input.setAttribute("aria-label", "声音方案名称");
      input.addEventListener("input", () => { schemeNameDraft = input.value; });
      const confirm = make<HTMLButtonElement>("button", "primary-button", schemeFormMode === "create" ? "创建" : "保存");
      confirm.type = "submit";
      const cancel = make<HTMLButtonElement>("button", "secondary-button", "取消");
      cancel.type = "button";
      cancel.addEventListener("click", () => { schemeFormMode = undefined; render(); });
      form.append(input, confirm, cancel);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const name = schemeNameDraft.trim();
        if (!name) {
          options.toast("请输入方案名称", true);
          return;
        }
        if (schemeFormMode === "create") {
          if (keyboard.schemes.length >= MAX_SCHEMES) return;
          const copy = structuredClone(activeScheme());
          copy.id = uniqueSchemeId();
          copy.name = name;
          keyboard.schemes.push(copy);
          keyboard.activeSchemeId = copy.id;
          selectedKeys.clear();
          syncGroupDraft();
          options.toast("已复制当前设置为新方案");
        } else {
          activeScheme().name = name;
        }
        schemeFormMode = undefined;
        update();
      });
      card.append(form);
      if (focusSchemeName) {
        focusSchemeName = false;
        queueMicrotask(() => {
          input.focus({ preventScroll: true });
          input.select();
        });
      }
    }
    return card;
  };

  const filteredGroups = () => KEYBOARD_KEY_GROUPS.filter((group) => groupFilter === "all" || group.id === groupFilter)
    .map((group) => ({
      ...group,
      keys: group.keys.filter((key) => !customizedOnly || activeScheme().keyClips[key.code] !== undefined),
    }))
    .filter((group) => group.keys.length > 0);

  const keySelectionCard = (): HTMLElement => {
    const card = make<HTMLDivElement>("div", "settings-card sound-target-card keyboard-target-card");
    const head = make<HTMLDivElement>("div", "sound-target-head");
    const copy = make<HTMLDivElement>("div");
    copy.append(make("strong", "", "按键独立声音"), make("small", "", "点击按键可多选，再一次性应用相同声音；只选一个按键即可单独设置"));
    head.append(copy, make("span", "keyboard-selected-count", `已选 ${selectedKeys.size} 键`));
    card.append(head);

    const toolbar = make<HTMLDivElement>("div", "keyboard-key-toolbar");
    const filter = make<HTMLSelectElement>("select", "keyboard-group-filter");
    filter.setAttribute("aria-label", "筛选按键分组");
    filter.disabled = busy;
    for (const [id, label] of [["all", "全部按键"], ...KEYBOARD_KEY_GROUPS.map((group) => [group.id, group.label] as const)] as const) {
      const option = make<HTMLOptionElement>("option", "", label);
      option.value = id;
      option.selected = groupFilter === id;
      filter.append(option);
    }
    filter.addEventListener("change", () => { groupFilter = filter.value; render(); });
    const customFilter = make<HTMLButtonElement>("button", `secondary-button${customizedOnly ? " active" : ""}`, "仅看已自定义");
    customFilter.type = "button";
    customFilter.disabled = busy;
    customFilter.setAttribute("aria-pressed", String(customizedOnly));
    customFilter.addEventListener("click", () => { customizedOnly = !customizedOnly; render(); });
    const selectAll = make<HTMLButtonElement>("button", "secondary-button", "全选当前");
    const clear = make<HTMLButtonElement>("button", "text-button", "清空选择");
    selectAll.type = "button";
    clear.type = "button";
    selectAll.disabled = busy;
    selectAll.addEventListener("click", () => {
      for (const group of filteredGroups()) for (const key of group.keys) selectedKeys.add(key.code);
      syncGroupDraft();
      render();
    });
    clear.disabled = busy || selectedKeys.size === 0;
    clear.addEventListener("click", () => { selectedKeys.clear(); syncGroupDraft(); render(); });
    toolbar.append(filter, customFilter, selectAll, clear);
    card.append(toolbar);

    const groupsContainer = make<HTMLDivElement>("div", "keyboard-key-groups");
    for (const group of filteredGroups()) {
      const section = make<HTMLDivElement>("section", "keyboard-key-group");
      section.append(make("h3", "", group.label));
      const grid = make<HTMLDivElement>("div", "keyboard-key-grid");
      for (const key of group.keys) {
        const customized = activeScheme().keyClips[key.code] !== undefined;
        const button = make<HTMLButtonElement>("button", "keyboard-key", key.label);
        button.type = "button";
        button.disabled = busy;
        button.classList.toggle("selected", selectedKeys.has(key.code));
        button.classList.toggle("customized", customized);
        button.setAttribute("aria-pressed", String(selectedKeys.has(key.code)));
        const clip = activeScheme().keyClips[key.code];
        button.title = `${key.code}${clip ? ` · ${clip.file || "独立静音"}` : " · 使用全体声音"}`;
        if (customized) button.append(make("i", "keyboard-key-badge", selectedKeys.has(key.code) ? "✓" : "•"));
        button.addEventListener("click", () => changeSelection(key.code));
        grid.append(button);
      }
      section.append(grid);
      groupsContainer.append(section);
    }
    if (!groupsContainer.childElementCount) {
      groupsContainer.append(make("div", "keyboard-empty", "当前筛选下没有已自定义的按键"));
    }
    card.append(groupsContainer);

    if (selectedKeys.size) {
      const labels = Array.from(selectedKeys).slice(0, 5).map(keyboardKeyLabel).join("、");
      const suffix = selectedKeys.size > 5 ? ` 等 ${selectedKeys.size} 个按键` : "";
      const editor = clipEditor(
        groupDraft,
        `设置 ${selectedKeys.size} 个选中按键`,
        `以第一个选中按键的当前声音为基础：${labels}${suffix}`,
        false,
      );
      const applyBar = make<HTMLDivElement>("div", "keyboard-apply-bar");
      const apply = make<HTMLButtonElement>("button", "primary-button", `应用到 ${selectedKeys.size} 个按键`);
      const restore = make<HTMLButtonElement>("button", "secondary-button", "恢复全体声音");
      apply.type = "button";
      restore.type = "button";
      apply.disabled = busy;
      restore.disabled = busy;
      apply.addEventListener("click", () => {
        for (const code of selectedKeys) activeScheme().keyClips[code] = structuredClone(groupDraft);
        keyboard.enabled = true;
        update();
        options.toast(`已应用声音到 ${selectedKeys.size} 个按键`);
      });
      restore.title = "删除这些按键的独立设置，恢复使用全体默认声音";
      restore.addEventListener("click", () => {
        for (const code of selectedKeys) delete activeScheme().keyClips[code];
        syncGroupDraft();
        update();
        options.toast("选中按键已恢复使用全体声音");
      });
      applyBar.append(apply, restore);
      editor.append(applyBar);
      card.append(editor);
    } else {
      card.append(make("div", "keyboard-selection-empty", "从上方选择一个或多个按键。带圆点的按键已有独立设置，选择“无声”并应用可让指定按键单独静音。"));
    }
    const tip = make<HTMLDivElement>("div", "sound-trim-tip");
    tip.append(make("span", "", "✂"), make("p", "", "键盘声音按下时立即播放，每段最长 3 秒。独立设置优先于全体声音；恢复全体声音会删除按键覆盖，独立静音则会保留一条无声覆盖。自动重复按键会连续播放，并发音源过多时自动停止最早的一段。"));
    card.append(tip);
    return card;
  };

  const render = (): void => preserveContentScroll(page, () => {
    page.replaceChildren(resourceCard());
    if (loadError) page.append(make("div", "sound-error", loadError));
    page.append(masterCard(), schemeCard());
    const unified = make<HTMLDivElement>("div", "settings-card sound-target-card keyboard-unified-card");
    const head = make<HTMLDivElement>("div", "sound-target-head");
    const copy = make<HTMLDivElement>("div");
    copy.append(make("strong", "", "全体按键统一声音"), make("small", "", "所有没有独立设置的按键都使用这段声音；修改后直接保存到当前方案"));
    head.append(copy);
    unified.append(head, clipEditor(activeScheme().defaultClip, "全体默认声音", "统一设置全部按键的基础声音", true));
    page.append(unified, keySelectionCard());
  });

  render();
  void refresh();
  return page;
}
