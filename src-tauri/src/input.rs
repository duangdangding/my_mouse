use crate::config::AppConfig;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::AppHandle;

static MOVE_ENABLED: AtomicBool = AtomicBool::new(true);
static CLICK_ENABLED: AtomicBool = AtomicBool::new(true);
static KEYBOARD_ENABLED: AtomicBool = AtomicBool::new(false);

pub fn update_config(config: &AppConfig) {
    MOVE_ENABLED.store(config.master_enabled && config.trail_enabled, Ordering::Release);
    CLICK_ENABLED.store(
        config.master_enabled && (config.click_enabled || config.sound.enabled),
        Ordering::Release,
    );
    KEYBOARD_ENABLED.store(
        config.master_enabled && config.sound.keyboard.enabled,
        Ordering::Release,
    );
}

#[cfg(any(windows, target_os = "macos"))]
mod common {
    use super::*;
    use serde::Serialize;
    use std::{
        sync::{
            atomic::{AtomicI32, AtomicU64},
            Condvar, Mutex,
        },
        thread,
        time::{Duration, Instant},
    };
    use tauri::Emitter;

    #[derive(Clone, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct ClickEvent {
        x: i32,
        y: i32,
        button: &'static str,
    }

    #[derive(Clone, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct KeyboardEvent {
        code: &'static str,
    }

    #[derive(Clone, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct InputFrame {
        x: i32,
        y: i32,
        clicks: Vec<ClickEvent>,
    }

    static X: AtomicI32 = AtomicI32::new(0);
    static Y: AtomicI32 = AtomicI32::new(0);
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    static CLICKS: Mutex<Vec<ClickEvent>> = Mutex::new(Vec::new());
    static KEYS: Mutex<Vec<KeyboardEvent>> = Mutex::new(Vec::new());
    static SIGNAL_LOCK: Mutex<()> = Mutex::new(());
    static SIGNAL: Condvar = Condvar::new();

    pub fn record_move(x: i32, y: i32) {
        if !MOVE_ENABLED.load(Ordering::Acquire) {
            return;
        }
        X.store(x, Ordering::Relaxed);
        Y.store(y, Ordering::Relaxed);
        SEQUENCE.fetch_add(1, Ordering::Release);
        SIGNAL.notify_one();
    }

    pub fn record_click(x: i32, y: i32, button: &'static str) {
        if !CLICK_ENABLED.load(Ordering::Acquire) {
            return;
        }
        let mut clicks = CLICKS.lock().unwrap_or_else(|error| error.into_inner());
        if clicks.len() < 32 {
            clicks.push(ClickEvent { x, y, button });
        }
        drop(clicks);
        SIGNAL.notify_one();
    }

    pub fn record_key(code: &'static str) {
        if !KEYBOARD_ENABLED.load(Ordering::Acquire) {
            return;
        }
        let mut keys = KEYS.lock().unwrap_or_else(|error| error.into_inner());
        if keys.len() < 64 {
            keys.push(KeyboardEvent { code });
        }
        drop(keys);
        SIGNAL.notify_one();
    }

    pub fn spawn_emitter(app: AppHandle) {
        thread::spawn(move || emit_loop(app));
    }

    fn emit_loop(app: AppHandle) {
        const FRAME_INTERVAL: Duration = Duration::from_millis(8);
        let mut last_sequence = SEQUENCE.load(Ordering::Acquire);
        let mut last_emit = Instant::now() - FRAME_INTERVAL;
        loop {
            let mut guard = SIGNAL_LOCK.lock().unwrap_or_else(|error| error.into_inner());
            if SEQUENCE.load(Ordering::Acquire) == last_sequence
                && CLICKS.lock().unwrap_or_else(|error| error.into_inner()).is_empty()
                && KEYS.lock().unwrap_or_else(|error| error.into_inner()).is_empty()
            {
                guard = SIGNAL.wait(guard).unwrap_or_else(|error| error.into_inner());
            }
            let remaining = FRAME_INTERVAL.saturating_sub(last_emit.elapsed());
            if !remaining.is_zero() {
                let (next_guard, _) = SIGNAL
                    .wait_timeout(guard, remaining)
                    .unwrap_or_else(|error| error.into_inner());
                guard = next_guard;
            }
            drop(guard);

            let sequence = SEQUENCE.load(Ordering::Acquire);
            let mut clicks = CLICKS.lock().unwrap_or_else(|error| error.into_inner());
            let pending_clicks = std::mem::take(&mut *clicks);
            drop(clicks);
            let mut keys = KEYS.lock().unwrap_or_else(|error| error.into_inner());
            let pending_keys = std::mem::take(&mut *keys);
            drop(keys);
            let moved = sequence != last_sequence;
            last_sequence = sequence;
            if moved || !pending_clicks.is_empty() || !pending_keys.is_empty() {
                last_emit = Instant::now();
            }
            if moved || !pending_clicks.is_empty() {
                let frame = InputFrame {
                    x: X.load(Ordering::Relaxed),
                    y: Y.load(Ordering::Relaxed),
                    clicks: pending_clicks,
                };
                let _ = app.emit_to("overlay", "mouse-input", frame);
            }
            if !pending_keys.is_empty() {
                let _ = app.emit_to("overlay", "keyboard-input", pending_keys);
            }
        }
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::thread;
    use windows::Win32::{
        Foundation::{HMODULE, LPARAM, LRESULT, WPARAM},
        UI::WindowsAndMessaging::{
            CallNextHookEx, GetMessageW, SetWindowsHookExW, KBDLLHOOKSTRUCT, LLKHF_EXTENDED,
            LLKHF_INJECTED, LLKHF_UP, MSLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WH_MOUSE_LL,
            WM_KEYDOWN, WM_LBUTTONDOWN, WM_MBUTTONDOWN, WM_MOUSEMOVE, WM_RBUTTONDOWN,
            WM_SYSKEYDOWN,
        },
    };

    pub fn start(app: AppHandle) {
        super::common::spawn_emitter(app);
        thread::spawn(|| unsafe {
            let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), HMODULE::default(), 0)
                .expect("无法安装全局鼠标钩子");
            let keyboard = SetWindowsHookExW(
                WH_KEYBOARD_LL,
                Some(keyboard_hook),
                HMODULE::default(),
                0,
            )
            .map_err(|error| eprintln!("无法安装全局键盘钩子：{error}"))
            .ok();
            let mut message = MSG::default();
            while GetMessageW(&mut message, None, 0, 0).into() {}
            let _ = windows::Win32::UI::WindowsAndMessaging::UnhookWindowsHookEx(hook);
            if let Some(keyboard) = keyboard {
                let _ = windows::Win32::UI::WindowsAndMessaging::UnhookWindowsHookEx(keyboard);
            }
        });
    }

    pub fn permission_granted() -> bool {
        true
    }

    unsafe extern "system" fn keyboard_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 && lparam.0 != 0 && matches!(wparam.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN) {
            let data = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
            if !data.flags.contains(LLKHF_UP) && !data.flags.contains(LLKHF_INJECTED) {
                let extended = data.flags.contains(LLKHF_EXTENDED);
                if let Some(key_code) = crate::keyboard::from_windows(
                    data.scanCode,
                    extended,
                    data.vkCode,
                ) {
                    super::common::record_key(key_code);
                }
            }
        }
        CallNextHookEx(None, code, wparam, lparam)
    }

    unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 && lparam.0 != 0 {
            let data = &*(lparam.0 as *const MSLLHOOKSTRUCT);
            let message = wparam.0 as u32;
            if message == WM_MOUSEMOVE {
                super::common::record_move(data.pt.x, data.pt.y);
            } else {
                let button = match message {
                    WM_LBUTTONDOWN => Some("left"),
                    WM_RBUTTONDOWN => Some("right"),
                    WM_MBUTTONDOWN => Some("middle"),
                    _ => None,
                };
                if let Some(button) = button {
                    super::common::record_click(data.pt.x, data.pt.y, button);
                }
            }
        }
        CallNextHookEx(None, code, wparam, lparam)
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use core_foundation::runloop::CFRunLoop;
    use core_graphics::event::{
        CGEventTap, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventType,
        CallbackResult, EventField,
    };
    use std::{sync::atomic::AtomicU64, thread};
    use tauri::Emitter;

    static MODIFIER_STATE: AtomicU64 = AtomicU64::new(0);

    fn modifier_flag(key_code: u32) -> Option<u64> {
        // 左右修饰键使用设备独立位，避免同时按下时左右键状态互相覆盖。
        match key_code {
            59 => Some(0x0000_0001), // 左 Control
            56 => Some(0x0000_0002), // 左 Shift
            60 => Some(0x0000_0004), // 右 Shift
            55 => Some(0x0000_0008), // 左 Command
            54 => Some(0x0000_0010), // 右 Command
            58 => Some(0x0000_0020), // 左 Option
            61 => Some(0x0000_0040), // 右 Option
            62 => Some(0x0000_2000), // 右 Control
            57 => Some(0x0001_0000), // Caps Lock
            _ => None,
        }
    }

    fn record_flags_changed(key_code: u32, flags: u64) {
        let Some(flag) = modifier_flag(key_code) else {
            return;
        };
        let state = 1_u64 << key_code;
        let pressed = flags & flag != 0;
        let previous = MODIFIER_STATE.load(Ordering::Relaxed) & state != 0;
        if pressed == previous {
            return;
        }
        if pressed {
            MODIFIER_STATE.fetch_or(state, Ordering::Relaxed);
            if let Some(code) = crate::keyboard::from_macos(key_code) {
                super::common::record_key(code);
            }
        } else {
            MODIFIER_STATE.fetch_and(!state, Ordering::Relaxed);
        }
    }

    pub fn start(app: AppHandle) {
        super::common::spawn_emitter(app.clone());
        thread::spawn(move || {
            let result = CGEventTap::with_enabled(
                CGEventTapLocation::HID,
                CGEventTapPlacement::HeadInsertEventTap,
                CGEventTapOptions::ListenOnly,
                vec![
                    CGEventType::MouseMoved,
                    CGEventType::LeftMouseDragged,
                    CGEventType::RightMouseDragged,
                    CGEventType::OtherMouseDragged,
                    CGEventType::LeftMouseDown,
                    CGEventType::RightMouseDown,
                    CGEventType::OtherMouseDown,
                    CGEventType::KeyDown,
                    CGEventType::FlagsChanged,
                ],
                |_proxy, event_type, event| {
                    match event_type {
                        CGEventType::MouseMoved
                        | CGEventType::LeftMouseDragged
                        | CGEventType::RightMouseDragged
                        | CGEventType::OtherMouseDragged => {
                            let location = event.location();
                            super::common::record_move(
                                location.x.round() as i32,
                                location.y.round() as i32,
                            );
                        }
                        CGEventType::LeftMouseDown
                        | CGEventType::RightMouseDown
                        | CGEventType::OtherMouseDown => {
                            let location = event.location();
                            let button = match event_type {
                                CGEventType::LeftMouseDown => "left",
                                CGEventType::RightMouseDown => "right",
                                _ => "middle",
                            };
                            super::common::record_click(
                                location.x.round() as i32,
                                location.y.round() as i32,
                                button,
                            );
                        }
                        CGEventType::KeyDown => {
                            let key_code = event.get_integer_value_field(
                                EventField::KEYBOARD_EVENT_KEYCODE,
                            );
                            if (0..=255).contains(&key_code) {
                                if let Some(code) = crate::keyboard::from_macos(key_code as u32) {
                                    super::common::record_key(code);
                                }
                            }
                        }
                        CGEventType::FlagsChanged => {
                            let key_code = event.get_integer_value_field(
                                EventField::KEYBOARD_EVENT_KEYCODE,
                            );
                            if (0..=63).contains(&key_code) {
                                record_flags_changed(key_code as u32, event.get_flags().bits());
                            }
                        }
                        _ => {}
                    }
                    CallbackResult::Keep
                },
                CFRunLoop::run_current,
            );
            if result.is_err() {
                let _ = app.emit("input-permission-required", ());
            }
        });
    }

    pub fn permission_granted() -> bool {
        CGEventTap::new(
            CGEventTapLocation::HID,
            CGEventTapPlacement::HeadInsertEventTap,
            CGEventTapOptions::ListenOnly,
            vec![CGEventType::MouseMoved],
            |_proxy, _event_type, _event| CallbackResult::Keep,
        )
        .is_ok()
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    use super::*;

    pub fn start(_app: AppHandle) {}

    pub fn permission_granted() -> bool {
        true
    }
}

pub use platform::{permission_granted, start};
