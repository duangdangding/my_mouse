use crate::config::AppConfig;
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

const MAX_CURSOR_FILES_PER_SET: usize = 1000;
const MAX_CURSOR_PREVIEWS_PER_REQUEST: usize = 60;
const MAX_CURSOR_SETS: usize = 1000;
const MAX_CURSOR_CUSTOM_SCHEMES: usize = 24;
const MAX_ARCHIVE_FILES: usize = 512;
const MAX_CURSOR_FILE_SIZE: u64 = 16 * 1024 * 1024;
const MAX_MANIFEST_SIZE: u64 = 1024 * 1024;
const MAX_ARCHIVE_SIZE: u64 = 128 * 1024 * 1024;
const MAX_EXTRACTED_SIZE: u64 = 256 * 1024 * 1024;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "camelCase")]
pub enum CursorRole {
    Arrow,
    Help,
    AppStarting,
    Wait,
    Crosshair,
    Text,
    Handwriting,
    Unavailable,
    SizeVertical,
    SizeHorizontal,
    SizeDiagonalNwSe,
    SizeDiagonalNeSw,
    Move,
    UpArrow,
    Link,
}

impl CursorRole {
    #[cfg(windows)]
    pub const ALL: [Self; 15] = [
        Self::Arrow,
        Self::Help,
        Self::AppStarting,
        Self::Wait,
        Self::Crosshair,
        Self::Text,
        Self::Handwriting,
        Self::Unavailable,
        Self::SizeVertical,
        Self::SizeHorizontal,
        Self::SizeDiagonalNwSe,
        Self::SizeDiagonalNeSw,
        Self::Move,
        Self::UpArrow,
        Self::Link,
    ];

