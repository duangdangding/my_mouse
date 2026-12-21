// 配置统一使用 KeyboardEvent.code 风格的物理键位标识，避免键盘布局改变按键含义。
pub const SUPPORTED_CODES: [&str; 105] = [
    "KeyA", "KeyB", "KeyC", "KeyD", "KeyE", "KeyF", "KeyG", "KeyH", "KeyI", "KeyJ",
    "KeyK", "KeyL", "KeyM", "KeyN", "KeyO", "KeyP", "KeyQ", "KeyR", "KeyS", "KeyT",
    "KeyU", "KeyV", "KeyW", "KeyX", "KeyY", "KeyZ",
    "Digit0", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9",
    "Backquote", "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote",
    "Comma", "Period", "Slash", "IntlBackslash",
    "Escape", "Tab", "CapsLock", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight",
    "AltLeft", "AltRight", "MetaLeft", "MetaRight", "Space", "Enter", "Backspace", "ContextMenu",
    "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
    "PrintScreen", "ScrollLock", "Pause", "Insert", "Delete", "Home", "End", "PageUp", "PageDown",
    "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
    "NumLock", "NumpadDivide", "NumpadMultiply", "NumpadSubtract", "NumpadAdd", "NumpadEnter",
    "NumpadDecimal", "Numpad0", "Numpad1", "Numpad2", "Numpad3", "Numpad4", "Numpad5", "Numpad6",
    "Numpad7", "Numpad8", "Numpad9",
];

pub fn is_supported_code(code: &str) -> bool {
    SUPPORTED_CODES.contains(&code)
}

#[cfg(any(windows, test))]
pub fn from_windows(scan_code: u32, extended: bool, virtual_key: u32) -> Option<&'static str> {
    if virtual_key == 0x13 {
        return Some("Pause");
    }
    let code = match (scan_code, extended) {
        (0x01, _) => "Escape",
        (0x02, _) => "Digit1", (0x03, _) => "Digit2", (0x04, _) => "Digit3",
        (0x05, _) => "Digit4", (0x06, _) => "Digit5", (0x07, _) => "Digit6",
        (0x08, _) => "Digit7", (0x09, _) => "Digit8", (0x0A, _) => "Digit9",
        (0x0B, _) => "Digit0", (0x0C, _) => "Minus", (0x0D, _) => "Equal",
        (0x0E, _) => "Backspace", (0x0F, _) => "Tab",
        (0x10, _) => "KeyQ", (0x11, _) => "KeyW", (0x12, _) => "KeyE",
        (0x13, _) => "KeyR", (0x14, _) => "KeyT", (0x15, _) => "KeyY",
        (0x16, _) => "KeyU", (0x17, _) => "KeyI", (0x18, _) => "KeyO",
        (0x19, _) => "KeyP", (0x1A, _) => "BracketLeft", (0x1B, _) => "BracketRight",
        (0x1C, false) => "Enter", (0x1C, true) => "NumpadEnter",
        (0x1D, false) => "ControlLeft", (0x1D, true) => "ControlRight",
        (0x1E, _) => "KeyA", (0x1F, _) => "KeyS", (0x20, _) => "KeyD",
        (0x21, _) => "KeyF", (0x22, _) => "KeyG", (0x23, _) => "KeyH",
        (0x24, _) => "KeyJ", (0x25, _) => "KeyK", (0x26, _) => "KeyL",
        (0x27, _) => "Semicolon", (0x28, _) => "Quote", (0x29, _) => "Backquote",
        (0x2A, _) => "ShiftLeft", (0x2B, _) => "Backslash",
        (0x2C, _) => "KeyZ", (0x2D, _) => "KeyX", (0x2E, _) => "KeyC",
        (0x2F, _) => "KeyV", (0x30, _) => "KeyB", (0x31, _) => "KeyN",
        (0x32, _) => "KeyM", (0x33, _) => "Comma", (0x34, _) => "Period",
        (0x35, false) => "Slash", (0x35, true) => "NumpadDivide",
        (0x36, _) => "ShiftRight", (0x37, false) => "NumpadMultiply", (0x37, true) => "PrintScreen",
        (0x38, false) => "AltLeft", (0x38, true) => "AltRight", (0x39, _) => "Space",
        (0x3A, _) => "CapsLock",
        (0x3B, _) => "F1", (0x3C, _) => "F2", (0x3D, _) => "F3", (0x3E, _) => "F4",
        (0x3F, _) => "F5", (0x40, _) => "F6", (0x41, _) => "F7", (0x42, _) => "F8",
        (0x43, _) => "F9", (0x44, _) => "F10", (0x45, _) => "NumLock", (0x46, _) => "ScrollLock",
        (0x47, false) => "Numpad7", (0x47, true) => "Home",
        (0x48, false) => "Numpad8", (0x48, true) => "ArrowUp",
        (0x49, false) => "Numpad9", (0x49, true) => "PageUp",
        (0x4A, false) => "NumpadSubtract",
        (0x4B, false) => "Numpad4", (0x4B, true) => "ArrowLeft",
        (0x4C, false) => "Numpad5",
        (0x4D, false) => "Numpad6", (0x4D, true) => "ArrowRight",
        (0x4E, false) => "NumpadAdd",
        (0x4F, false) => "Numpad1", (0x4F, true) => "End",
        (0x50, false) => "Numpad2", (0x50, true) => "ArrowDown",
        (0x51, false) => "Numpad3", (0x51, true) => "PageDown",
        (0x52, false) => "Numpad0", (0x52, true) => "Insert",
        (0x53, false) => "NumpadDecimal", (0x53, true) => "Delete",
        (0x56, _) => "IntlBackslash", (0x57, _) => "F11", (0x58, _) => "F12",
        (0x5B, true) => "MetaLeft", (0x5C, true) => "MetaRight", (0x5D, true) => "ContextMenu",
        _ => match virtual_key {
            0x13 => "Pause",
            0x2C => "PrintScreen",
            _ => return None,
        },
    };
    Some(code)
}

