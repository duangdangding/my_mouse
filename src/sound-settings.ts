import { invoke } from "@tauri-apps/api/core";
import { preserveContentScroll } from "./scroll";
import { settingsSoundEngine } from "./sound";
import { isTauri } from "./types";
import type { AppConfig, SoundClip, SoundImportResult, SoundLibrary } from "./types";

interface SoundSettingsOptions {
  config: AppConfig;
  changed: () => void;
  toast: (message: string, error?: boolean) => void;
}

type SoundKind = "single" | "double" | "right" | "middle";

const SOUND_KIND_META: Record<SoundKind, { title: string; description: string }> = {
  single: { title: "左键单击", description: "一次按下左键，超过双击间隔时播放" },
  double: { title: "左键双击", description: "左键在双击间隔内再次按下时播放" },
  right: { title: "右击", description: "按下鼠标右键时立即播放" },
  middle: { title: "中键", description: "按下鼠标中键或滚轮时立即播放" },
};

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

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function soundSettings(options: SoundSettingsOptions): HTMLElement {
  const page = make<HTMLDivElement>("div", "sound-page");
  const sound = options.config.sound;
  const engine = settingsSoundEngine;
  const durations = new Map<string, number>();
  let library: SoundLibrary | undefined;
  let loading = false;
  let busy = false;
  let loadError = "";
  let requestSequence = 0;

  const update = (): void => {
    options.changed();
    render();
  };

  const refresh = async (): Promise<void> => {
    if (!isTauri) {
      loadError = "网页预览仅展示音效设置布局，请在桌面应用中导入和试听。";
      render();
      return;
    }
    const sequence = ++requestSequence;
    loading = true;
    loadError = "";
    render();
    try {
      const next = await invoke<SoundLibrary>("get_sound_library", {
        rootDirectory: sound.rootDirectory,
      });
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

  const mutableClip = (kind: SoundKind): SoundClip => sound[kind];

  const chooseFile = (kind: SoundKind, file: string): void => {
    void runAction(async () => {
      const clip = mutableClip(kind);
      if (!file) {
        clip.file = "";
        clip.startMs = 0;
        clip.endMs = 5000;
        update();
        return;
      }
      const duration = await inspect(file);
      clip.file = file;
      clip.startMs = 0;
      clip.endMs = Math.min(5000, Math.max(1, duration));
      sound.enabled = true;
      update();
    });
  };

  const importInto = (kind: SoundKind): void => {
    void runAction(async () => {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        title: "选择鼠标点击音效",
        multiple: false,
        defaultPath: library?.rootDirectory,
        filters: [{ name: "音效文件", extensions: ["wav", "mp3", "m4a", "aac"] }],
      });
      if (typeof selected !== "string") return;
      const result = await invoke<SoundImportResult>("import_sound", {
        rootDirectory: sound.rootDirectory,
        sourcePath: selected,
      });
      library = result.library;
      const duration = await inspect(result.file);
      const clip = mutableClip(kind);
      clip.file = result.file;
      clip.startMs = 0;
      clip.endMs = Math.min(5000, Math.max(1, duration));
      sound.enabled = true;
      update();
      options.toast(duration > 5000 ? "音效已导入，并自动截取前 5 秒" : "音效已导入");
    });
  };

  const changeStart = (kind: SoundKind, value: number): void => {
    const clip = mutableClip(kind);
    const duration = clip.file ? durations.get(durationKey(clip.file)) ?? Math.max(clip.endMs, 5000) : 5000;
    const start = Math.round(clamp(Number.isFinite(value) ? value : 0, 0, Math.max(0, duration - 10)) / 10) * 10;
    clip.startMs = start;
    clip.endMs = clamp(clip.endMs, start + 10, Math.min(duration, start + 5000));
    update();
  };

  const changeEnd = (kind: SoundKind, value: number): void => {
    const clip = mutableClip(kind);
    const duration = clip.file ? durations.get(durationKey(clip.file)) ?? Math.max(clip.endMs, 5000) : 5000;
    clip.endMs = Math.round(clamp(
      Number.isFinite(value) ? value : clip.startMs + 5000,
      clip.startMs + 10,
      Math.min(duration, clip.startMs + 5000),
    ) / 10) * 10;
    update();
  };

  const soundSlot = (kind: SoundKind): HTMLElement => {
    const meta = SOUND_KIND_META[kind];
    const clip = sound[kind];
    const card = make<HTMLDivElement>("section", "sound-slot");
    const heading = make<HTMLDivElement>("div", "sound-slot-heading");
    const title = make<HTMLDivElement>("div");
    title.append(make("strong", "", meta.title), make("small", "", meta.description));
    heading.append(title);
    card.append(heading);

    const fileRow = make<HTMLDivElement>("div", "sound-file-row");
    const select = make<HTMLSelectElement>("select", "sound-file-select");
    select.setAttribute("aria-label", `${meta.title}音效文件`);
    select.disabled = busy || loading || !isTauri;
    const empty = make<HTMLOptionElement>("option", "", library?.files.length ? "无声" : "音效库为空，请先导入");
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
    select.addEventListener("change", () => chooseFile(kind, select.value));
    const importButton = make<HTMLButtonElement>("button", "secondary-button", "导入");
    importButton.type = "button";
    importButton.disabled = busy || !isTauri;
    importButton.addEventListener("click", () => importInto(kind));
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
      input.setAttribute("aria-label", `${meta.title}${label}，单位秒`);
      input.addEventListener("change", () => handler(kind, Number(input.value) * 1000));
      box.append(input, make("span", "", "秒"));
      field.append(box);
      trim.append(field);
    }
    card.append(trim);
    const detail = make<HTMLDivElement>("div", "sound-clip-detail");
    const selectedDuration = Math.max(0, clip.endMs - clip.startMs) / 1000;
    detail.append(
      make("span", "", duration ? `原声 ${(duration / 1000).toFixed(2)} 秒` : clip.file ? "原声时长将在选择后读取" : "未选择音效"),
      make("strong", "", `播放 ${selectedDuration.toFixed(2)} 秒`),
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
    const updateVolume = (): void => {
      mutableClip(kind).volume = Number(volume.value) / 100;
      volumeValue.textContent = `${volume.value}%`;
      volume.style.setProperty("--range-progress", `${volume.value}%`);
      options.changed();
    };
    volume.addEventListener("input", updateVolume);
    volume.style.setProperty("--range-progress", `${volume.value}%`);
    volumeRow.append(volume, volumeValue);
    card.append(volumeRow);

    const actions = make<HTMLDivElement>("div", "sound-slot-actions");
    const preview = make<HTMLButtonElement>("button", "secondary-button", "▶ 试听裁剪片段");
    preview.type = "button";
    preview.disabled = busy || !clip.file || !isTauri;
    preview.addEventListener("click", () => void runAction(async () => {
      await engine.preview(sound, sound[kind]);
    }));
    const clear = make<HTMLButtonElement>("button", "text-button", "清除音效");
    clear.type = "button";
    clear.disabled = busy || !clip.file;
    clear.title = "只清除此设置，不删除目录中的音频文件";
    clear.addEventListener("click", () => chooseFile(kind, ""));
    actions.append(preview, clear);
    card.append(actions);
    return card;
  };

  const resourceCard = (): HTMLElement => {
    const card = make<HTMLDivElement>("div", "settings-card sound-resource-card");
    const heading = make<HTMLDivElement>("div", "settings-card-head");
    const title = make<HTMLDivElement>("div");
    title.append(make("strong", "", "音效资源目录"), make("small", "", "支持 WAV、MP3、M4A、AAC，单个文件最大 32 MB；导入时会复制文件，原文件保留"));
    heading.append(title, make("span", "settings-icon", "♫"));
    const path = make<HTMLElement>("code", "config-path", loading ? "正在读取音效目录…" : library?.rootDirectory ?? "网页预览无法读取桌面音效目录");
    path.title = library?.rootDirectory ?? "";
    const note = make<HTMLParagraphElement>("p", "sound-resource-note", library
      ? `已发现 ${library.files.length} 个音效文件${library.isCustom ? "，当前使用自定义目录。" : "，当前使用默认目录。"}`
      : "可把所有鼠标音效集中存放到自己指定的本地目录。音效文件和裁剪设置都不会上传。");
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
        title: "选择音效资源目录",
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
      options.toast("音效资源目录已更改");
    }));
    resetButton.addEventListener("click", () => void runAction(async () => {
      sound.rootDirectory = "";
      library = await invoke<SoundLibrary>("get_sound_library", { rootDirectory: "" });
      loadError = "";
      update();
      options.toast("已恢复默认音效目录，原目录和文件仍保留");
    }));
    refreshButton.addEventListener("click", () => void refresh());
    actions.append(openButton, changeButton, resetButton, refreshButton);
    card.append(heading, path, note, actions);
    return card;
  };

  const render = (): void => preserveContentScroll(page, () => {
    page.replaceChildren();
    page.append(resourceCard());
    if (loadError) page.append(make("div", "sound-error", loadError));

    const master = make<HTMLDivElement>("div", "settings-card sound-master-card");
    const masterRow = make<HTMLDivElement>("div", "sound-master-row");
    const masterCopy = make<HTMLDivElement>("div", "toggle-copy");
    masterCopy.append(make("strong", "", "启用鼠标点击音效"), make("small", "", "独立于点击视觉特效；受“通用设置 → 启用鼠标特效”总开关控制"));
    masterRow.append(masterCopy, toggle(sound.enabled, "启用鼠标点击音效", (value) => {
      sound.enabled = value;
      update();
    }));
    const settings = make<HTMLDivElement>("div", "sound-master-settings");
    const volumeLabel = make<HTMLLabelElement>("label", "sound-master-setting");
    volumeLabel.append(make("span", "", "总音量"));
    const masterVolume = make<HTMLInputElement>("input", "range-input");
    masterVolume.type = "range";
    masterVolume.min = "0";
    masterVolume.max = "100";
    masterVolume.value = String(Math.round(sound.volume * 100));
    masterVolume.style.setProperty("--range-progress", `${sound.volume * 100}%`);
    const masterVolumeValue = make("b", "", `${masterVolume.value}%`);
    masterVolume.addEventListener("input", () => {
      sound.volume = Number(masterVolume.value) / 100;
      masterVolumeValue.textContent = `${masterVolume.value}%`;
      masterVolume.style.setProperty("--range-progress", `${masterVolume.value}%`);
      options.changed();
    });
    volumeLabel.append(masterVolume, masterVolumeValue);
    const intervalLabel = make<HTMLLabelElement>("label", "sound-master-setting");
    intervalLabel.append(make("span", "", "双击判定间隔"));
    const interval = make<HTMLInputElement>("input", "range-input");
    interval.type = "range";
    interval.min = "100";
    interval.max = "600";
    interval.step = "10";
    interval.value = String(sound.doubleClickInterval);
    interval.style.setProperty("--range-progress", `${((sound.doubleClickInterval - 100) / 500) * 100}%`);
    const intervalValue = make("b", "", `${sound.doubleClickInterval} ms`);
    interval.addEventListener("input", () => {
      sound.doubleClickInterval = Number(interval.value);
      intervalValue.textContent = `${interval.value} ms`;
      interval.style.setProperty("--range-progress", `${((sound.doubleClickInterval - 100) / 500) * 100}%`);
      options.changed();
    });
    intervalLabel.append(interval, intervalValue);
    settings.append(volumeLabel, intervalLabel);
    master.append(masterRow, settings);
    page.append(master);

    const targetCard = make<HTMLDivElement>("div", "settings-card sound-target-card");
    const targetHead = make<HTMLDivElement>("div", "sound-target-head");
    const targetCopy = make<HTMLDivElement>("div");
    targetCopy.append(make("strong", "", "鼠标按键音效"), make("small", "", "分别配置左键单击、左键双击、右击和中键；每种操作独立选择音频、音量和裁剪区间"));
    targetHead.append(targetCopy);
    targetCard.append(targetHead);
    const slots = make<HTMLDivElement>("div", "sound-slot-grid");
    slots.append(soundSlot("single"), soundSlot("double"), soundSlot("right"), soundSlot("middle"));
    targetCard.append(slots);
    const tip = make<HTMLDivElement>("div", "sound-trim-tip");
    tip.append(make("span", "", "✂"), make("p", "", "每段音效最长播放 5 秒。导入长音频时默认截取前 5 秒，可调整开始与结束时间；清除设置不会删除音频文件。为区分左键双击，左键单击音会等待所选双击间隔后播放；右击和中键立即播放。"));
    targetCard.append(tip);
    page.append(targetCard);
  });

  render();
  void refresh();
  return page;
}
