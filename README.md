# hyper-lab-tools

超文本实验室 · HyperLab 的工具总仓。每个工具放在 `tools/<工具名>/` 下，互不影响。

## 工具列表

| 目录 | 工具 | 形态 | 说明 |
| --- | --- | --- | --- |
| `tools/diandao-weizhi/` | **点到为止** | 单文件网页 + Tauri 桌面版（Windows / macOS） | 离线课堂互动工具：随机点名（随便点）、课堂计时、随机分组、课堂便签、名单与考勤。桌面版带贴边悬浮球，讲 PPT 全屏放映时也能点名，大屏层播放与网页版同一套光点解码 / 翻牌动效。 |

## 云端打包（GitHub Actions）

桌面版由 GitHub 云端构建，本地不需要安装 Rust / Xcode / Visual Studio。

工作流：`.github/workflows/build-desktop.yml`

- **手动触发**：仓库页面 → Actions → `Build Desktop (点到为止)` → Run workflow。
  构建完成后在该次运行的 Artifacts 里下载（zip 内只有一层文件名，解压即得安装包）：
  - `diandao-weizhi-macos-universal`：`diandao-weizhi-<版本>-macOS-universal.dmg`（Apple 芯片与 Intel 通用）
  - `diandao-weizhi-windows-x64`：`diandao-weizhi-<版本>-Windows-x64-setup.exe`（NSIS 安装程序）
- **推送 `v*` 标签发版**：`git tag v1.0.0 && git push origin v1.0.0`，会同时创建 GitHub Release 并附上安装包。
- 普通推送 `main` 不会触发打包，需要安装包时到 Actions 页手动运行一次即可。

> macOS 安装包未做苹果公证。首次打开如提示「无法验证开发者」，在「应用程序」里右键 → 打开，或执行
> `xattr -dr com.apple.quarantine "/Applications/点到为止.app"`。
> Windows 安装包未做代码签名，SmartScreen 提示时点「更多信息 → 仍要运行」。

## 本地构建（可选）

```bash
# 1. 生成网页资源（web/index.html、web/orb.html、web/stage.html 以及单文件版 点到为止.html）
cd tools/diandao-weizhi && node build.mjs

# 2. 打包桌面版（需要 Rust 工具链、Node.js 与 Tauri CLI）
npm install -g @tauri-apps/cli@2
tauri build                 # 当前平台
tauri build --target universal-apple-darwin   # macOS 通用包（需两个 rust target）
```

各工具的具体说明见各自目录下的 `README.md`。
