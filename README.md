# 鼠标流光（Mouse Glow）

基于 **Tauri 2 + 原生 TypeScript + Rust** 的 Windows／macOS 鼠标拖尾与点击特效工具。设置窗口和透明特效覆盖层相互独立，覆盖层鼠标穿透、不抢占焦点，并支持多显示器虚拟桌面。

## 功能

- 6 组拖尾预设：圆形光点、旋转飘落的花瓣、沿移动方向展开的流动缎带、四芒星火、带节点的量子电路光轨和漂浮秘法符文；形状、宽度、存续时间、辉光强度、粒子间距、颜色、扩散及旋转速度均可调整。
- 6 组点击预设：扩散圆环、五角星芒、漂浮萤火、棱镜碎片、六边形矩阵脉冲和带六芒星及符文刻度的旋转魔法阵；形状、扩散范围、持续时间、辉光强度、元素数量、颜色，以及左／右／中键独立开关均可调整。
- 点击音效与视觉特效独立开关，左键单击、左键双击、右击和中键可分别选择 WAV／MP3／M4A／AAC 文件、调整音量和裁剪起止点，每段最长播放 5 秒；音效文件可复制到自定义本地目录。
- 键盘音效支持全体按键统一设置、标准键位多选批量设置和单键独立覆盖；左右修饰键、方向键及小键盘可分别配置。最多保存 24 套命名方案，每套独立保存统一音效与按键覆盖；键盘片段最长播放 3 秒，可调整裁剪起止点、片段音量和总音量。
- 拖尾与点击均可使用爱心、雪花、菱形、最多 4 个字符／Emoji，或导入本地 SVG／PNG／WebP 作为粒子图案；图片可保留原色或随预设渐变色染色。
- 点击自定义图片可开启“单个图案显示”，在点击位置完整显示一张魔法阵等图案，并调整图案大小、持续时间、辉光、旋转速度和淡出曲线；旋转速度默认为 0.8 rad/s，设为 0 时静止，负值反向旋转，关闭单图后恢复多粒子散开效果。
- 支持大小随机、重力、漂浮幅度和淡出曲线；拖尾可选择是否跟随鼠标移动方向。图片最大 512 KB、宽高最大 1024 像素，导入后保存在本机，离线可用。
- 鼠标指针支持自定义资源根目录、ZIP／RAR 套装导入和 `.cur`／`.ani` 文件；套装列表每页显示 50 套，可按中文、全拼或拼音首字母搜索全部套装并自动回到第一页；可按套装一键应用全部 15 类 Windows 指针，逐项停用后恢复系统默认，也可按指针类型标签跨套装自由选择图标，自定义图标每页显示 60 个并按类型统一排列。
- 逐项自定义支持保存多套命名方案，方案记录全部指针选择、停用项和资源目录；可一键切换、覆盖更新、重命名或删除方案，修改当前选择不会自动覆盖原方案。
- 套装列表仅显示文字信息，点击套装后才生成右侧明细预览，点击“应用这套指针”后才修改系统指针；逐项自定义仅生成当前页最多 60 个预览，避免大量套装同时解码造成卡顿；`.ani` 显示首帧预览。可选 `cursor.json` 声明套装名称和文件角色映射。Windows 在首次启用前备份当前系统方案，关闭自定义指针后恢复；macOS 当前仅支持套装管理与预览，不修改系统指针。
- 30／45／60／90／120 FPS 限帧，预设复制、删除（每类至少保留一个）、重置和自动保存。
- 全部配置默认保存在程序目录的 `config.json`，可在通用设置中更改或恢复目录；程序目录无写入权限时回退到系统用户目录。切换目录会复制全部配置并保留旧文件，路径记录和完整备份确保软件更新后自动沿用并恢复配置。
- 托盘驻留、关闭设置窗口不退出、单实例、开机启动和静默启动。
- 接入 Tauri 签名更新，关于页可检查、下载、安装并重启。
- Windows x64、macOS Apple Silicon 和 macOS Intel 使用同一份更新清单，各自下载对应架构的更新产物。

## 低开销策略

