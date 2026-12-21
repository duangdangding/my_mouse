# AGENTS.md

## 项目约定

- 本项目是 Windows／macOS 本地鼠标特效工具，使用 Tauri 2、Vanilla TypeScript 和 Rust，主包管理器为 npm。
- 注释、界面文案和 Release notes 使用中文；前端不随意引入 UI 框架。
- 设置窗口与 `overlay` 特效覆盖层保持分离。覆盖层必须鼠标穿透、不抢焦点，不能截获用户输入。
- 左侧导航、右侧主内容区及页面内部列表在切换、搜索、翻页和重新渲染时均保留滚动位置，禁止自动回到顶部或滚动到指定区域；页面内部重建 DOM 时统一使用 `preserveContentScroll`，新增页面必须复用全局导航行为，不在单页中另写回顶或滚动补偿逻辑。
- 鼠标回调只做必要的数据记录；新增绘制逻辑不得引入逐帧对象分配、实时阴影或无空闲停止的永久动画循环。
- Windows 使用低级鼠标钩子；macOS 使用只读 `CGEventTap`，需要输入监控权限，不得拦截事件。
- macOS 登录启动项使用 `~/Library/LaunchAgents/com.mouseglow.desktop.plist`，修改后下一次登录生效。
- 新预设字段需同步更新 TypeScript 类型、Rust 配置、默认值、边界校验和 README。
- 全部配置默认保存在程序目录的 `config.json`，可由用户更改目录；程序目录无写入权限时回退到 Windows 的 `%LOCALAPPDATA%/MouseGlow/` 或 macOS 的 `~/Library/Application Support/MouseGlow/`。路径记录和完整备份固定保存在上述用户目录，用于更新后自动恢复，不得上传鼠标轨迹或点击数据。
- 不查询任何构建状态（包括 GitHub Actions、发布构建和本地构建任务）；该约定适用于所有后续会话及新建会话。

## 提交前检查

```bash
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
npm run release:check
```

桌面交互改动需要对应系统的真机验证，网页预览和 Windows 构建不能替代 macOS 事件监听、权限、覆盖层和启动项验收。

不得在本地生成 Windows 安装包；安装包只由 GitHub Actions 标签发版构建。本地允许前端构建、Rust 测试、Clippy、`cargo check` 和不带 bundle 的桌面调试构建。

发布工作流分别构建 Windows x64、macOS Apple Silicon 和 macOS Intel，再合并同一份 `latest.json`。三平台产物和签名必须齐全才能创建 Release。macOS 当前为未签名、未公证发行，Release notes 必须保留这一说明。

不得提交私钥、密码、token、用户配置、日志、`node_modules/`、`dist/`、`target/` 或 `.mouse-glow/`。更新密钥必须为本项目独立密钥，不得复用其他项目。
