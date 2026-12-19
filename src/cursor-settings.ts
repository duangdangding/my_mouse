import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./types";
import { pinyin } from "pinyin-pro";
import type {
  AppConfig,
  CursorAsset,
  CursorAssetPreview,
  CursorCustomScheme,
  CursorImportResult,
  CursorLibrary,
  CursorMode,
  CursorRole,
  CursorSet,
} from "./types";

export const CURSOR_ROLES: ReadonlyArray<{
  id: CursorRole;
  label: string;
  symbol: string;
  description: string;
}> = [
  { id: "arrow", label: "正常选择", symbol: "↖", description: "日常使用最多的普通箭头指针" },
  { id: "help", label: "帮助选择", symbol: "?", description: "指向可获取帮助的内容时显示" },
  { id: "appStarting", label: "后台运行", symbol: "◌", description: "程序正在后台启动或处理任务" },
  { id: "wait", label: "忙", symbol: "◷", description: "系统忙碌、需要等待时显示" },
  { id: "crosshair", label: "精确选择", symbol: "＋", description: "绘图等需要精确定位时使用" },
  { id: "text", label: "文本选择", symbol: "I", description: "位于可编辑文本上方时显示" },
  { id: "handwriting", label: "手写", symbol: "✎", description: "手写或墨迹输入状态" },
  { id: "unavailable", label: "不可用", symbol: "⊘", description: "当前操作不可执行时显示" },
  { id: "sizeVertical", label: "垂直调整", symbol: "↕", description: "沿垂直方向调整窗口大小" },
  { id: "sizeHorizontal", label: "水平调整", symbol: "↔", description: "沿水平方向调整窗口大小" },
  { id: "sizeDiagonalNwSe", label: "对角调整 1", symbol: "⬀", description: "沿左上至右下方向调整大小" },
  { id: "sizeDiagonalNeSw", label: "对角调整 2", symbol: "⬁", description: "沿右上至左下方向调整大小" },
  { id: "move", label: "移动", symbol: "✥", description: "移动窗口或对象时显示" },
  { id: "upArrow", label: "候选", symbol: "↑", description: "系统的候选或备用指针" },
  { id: "link", label: "链接选择", symbol: "↗", description: "指向链接或可点击内容时显示" },
];

interface CursorSettingsOptions {
  config: AppConfig;
  changed: () => void;
  toast: (message: string, error?: boolean) => void;
}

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

function assetPreview(asset: CursorAsset | undefined, role: CursorRole): HTMLElement {
  const preview = make<HTMLDivElement>("div", "cursor-asset-preview");
  if (asset?.preview) {
    const image = make<HTMLImageElement>("img");
    image.src = asset.preview;
    image.alt = asset.name;
    image.loading = "lazy";
    image.decoding = "async";
    image.draggable = false;
    preview.append(image);
  } else {
    const symbol = CURSOR_ROLES.find((item) => item.id === role)?.symbol ?? "↖";
    preview.append(make("span", "cursor-placeholder", symbol));
  }
  if (asset?.animated) preview.append(make("i", "cursor-animated-badge", "ANI"));
  return preview;
}

function bestAsset(set: CursorSet, role: CursorRole): CursorAsset | undefined {
  let best: CursorAsset | undefined;
  for (const asset of set.assets) {
    if (asset.role !== role) continue;
    if (!best || asset.matchScore > best.matchScore
      || (asset.matchScore === best.matchScore && asset.name.localeCompare(best.name) < 0)) {
      best = asset;
    }
  }
  return best;
}