#[cfg(any(target_os = "macos", test))]
pub fn from_macos(key_code: u32) -> Option<&'static str> {
    let code = match key_code {
        0 => "KeyA", 1 => "KeyS", 2 => "KeyD", 3 => "KeyF", 4 => "KeyH", 5 => "KeyG",
        6 => "KeyZ", 7 => "KeyX", 8 => "KeyC", 9 => "KeyV", 10 => "IntlBackslash",
        11 => "KeyB", 12 => "KeyQ",
        13 => "KeyW", 14 => "KeyE", 15 => "KeyR", 16 => "KeyY", 17 => "KeyT",
        18 => "Digit1", 19 => "Digit2", 20 => "Digit3", 21 => "Digit4", 22 => "Digit6",
        23 => "Digit5", 24 => "Equal", 25 => "Digit9", 26 => "Digit7", 27 => "Minus",
        28 => "Digit8", 29 => "Digit0", 30 => "BracketRight", 31 => "KeyO", 32 => "KeyU",
        33 => "BracketLeft", 34 => "KeyI", 35 => "KeyP", 36 => "Enter", 37 => "KeyL",
        38 => "KeyJ", 39 => "Quote", 40 => "KeyK", 41 => "Semicolon", 42 => "Backslash",
        43 => "Comma", 44 => "Slash", 45 => "KeyN", 46 => "KeyM", 47 => "Period",
        48 => "Tab", 49 => "Space", 50 => "Backquote", 51 => "Backspace", 53 => "Escape",
        54 => "MetaRight", 55 => "MetaLeft", 56 => "ShiftLeft", 57 => "CapsLock",
        58 => "AltLeft", 59 => "ControlLeft", 60 => "ShiftRight", 61 => "AltRight",
        62 => "ControlRight", 65 => "NumpadDecimal", 67 => "NumpadMultiply", 69 => "NumpadAdd",
        75 => "NumpadDivide", 76 => "NumpadEnter", 78 => "NumpadSubtract",
        82 => "Numpad0", 83 => "Numpad1", 84 => "Numpad2", 85 => "Numpad3", 86 => "Numpad4",
        87 => "Numpad5", 88 => "Numpad6", 89 => "Numpad7", 91 => "Numpad8", 92 => "Numpad9",
        96 => "F5", 97 => "F6", 98 => "F7", 99 => "F3", 100 => "F8", 101 => "F9",
        103 => "F11", 109 => "F10", 111 => "F12", 114 => "Insert", 115 => "Home",
        116 => "PageUp", 117 => "Delete", 118 => "F4", 119 => "End", 120 => "F2",
        121 => "PageDown", 122 => "F1", 123 => "ArrowLeft", 124 => "ArrowRight",
        125 => "ArrowDown", 126 => "ArrowUp", 71 => "NumLock",
        _ => return None,
    };
    Some(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_mapping_distinguishes_extended_keys() {
        assert_eq!(from_windows(0x1C, false, 0x0D), Some("Enter"));
        assert_eq!(from_windows(0x1C, true, 0x0D), Some("NumpadEnter"));
        assert_eq!(from_windows(0x1D, true, 0x11), Some("ControlRight"));
        assert_eq!(from_windows(0x48, true, 0x26), Some("ArrowUp"));
        assert_eq!(from_windows(0x48, false, 0x68), Some("Numpad8"));
        assert_eq!(from_windows(0x45, false, 0x13), Some("Pause"));
    }

    #[test]
    fn supported_codes_cover_all_platform_mappings() {
        for (scan_code, extended) in [(0x1E, false), (0x35, true), (0x5B, true), (0x52, true)] {
            let code = from_windows(scan_code, extended, 0).unwrap();
            assert!(is_supported_code(code));
        }
        for key_code in [0, 36, 62, 76, 122, 126] {
            assert!(is_supported_code(from_macos(key_code).unwrap()));
        }
        assert!(!is_supported_code("Unidentified"));
    }
}
