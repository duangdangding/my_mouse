mod autostart;
mod config;
mod cursor;
mod input;
mod keyboard;
mod playback;
mod sound;

use config::{AppConfig, ConfigStore};
use cursor::{CursorAssetPreview, CursorImportResult, CursorLibrary, CursorSet};
use sound::{SoundAudio, SoundImportResult, SoundLibrary};
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex, RwLock,
};
use std::time::Duration;
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, State, WindowEvent,
};

struct SharedConfig {
    value: RwLock<AppConfig>,
    store: Mutex<ConfigStore>,
}

struct StartupState {
    silent: bool,
    main_ready: AtomicBool,
    overlay_ready: AtomicBool,
    overlay_bounds: Mutex<Option<ScreenBounds>>,
}

impl StartupState {
    fn new(silent: bool) -> Self {
        Self {
            silent,
            main_ready: AtomicBool::new(false),
            overlay_ready: AtomicBool::new(false),
            overlay_bounds: Mutex::new(None),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScreenBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[tauri::command]
fn get_config(state: State<'_, SharedConfig>) -> Result<AppConfig, String> {
    state
        .value
        .read()
        .map(|config| config.clone())
        .map_err(|_| "无法读取设置".to_string())
}

#[tauri::command]
fn save_config(
    app: AppHandle,
    state: State<'_, SharedConfig>,
    mut config: AppConfig,
) -> Result<AppConfig, String> {
    config.normalize();
    let cursor_changed = state
        .value
        .read()
        .map_err(|_| "无法读取当前指针设置".to_string())?
        .cursor
        != config.cursor;
    autostart::apply(&config)?;
    if cursor_changed {
        cursor::apply(&config)?;
    }
    state
        .store
        .lock()
        .map_err(|_| "无法锁定配置存储".to_string())?
        .save(&config)?;
    input::update_config(&config);
    {
        let mut current = state
            .value
            .write()
            .map_err(|_| "无法更新设置".to_string())?;
        *current = config.clone();
    }
    let _ = app.emit_to("overlay", "config-changed", &config);
    Ok(config)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConfigLocation {
    path: String,
    default_path: String,
    is_custom: bool,
}

fn config_location(store: &ConfigStore) -> ConfigLocation {
    ConfigLocation {
        path: store.path().to_string_lossy().into_owned(),
        default_path: store.default_path().to_string_lossy().into_owned(),
        is_custom: store.is_custom(),
    }
}

#[tauri::command]
fn get_config_location(state: State<'_, SharedConfig>) -> Result<ConfigLocation, String> {
    let store = state
        .store
        .lock()
        .map_err(|_| "无法锁定配置存储".to_string())?;
    Ok(config_location(&store))
}

#[tauri::command]
fn set_config_directory(
    state: State<'_, SharedConfig>,
    directory: String,
) -> Result<ConfigLocation, String> {
    if directory.trim().is_empty() {
        return Err("请选择有效的配置目录".to_string());
    }
    let config = state
        .value
        .read()
        .map_err(|_| "无法读取设置".to_string())?
        .clone();
    let mut store = state
        .store
        .lock()
        .map_err(|_| "无法锁定配置存储".to_string())?;
    store.set_directory(std::path::Path::new(&directory), &config)?;
    Ok(config_location(&store))
}

#[tauri::command]
fn reset_config_directory(state: State<'_, SharedConfig>) -> Result<ConfigLocation, String> {
    let config = state
        .value
        .read()
        .map_err(|_| "无法读取设置".to_string())?
        .clone();
    let mut store = state
        .store
        .lock()
        .map_err(|_| "无法锁定配置存储".to_string())?;
    store.reset_directory(&config)?;
    Ok(config_location(&store))
}

#[tauri::command]
async fn get_cursor_library(root_directory: String) -> Result<CursorLibrary, String> {
    tauri::async_runtime::spawn_blocking(move || cursor::scan_library(&root_directory))
        .await
        .map_err(|error| format!("指针扫描任务失败：{error}"))?
}

#[tauri::command]
async fn get_cursor_set(root_directory: String, set_id: String) -> Result<CursorSet, String> {
    tauri::async_runtime::spawn_blocking(move || cursor::scan_cursor_set(&root_directory, &set_id))
        .await
        .map_err(|error| format!("套装预览任务失败：{error}"))?
}

#[tauri::command]
async fn get_cursor_previews(
    root_directory: String,
    asset_ids: Vec<String>,
) -> Result<Vec<CursorAssetPreview>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        cursor::scan_cursor_previews(&root_directory, asset_ids)
    })
    .await
    .map_err(|error| format!("图标预览任务失败：{error}"))?
}

#[tauri::command]
async fn import_cursor_archive(
    root_directory: String,
    archive_path: String,
) -> Result<CursorImportResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        cursor::import_archive(&root_directory, &archive_path)
    })
    .await
    .map_err(|error| format!("指针导入任务失败：{error}"))?
}