- Windows 低级鼠标／键盘钩子和 macOS 只读 `CGEventTap` 只记录最新坐标、点击或物理键位标识；独立线程最多按 120 Hz 合并发送，避免高回报率鼠标逐事件渲染。键盘事件不记录输入字符，不拦截或修改输入。
- 拖尾按移动距离补点；粒子使用固定容量 TypedArray 对象池，容量分别为 1400／900。
- 辉光、字符和导入图片使用预生成贴图，不在逐帧绘制中创建渐变、解析 SVG、绘制文字、解码图片或使用实时阴影。
- SVG 导入时移除脚本、事件属性、外部资源及主动内容；图片仅在导入时读取和校验，运行过程不请求网络。
- 只有存在存活粒子时才运行 `requestAnimationFrame`，空闲时停止绘制。
- 音效文件按需读取并缓存解码结果；试听和全局输入统一使用原生音频输出，不受后台覆盖层自动播放限制；仅在实际播放时创建短音源，限制最多 24 个并发音源，所有音频、鼠标和键盘数据均只在本机处理。
- 参数在后端再次限制范围，避免异常配置导致过度分配或超高帧率。

## macOS 使用

分别提供 Apple Silicon（`aarch64`）和 Intel（`x64`）DMG。首次使用时，在“系统设置 → 隐私与安全性 → 输入监控”中允许鼠标流光监听鼠标和键盘事件，然后重新打开应用；也可在通用设置中检查权限并打开设置页。事件监听为只读，不会拦截或修改输入，键盘音效只传递物理键位标识，不记录输入字符。

当前 macOS 版本未购买 Apple Developer 签名，也未经过 Apple 公证。首次打开如被 Gatekeeper 拦截，可在 Finder 中右键应用选择“打开”并按系统提示确认；如仍被拦截，在“系统设置 → 隐私与安全性”中允许打开。更新包仍使用项目独立的 Tauri 更新签名。

开机启动通过 `~/Library/LaunchAgents/com.mouseglow.desktop.plist` 配置，启用后下一次登录生效，静默启动会向程序传入 `--silent`。macOS 没有公开且安全的全局系统指针替换接口，因此当前仅提供指针套装导入、管理和预览；自定义指针的实际应用仅在 Windows 生效。

## 开发

```bash
npm install
npm run dev                 # 网页预览
npm run build               # TypeScript + Vite
npm run tauri dev           # 完整桌面应用
npm test                    # Rust 配置测试
npm run clippy              # Rust 严格检查
```

桌面调试构建（不生成安装包）：

```bash
npm run tauri build -- --debug --no-bundle
```

桌面端默认将完整配置写入程序所在目录的 `config.json`，可在“通用设置 → 配置文件”中打开所在目录、选择其他目录或恢复默认。程序目录无写入权限时，Windows 回退到 `%LOCALAPPDATA%/MouseGlow/config.json`，macOS 回退到 `~/Library/Application Support/MouseGlow/config.json`。用户目录中的 `config-location` 记录自定义路径，`config-backup.json` 保存完整备份；更新后启动时会自动沿用原路径，主配置缺失或损坏时从备份恢复。网页预览的配置仅保存在浏览器 `localStorage`，不支持全局鼠标监听、托盘和软件更新。

### 音效资源与播放规则

默认音效目录为 Windows 的 `%LOCALAPPDATA%/MouseGlow/Sounds/` 或 macOS 的 `~/Library/Application Support/MouseGlow/Sounds/`，可在“点击音效”或“键盘音效”页更改共享目录。导入时会把所选音频复制到当前目录并保留原文件；目录中最多列出 256 个音频，单个文件须小于等于 32 MB。配置只保存目录、相对文件名、音量和裁剪区间，不把音频内容写入 `config.json`。

鼠标每段播放区间限制在 5 秒内。为区分左键单击和双击，单击音会等待设定的双击间隔后播放；左键在间隔内再次按下时取消单击音并播放双击音。右击和中键使用各自独立配置，按下后立即播放。

