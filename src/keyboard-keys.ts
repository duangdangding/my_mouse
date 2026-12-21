export interface KeyboardKeyDefinition {
  code: string;
  label: string;
  search: string;
}

export interface KeyboardKeyGroup {
  id: string;
  label: string;
  keys: KeyboardKeyDefinition[];
}

function keys(labels: ReadonlyArray<readonly [string, string, string?]>): KeyboardKeyDefinition[] {
  return labels.map(([code, label, search]) => ({ code, label, search: search ?? `${code} ${label}` }));
}

export const KEYBOARD_KEY_GROUPS: KeyboardKeyGroup[] = [
  {
    id: "letters",
    label: "字母键",
    keys: keys("ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => [`Key${letter}`, letter, `Key${letter} ${letter}`] as const)),
  },
  {
    id: "digits",
    label: "数字与符号",
    keys: keys([
      ["Digit1", "1"], ["Digit2", "2"], ["Digit3", "3"], ["Digit4", "4"], ["Digit5", "5"],
      ["Digit6", "6"], ["Digit7", "7"], ["Digit8", "8"], ["Digit9", "9"], ["Digit0", "0"],
      ["Backquote", "` ~", "反引号 波浪号"], ["Minus", "- _", "减号 下划线"], ["Equal", "= +", "等号 加号"],
      ["BracketLeft", "[ {", "左中括号"], ["BracketRight", "] }", "右中括号"], ["Backslash", "\\ |", "反斜杠"],
      ["Semicolon", "; :", "分号 冒号"], ["Quote", "' \"", "引号"], ["Comma", ", <", "逗号"],
      ["Period", ". >", "句号 点"], ["Slash", "/ ?", "斜杠 问号"], ["IntlBackslash", "额外 \\", "国际键 反斜杠"],
    ]),
  },
  {
    id: "controls",
    label: "控制键",
    keys: keys([
      ["Escape", "Esc", "退出"], ["Tab", "Tab", "制表"], ["CapsLock", "Caps Lock", "大写锁定"],
      ["ShiftLeft", "左 Shift", "左换挡"], ["ShiftRight", "右 Shift", "右换挡"],
      ["ControlLeft", "左 Ctrl", "左控制"], ["ControlRight", "右 Ctrl", "右控制"],
      ["AltLeft", "左 Alt", "左选项"], ["AltRight", "右 Alt", "右选项"],
      ["MetaLeft", "左 Win / ⌘", "左系统 左命令"], ["MetaRight", "右 Win / ⌘", "右系统 右命令"],
      ["Space", "Space", "空格"], ["Enter", "Enter", "回车"], ["Backspace", "Backspace", "退格"],
      ["ContextMenu", "菜单键", "上下文菜单"],
    ]),
  },
  {
    id: "functions",
    label: "功能键",
    keys: keys(Array.from({ length: 12 }, (_, index) => [`F${index + 1}`, `F${index + 1}`] as const)),
  },
  {
    id: "navigation",
    label: "编辑与方向",
    keys: keys([
      ["PrintScreen", "Print Screen", "截屏"], ["ScrollLock", "Scroll Lock", "滚动锁定"], ["Pause", "Pause", "暂停"],
      ["Insert", "Insert", "插入"], ["Delete", "Delete", "删除"], ["Home", "Home", "首页"], ["End", "End", "末尾"],
      ["PageUp", "Page Up", "上一页"], ["PageDown", "Page Down", "下一页"],
      ["ArrowUp", "↑", "上方向"], ["ArrowDown", "↓", "下方向"], ["ArrowLeft", "←", "左方向"], ["ArrowRight", "→", "右方向"],
    ]),
  },
  {
    id: "numpad",
    label: "小键盘",
    keys: keys([
      ["NumLock", "Num Lock", "数字锁定"], ["NumpadDivide", "Num /", "小键盘除"],
      ["NumpadMultiply", "Num *", "小键盘乘"], ["NumpadSubtract", "Num -", "小键盘减"],
      ["NumpadAdd", "Num +", "小键盘加"], ["NumpadEnter", "Num Enter", "小键盘回车"],
      ["NumpadDecimal", "Num .", "小键盘小数点"],
      ["Numpad1", "Num 1"], ["Numpad2", "Num 2"], ["Numpad3", "Num 3"], ["Numpad4", "Num 4"],
      ["Numpad5", "Num 5"], ["Numpad6", "Num 6"], ["Numpad7", "Num 7"], ["Numpad8", "Num 8"],
      ["Numpad9", "Num 9"], ["Numpad0", "Num 0"],
    ]),
  },
];

export const KEYBOARD_KEYS = KEYBOARD_KEY_GROUPS.flatMap((group) => group.keys);

export function keyboardKeyLabel(code: string): string {
  return KEYBOARD_KEYS.find((key) => key.code === code)?.label ?? code;
}