#[tauri::command]
async fn get_sound_library(root_directory: String) -> Result<SoundLibrary, String> {
    tauri::async_runtime::spawn_blocking(move || sound::scan_library(&root_directory))
        .await
        .map_err(|error| format!("音效扫描任务失败：{error}"))?
}

#[tauri::command]
async fn import_sound(root_directory: String, source_path: String) -> Result<SoundImportResult, String> {
    tauri::async_runtime::spawn_blocking(move || sound::import_sound(&root_directory, &source_path))
        .await
        .map_err(|error| format!("音效导入任务失败：{error}"))?
}

#[tauri::command]
async fn read_sound(root_directory: String, file: String) -> Result<SoundAudio, String> {
    tauri::async_runtime::spawn_blocking(move || sound::read_sound(&root_directory, &file))
        .await
        .map_err(|error| format!("音效读取任务失败：{error}"))?
}

#[tauri::command]
async fn play_sound(
    root_directory: String,
    file: String,
    start_ms: u32,
    end_ms: u32,
    maximum_ms: u32,
    volume: f32,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        playback::play(
            root_directory,
            file,
            start_ms,
            end_ms,
            maximum_ms,
            volume,
        )
    })
    .await
    .map_err(|error| format!("音效播放任务失败：{error}"))?
}

#[tauri::command]
fn stop_sounds() {
    playback::stop();
}

#[tauri::command]
fn show_settings(app: AppHandle) -> Result<(), String> {
    show_main(&app);
    Ok(())
}

#[tauri::command]
fn main_window_ready(app: AppHandle, state: State<'_, StartupState>) {
    state.main_ready.store(true, Ordering::Release);
    if !state.silent {
        show_main(&app);
    }
}

#[tauri::command]
fn get_platform() -> &'static str {
    std::env::consts::OS
}

#[tauri::command]
fn input_permission_granted() -> bool {
    input::permission_granted()
}

#[tauri::command]
fn open_input_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    std::process::Command::new("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent")
        .spawn()
        .map_err(|error| format!("无法打开输入监控设置：{error}"))?;
    Ok(())
}

#[tauri::command]
fn sync_overlay_bounds(
    app: AppHandle,
    state: State<'_, StartupState>,
) -> Result<ScreenBounds, String> {
    let bounds = virtual_screen_bounds(&app);
    apply_overlay_bounds(&app, &state, bounds, true)?;
    let overlay = app
        .get_webview_window("overlay")
        .ok_or_else(|| "找不到特效覆盖层".to_string())?;
    overlay
        .set_ignore_cursor_events(true)
        .map_err(|error| format!("无法设置鼠标穿透：{error}"))?;
    overlay
        .set_visible_on_all_workspaces(true)
        .map_err(|error| format!("无法设置跨桌面显示：{error}"))?;
    overlay
        .show()
        .map_err(|error| format!("无法显示特效覆盖层：{error}"))?;
    state.overlay_ready.store(true, Ordering::Release);
    Ok(bounds)
}

