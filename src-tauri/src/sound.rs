use crate::config::{KeyboardSoundConfig, SoundClip, SoundConfig};
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    path::{Component, Path, PathBuf},
};

const MAX_SOUND_FILES: usize = 256;
const MAX_SOUND_FILE_SIZE: u64 = 32 * 1024 * 1024;
const SUPPORTED_EXTENSIONS: [&str; 4] = ["wav", "mp3", "m4a", "aac"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundFile {
    pub file: String,
    pub name: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundLibrary {
    pub root_directory: String,
    pub default_root_directory: String,
    pub is_custom: bool,
    pub files: Vec<SoundFile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundImportResult {
    pub file: String,
    pub library: SoundLibrary,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundAudio {
    pub name: String,
    pub mime: String,
    pub data: String,
}

pub fn default_root() -> Result<PathBuf, String> {
    Ok(dirs::data_local_dir()
        .ok_or_else(|| "无法确定本机应用数据目录".to_string())?
        .join("MouseGlow")
        .join("Sounds"))
}

fn resolve_root(configured: &str) -> Result<PathBuf, String> {
    let root = if configured.trim().is_empty() {
        default_root()?
    } else {
        let path = PathBuf::from(configured.trim());
        if !path.is_absolute() {
            return Err("音效目录必须是绝对路径".to_string());
        }
        path
    };
    fs::create_dir_all(&root).map_err(|error| format!("无法创建音效目录：{error}"))?;
    if !root.is_dir() {
        return Err("音效目录不是文件夹".to_string());
    }
    Ok(root)
}

fn extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
}

fn supported(path: &Path) -> bool {
    extension(path)
        .as_deref()
        .map(|value| SUPPORTED_EXTENSIONS.contains(&value))
        .unwrap_or(false)
}

fn safe_file_name(file: &str) -> bool {
    let path = Path::new(file);
    !file.is_empty()
        && file.len() <= 512
        && path.components().count() == 1
        && matches!(path.components().next(), Some(Component::Normal(_)))
        && supported(path)
}

fn mime(path: &Path) -> &'static str {
    match extension(path).as_deref() {
        Some("wav") => "audio/wav",
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        _ => "application/octet-stream",
    }
}

pub fn scan_library(configured_root: &str) -> Result<SoundLibrary, String> {
    let root = resolve_root(configured_root)?;
    let default = default_root()?;
    let mut files = Vec::new();
    for entry in fs::read_dir(&root).map_err(|error| format!("无法读取音效目录：{error}"))? {
        let entry = entry.map_err(|error| format!("无法读取音效文件：{error}"))?;
        let path = entry.path();
        if !path.is_file() || !supported(&path) {
            continue;
        }
        let metadata = entry
            .metadata()
            .map_err(|error| format!("无法读取音效文件信息：{error}"))?;
        if metadata.len() == 0 || metadata.len() > MAX_SOUND_FILE_SIZE {
            continue;
        }
        let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        files.push(SoundFile {
            file: name.to_string(),
            name: name.to_string(),
            size: metadata.len(),
        });
        if files.len() >= MAX_SOUND_FILES {
            break;
        }
    }
    files.sort_by(|left, right| left.name.cmp(&right.name));
    Ok(SoundLibrary {
        root_directory: root.to_string_lossy().into_owned(),
        is_custom: root != default,
        default_root_directory: default.to_string_lossy().into_owned(),
        files,
    })
}

fn clean_file_name(source: &Path) -> Result<String, String> {
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .ok_or_else(|| "音效文件缺少扩展名".to_string())?;
    let stem = source
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("sound")
        .chars()
        .map(|character| {
            if character.is_control() || matches!(character, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '_'
            } else {
                character
            }
        })
        .take(80)
        .collect::<String>();
    let stem = stem.trim_matches(|character| matches!(character, ' ' | '.'));
    let stem = if stem.is_empty() { "sound" } else { stem };
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"];
    let stem = if reserved.contains(&stem.to_ascii_uppercase().as_str()) {
        format!("_{stem}")
    } else {
        stem.to_string()
    };
    Ok(format!("{stem}.{extension}"))
}

pub fn import_sound(configured_root: &str, source_path: &str) -> Result<SoundImportResult, String> {
    let root = resolve_root(configured_root)?;
    let source = PathBuf::from(source_path.trim());
    if !source.is_absolute() || !source.is_file() || !supported(&source) {
        return Err("请选择 WAV、MP3、M4A 或 AAC 音效文件".to_string());
    }
    let metadata = source
        .metadata()
        .map_err(|error| format!("无法读取音效文件：{error}"))?;
    if metadata.len() == 0 || metadata.len() > MAX_SOUND_FILE_SIZE {
        return Err("音效文件不能为空，且大小不能超过 32 MB".to_string());
    }
    let file_name = clean_file_name(&source)?;
    let mut destination = root.join(&file_name);
    if source.canonicalize().ok() == destination.canonicalize().ok() && destination.exists() {
        return Ok(SoundImportResult {
            file: file_name,
            library: scan_library(configured_root)?,
        });
    }
    if destination.exists() {
        let stem = destination
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("sound")
            .to_string();
        let extension = destination
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("wav")
            .to_string();
        let mut available = None;
        for index in 2..=1000 {
            let candidate = root.join(format!("{stem}-{index}.{extension}"));
            if !candidate.exists() {
                available = Some(candidate);
                break;
            }
        }
        destination = available.ok_or_else(|| "音效目录中同名文件过多".to_string())?;
    }
    fs::copy(&source, &destination).map_err(|error| format!("无法复制音效文件：{error}"))?;
    let file = destination
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "音效文件名无效".to_string())?
        .to_string();
    Ok(SoundImportResult {
        file,
        library: scan_library(configured_root)?,
    })
}

pub(crate) fn read_file(configured_root: &str, file: &str) -> Result<(PathBuf, Vec<u8>), String> {
    if !safe_file_name(file) {
        return Err("音效文件路径无效".to_string());
    }
    let root = resolve_root(configured_root)?;
    let path = root.join(file);
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("无法验证音效目录：{error}"))?;
    let canonical = path
        .canonicalize()
        .map_err(|_| "找不到音效文件，请重新导入".to_string())?;
    if !canonical.starts_with(canonical_root) || !canonical.is_file() {
        return Err("音效文件必须位于音效目录内".to_string());
    }
    let metadata = canonical
        .metadata()
        .map_err(|error| format!("无法读取音效文件信息：{error}"))?;
    if metadata.len() == 0 || metadata.len() > MAX_SOUND_FILE_SIZE {
        return Err("音效文件不能为空，且大小不能超过 32 MB".to_string());
    }
    let bytes = fs::read(&canonical).map_err(|error| format!("无法读取音效文件：{error}"))?;
    Ok((canonical, bytes))
}