    #[cfg(windows)]
    fn registry_name(self) -> &'static str {
        match self {
            Self::Arrow => "Arrow",
            Self::Help => "Help",
            Self::AppStarting => "AppStarting",
            Self::Wait => "Wait",
            Self::Crosshair => "Crosshair",
            Self::Text => "IBeam",
            Self::Handwriting => "NWPen",
            Self::Unavailable => "No",
            Self::SizeVertical => "SizeNS",
            Self::SizeHorizontal => "SizeWE",
            Self::SizeDiagonalNwSe => "SizeNWSE",
            Self::SizeDiagonalNeSw => "SizeNESW",
            Self::Move => "SizeAll",
            Self::UpArrow => "UpArrow",
            Self::Link => "Hand",
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CursorMode {
    #[default]
    Scheme,
    Custom,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CursorCustomScheme {
    pub id: String,
    pub name: String,
    pub root_directory: String,
    pub disabled_roles: Vec<CursorRole>,
    pub selections: BTreeMap<CursorRole, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CursorConfig {
    pub enabled: bool,
    pub root_directory: String,
    pub mode: CursorMode,
    pub active_set_id: String,
    pub active_custom_scheme_id: String,
    pub custom_schemes: Vec<CursorCustomScheme>,
    pub disabled_roles: Vec<CursorRole>,
    pub selections: BTreeMap<CursorRole, String>,
}

impl Default for CursorConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            root_directory: String::new(),
            mode: CursorMode::Scheme,
            active_set_id: String::new(),
            active_custom_scheme_id: String::new(),
            custom_schemes: Vec::new(),
            disabled_roles: Vec::new(),
            selections: BTreeMap::new(),
        }
    }
}

impl CursorConfig {
    pub fn normalize(&mut self) {
        self.root_directory = clean_root_directory(&self.root_directory);
        self.active_set_id = self.active_set_id.trim().chars().take(128).collect();
        self.active_custom_scheme_id = self.active_custom_scheme_id.trim().chars().take(128).collect();
        self.disabled_roles.sort();
        self.disabled_roles.dedup();
        clean_selections(&mut self.selections);
        self.custom_schemes.truncate(MAX_CURSOR_CUSTOM_SCHEMES);
        for scheme in &mut self.custom_schemes {
            scheme.id = scheme.id.trim().chars().take(128).collect();
            scheme.name = scheme.name.trim().chars().take(16).collect();
            if scheme.name.is_empty() {
                scheme.name = "未命名方案".into();
            }
            scheme.root_directory = clean_root_directory(&scheme.root_directory);
            scheme.disabled_roles.sort();
            scheme.disabled_roles.dedup();
            clean_selections(&mut scheme.selections);
        }
        self.custom_schemes.retain(|scheme| !scheme.id.is_empty());
        let mut scheme_ids = HashSet::new();
        self.custom_schemes.retain(|scheme| scheme_ids.insert(scheme.id.clone()));
        if !self
            .custom_schemes
            .iter()
            .any(|scheme| scheme.id == self.active_custom_scheme_id)
        {
            self.active_custom_scheme_id.clear();
        }
    }
}

fn clean_root_directory(directory: &str) -> String {
    let cleaned = directory.trim().chars().take(1024).collect::<String>();
    if !cleaned.is_empty() && !Path::new(&cleaned).is_absolute() {
        String::new()
    } else {
        cleaned
    }
}

fn clean_selections(selections: &mut BTreeMap<CursorRole, String>) {
    selections.retain(|_, asset| !asset.is_empty() && asset.len() <= 512 && safe_relative_path(asset));
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorAsset {
    pub id: String,
    pub set_id: String,
    pub name: String,
    pub role: Option<CursorRole>,
    pub match_score: u8,
    pub animated: bool,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorAssetPreview {
    pub id: String,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorSet {
    pub id: String,
    pub name: String,
    pub assets: Vec<CursorAsset>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorLibrary {
    pub root_directory: String,
    pub default_root_directory: String,
    pub is_custom: bool,
    pub supports_system_cursors: bool,
    pub sets: Vec<CursorSet>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorImportResult {
    pub set_id: String,
    pub asset_count: usize,
    pub library: CursorLibrary,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CursorManifest {
    name: Option<String>,
    #[serde(default)]
    cursors: BTreeMap<String, String>,
}

pub fn default_root() -> Result<PathBuf, String> {
    Ok(dirs::data_local_dir()
        .ok_or_else(|| "无法确定本机应用数据目录".to_string())?
        .join("MouseGlow")
        .join("Cursors"))
}

fn resolve_root(configured: &str) -> Result<PathBuf, String> {
    let root = if configured.trim().is_empty() {
        default_root()?
    } else {
        let path = PathBuf::from(configured.trim());
        if !path.is_absolute() {
            return Err("指针根目录必须是绝对路径".to_string());
        }
        path
    };
    fs::create_dir_all(&root).map_err(|error| format!("无法创建指针根目录：{error}"))?;
    if !root.is_dir() {
        return Err("指针根目录不是文件夹".to_string());
    }
    Ok(root)
}

pub fn scan_library(configured_root: &str) -> Result<CursorLibrary, String> {
    let root = resolve_root(configured_root)?;
    let default = default_root()?;
    let mut sets = Vec::new();
    let mut root_asset_count = 0;

    let root_assets = scan_set(&root, &root, ".", "根目录指针", 0, false, &mut root_asset_count)?;
    if !root_assets.is_empty() {
        sets.push(CursorSet {
            id: ".".into(),
            name: "根目录指针".into(),
            assets: root_assets,
        });
    }

    let mut directories = fs::read_dir(&root)
        .map_err(|error| format!("无法读取指针根目录：{error}"))?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir() && !kind.is_symlink()))
        .collect::<Vec<_>>();
    directories.sort_by_key(|entry| entry.file_name().to_string_lossy().to_lowercase());
    for entry in directories.into_iter().take(MAX_CURSOR_SETS) {
        let id = entry.file_name().to_string_lossy().into_owned();
        let name = id.clone();
        let mut set_asset_count = 0;
        let assets = scan_set(&root, &entry.path(), &id, &name, 6, false, &mut set_asset_count)?;
        if !assets.is_empty() {
            let manifest_name = read_manifest(&entry.path()).and_then(|manifest| manifest.name);
            sets.push(CursorSet {
                id,
                name: manifest_name.unwrap_or(name),
                assets,
            });
        }
    }
    Ok(CursorLibrary {
        root_directory: root.to_string_lossy().into_owned(),
        default_root_directory: default.to_string_lossy().into_owned(),
        is_custom: root != default,
        supports_system_cursors: cfg!(windows),
        sets,
    })
}

pub fn scan_cursor_set(configured_root: &str, set_id: &str) -> Result<CursorSet, String> {
    let root = resolve_root(configured_root)?;
    let is_root_set = set_id == ".";
    if !is_root_set
        && (!safe_relative_path(set_id) || Path::new(set_id).components().count() != 1)
    {
        return Err("指针套装标识无效".to_string());
    }
    let directory = if is_root_set {
        root.clone()
    } else {
        root.join(set_id)
    };
    if !directory.is_dir() {
        return Err("找不到所选指针套装，请重新扫描".to_string());
    }
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("无法读取指针根目录：{error}"))?;
    let canonical_directory = directory
        .canonicalize()
        .map_err(|error| format!("无法读取指针套装目录：{error}"))?;
    if !canonical_directory.starts_with(&canonical_root) {
        return Err("指针套装不在所选根目录中".to_string());
    }

    let fallback_name = if is_root_set { "根目录指针" } else { set_id };
    let max_depth = if is_root_set { 0 } else { 6 };
    let mut asset_count = 0;
    let assets = scan_set(
        &root,
        &directory,
        set_id,
        fallback_name,
        max_depth,
        true,
        &mut asset_count,
    )?;
    let name = read_manifest(&directory)
        .and_then(|manifest| manifest.name)
        .unwrap_or_else(|| fallback_name.into());
    Ok(CursorSet {
        id: set_id.into(),
        name,
        assets,
    })
}

pub fn scan_cursor_previews(
    configured_root: &str,
    asset_ids: Vec<String>,
) -> Result<Vec<CursorAssetPreview>, String> {
    if asset_ids.len() > MAX_CURSOR_PREVIEWS_PER_REQUEST {
        return Err("每次最多生成 60 个指针预览".to_string());
    }
    let root = resolve_root(configured_root)?;
    let mut seen = HashSet::new();
    Ok(asset_ids
        .into_iter()
        .filter(|id| seen.insert(id.clone()))
        .map(|id| {
            let preview = resolve_asset(&root, &id)
                .map(|path| cursor_preview(&path))
                .unwrap_or_default();
            CursorAssetPreview { id, preview }
        })
        .collect())
}

fn scan_set(
    root: &Path,
    directory: &Path,
    set_id: &str,
    fallback_name: &str,
    max_depth: usize,
    include_previews: bool,
    set_asset_count: &mut usize,
) -> Result<Vec<CursorAsset>, String> {
    let manifest = read_manifest(directory).unwrap_or_default();
    let manifest_roles = manifest_roles(directory, &manifest);
    let mut files = Vec::new();
    collect_cursor_files(directory, 0, max_depth, &mut files, set_asset_count)?;
    let mut assets = Vec::new();
    for path in files {
        let relative = path
            .strip_prefix(root)
            .map_err(|_| "指针文件不在所选根目录中".to_string())?;
        let id = relative_path(relative)?;
        let set_relative = path.strip_prefix(directory).unwrap_or(&path);
        let role_override = manifest_roles.get(&id_key(set_relative));
        let inferred = role_override
            .map(|role| (*role, 100))
            .or_else(|| infer_role(&path));
        let (role, match_score) = inferred.unzip();
        assets.push(CursorAsset {
            id,
            set_id: set_id.into(),
            name: path
                .file_stem()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| fallback_name.into()),
            role,
            match_score: match_score.unwrap_or(0),
            animated: extension(&path).as_deref() == Some("ani"),
            preview: if include_previews {
                cursor_preview(&path)
            } else {
                String::new()
            },
        });
    }
    assets.sort_by(|left, right| {
        left.role
            .cmp(&right.role)
            .then_with(|| right.match_score.cmp(&left.match_score))
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(assets)
}

fn collect_cursor_files(
    directory: &Path,
    depth: usize,
    max_depth: usize,
    output: &mut Vec<PathBuf>,
    set_asset_count: &mut usize,
) -> Result<(), String> {
    if depth > max_depth || *set_asset_count >= MAX_CURSOR_FILES_PER_SET {
        return Ok(());
    }
    let mut entries = fs::read_dir(directory)
        .map_err(|error| format!("无法读取指针目录 {}：{error}", directory.display()))?
        .filter_map(Result::ok)
        .collect::<Vec<_>>();
    entries.sort_by_key(|entry| entry.file_name().to_string_lossy().to_lowercase());
    for entry in entries {
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() {
            continue;
        }
        if kind.is_dir() {
            collect_cursor_files(&entry.path(), depth + 1, max_depth, output, set_asset_count)?;
        } else if kind.is_file()
            && matches!(extension(&entry.path()).as_deref(), Some("cur" | "ani"))
            && entry.metadata().is_ok_and(|metadata| metadata.len() <= MAX_CURSOR_FILE_SIZE)
        {
            output.push(entry.path());
            *set_asset_count += 1;
            if *set_asset_count >= MAX_CURSOR_FILES_PER_SET {
                break;
            }
        }
    }
    Ok(())
}

fn read_manifest(directory: &Path) -> Option<CursorManifest> {
    let content = fs::read_to_string(directory.join("cursor.json")).ok()?;
    if content.len() > MAX_MANIFEST_SIZE as usize {
        return None;
    }
    serde_json::from_str(&content).ok()
}

fn manifest_roles(directory: &Path, manifest: &CursorManifest) -> HashMap<String, CursorRole> {
    let mut result = HashMap::new();
    for (role, path) in &manifest.cursors {
        let Ok(role) = serde_json::from_value::<CursorRole>(serde_json::Value::String(role.clone())) else {
            continue;
        };
        let path = Path::new(path);
        if !path.is_relative() || path.components().any(|part| matches!(part, Component::ParentDir)) {
            continue;
        }
        let full = directory.join(path);
        if let Ok(relative) = full.strip_prefix(directory) {
            result.insert(id_key(relative), role);
        }
    }
    result
}

fn extension(path: &Path) -> Option<String> {
    path.extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
}

fn relative_path(path: &Path) -> Result<String, String> {
    let mut parts = Vec::new();
    for part in path.components() {
        if let Component::Normal(value) = part {
            parts.push(value.to_string_lossy().into_owned());
        } else {
            return Err("指针资源包含无效相对路径".to_string());
        }
    }
    if parts.is_empty() {
        return Err("指针资源路径为空".to_string());
    }
    Ok(parts.join("/"))
}

fn safe_relative_path(value: &str) -> bool {
    let bytes = value.as_bytes();
    // macOS 不把 C:/ 视为盘符路径，资源校验需在所有平台保持同一规则。
    let has_windows_drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
    let path = Path::new(value);
    !has_windows_drive
        && path.is_relative()
        && !value.contains(['\\', '\0'])
        && path.components().all(|part| matches!(part, Component::Normal(_)))
}

fn id_key(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/").to_lowercase()
}

fn normalized_name(path: &Path) -> String {
    path.file_stem()
        .map(|name| {
            name.to_string_lossy()
                .to_lowercase()
                .chars()
                .filter(|character| character.is_alphanumeric())
                .collect()
        })
        .unwrap_or_default()
}

fn infer_role(path: &Path) -> Option<(CursorRole, u8)> {
    let name = normalized_name(path);
    let candidates: &[(CursorRole, &[&str])] = &[
        (CursorRole::SizeDiagonalNwSe, &["sizenwse", "nwse", "diagonalnwse", "diagonal1", "dgn1", "resizenwse", "沿对角线调整大小1"]),
        (CursorRole::SizeDiagonalNeSw, &["sizenesw", "nesw", "diagonalnesw", "diagonal2", "dgn2", "resizenesw", "沿对角线调整大小2"]),
        (CursorRole::SizeHorizontal, &["sizewe", "horizontal", "horizontalresize", "resizehorizontal", "sizeew", "ewe", "水平调整大小"]),
        (CursorRole::SizeVertical, &["sizens", "vertical", "verticalresize", "resizevertical", "ens", "垂直调整大小"]),
        (CursorRole::AppStarting, &["appstarting", "workinginbackground", "working", "background", "busybackground", "后台运行"]),
        (CursorRole::Unavailable, &["unavailable", "forbidden", "notallowed", "no", "blocked", "不可用"]),
        (CursorRole::Handwriting, &["handwriting", "nwpen", "pen", "handwritingselect", "手写"]),
        (CursorRole::Crosshair, &["crosshair", "precision", "precisionselect", "cross", "精确选择"]),
        (CursorRole::UpArrow, &["uparrow", "alternate", "alternateselect", "up", "候选"]),
        (CursorRole::SizeVertical, &["ns"]),
        (CursorRole::SizeHorizontal, &["sizewe", "we"]),
        (CursorRole::Move, &["sizeall", "move", "movepointer", "moveall", "移动"]),
        (CursorRole::Text, &["ibeam", "text", "textselect", "insert", "文本选择"]),
        (CursorRole::Help, &["help", "helpselect", "帮助选择"]),
        (CursorRole::Wait, &["wait", "busy", "loading", "忙"]),
        (CursorRole::Link, &["linkselect", "link", "hand", "pointinghand", "链接选择"]),
        (CursorRole::Arrow, &["normal", "normalselect", "arrow", "pointer", "default", "正常选择"]),
    ];
    let mut best: Option<(CursorRole, u8)> = None;
    for (role, keywords) in candidates {
        for keyword in *keywords {
            let score = if name == *keyword {
                90 + keyword.len().min(9) as u8
            } else if name.contains(keyword) {
                40 + keyword.len().min(30) as u8
            } else {
                continue;
            };
            if best.is_none_or(|(_, best_score)| score > best_score) {
                best = Some((*role, score));
            }
        }
    }
    best
}

fn cursor_preview(path: &Path) -> String {
    let bytes = fs::read(path).ok().filter(|bytes| bytes.len() <= MAX_CURSOR_FILE_SIZE as usize);
    let Some(bytes) = bytes else { return String::new() };
    let cursor = if extension(path).as_deref() == Some("ani") {
        find_ani_icon(&bytes).map(|icon| icon.to_vec())
    } else {
        Some(bytes)
    };
    cursor
        .and_then(cursor_to_ico)
        .and_then(|ico| ico_to_png(&ico))
        .map(|png| format!("data:image/png;base64,{}", BASE64_STANDARD.encode(png)))
        .unwrap_or_default()
}

fn cursor_to_ico(mut cursor: Vec<u8>) -> Option<Vec<u8>> {
    if cursor.len() < 22 || cursor[0..4] != [0, 0, 2, 0] {
        return None;
    }
    let count = u16::from_le_bytes([cursor[4], cursor[5]]) as usize;
    if count == 0 || count > 64 || cursor.len() < 6 + count * 16 {
        return None;
    }
    cursor[2..4].copy_from_slice(&1u16.to_le_bytes());
    for index in 0..count {
        let offset = 6 + index * 16;
        cursor[offset + 4..offset + 6].copy_from_slice(&1u16.to_le_bytes());
        cursor[offset + 6..offset + 8].copy_from_slice(&32u16.to_le_bytes());
    }
    Some(cursor)
}

fn ico_to_png(bytes: &[u8]) -> Option<Vec<u8>> {
    let directory = ico::IconDir::read(std::io::Cursor::new(bytes)).ok()?;
    let entry = directory
        .entries()
        .iter()
        .max_by_key(|entry| entry.width().saturating_mul(entry.height()))?;
    let image = entry.decode().ok()?;
    let mut output = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut output, image.width(), image.height());
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(image.rgba_data()).ok()?;
    }
    Some(output)
}

fn find_ani_icon(data: &[u8]) -> Option<&[u8]> {
    if data.len() < 12 || &data[0..4] != b"RIFF" {
        return None;
    }
    find_ani_chunk(&data[12..])
}

fn find_ani_chunk(data: &[u8]) -> Option<&[u8]> {
    let mut offset = 0;
    while offset + 8 <= data.len() {
        let id = &data[offset..offset + 4];
        let size = u32::from_le_bytes(data[offset + 4..offset + 8].try_into().ok()?) as usize;
        let start = offset + 8;
        let end = start.checked_add(size)?;
        if end > data.len() {
            return None;
        }
        let payload = &data[start..end];
        if id == b"icon" {
            return Some(payload);
        }
        if id == b"LIST" && payload.len() >= 4 {
            if let Some(icon) = find_ani_chunk(&payload[4..]) {
                return Some(icon);
            }
        }
        offset = end.checked_add(size % 2)?;
    }
    None
}

pub fn import_archive(configured_root: &str, archive_path: &str) -> Result<CursorImportResult, String> {
    let root = resolve_root(configured_root)?;
    let archive = PathBuf::from(archive_path);
    let format = extension(&archive);
    if !matches!(format.as_deref(), Some("zip" | "rar")) {
        return Err("请选择 ZIP 或 RAR 格式的指针压缩包".to_string());
    }
    let metadata = fs::metadata(&archive).map_err(|error| format!("无法读取压缩包：{error}"))?;
    if metadata.len() > MAX_ARCHIVE_SIZE {
        return Err("压缩包不能超过 128 MB".to_string());
    }
    let set_name = safe_set_name(&archive);
    let destination = unique_destination(&root, &set_name);
    fs::create_dir_all(&destination).map_err(|error| format!("无法创建指针套装目录：{error}"))?;
    let result = match format.as_deref() {
        Some("zip") => extract_zip(&archive, &destination),
        Some("rar") => extract_rar(&archive, &destination),
        _ => unreachable!("压缩包格式已在上方校验"),
    };
    let asset_count = match result {
        Ok(count) => count,
        Err(error) => {
            let _ = fs::remove_dir_all(&destination);
            return Err(error);
        }
    };
    if asset_count == 0 {
        let _ = fs::remove_dir_all(&destination);
        return Err("压缩包中没有找到 .cur 或 .ani 指针文件".to_string());
    }
    let library = scan_library(configured_root)?;
    let set_id = destination.file_name().unwrap_or_default().to_string_lossy().into_owned();
    Ok(CursorImportResult {
        set_id,
        asset_count,
        library,
    })
}

fn safe_set_name(archive: &Path) -> String {
    let name = archive
        .file_stem()
        .map(|name| {
            name.to_string_lossy()
                .chars()
                .filter(|character| character.is_alphanumeric() || matches!(character, ' ' | '-' | '_' | '（' | '）' | '(' | ')'))
                .collect::<String>()
        })
        .unwrap_or_default();
    let name = name.trim().chars().take(48).collect::<String>();
    if name.is_empty() { "导入指针".into() } else { name }
}

fn unique_destination(root: &Path, name: &str) -> PathBuf {
    let initial = root.join(name);
    if !initial.exists() {
        return initial;
    }
    for index in 2..1000 {
        let candidate = root.join(format!("{name}-{index}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    root.join(format!("{name}-{}", std::process::id()))
}

fn extract_zip(archive: &Path, destination: &Path) -> Result<usize, String> {
    let file = fs::File::open(archive).map_err(|error| format!("无法打开压缩包：{error}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|error| format!("无法解析 ZIP 压缩包：{error}"))?;
    if zip.len() > MAX_ARCHIVE_FILES * 4 {
        return Err("压缩包中的文件数量过多".to_string());
    }
    let mut extracted_size = 0u64;
    let mut extracted_files = 0usize;
    let mut cursor_count = 0usize;
    let mut written = HashSet::new();
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(|error| format!("无法读取压缩包条目：{error}"))?;
        if entry.is_dir() {
            continue;
        }
        let Some(relative) = entry.enclosed_name() else {
            return Err("压缩包包含不安全的文件路径".to_string());
        };
        if relative.components().count() > 10 || !safe_relative_path(&relative_path(&relative)?) {
            return Err("压缩包包含不安全的文件路径".to_string());
        }
        let ext = extension(&relative);
        let is_cursor = matches!(ext.as_deref(), Some("cur" | "ani"));
        let is_manifest = relative.file_name().is_some_and(|name| name == "cursor.json");
        if !is_cursor && !is_manifest {
            continue;
        }
        let limit = if is_manifest { MAX_MANIFEST_SIZE } else { MAX_CURSOR_FILE_SIZE };
        if entry.size() > limit {
            return Err(format!("文件 {} 超过大小限制", relative.display()));
        }
        extracted_files += 1;
        if extracted_files > MAX_ARCHIVE_FILES {
            return Err("压缩包中的有效文件超过 512 个".to_string());
        }
        extracted_size = extracted_size.saturating_add(entry.size());
        if extracted_size > MAX_EXTRACTED_SIZE {
            return Err("解压后的文件总大小不能超过 256 MB".to_string());
        }
        let output = destination.join(&relative);
        if !written.insert(output.clone()) {
            continue;
        }
        let parent = output.parent().ok_or_else(|| "无法确定解压目录".to_string())?;
        fs::create_dir_all(parent).map_err(|error| format!("无法创建解压目录：{error}"))?;
        let mut bytes = Vec::with_capacity(entry.size() as usize);
        entry
            .by_ref()
            .take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| format!("无法解压 {}：{error}", relative.display()))?;
        if bytes.len() as u64 > limit {
            return Err(format!("文件 {} 超过大小限制", relative.display()));
        }
        fs::write(&output, bytes).map_err(|error| format!("无法写入 {}：{error}", output.display()))?;
        if is_cursor {
            cursor_count += 1;
        }
    }
    Ok(cursor_count)
}

fn extract_rar(archive_path: &Path, destination: &Path) -> Result<usize, String> {
    let mut archive = unrar::Archive::new(archive_path)
        .open_for_processing()
        .map_err(|error| format!("无法解析 RAR 压缩包：{error}"))?;
    let mut entry_count = 0usize;
    let mut extracted_size = 0u64;
    let mut extracted_files = 0usize;
    let mut cursor_count = 0usize;
    let mut written = HashSet::new();
    loop {
        let Some(entry) = archive
            .read_header()
            .map_err(|error| format!("无法读取 RAR 压缩包条目：{error}"))?
        else {
            break;
        };
        entry_count += 1;
        if entry_count > MAX_ARCHIVE_FILES * 4 {
            return Err("压缩包中的文件数量过多".to_string());
        }
        if entry.entry().is_directory() {
            archive = entry.skip().map_err(|error| format!("无法跳过 RAR 目录：{error}"))?;
            continue;
        }
        if entry.entry().is_encrypted() {
            return Err("暂不支持带密码的 RAR 压缩包".to_string());
        }
        let relative = entry.entry().filename.clone();
        if relative.components().count() > 10 || !safe_relative_path(&relative_path(&relative)?) {
            return Err("压缩包包含不安全的文件路径".to_string());
        }
        let ext = extension(&relative);
        let is_cursor = matches!(ext.as_deref(), Some("cur" | "ani"));
        let is_manifest = relative.file_name().is_some_and(|name| name == "cursor.json");
        if !is_cursor && !is_manifest {
            archive = entry.skip().map_err(|error| format!("无法跳过 RAR 文件：{error}"))?;
            continue;
        }
        let limit = if is_manifest { MAX_MANIFEST_SIZE } else { MAX_CURSOR_FILE_SIZE };
        let size = entry.entry().unpacked_size;
        if size > limit {
            return Err(format!("文件 {} 超过大小限制", relative.display()));
        }
        extracted_files += 1;
        if extracted_files > MAX_ARCHIVE_FILES {
            return Err("压缩包中的有效文件超过 512 个".to_string());
        }
        extracted_size = extracted_size.saturating_add(size);
        if extracted_size > MAX_EXTRACTED_SIZE {
            return Err("解压后的文件总大小不能超过 256 MB".to_string());
        }
        let output = destination.join(&relative);
        if !written.insert(output.clone()) {
            archive = entry.skip().map_err(|error| format!("无法跳过重复的 RAR 文件：{error}"))?;
            continue;
        }
        let parent = output.parent().ok_or_else(|| "无法确定解压目录".to_string())?;
        fs::create_dir_all(parent).map_err(|error| format!("无法创建解压目录：{error}"))?;
        let (bytes, next) = entry
            .read()
            .map_err(|error| format!("无法解压 {}：{error}", relative.display()))?;
        archive = next;
        if bytes.len() as u64 > limit {
            return Err(format!("文件 {} 超过大小限制", relative.display()));
        }
        fs::write(&output, bytes).map_err(|error| format!("无法写入 {}：{error}", output.display()))?;
        if is_cursor {
            cursor_count += 1;
        }
    }
    Ok(cursor_count)
}

#[cfg(windows)]
pub fn apply(config: &AppConfig) -> Result<(), String> {
    use std::io::ErrorKind;
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    use windows::Win32::UI::WindowsAndMessaging::{
        SystemParametersInfoW, SPI_SETCURSORS, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
    };

    let current_user = RegKey::predef(HKEY_CURRENT_USER);
    let cursors = current_user
        .open_subkey_with_flags("Control Panel\\Cursors", winreg::enums::KEY_QUERY_VALUE | winreg::enums::KEY_SET_VALUE)
        .map_err(|error| format!("无法打开系统指针设置：{error}"))?;
    let baseline_path = dirs::data_local_dir()
        .ok_or_else(|| "无法确定本机应用数据目录".to_string())?
        .join("MouseGlow")
        .join("cursor-defaults.json");
    let mut baseline = fs::read_to_string(&baseline_path)
        .ok()
        .and_then(|content| serde_json::from_str::<BTreeMap<String, String>>(&content).ok())
        .unwrap_or_default();
    if baseline.is_empty() {
        for role in CursorRole::ALL {
            let value = match cursors.get_value::<String, _>(role.registry_name()) {
                Ok(value) => value,
                Err(error) if error.kind() == ErrorKind::NotFound => String::new(),
                Err(error) => return Err(format!("无法读取系统默认指针：{error}")),
            };
            baseline.insert(role.registry_name().into(), value);
        }
        if let Some(parent) = baseline_path.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("无法保存系统默认指针：{error}"))?;
        }
        let content = serde_json::to_string_pretty(&baseline)
            .map_err(|error| format!("无法保存系统默认指针：{error}"))?;
        fs::write(&baseline_path, content).map_err(|error| format!("无法保存系统默认指针：{error}"))?;
    }

    let root = resolve_root(&config.cursor.root_directory)?;
    for role in CursorRole::ALL {
        let selected = if config.cursor.enabled && !config.cursor.disabled_roles.contains(&role) {
            config
                .cursor
                .selections
                .get(&role)
                .and_then(|asset| resolve_asset(&root, asset))
        } else {
            None
        };
        let fallback = baseline.get(role.registry_name()).cloned().unwrap_or_default();
        let value = selected
            .as_ref()
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or(fallback);
        cursors
            .set_value(role.registry_name(), &value)
            .map_err(|error| format!("无法应用系统指针 {}：{error}", role.registry_name()))?;
    }
    let result = unsafe {
        SystemParametersInfoW(
            SPI_SETCURSORS,
            0,
            None,
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    };
    result.map_err(|error| format!("系统未能刷新鼠标指针，请重新应用套装：{error}"))
}

fn resolve_asset(root: &Path, asset: &str) -> Option<PathBuf> {
    if !safe_relative_path(asset) {
        return None;
    }
    let path = root.join(asset);
    if !matches!(extension(&path).as_deref(), Some("cur" | "ani")) {
        return None;
    }
    let canonical_root = root.canonicalize().ok()?;
    let canonical = path.canonicalize().ok()?;
    if canonical.starts_with(canonical_root) && canonical.is_file() {
        Some(canonical)
    } else {
        None
    }
}

#[cfg(not(windows))]
pub fn apply(_config: &AppConfig) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_cursor() -> Vec<u8> {
        let mut bytes = vec![0, 0, 2, 0, 1, 0];
        bytes.extend_from_slice(&[1, 1, 0, 0, 0, 0, 0, 0]);
        bytes.extend_from_slice(&48u32.to_le_bytes());
        bytes.extend_from_slice(&22u32.to_le_bytes());
        bytes.extend_from_slice(&40u32.to_le_bytes());
        bytes.extend_from_slice(&1i32.to_le_bytes());
        bytes.extend_from_slice(&2i32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&32u16.to_le_bytes());
        bytes.extend_from_slice(&0u32.to_le_bytes());
        bytes.extend_from_slice(&8u32.to_le_bytes());
        bytes.extend_from_slice(&[0; 16]);
        bytes.extend_from_slice(&[255, 255, 255, 255, 0, 0, 0, 0]);
        bytes
    }

    fn rar_header(kind: u8, flags: u16, body: &[u8]) -> Vec<u8> {
        let mut header = vec![0, 0, kind];
        header.extend_from_slice(&flags.to_le_bytes());
        header.extend_from_slice(&((body.len() + 7) as u16).to_le_bytes());
        header.extend_from_slice(body);
        let crc = crc32fast::hash(&header[2..]) as u16;
        header[0..2].copy_from_slice(&crc.to_le_bytes());
        header
    }

    fn test_rar(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut archive = b"Rar!\x1a\x07\x00".to_vec();
        archive.extend(rar_header(0x73, 0, &[0; 6]));
        for (name, data) in entries {
            let mut body = Vec::new();
            body.extend_from_slice(&(data.len() as u32).to_le_bytes());
            body.extend_from_slice(&(data.len() as u32).to_le_bytes());
            body.push(3);
            body.extend_from_slice(&crc32fast::hash(data).to_le_bytes());
            body.extend_from_slice(&0u32.to_le_bytes());
            body.push(20);
            body.push(0x30);
            body.extend_from_slice(&(name.len() as u16).to_le_bytes());
            body.extend_from_slice(&0x20u32.to_le_bytes());
            body.extend_from_slice(name.as_bytes());
            archive.extend(rar_header(0x74, 0, &body));
            archive.extend_from_slice(data);
        }
        archive.extend(rar_header(0x7b, 0, &[]));
        archive
    }

    #[test]
    fn common_cursor_names_map_to_distinct_roles() {
        let cases = [
            ("Normal Select.cur", CursorRole::Arrow),
            ("Working In Background.ani", CursorRole::AppStarting),
            ("IBeam.cur", CursorRole::Text),
            ("SizeNWSE.cur", CursorRole::SizeDiagonalNwSe),
            ("SizeNESW.cur", CursorRole::SizeDiagonalNeSw),
            ("Link Select.cur", CursorRole::Link),
            ("UpArrow.cur", CursorRole::UpArrow),
            ("正常选择.cur", CursorRole::Arrow),
            ("后台运行.ani", CursorRole::AppStarting),
            ("垂直调整大小.cur", CursorRole::SizeVertical),
            ("沿对角线调整大小1.cur", CursorRole::SizeDiagonalNwSe),
            ("沿对角线调整大小2.cur", CursorRole::SizeDiagonalNeSw),
            ("链接选择.cur", CursorRole::Link),
        ];
        for (name, expected) in cases {
            assert_eq!(infer_role(Path::new(name)).map(|item| item.0), Some(expected));
        }
    }

    #[test]
    fn unsafe_asset_paths_are_rejected() {
        assert!(safe_relative_path("Set/Arrow.cur"));
        assert!(!safe_relative_path("../Arrow.cur"));
        assert!(!safe_relative_path("Set\\Arrow.cur"));
        assert!(!safe_relative_path("C:/Windows/Arrow.cur"));
    }

    #[test]
    fn cursor_config_removes_invalid_paths_and_duplicate_roles() {
        let mut config = CursorConfig::default();
        config.root_directory = "relative/path".into();
        config.disabled_roles = vec![CursorRole::Arrow, CursorRole::Arrow];
        config.selections.insert(CursorRole::Arrow, "../bad.cur".into());
        config.normalize();
        assert!(config.root_directory.is_empty());
        assert_eq!(config.disabled_roles, vec![CursorRole::Arrow]);
        assert!(config.selections.is_empty());
    }

    #[test]
    fn custom_schemes_are_normalized_and_invalid_active_scheme_is_cleared() {
        let mut config = CursorConfig::default();
        config.active_custom_scheme_id = "missing".into();
        config.custom_schemes.push(CursorCustomScheme {
            id: " first ".into(),
            name: "方".repeat(20),
            root_directory: "relative/path".into(),
            disabled_roles: vec![CursorRole::Arrow, CursorRole::Arrow],
            selections: BTreeMap::from([
                (CursorRole::Arrow, "Set/Arrow.cur".into()),
                (CursorRole::Help, "../bad.cur".into()),
            ]),
        });
        config.custom_schemes.push(CursorCustomScheme {
            id: "first".into(),
            name: "重复标识".into(),
            ..CursorCustomScheme::default()
        });
        config.normalize();
        assert_eq!(config.custom_schemes.len(), 1);
        assert_eq!(config.custom_schemes[0].id, "first");
        assert_eq!(config.custom_schemes[0].name.chars().count(), 16);
        assert!(config.custom_schemes[0].root_directory.is_empty());
        assert_eq!(config.custom_schemes[0].disabled_roles, vec![CursorRole::Arrow]);
        assert_eq!(config.custom_schemes[0].selections.len(), 1);
        assert!(config.active_custom_scheme_id.is_empty());

        config.active_custom_scheme_id = "first".into();
        config.normalize();
        assert_eq!(config.active_custom_scheme_id, "first");
        config.custom_schemes = (0..30)
            .map(|index| CursorCustomScheme {
                id: format!("scheme-{index}"),
                name: format!("方案 {index}"),
                ..CursorCustomScheme::default()
            })
            .collect();
        config.normalize();
        assert_eq!(config.custom_schemes.len(), MAX_CURSOR_CUSTOM_SCHEMES);
        assert!(config.active_custom_scheme_id.is_empty());
    }

    #[test]
    fn archive_imports_cursor_files_and_ignores_other_content() {
        let root = std::env::temp_dir().join(format!("mouse-glow-cursor-import-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("测试目录应可创建");
        let archive_path = root.join("sample.zip");
        let file = fs::File::create(&archive_path).expect("测试压缩包应可创建");
        let mut writer = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default();
        writer.start_file("Sample/Normal Select.cur", options).expect("应可添加测试文件");
        std::io::Write::write_all(&mut writer, &test_cursor()).expect("应可写入测试文件");
        writer.start_file("Sample/readme.txt", options).expect("应可添加忽略文件");
        std::io::Write::write_all(&mut writer, b"ignored").expect("应可写入忽略文件");
        writer.finish().expect("测试压缩包应可完成");

        let library_root = root.join("library");
        let result = import_archive(library_root.to_str().unwrap(), archive_path.to_str().unwrap())
            .expect("应可导入有效压缩包");
        assert_eq!(result.asset_count, 1);
        assert_eq!(result.set_id, "sample");
        assert_eq!(result.library.sets.len(), 1);
        assert_eq!(result.library.sets[0].assets[0].role, Some(CursorRole::Arrow));
        assert!(result.library.sets[0].assets[0].preview.is_empty());
        let detailed = scan_cursor_set(library_root.to_str().unwrap(), "sample").expect("应可按需读取套装预览");
        assert!(detailed.assets[0].preview.starts_with("data:image/png;base64,"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rar_import_extracts_cursor_content_and_preview() {
        let root = std::env::temp_dir().join(format!("mouse-glow-valid-rar-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("测试目录应可创建");
        let archive_path = root.join("sample.rar");
        let cursor = test_cursor();
        fs::write(
            &archive_path,
            test_rar(&[("Sample/Normal Select.cur", &cursor), ("Sample/Help.cur", &cursor)]),
        )
        .expect("测试 RAR 应可创建");
        let library_root = root.join("library");
        let result = import_archive(library_root.to_str().unwrap(), archive_path.to_str().unwrap())
            .expect("应可导入有效 RAR");
        assert_eq!(result.asset_count, 2);
        assert_eq!(result.library.sets[0].assets[0].role, Some(CursorRole::Arrow));
        assert!(result.library.sets[0].assets[0].preview.is_empty());
        let detailed = scan_cursor_set(library_root.to_str().unwrap(), "sample").expect("应可按需读取 RAR 套装预览");
        assert!(detailed.assets[0].preview.starts_with("data:image/png;base64,"));
        assert_eq!(
            fs::read(library_root.join("sample/Sample/Normal Select.cur")).expect("应可读取解压文件"),
            cursor
        );
        assert_eq!(
            fs::read(library_root.join("sample/Sample/Help.cur")).expect("应可读取第二个解压文件"),
            cursor
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn library_scan_does_not_stop_at_one_thousand_files_across_sets() {
        let root = std::env::temp_dir().join(format!("mouse-glow-many-sets-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for set_name in ["first", "second"] {
            let directory = root.join(set_name);
            fs::create_dir_all(&directory).expect("测试套装目录应可创建");
            for index in 0..600 {
                fs::write(directory.join(format!("Normal Select-{index}.cur")), test_cursor())
                    .expect("测试指针应可创建");
            }
        }
        let library = scan_library(root.to_str().unwrap()).expect("应可扫描多个大型套装");
        assert_eq!(library.sets.len(), 2);
        assert_eq!(library.sets[0].assets.len(), 600);
        assert_eq!(library.sets[1].assets.len(), 600);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn previews_are_generated_only_for_requested_assets() {
        let root = std::env::temp_dir().join(format!("mouse-glow-lazy-previews-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let directory = root.join("sample");
        fs::create_dir_all(&directory).expect("测试套装目录应可创建");
        fs::write(directory.join("Normal Select.cur"), test_cursor()).expect("测试指针应可创建");
        fs::write(directory.join("Help.cur"), test_cursor()).expect("第二个测试指针应可创建");

        let library = scan_library(root.to_str().unwrap()).expect("应可扫描套装信息");
        assert!(library.sets[0].assets.iter().all(|asset| asset.preview.is_empty()));
        let previews = scan_cursor_previews(
            root.to_str().unwrap(),
            vec!["sample/Normal Select.cur".to_string()],
        )
        .expect("应可仅生成指定图标的预览");
        assert_eq!(previews.len(), 1);
        assert!(previews[0].preview.starts_with("data:image/png;base64,"));
        assert!(scan_cursor_set(root.to_str().unwrap(), "../sample").is_err());
        assert!(scan_cursor_previews(
            root.to_str().unwrap(),
            vec!["sample/Normal Select.cur".to_string(); 61],
        )
        .is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn invalid_rar_is_rejected_without_leaving_a_set_directory() {
        let root = std::env::temp_dir().join(format!("mouse-glow-rar-import-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("测试目录应可创建");
        let archive_path = root.join("broken.rar");
        fs::write(&archive_path, b"not a rar archive").expect("测试压缩包应可创建");
        let library_root = root.join("library");
        let error = import_archive(library_root.to_str().unwrap(), archive_path.to_str().unwrap())
            .expect_err("无效 RAR 不应导入成功");
        assert!(error.contains("无法解析 RAR 压缩包"));
        assert!(!library_root.join("broken").exists());
        let _ = fs::remove_dir_all(root);
    }
}