fn apply_overlay_bounds(
    app: &AppHandle,
    state: &StartupState,
    bounds: ScreenBounds,
    force: bool,
) -> Result<bool, String> {
    let mut current = state
        .overlay_bounds
        .lock()
        .map_err(|_| "无法锁定覆盖层尺寸".to_string())?;
    if !force && *current == Some(bounds) {
        return Ok(false);
    }
    let overlay = app
        .get_webview_window("overlay")
        .ok_or_else(|| "找不到特效覆盖层".to_string())?;
    set_overlay_bounds(&overlay, bounds)?;
    *current = Some(bounds);
    drop(current);
    let _ = app.emit("overlay-bounds", bounds);
    Ok(true)
}

#[cfg(windows)]
fn set_overlay_bounds(
    overlay: &tauri::WebviewWindow,
    bounds: ScreenBounds,
) -> Result<(), String> {
    overlay
        .set_position(tauri::PhysicalPosition::new(bounds.x, bounds.y))
        .map_err(|error| format!("无法设置覆盖层位置：{error}"))?;
    overlay
        .set_size(tauri::PhysicalSize::new(bounds.width, bounds.height))
        .map_err(|error| format!("无法设置覆盖层尺寸：{error}"))
}

#[cfg(not(windows))]
fn set_overlay_bounds(
    overlay: &tauri::WebviewWindow,
    bounds: ScreenBounds,
) -> Result<(), String> {
    overlay
        .set_position(tauri::LogicalPosition::new(bounds.x, bounds.y))
        .map_err(|error| format!("无法设置覆盖层位置：{error}"))?;
    overlay
        .set_size(tauri::LogicalSize::new(bounds.width, bounds.height))
        .map_err(|error| format!("无法设置覆盖层尺寸：{error}"))
}

#[cfg(windows)]
fn virtual_screen_bounds(_app: &AppHandle) -> ScreenBounds {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };
    unsafe {
        ScreenBounds {
            x: GetSystemMetrics(SM_XVIRTUALSCREEN),
            y: GetSystemMetrics(SM_YVIRTUALSCREEN),
            width: GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1) as u32,
            height: GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1) as u32,
        }
    }
}

#[cfg(not(windows))]
fn virtual_screen_bounds(app: &AppHandle) -> ScreenBounds {
    let mut left = i32::MAX;
    let mut top = i32::MAX;
    let mut right = i32::MIN;
    let mut bottom = i32::MIN;
    if let Ok(monitors) = app.available_monitors() {
        for monitor in monitors {
            let scale = monitor.scale_factor();
            let position = monitor.position();
            let size = monitor.size();
            let x = (position.x as f64 / scale).round() as i32;
            let y = (position.y as f64 / scale).round() as i32;
            let width = (size.width as f64 / scale).round().max(1.0) as i32;
            let height = (size.height as f64 / scale).round().max(1.0) as i32;
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + width);
            bottom = bottom.max(y + height);
        }
    }
    if left == i32::MAX {
        return ScreenBounds {
            x: 0,
            y: 0,
            width: 1280,
            height: 720,
        };
    }
    ScreenBounds {
        x: left,
        y: top,
        width: (right - left).max(1) as u32,
        height: (bottom - top).max(1) as u32,
    }
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(debug_assertions)]
fn recover_window(app: &AppHandle, window: &tauri::WebviewWindow, overlay: bool) {
    // 首次导航失败时窗口可能仍是 about:blank，单纯 reload 不会回到应用页面。
    if let Some(mut target) = app.config().build.dev_url.clone() {
        if overlay {
            target.set_path("overlay.html");
        }
        let _ = window.navigate(target);
        return;
    }
    let _ = window.reload();
}

