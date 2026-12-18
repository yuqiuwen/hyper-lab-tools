# 点到为止 · 课堂互动工具（桌面版）

离线课堂互动工具：随便点（随机点名）、课堂计时、随机分组、课堂便签、名单与考勤。
同一份源码产出三种形态：

| 产物 | 用途 |
| --- | --- |
| `点到为止.html` | 单文件离线网页，浏览器直接打开（无悬浮球入口） |
| `web/index.html` + `web/orb.html` + `web/stage.html` | 桌面壳（Tauri v2）内嵌资源：主窗口 + 贴边悬浮球 + 大屏展示层 |
| Windows `.exe`、macOS `.dmg` | GitHub Actions 云端打包的桌面安装包 |

## 目录结构

```
tools/diandao-weizhi/
├── build.mjs                  构建脚本：内联 CSS/JS，生成 web/index.html、web/orb.html、web/stage.html、点到为止.html
├── logo.svg                   品牌标志
├── 使用说明.txt                给老师看的操作说明
├── src/
│   ├── index.template.html    主界面模板（含桌面版专属的顶栏「悬浮球」按钮）
│   ├── orb.template.html      贴边悬浮球窗口模板（body.orb-body：半圆把手 + 圆形遥控器）
│   ├── stage.template.html    大屏展示层模板（body.stage-body：抽人结果 / 大号倒计时）
│   ├── css/                   base / shell / console / roster / fate / group / orb / stage
│   └── js/
│       ├── 00-util.js … 09-console.js   应用逻辑（点名、计时、分组、名单、主控台）
│       ├── 10-bridge.js       DesktopBridge：Tauri 命令调用 + 跨窗口同步
│       ├── 11-orb.js          Orb：悬浮球的展开收起、抽人 / 撤回 / 分组 / 计时
│       └── 12-stage.js        Stage：大屏层的抽人结果与倒计时渲染
├── scripts/make-icons.py      重新生成应用图标（rsvg-convert + Pillow + iconutil）
└── src-tauri/
    ├── Cargo.toml             依赖 tauri 2（macos-private-api）；macOS 额外依赖 tauri-nspanel（已锁定 rev）
    ├── tauri.conf.json        产品名「点到为止」、mainBinaryName、frontendDist=../web
    ├── tauri.windows.conf.json  Windows 只打 NSIS 安装包（免 WiX）
    ├── capabilities/default.json
    ├── icons/                 32/128/256/512 PNG、icon.ico、icon.icns、app-icon.svg
    └── src/main.rs            三窗口（main / orb / stage）创建、贴边吸附、平台置顶与点击穿透
```

## 贴边悬浮球是怎么工作的

- **三个窗口、一份数据**：主窗口 `main`、悬浮球 `orb`（36×72 收起半圆 / 208×208 展开圆盘）、大屏层 `stage`
  （全屏透明；抽人结果可点击关闭，倒计时点击穿透）同源，共用 `localStorage['lingxi-classroom.v2']`。
  悬浮球写的是与主窗口完全相同的存储结构：
  - 点名：`toolStates['fate-draw'][classId]`（`drawnIds / undoStack / recent / settings`），
    抽人算法、签文规则、多人 `batchId` 整批撤回、2 小时自动过期都与主窗口一致；
  - 悬浮球位置偏好：`localStorage['diandao.orb.v1']`（`{ edge, centerY }`）。
- **展开与收起**：收起窗口 36×72（透明留白 + 30×60 半圆把手，留白让悬停/点击更好命中）；展开 208×208，
  只有左右两片 180° 半圆（用 `clip-path` 裁切）：左侧「抽 1 人」（橙）、右侧「中控台」（灰）。
  悬停 60ms 后展开、移出 460ms 后收起（拖动期间不收起），展开后 520ms 为保护期，避免窗口改尺寸触发一次假
  `mouseleave` 把圆盘立刻收起；把手同时监听 `pointerdown` 与 `click`，面板未激活时第一次点击也能立即展开。
  每次切换调用 Rust 的 `orb_layout(expanded, edge, centerY)` 调整窗口尺寸与贴边位置。
- **鼠标位置轮询兜底**：`orb.html` 每 120ms 调 `orb_pointer_inside`（Rust 在主线程读 `app.cursor_position()`
  与悬浮球窗口矩形比较），鼠标不在窗口内超过 460ms 就收起、在窗口内就展开——即使系统没派发
  `mouseleave`，圆盘也不会一直挂着不收。
- **抽人动效**：点「抽 1 人」先在圆盘里播放约 1.15 秒的滚动姓名 + 旋转光圈动效（`.orb-root.rolling`），
  动效结束才真正抽取、写入存储并通过 `stage_show({ type: 'draw', … })` 交给大屏层展示，随后圆盘收回半圆。
  本轮抽完时左侧变成「重置本轮」，再点清空奖池并收起大屏；多人模式按设置人数一次抽出。
- **中控台**：点右侧半圆调用 `focus_main` 显示并聚焦主窗口，然后收回半圆。
- **拖动吸附**：按住圆盘外圈 / 中间细缝（`data-tauri-drag-region`）拖动，`WindowEvent::Moved` 防抖 260ms 后由 Rust
  按所在显示器判断左 / 右边缘并 `set_position`，再广播 `orb-snapped` 让页面记住新位置。