function compactSearchText(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

const CURSOR_SET_PAGE_SIZE = 50;
const CURSOR_ASSET_PAGE_SIZE = 60;
const MAX_CURSOR_CUSTOM_SCHEMES = 24;

function paginationControls(
  currentPage: number,
  totalPages: number,
  label: string,
  onPage: (page: number) => void,
): HTMLElement {
  const pagination = make<HTMLElement>("nav", "cursor-pagination");
  pagination.setAttribute("aria-label", `${label}分页`);
  pagination.title = `第 ${currentPage} 页，共 ${totalPages} 页`;
  const previous = make<HTMLButtonElement>("button", "", "上一页");
  previous.type = "button";
  previous.setAttribute("aria-label", `上一页${label}`);
  previous.disabled = currentPage <= 1;
  const pageStatus = make("span", "", `${currentPage} / ${totalPages}`);
  pageStatus.setAttribute("aria-label", `第 ${currentPage} 页，共 ${totalPages} 页`);
  pageStatus.setAttribute("aria-live", "polite");
  const next = make<HTMLButtonElement>("button", "", "下一页");
  next.type = "button";
  next.setAttribute("aria-label", `下一页${label}`);
  next.disabled = currentPage >= totalPages;
  previous.addEventListener("click", () => onPage(Math.max(1, currentPage - 1)));
  next.addEventListener("click", () => onPage(Math.min(totalPages, currentPage + 1)));
  pagination.append(previous, pageStatus, next);
  return pagination;
}

export function cursorSettings(options: CursorSettingsOptions): HTMLElement {
  const page = make<HTMLDivElement>("div", "cursor-page");
  let library: CursorLibrary | undefined;
  let loading = false;
  let busy = false;
  let loadError = "";
  let loadingSetId = "";
  let setLoadError = "";
  let selectedSetId = options.config.cursor.activeSetId;
  let selectedRole: CursorRole = "arrow";
  let requestSequence = 0;
  let setRequestSequence = 0;
  let loadedPreviewIds = new Set<string>();
  const pendingPreviewIds = new Set<string>();
  let setQuery = "";
  let setPage = 1;
  let assetPage = 1;
  let resetSetListScroll = false;
  let scrollAssetsIntoView = false;
  let schemeFormMode: "save" | "rename" | undefined;
  let schemeNameDraft = "";
  let focusSchemeName = false;
  const setSearchCache = new Map<string, string[]>();

  const setSearchKeys = (set: CursorSet): string[] => {
    const cacheKey = `${set.id}\0${set.name}`;
    const cached = setSearchCache.get(cacheKey);
    if (cached) return cached;
    const keys = [
      compactSearchText(set.name),
      compactSearchText(pinyin(set.name, { toneType: "none", type: "array" }).join("")),
      compactSearchText(pinyin(set.name, { pattern: "first", toneType: "none", type: "array" }).join("")),
    ];
    setSearchCache.set(cacheKey, keys);
    return keys;
  };
  const filteredSets = (): CursorSet[] => {
    const query = compactSearchText(setQuery);
    return (library?.sets ?? []).filter((set) => !query || setSearchKeys(set).some((key) => key.includes(query)));
  };

  const replaceLibrary = (next: CursorLibrary): void => {
    library = next;
    loadedPreviewIds = new Set(next.sets.flatMap((set) => set.assets)
      .filter((asset) => asset.preview)
      .map((asset) => asset.id));
    pendingPreviewIds.clear();
    setLoadError = "";
  };
  const allAssets = (): CursorAsset[] => library?.sets.flatMap((set) => set.assets) ?? [];
  const findAsset = (id: string): CursorAsset | undefined => {
    for (const set of library?.sets ?? []) {
      const asset = set.assets.find((item) => item.id === id);
      if (asset) return asset;
    }
    return undefined;
  };
  const selectedAsset = (role: CursorRole): CursorAsset | undefined => {
    if (options.config.cursor.mode === "scheme") {
      const activeSet = library?.sets.find((set) => set.id === options.config.cursor.activeSetId);
      if (activeSet) return bestAsset(activeSet, role);
    }
    const id = options.config.cursor.selections[role];
    return id ? findAsset(id) : undefined;
  };
  const isDisabled = (role: CursorRole): boolean => options.config.cursor.disabledRoles.includes(role);
  const isEnabled = (role: CursorRole): boolean => Boolean(selectedAsset(role)) && !isDisabled(role);
  const activeCustomScheme = (): CursorCustomScheme | undefined => options.config.cursor.customSchemes
    .find((scheme) => scheme.id === options.config.cursor.activeCustomSchemeId);
  const matchesCustomScheme = (scheme: CursorCustomScheme): boolean => {
    const cursor = options.config.cursor;
    return cursor.rootDirectory === scheme.rootDirectory && CURSOR_ROLES.every((role) =>
      cursor.selections[role.id] === scheme.selections[role.id]
      && cursor.disabledRoles.includes(role.id) === scheme.disabledRoles.includes(role.id));
  };
  const hasUnsavedSchemeChanges = (): boolean => {
    const active = activeCustomScheme();
    if (active) return !matchesCustomScheme(active);
    const cursor = options.config.cursor;
    return Object.keys(cursor.selections).length > 0 || cursor.disabledRoles.length > 0;
  };

  const changed = (): void => {
    options.changed();
    render();
  };

  const refresh = async (): Promise<void> => {
    if (!isTauri) {
      loadError = "网页预览仅展示设置布局，请在桌面应用中导入和管理指针。";
      render();
      return;
    }
    const sequence = ++requestSequence;
    setRequestSequence += 1;
    loadingSetId = "";
    loading = true;
    loadError = "";
    render();
    try {
      const next = await invoke<CursorLibrary>("get_cursor_library", {
        rootDirectory: options.config.cursor.rootDirectory,
      });
      if (sequence !== requestSequence) return;
      replaceLibrary(next);
      selectedSetId = options.config.cursor.activeSetId;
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

  const loadPreviews = async (assets: CursorAsset[]): Promise<void> => {
    const currentLibrary = library;
    if (!currentLibrary || !isTauri) return;
    const targets = assets.filter((asset) => !asset.preview
      && !loadedPreviewIds.has(asset.id)
      && !pendingPreviewIds.has(asset.id));
    if (!targets.length) return;
    for (const asset of targets) pendingPreviewIds.add(asset.id);
    try {
      const previews = await invoke<CursorAssetPreview[]>("get_cursor_previews", {
        rootDirectory: options.config.cursor.rootDirectory,
        assetIds: targets.map((asset) => asset.id),
      });
      if (library !== currentLibrary) return;
      const assetsById = new Map(targets.map((asset) => [asset.id, asset]));
      for (const result of previews) {
        const asset = assetsById.get(result.id);
        if (asset) asset.preview = result.preview;
      }
      for (const asset of targets) loadedPreviewIds.add(asset.id);
      if (options.config.cursor.mode === "custom") render();
    } catch (error) {
      if (library === currentLibrary) {
        for (const asset of targets) loadedPreviewIds.add(asset.id);
        options.toast(`部分指针预览加载失败：${error instanceof Error ? error.message : String(error)}`, true);
      }
    } finally {
      if (library === currentLibrary) {
        for (const asset of targets) pendingPreviewIds.delete(asset.id);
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

  const applySet = (set: CursorSet): void => {
    const cursor = options.config.cursor;
    selectedSetId = set.id;
    cursor.mode = "scheme";
    cursor.activeSetId = set.id;
    cursor.activeCustomSchemeId = "";
    cursor.disabledRoles = [];
    cursor.selections = {};
    for (const role of CURSOR_ROLES) {
      const asset = bestAsset(set, role.id);
      if (asset) cursor.selections[role.id] = asset.id;
    }
    cursor.enabled = true;
    changed();
    options.toast(`已整套应用“${set.name}”，未匹配的指针使用系统默认`);
  };

  const openSet = async (set: CursorSet): Promise<void> => {
    const currentLibrary = library;
    if (!currentLibrary || loadingSetId || busy || !isTauri) return;
    const sequence = ++setRequestSequence;
    selectedSetId = set.id;
    loadingSetId = set.id;
    setLoadError = "";
    render();
    try {
      const detailed = await invoke<CursorSet>("get_cursor_set", {
        rootDirectory: options.config.cursor.rootDirectory,
        setId: set.id,
      });
      if (library !== currentLibrary || sequence !== setRequestSequence) return;
      const index = currentLibrary.sets.findIndex((item) => item.id === detailed.id);
      if (index < 0) return;
      currentLibrary.sets[index] = detailed;
      for (const asset of detailed.assets) {
        if (asset.preview) loadedPreviewIds.add(asset.id);
      }
    } catch (error) {
      if (library === currentLibrary && sequence === setRequestSequence) {
        setLoadError = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (sequence === setRequestSequence) {
        loadingSetId = "";
        render();
      }
    }
  };

  const setRoleDisabled = (role: CursorRole, disabled: boolean): void => {
    const cursor = options.config.cursor;
    const disabledRoles = new Set(cursor.disabledRoles);
    if (disabled) {
      disabledRoles.add(role);
    } else {
      if (!cursor.selections[role]) return;
      disabledRoles.delete(role);
    }
    cursor.disabledRoles = [...disabledRoles];
    cursor.enabled = true;
    changed();
  };

  const selectAsset = (role: CursorRole, asset?: CursorAsset): void => {
    const cursor = options.config.cursor;
    cursor.mode = "custom";
    cursor.enabled = true;
    if (asset) {
      cursor.selections[role] = asset.id;
      cursor.disabledRoles = cursor.disabledRoles.filter((item) => item !== role);
    } else {
      delete cursor.selections[role];
      cursor.disabledRoles = [...new Set([...cursor.disabledRoles, role])];
    }
    changed();
  };

  const openSchemeForm = (mode: "save" | "rename"): void => {
    const active = activeCustomScheme();
    if (mode === "rename" && !active) return;
    if (mode === "save" && options.config.cursor.customSchemes.length >= MAX_CURSOR_CUSTOM_SCHEMES) return;
    schemeFormMode = mode;
    schemeNameDraft = mode === "rename"
      ? active!.name
      : active ? `${active.name} 副本`.slice(0, 16) : `指针方案 ${options.config.cursor.customSchemes.length + 1}`;
    focusSchemeName = true;
    render();
  };

  const submitSchemeForm = (): void => {
    const cursor = options.config.cursor;
    const name = schemeNameDraft.trim().slice(0, 16);
    if (!name) {
      options.toast("请输入方案名称", true);
      return;
    }
    const active = activeCustomScheme();
    if (cursor.customSchemes.some((scheme) => scheme.name === name
      && (schemeFormMode !== "rename" || scheme.id !== active?.id))) {
      options.toast("已存在同名方案，请换一个名称", true);
      return;
    }
    if (schemeFormMode === "rename") {
      if (!active) return;
      active.name = name;
      schemeFormMode = undefined;
      changed();
      options.toast(`方案已重命名为“${name}”`);
      return;
    }
    if (schemeFormMode !== "save") return;
    if (cursor.customSchemes.length >= MAX_CURSOR_CUSTOM_SCHEMES) {
      options.toast(`最多保存 ${MAX_CURSOR_CUSTOM_SCHEMES} 套方案`, true);
      return;
    }
    const baseId = `cursor-custom-${Date.now().toString(36)}`;
    let id = baseId;
    let suffix = 2;
    while (cursor.customSchemes.some((scheme) => scheme.id === id)) id = `${baseId}-${suffix++}`;
    cursor.customSchemes.push({
      id,
      name,
      rootDirectory: cursor.rootDirectory,
      selections: structuredClone(cursor.selections),
      disabledRoles: [...cursor.disabledRoles],
    });
    cursor.activeCustomSchemeId = id;
    cursor.activeSetId = "";
    schemeFormMode = undefined;
    changed();
    options.toast(`已保存并启用方案“${name}”`);
  };

  const applyCustomScheme = (scheme: CursorCustomScheme, restoring = false): void => {
    const cursor = options.config.cursor;
    if (cursor.activeCustomSchemeId === scheme.id && matchesCustomScheme(scheme)) return;
    if (hasUnsavedSchemeChanges()) {
      const message = restoring
        ? `还原方案“${scheme.name}”会替换当前未保存的修改，是否继续？`
        : `切换到方案“${scheme.name}”会替换当前未保存的选择，是否继续？`;
      if (!window.confirm(message)) return;
    }
    const rootChanged = cursor.rootDirectory !== scheme.rootDirectory;
    cursor.rootDirectory = scheme.rootDirectory;
    cursor.mode = "custom";
    cursor.activeSetId = "";
    cursor.activeCustomSchemeId = scheme.id;
    cursor.selections = structuredClone(scheme.selections);
    cursor.disabledRoles = [...scheme.disabledRoles];
    cursor.enabled = true;
    selectedSetId = "";
    schemeFormMode = undefined;
    changed();
    if (rootChanged) void refresh();
    options.toast(`${restoring ? "已还原" : "已应用"}方案“${scheme.name}”`);
  };

  const customSchemeCard = (): HTMLElement => {
    const cursor = options.config.cursor;
    const active = activeCustomScheme();
    const modified = Boolean(active) && !matchesCustomScheme(active!);
    const card = make<HTMLDivElement>("section", "settings-card cursor-custom-scheme-card");
    const heading = make<HTMLDivElement>("div", "settings-card-head");
    const title = make<HTMLDivElement>("div");
    title.append(
      make("strong", "", "我的自定义方案"),
      make("small", "", "保存 15 类指针的选择与停用状态，切换后立即应用"),
    );
    heading.append(title, make("span", "cursor-enabled-count", `${cursor.customSchemes.length}/${MAX_CURSOR_CUSTOM_SCHEMES} 套方案`));

    const controls = make<HTMLDivElement>("div", "cursor-custom-scheme-controls");
    const selectLabel = make<HTMLLabelElement>("label", "visually-hidden", "选择自定义方案");
    selectLabel.htmlFor = "cursor-custom-scheme-select";
    const select = make<HTMLSelectElement>("select", "cursor-custom-scheme-select");
    select.id = "cursor-custom-scheme-select";
    select.disabled = !cursor.customSchemes.length || busy;
    const placeholder = make<HTMLOptionElement>("option", "", cursor.customSchemes.length ? "选择已保存方案" : "暂无已保存方案");
    placeholder.value = "";
    select.append(placeholder);
    for (const scheme of cursor.customSchemes) {
      const option = make<HTMLOptionElement>("option", "", scheme.name);
      option.value = scheme.id;
      select.append(option);
    }
    select.value = active?.id ?? "";
    select.addEventListener("change", () => {
      const scheme = cursor.customSchemes.find((item) => item.id === select.value);
      if (scheme) {
        applyCustomScheme(scheme);
        if (select.value !== cursor.activeCustomSchemeId) render();
      }
    });

    const actions = make<HTMLDivElement>("div", "cursor-custom-scheme-actions");
    const saveButton = make<HTMLButtonElement>("button", "primary-button", "＋ 保存当前为方案");
    saveButton.type = "button";
    saveButton.disabled = busy || cursor.customSchemes.length >= MAX_CURSOR_CUSTOM_SCHEMES;
    saveButton.title = cursor.customSchemes.length >= MAX_CURSOR_CUSTOM_SCHEMES ? `最多保存 ${MAX_CURSOR_CUSTOM_SCHEMES} 套方案` : "将当前全部指针选择另存为新方案";
    saveButton.addEventListener("click", () => openSchemeForm("save"));
    const updateButton = make<HTMLButtonElement>("button", "secondary-button", "更新方案");
    updateButton.type = "button";
    updateButton.disabled = !active || !modified || busy;
    updateButton.title = active ? "用当前选择覆盖所选方案" : "请先选择一套方案";
    updateButton.addEventListener("click", () => {
      if (!active) return;
      active.rootDirectory = cursor.rootDirectory;
      active.selections = structuredClone(cursor.selections);
      active.disabledRoles = [...cursor.disabledRoles];
      changed();
      options.toast(`已更新方案“${active.name}”`);
    });
    const renameButton = make<HTMLButtonElement>("button", "text-button", "重命名");
    renameButton.type = "button";
    renameButton.disabled = !active || busy;
    renameButton.addEventListener("click", () => openSchemeForm("rename"));
    const deleteButton = make<HTMLButtonElement>("button", "text-button danger-button", "删除");
    deleteButton.type = "button";
    deleteButton.disabled = !active || busy;
    deleteButton.addEventListener("click", () => {
      if (!active || !window.confirm(`确定删除方案“${active.name}”吗？当前正在使用的指针不会改变。`)) return;
      cursor.customSchemes = cursor.customSchemes.filter((scheme) => scheme.id !== active.id);
      cursor.activeCustomSchemeId = "";
      schemeFormMode = undefined;
      changed();
      options.toast(`已删除方案“${active.name}”`);
    });
    actions.append(saveButton, updateButton, renameButton, deleteButton);
    controls.append(selectLabel, select, actions);

    const enabledCount = CURSOR_ROLES.filter((role) => cursor.selections[role.id] && !cursor.disabledRoles.includes(role.id)).length;
    const statusText = active
      ? modified ? `基于“${active.name}” · 已修改，原方案尚未覆盖` : `正在使用“${active.name}”`
      : cursor.customSchemes.length ? "当前选择尚未关联已保存方案" : "完成逐项选择后，可保存为方案以便下次直接切换";
    const status = make<HTMLDivElement>("div", `cursor-custom-scheme-status${modified ? " modified" : ""}`);
    status.append(make("span", "", statusText), make("small", "", `当前启用 ${enabledCount}/15 项`));
    card.append(heading, controls, status);

    if (modified && active) {
      const restoreButton = make<HTMLButtonElement>("button", "text-button cursor-restore-scheme", "还原已保存的选择");
      restoreButton.type = "button";
      restoreButton.addEventListener("click", () => applyCustomScheme(active, true));
      status.append(restoreButton);
    }

    if (schemeFormMode) {
      const form = make<HTMLDivElement>("div", "cursor-custom-scheme-form");
      const input = make<HTMLInputElement>("input", "cursor-scheme-name-input");
      input.type = "text";
      input.value = schemeNameDraft;
      input.maxLength = 16;
      input.placeholder = "输入方案名称";
      input.autocomplete = "off";
      input.setAttribute("aria-label", schemeFormMode === "save" ? "新方案名称" : "方案新名称");
      input.addEventListener("input", () => { schemeNameDraft = input.value; });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submitSchemeForm();
        } else if (event.key === "Escape") {
          schemeFormMode = undefined;
          render();
        }
      });
      const confirmButton = make<HTMLButtonElement>("button", "primary-button", schemeFormMode === "save" ? "保存方案" : "确认重命名");
      confirmButton.type = "button";
      confirmButton.addEventListener("click", submitSchemeForm);
      const cancelButton = make<HTMLButtonElement>("button", "secondary-button", "取消");
      cancelButton.type = "button";
      cancelButton.addEventListener("click", () => {
        schemeFormMode = undefined;
        render();
      });
      form.append(input, confirmButton, cancelButton);
      card.append(form);
    }
    return card;
  };

  const resourceCard = (): HTMLElement => {
    const card = make<HTMLDivElement>("section", "settings-card cursor-resource-card");
    const heading = make<HTMLDivElement>("div", "settings-card-head");
    const title = make<HTMLDivElement>("div");
    title.append(
      make("strong", "", "指针资源库"),
      make("small", "", "每个子文件夹作为一套指针，也可直接导入 ZIP／RAR 压缩包"),
    );
    heading.append(title, make("span", "settings-icon", "↖"));
    const path = make<HTMLElement>("code", "config-path cursor-root-path", library?.rootDirectory ?? "正在读取指针根目录…");
    path.title = library?.rootDirectory ?? "";
    const note = make<HTMLParagraphElement>(
      "p",
      "cursor-resource-note",
      "支持 .cur 静态指针和 .ani 动态指针。点击套装仅加载右侧预览，确认后点击应用才会修改系统指针。",
    );
    const actions = make<HTMLDivElement>("div", "cursor-resource-actions");
    const importButton = make<HTMLButtonElement>("button", "primary-button cursor-import-button", "导入 ZIP／RAR");
    const changeButton = make<HTMLButtonElement>("button", "secondary-button", "更改根目录");
    const resetButton = make<HTMLButtonElement>("button", "secondary-button", "恢复默认目录");
    const openButton = make<HTMLButtonElement>("button", "secondary-button", "打开目录");
    const refreshButton = make<HTMLButtonElement>("button", "text-button", "重新扫描");
    for (const button of [importButton, changeButton, resetButton, openButton, refreshButton]) {
      button.disabled = !isTauri || busy || loading || Boolean(loadingSetId) || (button === openButton && !library);
    }
    resetButton.disabled ||= !library?.isCustom;

    importButton.addEventListener("click", () => void runAction(async () => {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        title: "选择指针套装压缩包",
        multiple: false,
        filters: [{ name: "ZIP／RAR 指针压缩包", extensions: ["zip", "rar"] }],
      });
      if (typeof selected !== "string") return;
      const result = await invoke<CursorImportResult>("import_cursor_archive", {
        rootDirectory: options.config.cursor.rootDirectory,
        archivePath: selected,
      });
      replaceLibrary(result.library);
      options.toast(`已导入 ${result.assetCount} 个指针文件，点击套装可预览，确认后点击应用`);
    }));
    changeButton.addEventListener("click", () => void runAction(async () => {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        title: "选择指针资源根目录",
        directory: true,
        multiple: false,
        canCreateDirectories: true,
        defaultPath: library?.rootDirectory,
      });
      if (typeof selected !== "string") return;
      replaceLibrary(await invoke<CursorLibrary>("get_cursor_library", { rootDirectory: selected }));
      options.config.cursor.rootDirectory = library!.rootDirectory;
      options.config.cursor.activeSetId = "";
      options.config.cursor.activeCustomSchemeId = "";
      options.config.cursor.selections = {};
      options.config.cursor.disabledRoles = [];
      selectedSetId = "";
      options.changed();
      options.toast("已切换指针根目录，请重新选择要使用的套装");
    }));
    resetButton.addEventListener("click", () => void runAction(async () => {
      replaceLibrary(await invoke<CursorLibrary>("get_cursor_library", { rootDirectory: "" }));
      options.config.cursor.rootDirectory = "";
      options.config.cursor.activeSetId = "";
      options.config.cursor.activeCustomSchemeId = "";
      options.config.cursor.selections = {};
      options.config.cursor.disabledRoles = [];
      selectedSetId = "";
      options.changed();
      options.toast("已恢复默认指针目录");
    }));
    openButton.addEventListener("click", () => void runAction(async () => {
      if (!library) return;
      const { openPath } = await import("@tauri-apps/plugin-opener");
      await openPath(library.rootDirectory);
    }));
    refreshButton.addEventListener("click", () => void refresh());
    actions.append(importButton, changeButton, resetButton, openButton, refreshButton);
    card.append(heading, path, note, actions);
    return card;
  };

  const masterCard = (): HTMLElement => {
    const card = make<HTMLDivElement>("section", "settings-card cursor-master-card");
    const row = make<HTMLDivElement>("div", "cursor-master-row");
    const copy = make<HTMLDivElement>("div", "toggle-copy");
    copy.append(
      make("strong", "", "启用自定义鼠标指针"),
      make("small", "", "关闭后恢复全部系统指针，套装和逐项选择会继续保留"),
    );
    const control = toggle(options.config.cursor.enabled, "启用自定义鼠标指针", (value) => {
      options.config.cursor.enabled = value;
      changed();
    });
    row.append(copy, control);
    const modes = make<HTMLDivElement>("div", "cursor-mode-group");
    for (const [mode, label, description] of [
      ["scheme", "整套应用", "选择并预览套装，确认后一键应用"],
      ["custom", "自定义", "按指针类型逐项选择任意套装中的图标"],
    ] as const) {
      const button = make<HTMLButtonElement>(
        "button",
        `cursor-mode-button${options.config.cursor.mode === mode ? " active" : ""}`,
      );
      button.type = "button";
      button.disabled = Boolean(loadingSetId);
      button.setAttribute("aria-pressed", String(options.config.cursor.mode === mode));
      button.append(make("strong", "", label), make("small", "", description));
      button.addEventListener("click", () => {
        options.config.cursor.mode = mode as CursorMode;
        changed();
      });
      modes.append(button);
    }
    card.append(row, modes);
    return card;
  };

  const schemeEditor = (): HTMLElement => {
    const layout = make<HTMLDivElement>("div", "cursor-scheme-layout");
    const setPanel = make<HTMLDivElement>("section", "settings-card cursor-set-panel");
    const setHeading = make<HTMLDivElement>("div", "settings-card-head");
    const setTitle = make<HTMLDivElement>("div");
    const sets = filteredSets();
    const totalSets = library?.sets.length ?? 0;
    setTitle.append(make("strong", "", "指针套装"), make("small", "", setQuery ? `${sets.length}/${totalSets} 套匹配` : `${totalSets} 套可用`));
    setHeading.append(setTitle, make("span", "settings-icon", "▦"));
    const search = make<HTMLDivElement>("div", "cursor-set-search");
    search.append(make("span", "", "⌕"));
    const searchInput = make<HTMLInputElement>("input");
    searchInput.type = "search";
    searchInput.placeholder = "中文 / 全拼 / 首字母";
    searchInput.setAttribute("aria-label", "搜索指针套装，支持中文、全拼和首字母");
    searchInput.autocomplete = "off";
    searchInput.spellcheck = false;
    searchInput.value = setQuery;
    searchInput.addEventListener("input", () => {
      setQuery = searchInput.value;
      setPage = 1;
      resetSetListScroll = true;
      render();
    });
    search.append(searchInput);
    const totalPages = Math.max(1, Math.ceil(sets.length / CURSOR_SET_PAGE_SIZE));
    setPage = Math.min(Math.max(setPage, 1), totalPages);
    const pageStart = (setPage - 1) * CURSOR_SET_PAGE_SIZE;
    const visibleSets = sets.slice(pageStart, pageStart + CURSOR_SET_PAGE_SIZE);
    const list = make<HTMLDivElement>("div", "cursor-set-list");
    for (const set of visibleSets) {
      const matched = CURSOR_ROLES.filter((role) => bestAsset(set, role.id)).length;
      const isLoading = loadingSetId === set.id;
      const isSelected = selectedSetId === set.id;
      const button = make<HTMLButtonElement>(
        "button",
        `cursor-set-card${isSelected ? " active" : ""}${isLoading ? " loading" : ""}`,
      );
      button.type = "button";
      button.disabled = Boolean(loadingSetId);
      button.setAttribute("aria-busy", String(isLoading));
      const copy = make<HTMLSpanElement>("span", "cursor-set-copy");
      copy.append(
        make("strong", "", set.name),
        make("small", "", `${set.assets.length} 个文件 · 匹配 ${matched}/15 项`),
      );
      button.append(copy);
      button.addEventListener("click", () => void openSet(set));
      list.append(button);
    }
    if (!library?.sets.length) {
      const empty = make<HTMLDivElement>("div", "cursor-empty");
      empty.append(make("span", "", "↖"), make("strong", "", "还没有指针套装"), make("small", "", "导入 ZIP／RAR，或将包含 .cur／.ani 的文件夹放入根目录"));
      list.append(empty);
    } else if (!sets.length) {
      const empty = make<HTMLDivElement>("div", "cursor-empty");
      empty.append(make("span", "", "⌕"), make("strong", "", "没有匹配的套装"), make("small", "", "可尝试中文名称、完整拼音或拼音首字母"));
      list.append(empty);
    }
    setPanel.append(setHeading, search, list);
    if (totalPages > 1) {
      setPanel.append(paginationControls(setPage, totalPages, "指针套装", (pageNumber) => {
        setPage = pageNumber;
        resetSetListScroll = true;
        render();
      }));
    }

    const rolesPanel = make<HTMLDivElement>("section", "settings-card cursor-roles-panel");
    const rolesHeading = make<HTMLDivElement>("div", "settings-card-head");
    const displayedSetId = loadingSetId || selectedSetId || options.config.cursor.activeSetId;
    const activeSet = library?.sets.find((set) => set.id === displayedSetId);
    const isAppliedSet = Boolean(activeSet) && activeSet?.id === options.config.cursor.activeSetId;
    const matchedCount = activeSet ? CURSOR_ROLES.filter((role) => bestAsset(activeSet, role.id)).length : 0;
    const rolesTitle = make<HTMLDivElement>("div");
    rolesTitle.append(
      make("strong", "", activeSet?.name ?? "选择一套指针"),
      make("small", "", loadingSetId ? "正在读取该套装并生成预览，其他套装无需加载" : "应用后可单独停用某项；停用后使用系统默认指针"),
    );
    const enabledStatus = loadingSetId
      ? "预览加载中"
      : isAppliedSet
        ? `${CURSOR_ROLES.filter((role) => isEnabled(role.id)).length}/15 启用`
        : activeSet ? `${matchedCount}/15 可应用` : "未选择套装";
    rolesHeading.append(rolesTitle, make("span", "cursor-enabled-count", enabledStatus));
    const grid = make<HTMLDivElement>("div", "cursor-role-grid");
    for (const role of CURSOR_ROLES) {
      const asset = activeSet ? bestAsset(activeSet, role.id) : undefined;
      const roleEnabled = isAppliedSet ? isEnabled(role.id) : Boolean(asset);
      const card = make<HTMLDivElement>("div", `cursor-role-card${roleEnabled ? " enabled" : ""}`);
      const head = make<HTMLDivElement>("div", "cursor-role-head");
      head.append(assetPreview(asset, role.id));
      const control = toggle(roleEnabled, `${roleEnabled ? "停用" : "启用"}${role.label}`, (value) => {
        setRoleDisabled(role.id, !value);
      });
      control.querySelector("input")!.disabled = !asset || !isAppliedSet;
      head.append(control);
      const name = make<HTMLDivElement>("div", "cursor-role-name");
      name.append(make("strong", "", role.label), make("small", "", asset ? asset.name : "未匹配 · 系统默认"));
      const stateText = !asset
        ? "系统默认"
        : !isAppliedSet
          ? "应用后启用"
          : roleEnabled ? (asset.animated ? "动态指针" : "静态指针") : "系统默认";
      const state = make<HTMLDivElement>("div", `cursor-role-state${roleEnabled ? "" : " system"}`, stateText);
      card.append(head, name, state);
      grid.append(card);
    }
    if (loadingSetId) {
      const hint = make<HTMLDivElement>("div", "cursor-scheme-hint", "正在加载明细图标；加载只用于预览，不会修改系统指针。");
      rolesPanel.append(rolesHeading, hint);
    } else if (setLoadError && activeSet) {
      const error = make<HTMLDivElement>("div", "cursor-error");
      error.append(make("strong", "", "套装明细加载失败"), make("p", "", `${setLoadError}；可在左侧重新点击该套装重试。`));
      rolesPanel.append(rolesHeading, error);
    } else if (!activeSet) {
      const hint = make<HTMLDivElement>("div", "cursor-scheme-hint", "从左侧选择套装后，这里会显示全部 15 类指针；确认后点击应用按钮。");
      rolesPanel.append(rolesHeading, hint, grid);
    } else {
      const applyBar = make<HTMLDivElement>("div", "cursor-apply-bar");
      const applyStatus = isAppliedSet
        ? options.config.cursor.enabled ? "这套指针已应用，可在下方逐项调整。" : "这套指针已保留，启用自定义鼠标指针后生效。"
        : "当前仅预览，尚未修改系统指针。";
      const applyButton = make<HTMLButtonElement>("button", "primary-button cursor-apply-button", isAppliedSet ? "重新应用这套指针" : "应用这套指针");
      applyButton.type = "button";
      applyButton.disabled = busy || !activeSet.assets.length;
      applyButton.addEventListener("click", () => applySet(activeSet));
      applyBar.append(make("span", "", applyStatus), applyButton);
      rolesPanel.append(rolesHeading, applyBar, grid);
    }
    layout.append(setPanel, rolesPanel);
    return layout;
  };

  const customEditor = (): HTMLElement => {
    const panel = make<HTMLDivElement>("section", "settings-card cursor-custom-panel");
    const heading = make<HTMLDivElement>("div", "settings-card-head");
    const title = make<HTMLDivElement>("div");
    const role = CURSOR_ROLES.find((item) => item.id === selectedRole)!;
    const current = selectedAsset(selectedRole);
    title.append(make("strong", "", "逐项自定义"), make("small", "", "每个标签对应一种系统指针，仅显示全部套装中匹配当前类型的图标"));
    heading.append(title, make("span", "settings-icon", "✦"));
    const tabs = make<HTMLDivElement>("div", "cursor-role-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "指针类型");
    for (const item of CURSOR_ROLES) {
      const selected = item.id === selectedRole;
      const button = make<HTMLButtonElement>("button", `cursor-role-tab${selected ? " active" : ""}`);
      button.type = "button";
      button.role = "tab";
      button.setAttribute("aria-selected", String(selected));
      const status = isEnabled(item.id) ? "●" : "○";
      button.append(make("span", "cursor-tab-symbol", item.symbol), make("span", "", item.label), make("i", "", status));
      button.addEventListener("click", () => {
        selectedRole = item.id;
        assetPage = 1;
        render();
      });
      tabs.append(button);
    }
    const currentBar = make<HTMLDivElement>("div", "cursor-current-bar");
    currentBar.append(assetPreview(current, selectedRole));
    const currentCopy = make<HTMLDivElement>("div", "cursor-current-copy");
    currentCopy.append(
      make("strong", "", `${role.label} · ${isEnabled(selectedRole) ? "自定义指针" : "系统默认"}`),
      make("small", "", current ? `${current.name} · ${library?.sets.find((set) => set.id === current.setId)?.name ?? "未知套装"}` : role.description),
    );
    currentBar.append(currentCopy);

    const defaultButton = make<HTMLButtonElement>(
      "button",
      `cursor-asset-card system-default${!isEnabled(selectedRole) ? " active" : ""}`,
    );
    defaultButton.type = "button";
    defaultButton.append(assetPreview(undefined, selectedRole));
    const defaultCopy = make<HTMLSpanElement>("span", "cursor-asset-copy");
    defaultCopy.append(make("strong", "", "系统默认"), make("small", "", "不为此类指针启用自定义图标"));
    defaultButton.append(defaultCopy, make("i", "cursor-asset-check", !isEnabled(selectedRole) ? "✓" : ""));
    defaultButton.addEventListener("click", () => selectAsset(selectedRole));
    const currentRow = make<HTMLDivElement>("div", "cursor-current-row");
    currentRow.append(currentBar, defaultButton);

    const assetsArea = make<HTMLDivElement>("div", "cursor-custom-assets");
    const assets = allAssets().filter((asset) => asset.role === selectedRole);
    const totalAssetPages = Math.max(1, Math.ceil(assets.length / CURSOR_ASSET_PAGE_SIZE));
    assetPage = Math.min(Math.max(assetPage, 1), totalAssetPages);
    const assetPageStart = (assetPage - 1) * CURSOR_ASSET_PAGE_SIZE;
    const visibleAssets = assets.slice(assetPageStart, assetPageStart + CURSOR_ASSET_PAGE_SIZE);
    if (!assets.length) {
      assetsArea.append(make<HTMLDivElement>("div", "cursor-custom-empty", `暂无“${role.label}”类型的可选图标，请先导入包含该类型指针的 ZIP／RAR 套装或添加对应指针文件。`));
    }
    if (visibleAssets.length) {
      const grid = make<HTMLDivElement>("div", "cursor-asset-grid");
      for (const asset of visibleAssets) {
        const selected = options.config.cursor.selections[selectedRole] === asset.id && !isDisabled(selectedRole);
        const button = make<HTMLButtonElement>("button", `cursor-asset-card${selected ? " active" : ""}`);
        button.type = "button";
        button.title = asset.role ? `原套装匹配：${CURSOR_ROLES.find((item) => item.id === asset.role)?.label ?? asset.role}` : "可用于当前指针类型";
        button.append(assetPreview(asset, selectedRole));
        const copy = make<HTMLSpanElement>("span", "cursor-asset-copy");
        copy.append(make("strong", "", asset.name), make("small", "", asset.animated ? "动态指针 · 首帧预览" : "静态指针"));
        button.append(copy, make("i", "cursor-asset-check", selected ? "✓" : ""));
        button.addEventListener("click", () => selectAsset(selectedRole, asset));
        grid.append(button);
      }
      assetsArea.append(grid);
    }
    panel.append(heading, tabs, currentRow, assetsArea);
    if (totalAssetPages > 1) {
      panel.append(paginationControls(assetPage, totalAssetPages, "指针图标", (pageNumber) => {
        assetPage = pageNumber;
        scrollAssetsIntoView = true;
        render();
      }));
    }
    void loadPreviews(visibleAssets);
    return panel;
  };

  const render = (): void => {
    const scroller = page.closest<HTMLElement>(".content");
    const scrollTop = scroller?.scrollTop ?? 0;
    const setListScrollTop = page.querySelector<HTMLElement>(".cursor-set-list")?.scrollTop ?? 0;
    const oldSearchInput = page.querySelector<HTMLInputElement>(".cursor-set-search input");
    const searchFocused = document.activeElement === oldSearchInput;
    const searchSelection = oldSearchInput?.selectionStart ?? setQuery.length;
    const oldSchemeNameInput = page.querySelector<HTMLInputElement>(".cursor-scheme-name-input");
    const schemeNameFocused = document.activeElement === oldSchemeNameInput;
    const schemeNameSelection = oldSchemeNameInput?.selectionStart ?? schemeNameDraft.length;
    page.replaceChildren();
    page.append(resourceCard(), masterCard());
    if (loading) {
      page.append(make<HTMLDivElement>("div", "cursor-loading", "正在扫描指针套装，预览将在点击后按需加载…"));
    } else if (loadError) {
      const error = make<HTMLDivElement>("div", "cursor-error");
      error.append(make("strong", "", "无法读取指针资源库"), make("p", "", loadError));
      page.append(error);
    } else {
      if (library && !library.supportsSystemCursors) {
        const notice = make<HTMLDivElement>("div", "cursor-platform-note");
        notice.append(
          make("strong", "", "当前平台仅支持套装管理与预览"),
          make("p", "", "macOS 不提供安全的全局系统指针替换接口；当前版本不会修改 macOS 指针。Windows 桌面应用可完整应用全部设置。"),
        );
        page.append(notice);
      }
      if (options.config.cursor.mode === "scheme") {
        page.append(schemeEditor());
      } else {
        const customLayout = make<HTMLDivElement>("div", "cursor-custom-layout");
        customLayout.append(customSchemeCard(), customEditor());
        page.append(customLayout);
      }
    }
    if (scroller) scroller.scrollTop = scrollTop;
    const setList = page.querySelector<HTMLElement>(".cursor-set-list");
    if (setList) setList.scrollTop = resetSetListScroll ? 0 : setListScrollTop;
    resetSetListScroll = false;
    if (scrollAssetsIntoView) {
      const assetsArea = page.querySelector<HTMLElement>(".cursor-custom-assets");
      if (scroller && assetsArea) {
        const offset = assetsArea.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        scroller.scrollTop = Math.max(0, scroller.scrollTop + offset - 12);
      }
      scrollAssetsIntoView = false;
    }
    if (searchFocused) {
      const input = page.querySelector<HTMLInputElement>(".cursor-set-search input");
      input?.focus();
      input?.setSelectionRange(searchSelection, searchSelection);
    }
    if (focusSchemeName || schemeNameFocused) {
      const input = page.querySelector<HTMLInputElement>(".cursor-scheme-name-input");
      input?.focus();
      const selection = focusSchemeName ? schemeNameDraft.length : schemeNameSelection;
      input?.setSelectionRange(selection, selection);
      focusSchemeName = false;
    }
  };

  render();
  void refresh();
  return page;
}