键盘每段播放区间限制在 3 秒内，按下时立即播放。当前方案的“全体默认音效”应用于所有没有独立覆盖的标准键位；多选或单选按键后应用的音效保存在 `keyClips` 中并优先使用，独立静音也会保留覆盖。删除按键覆盖后恢复全体默认音效。方案可复制、重命名、切换和删除，至少保留一套，配置变更自动保存。Windows 使用低级键盘钩子，macOS 使用只读 `CGEventTap`；网页预览不能启用全局键盘监听。

### 指针套装目录

默认指针根目录为 Windows 的 `%LOCALAPPDATA%/MouseGlow/Cursors/` 或 macOS 的 `~/Library/Application Support/MouseGlow/Cursors/`，可在“鼠标指针 → 指针资源库”中更改。每个直接子文件夹为一套指针，最多扫描 1000 套，每套最多 1000 个文件并支持最多 6 层子目录，各套装独立计数；根目录中散放的指针会归入“根目录指针”。导入 ZIP／RAR 时会新建独立套装目录，不覆盖已有套装，并拒绝绝对路径、路径穿越、超限文件及超过 256 MB 的解压内容；暂不支持带密码的 RAR 压缩包。

文件名会按常见中英文名称自动匹配，例如 `Normal Select.cur`／`正常选择.cur`、`Help.cur`／`帮助选择.cur`、`Working In Background.ani`／`后台运行.ani`、`Wait.cur`／`忙.cur`、`Crosshair.cur`、`IBeam.cur`、`NWPen.cur`、`No.cur`、`SizeNS.cur`、`SizeWE.cur`、`SizeNWSE.cur`、`SizeNESW.cur`、`SizeAll.cur`、`UpArrow.cur` 和 `Hand.cur`。也可在套装根目录添加 `cursor.json` 明确指定：

```json
{
  "name": "我的指针套装",
  "cursors": {
    "arrow": "Normal.cur",
    "appStarting": "Working.ani",
    "text": "Text.cur",
    "link": "Link.cur"
  }
}
```

角色标识依次为 `arrow`、`help`、`appStarting`、`wait`、`crosshair`、`text`、`handwriting`、`unavailable`、`sizeVertical`、`sizeHorizontal`、`sizeDiagonalNwSe`、`sizeDiagonalNeSw`、`move`、`upArrow`、`link`。自定义模式按当前指针类型筛选对应文件，可从全部套装中自由选择匹配项。

## 发布与更新

安装包只通过 GitHub Actions 标签发版构建，不在本地生成 Windows 安装包。发布前同步 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 的版本号，然后运行：

```bash
npm run build
npm test
npm run clippy
npm run release:check -- v0.2.0
```

推送 `v*` 标签后，工作流分别构建：

- Windows x64：NSIS 安装包，以及可直接更新的安装包或 `.nsis.zip`。
- macOS Apple Silicon：DMG、`.app.tar.gz` 更新包和签名。
- macOS Intel：DMG、`.app.tar.gz` 更新包和签名。

三个构建任务先上传产物，最后的发布任务合并 `latest.json`，再统一创建 GitHub Release；缺少任一平台或其签名时不会发布。仓库需要配置：

- `TAURI_SIGNING_PRIVATE_KEY`：本项目独立 minisign 私钥。
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：私钥密码；当前本地生成的密钥为空密码时留空。

更新公钥仅写入 `src-tauri/tauri.conf.json`，endpoint 为 `duangdangding/my_mouse` 的 `latest.json`。本地私钥位于已忽略的 `.mouse-glow/updater/`，不得提交、打印或复用其他项目的密钥。若发布仓库地址改变，必须同步修改 endpoint 和 `scripts/update-manifest.mjs`。

## 验收说明

网页预览只用于检查设置界面和渲染参数，不能替代桌面验收。全局输入监听、鼠标穿透、多显示器、托盘、开机启动和更新需要在 Windows 与 macOS 桌面应用中分别验证。指针套装还需在 Windows 真机验证各角色是否即时生效、停用后是否恢复，以及注销或重启后的方案保持。Windows 构建通过不代表 macOS 分支已编译或运行通过。
