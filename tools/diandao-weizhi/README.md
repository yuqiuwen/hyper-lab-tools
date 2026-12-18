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
│   ├── orb.template.html      贴边悬浮球窗口模板（body.orb-body：收起竖向把手 + 展开胶囊条 + 右键菜单）
│   ├── stage.template.html    大屏展示层模板（body.stage-body：#st-fate 挂载 FateDraw 解码舞台 + 大号倒计时）
│   ├── css/                   base / shell / console / roster / fate / group / orb / stage
│   └── js/
│       ├── 00-util.js … 09-console.js   应用逻辑（点名、计时、分组、名单、主控台）
│       ├── 10-bridge.js       DesktopBridge：Tauri 命令调用 + 跨窗口同步
│       ├── 11-orb.js          Orb：悬浮球的展开收起、抽人入口（把抽取交给大屏层）、右键菜单（进入中控台 / 关闭悬浮球）
│       └── 12-stage.js        Stage：大屏层挂载 FateDraw 播放抽人动效、倒计时渲染、关闭与清理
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

- **三个窗口、一份数据**：主窗口 `main`、悬浮球 `orb`（44×76 收起把手 / 212×76 展开胶囊条 / 356×76 右键菜单）、大屏层 `stage`
  （全屏；抽人动效与结果可点击关闭，倒计时点击穿透）同源，共用 `localStorage['lingxi-classroom.v2']`。
  悬浮球与大屏层读写的是与主窗口完全相同的存储结构：
  - 点名：`toolStates['fate-draw'][classId]`（`drawnIds / undoStack / recent / settings`），
    抽取、签文规则、多人 `batchId` 整批撤回、2 小时自动过期全部由 `FateDraw` 自己完成；
  - 悬浮球位置偏好：`localStorage['diandao.orb.v1']`（`{ edge, centerY }`）。
- **展开与收起**：收起窗口 44×76，贴边的竖向圆角把手 32×56（四角星标志，透明留白让悬停/点击更好命中）；
  展开 212×76，贴边的横向胶囊条（204×64）：靠屏幕内侧是拖动握把（`data-tauri-drag-region`，六点图标），
  靠屏幕边缘是橙色「抽 N 人」主按钮——不再有单独的「中控台」按钮，也不再是圆形。
  悬停 60ms 后展开、移出 460ms 后收起（拖动期间不收起），展开 / 打开菜单后 520ms 为保护期，避免窗口改尺寸触发一次假
  `mouseleave` 把胶囊条立刻收起；把手同时监听 `pointerdown` 与 `click`，面板未激活时第一次点击也能立即展开。
  每次切换调用 Rust 的 `orb_layout(expanded, edge, centerY, menu)` 调整窗口尺寸与贴边位置。
- **唤出与收起主控台**：点主窗口顶栏悬浮球图标（`toggle_orb` / `show_orb`）唤出悬浮球时，Rust 会把主窗口
  `minimize()` 收起来（避免挡住 PPT）；在悬浮球右键菜单点「进入中控台」或「关闭悬浮球」都会调用 `focus_main`
  把主窗口取消最小化、显示并激活回前台（macOS 显式 `NSApp.activateIgnoringOtherApps`，主窗口刚最小化时
  tao 的 `set_focus` 不会激活应用）。`focus_main` 也会把焦点给主窗口 webview，方便继续操作。
- **右键菜单**：在把手或胶囊条上点右键（`contextmenu`）弹出两行菜单：「进入中控台」调用 `focus_main` 显示并聚焦主窗口后收回；
  「关闭悬浮球」调用 `hide_orb` 隐藏窗口、把布局复位成收起态，再调用 `focus_main` 回到主控台（之后点主窗口顶栏的悬浮球图标可重新唤出）。
  菜单打开时窗口向屏幕内侧加宽 144px（212 → 356，高度不变，贴边一侧与竖直位置都不动），右边缘时菜单在胶囊左侧、左边缘镜像；
  再点右键 / Esc / 鼠标移出自动收起都会关闭菜单并把窗口缩回 212。
- **鼠标位置轮询兜底**：`orb.html` 每 120ms 调 `orb_pointer_inside`（Rust 在主线程读 `app.cursor_position()`
  与悬浮球窗口矩形比较），鼠标不在窗口内超过 460ms 就收起、在窗口内就展开——即使系统没派发
  `mouseleave`，胶囊条也不会一直挂着不收。