pub fn read_sound(configured_root: &str, file: &str) -> Result<SoundAudio, String> {
    let (path, bytes) = read_file(configured_root, file)?;
    Ok(SoundAudio {
        name: file.to_string(),
        mime: mime(&path).to_string(),
        data: BASE64_STANDARD.encode(bytes),
    })
}

fn normalize_clip_with_limit(clip: &mut SoundClip, maximum_ms: u32) {
    clip.file = clip.file.trim().chars().take(512).collect();
    if !clip.file.is_empty() && !safe_file_name(&clip.file) {
        clip.file.clear();
    }
    clip.start_ms = clip.start_ms.min(3_600_000);
    clip.end_ms = clip.end_ms.clamp(
        clip.start_ms.saturating_add(1),
        clip.start_ms.saturating_add(maximum_ms),
    );
    clip.volume = if clip.volume.is_finite() {
        clip.volume.clamp(0.0, 1.0)
    } else {
        0.8
    };
}

pub fn normalize_clip(clip: &mut SoundClip) {
    normalize_clip_with_limit(clip, 5000);
}

fn normalize_keyboard(config: &mut KeyboardSoundConfig) {
    config.volume = if config.volume.is_finite() {
        config.volume.clamp(0.0, 1.0)
    } else {
        0.8
    };
    if config.schemes.is_empty() {
        config.schemes.push(Default::default());
    }
    config.schemes.truncate(24);
    let mut used_ids = HashSet::new();
    for (index, scheme) in config.schemes.iter_mut().enumerate() {
        scheme.id = scheme
            .id
            .trim()
            .chars()
            .filter(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
            .take(64)
            .collect();
        if scheme.id.is_empty() || used_ids.contains(&scheme.id) {
            let base = format!("keyboard-scheme-{}", index + 1);
            scheme.id = base.clone();
            let mut suffix = 2;
            while used_ids.contains(&scheme.id) {
                scheme.id = format!("{base}-{suffix}");
                suffix += 1;
            }
        }
        used_ids.insert(scheme.id.clone());
        let name = scheme.name.trim();
        scheme.name = if name.is_empty() {
            format!("方案 {}", index + 1)
        } else {
            name.chars().take(16).collect()
        };
        normalize_clip_with_limit(&mut scheme.default_clip, 3000);
        let clips = std::mem::take(&mut scheme.key_clips);
        scheme.key_clips = clips
            .into_iter()
            .filter(|(code, _)| crate::keyboard::is_supported_code(code))
            .take(128)
            .map(|(code, mut clip)| {
                normalize_clip_with_limit(&mut clip, 3000);
                (code, clip)
            })
            .collect();
    }
    if !config.schemes.iter().any(|scheme| scheme.id == config.active_scheme_id) {
        config.active_scheme_id = config.schemes[0].id.clone();
    }
}

pub fn normalize(config: &mut SoundConfig) {
    config.root_directory = config.root_directory.trim().chars().take(1024).collect();
    if !config.root_directory.is_empty() && !Path::new(&config.root_directory).is_absolute() {
        config.root_directory.clear();
    }
    config.volume = if config.volume.is_finite() {
        config.volume.clamp(0.0, 1.0)
    } else {
        0.8
    };
    config.double_click_interval = config.double_click_interval.clamp(100, 600);
    normalize_clip(&mut config.single);
    normalize_clip(&mut config.double);
    normalize_clip(&mut config.right);
    normalize_clip(&mut config.middle);
    normalize_keyboard(&mut config.keyboard);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clip_normalization_enforces_safe_files_and_five_seconds() {
        let mut clip = SoundClip {
            file: "../outside.wav".into(),
            start_ms: 1200,
            end_ms: 9000,
            volume: f32::NAN,
        };
        normalize_clip(&mut clip);
        assert!(clip.file.is_empty());
        assert_eq!(clip.start_ms, 1200);
        assert_eq!(clip.end_ms, 6200);
        assert_eq!(clip.volume, 0.8);
    }

    #[test]
    fn keyboard_schemes_enforce_three_seconds_and_safe_key_overrides() {
        let mut config = KeyboardSoundConfig::default();
        config.volume = f32::NAN;
        config.active_scheme_id = "missing".into();
        config.schemes[0].name = "  ".into();
        config.schemes[0].default_clip.end_ms = 9000;
        config.schemes[0].key_clips.insert(
            "KeyA".into(),
            SoundClip {
                file: "key.wav".into(),
                start_ms: 1200,
                end_ms: 9000,
                volume: 2.0,
            },
        );
        config.schemes[0].key_clips.insert(
            "Unidentified".into(),
            SoundClip {
                file: "unknown.wav".into(),
                ..SoundClip::default()
            },
        );

        normalize_keyboard(&mut config);

        assert_eq!(config.volume, 0.8);
        assert_eq!(config.active_scheme_id, "keyboard-default");
        assert_eq!(config.schemes[0].name, "方案 1");
        assert_eq!(config.schemes[0].default_clip.end_ms, 3000);
        assert_eq!(config.schemes[0].key_clips.len(), 1);
        let clip = &config.schemes[0].key_clips["KeyA"];
        assert_eq!(clip.end_ms, 4200);
        assert_eq!(clip.volume, 1.0);
    }

    #[test]
    fn empty_keyboard_schemes_are_repaired() {
        let mut config = KeyboardSoundConfig::default();
        config.schemes.clear();
        normalize_keyboard(&mut config);
        assert_eq!(config.schemes.len(), 1);
        assert_eq!(config.active_scheme_id, config.schemes[0].id);
    }

    #[test]
    fn imported_sound_is_copied_and_read_from_library() {
        let root = std::env::temp_dir().join(format!("mouse-glow-sound-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("测试目录应可创建");
        let source = root.join("source.wav");
        let library = root.join("library");
        fs::write(&source, b"RIFF-test").expect("测试音效应可写入");
        let imported = import_sound(library.to_str().unwrap(), source.to_str().unwrap())
            .expect("音效应可导入");
        assert_eq!(imported.file, "source.wav");
        assert_eq!(imported.library.files.len(), 1);
        let audio = read_sound(library.to_str().unwrap(), &imported.file).expect("音效应可读取");
        assert_eq!(audio.mime, "audio/wav");
        assert!(read_sound(library.to_str().unwrap(), "../source.wav").is_err());
        let _ = fs::remove_dir_all(root);
    }
}