- **大屏展示**：`stage_show(payload)` 把内容存档到 Rust 的 `StageState` 并广播 `diandao-stage`；
  `stage.html` 首次加载用 `stage_ready` 拉取待显示内容。`draw` 用高不透明深色幕布显示姓名（单人超大 / 多人并排）
  + 签文 + 本轮剩余，右上角有「关闭」按钮，点任意处或按 Esc 也能关闭，5 秒后自动收起；
  `countdown`（主窗口/后续扩展用）由 `diandao-stage-tick` 更新，保持点击穿透，归零显示「时间到」4 秒后收起。
  抽人结果展示时 Rust 把大屏层 `set_ignore_cursor_events(false)` 以接收点击，倒计时再切回 `true` 穿透。
- **跨窗口同步**：`Store.save()` 后由 `DesktopBridge.emitSync()` 通过 Tauri 事件 `diandao-sync`
  通知其他窗口；对方 `Store.load()` 后刷新界面（主窗口在点名页 / 计时页 / 分组页时分别调用
  `FateDraw.syncFromStorage()` / `Countdown.syncFromStorage()` / `GroupTool.syncFromStorage()`）。
  浏览器多标签页则用 `storage` 事件兜底。
- **主窗口入口**：顶栏的悬浮球图标（仅桌面版显示，`body.is-desktop`），点击调用 `toggle_orb` 命令；
  主窗口按 Esc 在本地没有可关闭的层时会调 `stage_hide` 收起大屏结果。

## 平台处理（src-tauri/src/main.rs）

| 平台 | 处理 |
| --- | --- |
| Windows | 悬浮球与大屏层为无边框透明置顶窗口，追加 `WS_EX_NOACTIVATE \| WS_EX_TOOLWINDOW \| WS_EX_TOPMOST`：点击不抢焦点、不进任务栏 / Alt-Tab。大屏层抽人结果时接收点击、倒计时用 `set_ignore_cursor_events(true)` 点击穿透。后台线程每 1.5 秒依次把大屏层与悬浮球 `SetWindowPos(HWND_TOPMOST, SWP_NOACTIVATE)` 重新置顶，避免被 PPT 放映窗口压下去。 |
| macOS | 通过 `tauri-nspanel` 把窗口转成 `NSPanel`，设置 `NSWindowStyleMaskNonActivatingPanel`（点击不激活应用）、`NSStatusWindowLevel`（25）、`NSWindowCollectionBehaviorFullScreenAuxiliary \| CanJoinAllSpaces`，可浮在其他应用的全屏 Space 上；`setHidesOnDeactivate(false)`、`setBecomesKeyOnlyIfNeeded(true)`、`set_released_when_closed(false)`、`set_accepts_mouse_moved_events(true)`（未激活也接收鼠标移动，悬停更可靠）；悬浮球窗口创建时 `.accept_first_mouse(true)`，主窗口配置 `acceptFirstMouse: true`，应用未激活时第一次点击也直接生效。大屏层 `order_front_regardless()`，抽人结果时接收点击、倒计时忽略鼠标事件。 |
| 其他 | 普通置顶窗口（仅保证能编译，未做特别优化）。 |

**线程模型**：macOS 的 AppKit 调用（建窗、`set_level`、NSPanel 属性）必须在主线程执行，而 Tauri 的 `async`
命令运行在 tokio 工作线程上，直接调用会触发 `Must only be used from the main thread` 崩溃；Windows 上同步命令里建窗
会死锁（wry#583），所以命令保持 `async`。两者用 `run_on_main(app, f)` 统一：macOS 经 `app.run_on_main_thread`
+ `sync_channel` 投递到主线程并等待结果，其他平台直接调用。

主窗口关闭时会一并关闭悬浮球与大屏层窗口，应用正常退出。

## 开发与验证

```bash
node build.mjs        # 生成 web/index.html、web/orb.html、web/stage.html、点到为止.html
```

没有 Rust 环境时也可以单独验证前端：用浏览器打开 `web/orb.html`（悬浮球）、`web/stage.html`（大屏层）与
`web/index.html`（主窗口），或起一个本地静态服务让页面同源，即可看到真实的跨窗口同步。
`window.__TAURI__` 被模拟时页面会走桌面逻辑，便于自动化测试。

## 发版

1. 修改 `src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 与 `build.mjs` 里的版本号（当前 1.0.0）。
2. 推送 `main` 后到 GitHub Actions 页手动运行 `Build Desktop (点到为止)`（普通推送不自动打包），
   产物在本次运行的 Artifacts 里：`dist/` 下的安装包统一命名为
   `diandao-weizhi-<版本>-macOS-universal.dmg` / `diandao-weizhi-<版本>-Windows-x64-setup.exe`，zip 内只有一层文件名。
3. 需要正式 Release 时打标签：`git tag v1.0.0 && git push origin v1.0.0`（自动构建并创建 Release）。

## 图标

`src-tauri/icons/app-icon.svg` 是 1024×1024 源图，`python3 scripts/make-icons.py` 重新生成
`32x32.png / 128x128.png / 128x128@2x.png / icon.png / icon.ico / icon.icns`。
