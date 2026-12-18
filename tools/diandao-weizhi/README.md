# 点到为止 · 课堂互动工具（桌面版）

离线课堂互动工具：随便点（随机点名）、课堂计时、随机分组、课堂便签、名单与考勤。
同一份源码产出三种形态：

| 产物 | 用途 |
| --- | --- |
| `点到为止.html` | 单文件离线网页，浏览器直接打开（无悬浮条入口） |
| `web/index.html` + `web/bar.html` | 桌面壳（Tauri v2）内嵌资源：主窗口 + 悬浮条窗口 |
| Windows `.exe`、macOS `.dmg` | GitHub Actions 云端打包的桌面安装包 |

## 目录结构

```
tools/diandao-weizhi/
├── build.mjs                  构建脚本：内联 CSS/JS，生成 web/index.html、web/bar.html、点到为止.html
├── logo.svg                   品牌标志
├── 使用说明.txt                给老师看的操作说明
├── src/
│   ├── index.template.html    主界面模板（含桌面版专属的顶栏「悬浮条」按钮）
│   ├── bar.template.html      悬浮条窗口模板（body.bar-body，仅 680×164）
│   ├── css/                   base / shell / console / roster / fate / group / bar
│   └── js/
│       ├── 00-util.js … 09-console.js   应用逻辑（点名、计时、分组、名单、主控台）
│       ├── 10-bridge.js       DesktopBridge：Tauri 命令调用 + 跨窗口同步
│       └── 11-floatbar.js     FloatBar：悬浮条窗口的点名 / 计时逻辑
├── scripts/make-icons.py      重新生成应用图标（rsvg-convert + Pillow + iconutil）
└── src-tauri/
    ├── Cargo.toml             依赖 tauri 2；macOS 额外依赖 tauri-nspanel（已锁定 rev）
    ├── tauri.conf.json        产品名「点到为止」、mainBinaryName、frontendDist=../web
    ├── tauri.windows.conf.json  Windows 只打 NSIS 安装包（免 WiX）
    ├── capabilities/default.json
    ├── icons/                 32/128/256/512 PNG、icon.ico、icon.icns、app-icon.svg
    └── src/main.rs            悬浮条窗口创建、Windows/macOS 置顶与不抢焦点处理
```

## 悬浮条是怎么工作的

- **两个窗口、一份数据**：主窗口与悬浮条窗口同源，共用 `localStorage['lingxi-classroom.v2']`。
  悬浮条写的是与主窗口完全相同的存储结构：
  - 点名：`toolStates['fate-draw'][classId]`（`drawnIds / undoStack / recent / settings`），
    抽人算法、签文规则、多人 `batchId` 整批撤回、2 小时自动过期都与主窗口一致；
  - 计时：`toolStates.countdown.__global__`（绝对结束时间 `endsAt` 续算）。
- **跨窗口同步**：`Store.save()` 后由 `DesktopBridge.emitSync()` 通过 Tauri 事件 `diandao-sync`
  通知另一个窗口；对方 `Store.load()` 后刷新界面（主窗口在点名页 / 计时页时调用
  `FateDraw.syncFromStorage()` / `Countdown.syncFromStorage()`）。浏览器多标签页则用 `storage` 事件兜底。
- **主窗口入口**：顶栏的悬浮条图标（仅桌面版显示，`body.is-desktop`），点击调用 `toggle_bar` 命令。
- **悬浮条内容**：顶栏（可拖拽、班级胶囊、收起按钮）；左侧随便点（开抽 / 再抽一位 / 撤回 / 重置本轮、
  抽中姓名与签文、奖池剩余）；右侧课堂计时（开始 / 暂停 / 继续 / 再战一轮、+1 分、重置、场景或任务名）。
  多人模式下按设置的人数一次抽出多人。

## 平台处理（src-tauri/src/main.rs）

| 平台 | 处理 |
| --- | --- |
| Windows | 悬浮条为无边框置顶窗口，追加 `WS_EX_NOACTIVATE \| WS_EX_TOOLWINDOW \| WS_EX_TOPMOST`：点击不抢焦点、不进任务栏 / Alt-Tab。另有后台线程每 1.5 秒 `SetWindowPos(HWND_TOPMOST, SWP_NOACTIVATE)` 重新置顶，避免被 PPT 放映窗口压下去。 |
| macOS | 通过 `tauri-nspanel` 把窗口转成 `NSPanel`，设置 `NSWindowStyleMaskNonActivatingPanel`（点击不激活应用）、`NSStatusWindowLevel`（25）、`NSWindowCollectionBehaviorFullScreenAuxiliary \| CanJoinAllSpaces`，可浮在其他应用的全屏 Space 上；`setHidesOnDeactivate(false)`、`setBecomesKeyOnlyIfNeeded(true)`。 |
| 其他 | 普通置顶窗口（仅保证能编译，未做特别优化）。 |

窗口创建命令（`toggle_bar` / `show_bar`）是 `async` 的：Tauri 在 Windows 上同步命令里建窗会死锁（wry#583）。
主窗口关闭时会一并关闭悬浮条窗口，应用正常退出。

## 开发与验证

```bash
node build.mjs        # 生成 web/index.html、web/bar.html、点到为止.html
```

没有 Rust 环境时也可以单独验证前端：用浏览器打开 `web/bar.html`（悬浮条）与 `web/index.html`（主窗口），
或起一个本地静态服务让两个页面同源，即可看到真实的跨窗口同步。

## 发版

1. 修改 `src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 与 `build.mjs` 里的版本号（当前 1.0.0）。
2. 提交并推送 `main`：GitHub Actions 自动构建，产物在本次运行的 Artifacts 里。
3. 需要正式 Release 时打标签：`git tag v1.0.0 && git push origin v1.0.0`。

## 图标

`src-tauri/icons/app-icon.svg` 是 1024×1024 源图，`python3 scripts/make-icons.py` 重新生成
`32x32.png / 128x128.png / 128x128@2x.png / icon.png / icon.ico / icon.icns`。