#[cfg(not(debug_assertions))]
fn recover_window(_app: &AppHandle, window: &tauri::WebviewWindow, _overlay: bool) {
    let _ = window.reload();
}

fn schedule_startup_recovery(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        // 离线首次导航偶发失败时，用有限次重载代替用户手动重新打开。
        // 页面一旦报告就绪便不再重载，避免干扰正常启动和后续使用。
        for (attempt, delay) in [1500, 3000, 6000].into_iter().enumerate() {
            std::thread::sleep(Duration::from_millis(delay));
            let handle = handle.clone();
            let callback_handle = handle.clone();
            let final_attempt = attempt == 2;
            let _ = handle.run_on_main_thread(move || {
                let state = callback_handle.state::<StartupState>();
                if !state.main_ready.load(Ordering::Acquire) {
                    if let Some(window) = callback_handle.get_webview_window("main") {
                        recover_window(&callback_handle, &window, false);
                    }
                    if final_attempt {
                        // 持续失败时至少保留普通尺寸的设置窗口，便于查看错误。
                        show_main(&callback_handle);
                    }
                }
                if !state.overlay_ready.load(Ordering::Acquire) {
                    if let Some(window) = callback_handle.get_webview_window("overlay") {
                        // 未就绪的覆盖层始终保持隐藏，错误页不会铺满屏幕。
                        recover_window(&callback_handle, &window, true);
                    }
                }
            });
        }
    });
}

fn watch_display_changes(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let callback_handle = handle.clone();
        if handle
            .run_on_main_thread(move || {
                let state = callback_handle.state::<StartupState>();
                if !state.overlay_ready.load(Ordering::Acquire) {
                    return;
                }
                // 热插拔、显示器开关和主屏切换都会改变虚拟桌面边界。
                // 仅在边界确实变化时调整覆盖层，避免无效重绘和窗口闪烁。
                let bounds = virtual_screen_bounds(&callback_handle);
                let _ = apply_overlay_bounds(&callback_handle, &state, bounds, false);
            })
            .is_err()
        {
            break;
        }
    });
}

fn quit(app: &AppHandle) {
    if let Some(overlay) = app.get_webview_window("overlay") {
        let _ = overlay.destroy();
    }
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let store = ConfigStore::new().unwrap_or_else(|error| panic!("{error}"));
    let config = store.load();
    input::update_config(&config);
    if config.cursor.enabled {
        if let Err(error) = cursor::apply(&config) {
            eprintln!("应用自定义鼠标指针失败：{error}");
        }
    }
    // 旧调试版可能已写入启动项；仅当路径仍指向当前调试程序时清理。
    if let Err(error) = autostart::remove_debug_autostart() {
        eprintln!("清理调试版开机启动项失败：{error}");
    }
    let silent = std::env::args().any(|argument| argument == "--silent");

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _working_directory| {
            show_main(app);
        }))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(SharedConfig {
            value: RwLock::new(config),
            store: Mutex::new(store),
        })
        .manage(StartupState::new(silent))
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            get_config_location,
            set_config_directory,
            reset_config_directory,
            get_cursor_library,
            get_cursor_set,
            get_cursor_previews,
            import_cursor_archive,
            get_sound_library,
            import_sound,
            read_sound,
            play_sound,
            stop_sounds,
            show_settings,
            main_window_ready,
            get_platform,
            input_permission_granted,
            open_input_settings,
            sync_overlay_bounds
        ])
        .setup(|app| {
            let show = MenuItemBuilder::with_id("show", "打开设置").build(app)?;
            let exit = MenuItemBuilder::with_id("exit", "退出鼠标流光").build(app)?;
            let menu = MenuBuilder::new(app).items(&[&show, &exit]).build()?;
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("鼠标流光 · 右键打开菜单")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_main(app),
                    "exit" => quit(app),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            let handle = app.handle().clone();
            input::start(handle);
            schedule_startup_recovery(app.handle());
            watch_display_changes(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("鼠标流光启动失败");
}