- **抽人动效（与 HTML 版同一套）**：点「抽 1 人」后悬浮球只做校验并调 `stage_show({ type: 'draw', animate: true, classId })`，
  随即收回把手；大屏层收到后把主界面「随便点」的 `FateDraw` 原样挂载进 `#st-fate`（`Stage.startDraw()` 构造与
  `App.makeToolContext('fate-draw')` 同形的上下文，调用 `FateDraw.mount()` 后自动 `autoDraw()`），所以播放的就是
  HTML 版同一套动效：Anime.js 驱动解码进度、Canvas 光点聚合成姓名笔画、字符噪声、游离单字、HUD「盲盒开奖中… /
  马上开奖… / 天选之子已就位」、翻牌揭晓姓名卡与命运签（多人则每位一张小卡逐个翻牌），抽取与点名记录写入也走
  `FateDraw` 自己的 `commitDraw()` / `persist()`。因此 `web/stage.html` 也内联了 `fate.css` 与 `anime.min.js`；
  大屏里隐藏主界面的顶栏操作、底部胶囊、解码提示与结束浮层，保留点名界面揭晓后的底部按钮区
  （这次不算 / 收下结果 / 再抽一位），底色沿用点名页的冷雾蓝 / 深碳蓝（跟随应用主题）。
  揭晓后点空白处、右上角「关闭」或 Esc 收起，8 秒无操作也会自动收起；点「再抽一位」留在大屏继续抽，
  点「这次不算」撤回后自动重抽，点「收下结果」直接收起大屏；解码中点任意处不打断，按 Esc 取消本次开奖（不写入记录）。
  本轮抽完时主按钮变成「重置本轮」，再点清空本轮进度并收起大屏；多人模式沿用已保存的人数设置。
  macOS 显示抽人层时会把 stage 面板 `set_becomes_key_only_if_needed(false)` + `make_key_window()` 并让
  `Webview::set_focus()` 把 WKWebView 设为第一响应者：非激活面板（`NSNonactivatingPanelMask`）可在不激活应用的情况下
  接收键盘，所以悬浮球抽人时焦点即使在 PPT 或主窗口上，Esc 也能取消 / 收起；倒计时模式仍 `becomes_key_only_if_needed(true)` 不抢键盘。
- **拖动吸附**：按住胶囊条的握把（`data-tauri-drag-region`）拖动，`WindowEvent::Moved` 防抖 260ms 后由 Rust
  按所在显示器判断左 / 右边缘并 `set_position`，再广播 `orb-snapped` 让页面记住新位置。
- **大屏展示**：`stage_show(payload)` 把内容存档到 Rust 的 `StageState` 并广播 `diandao-stage`；
  `stage.html` 首次加载用 `stage_ready` 拉取待显示内容。`draw` 挂载 `FateDraw` 播放完整动效，
  `FateDraw.reveal()` 结束时通过 `onReveal` 回调把底部提示从「按 Esc 取消开奖」换成「点空白处或按 Esc 关闭，8 秒后自动收起」，
  并启动 8 秒自动收起定时器（手动关闭 / 新抽人 / 收到隐藏事件都会清掉它）；结果按钮的点击在 `onResultClick()` 里收尾
  （按钮本身的动作仍由 `FateDraw` 的 `undo()` / `collect()` / `drawAgain()` 完成）；
  `countdown`（预留）由 `diandao-stage-tick` 更新，保持点击穿透，归零显示「时间到」4 秒后收起。
  抽人时 Rust 把大屏层 `set_ignore_cursor_events(false)` 以接收点击，倒计时再切回 `true` 穿透。
  `stage_hide` 除隐藏窗口外还会广播 `diandao-stage-hide`，大屏层收到后停止动效并卸载 `FateDraw`
  （主窗口按 Esc 收起、悬浮球重置本轮都会走到这里，避免隐藏中的窗口继续跑动画）。
- **跨窗口同步**：`Store.save()` 后由 `DesktopBridge.emitSync()` 通过 Tauri 事件 `diandao-sync`
  通知其他窗口（`from` 区分 `orb` / `stage` / `main`）；对方 `Store.load()` 后刷新界面（主窗口在点名页 /
  计时页 / 分组页时分别调用 `FateDraw.syncFromStorage()` / `Countdown.syncFromStorage()` / `GroupTool.syncFromStorage()`）。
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
