// 点到为止 · 桌面版（Tauri v2）
//
// 窗口：
//   - main ：完整课堂工具（web/index.html）
//   - orb  ：贴边悬浮球（web/orb.html）。透明无边框置顶小窗：收起时是贴在屏幕左/右边缘的
//            竖向把手（44×76 窗口内的 32×56 圆角把手），悬停或点击展开成横向胶囊条
//            （212×76：拖动握把 + 「抽 N 人」主按钮）；右键弹出菜单时向屏幕内侧加宽到 356×76。
//            拖动松手后自动吸附到最近的左/右屏幕边缘。
//   - stage：大屏展示层（web/stage.html）。覆盖整块屏幕的透明窗口，浮在 PPT 全屏之上：
//            抽人时直接挂载主界面「随便点」的 FateDraw 解码舞台播放同一套动效（可点击关闭），
//            倒计时保持点击穿透。
//
// 线程模型（两端相反，别改回去）：
//   - macOS：AppKit（建窗、setLevel、NSPanel 等）只能在主线程调用。async 命令跑在 tokio
//     工作线程上，直接调 AppKit 会触发 "Must only be used from the main thread" 并让整个
//     应用立刻退出（SIGTRAP）。所以 macOS 的窗口操作一律经 run_on_main 投递主线程。
//   - Windows：同步命令里建窗会死锁（wry#583），命令必须保持 async 在工作线程建窗。
//
// 平台处理：
//   - Windows：orb / stage 加 WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST，
//     点击不抢焦点、不进任务栏；后台线程每 1.5 秒重新置顶，避免被 PPT 放映窗口压下去。
//   - macOS：orb / stage 转成 NSPanel（tauri-nspanel），NSStatusWindowLevel +
//     NSWindowStyleMaskNonActivatingPanel + FullScreenAuxiliary | CanJoinAllSpaces，
//     可浮在其他应用的全屏 Space 上且点击不激活本应用。
#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;

use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const ORB_LABEL: &str = "orb";
const STAGE_LABEL: &str = "stage";

/// 展开后的横向胶囊条窗口尺寸（逻辑像素，与 orb.css 的 212×76 对应）
const ORB_EXPANDED_W: f64 = 212.0;
const ORB_EXPANDED_H: f64 = 76.0;
/// 右键菜单打开时向屏幕内侧加宽的宽度（与 orb.css 的 356×76 对应：212 + 144）
const ORB_MENU_EXTRA_W: f64 = 144.0;
/// 收起时的贴边把手窗口尺寸（逻辑像素，与 orb.css 的 44×76 对应）
const ORB_COLLAPSED_W: f64 = 44.0;
const ORB_COLLAPSED_H: f64 = 76.0;
/// 悬浮球被拖动后，多久没有新的移动事件就认为松手、执行边缘吸附（毫秒）
const SNAP_DELAY_MS: u64 = 260;
/// NSStatusWindowLevel = 25：高于普通全屏窗口，低于屏幕保护层
const PANEL_LEVEL: i32 = 25;
/// NSWindowStyleMaskNonActivatingPanel = 1 << 7：点击面板不激活本应用，PPT 保持焦点
const STYLE_NONACTIVATING_PANEL: i32 = 1 << 7;

/// 悬浮球运行时状态
#[derive(Default)]
struct OrbRuntime {
    /// 当前是否处于展开状态（只有展开时才允许拖动与吸附）
    expanded: AtomicBool,
    /// 每次窗口移动自增；防抖线程发现值没变才执行吸附
    move_gen: AtomicU64,
}

/// 大屏层当前要显示的内容：悬浮球写入，stage 页面加载完成后主动来取，之后靠事件更新
struct StageState(Mutex<Option<serde_json::Value>>);

fn main() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();

    #[cfg(target_os = "macos")]
    {
        builder = builder.plugin(tauri_nspanel::init());
    }

    builder
        .manage(OrbRuntime::default())
        .manage(StageState(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            toggle_orb,
            show_orb,
            hide_orb,
            orb_layout,
            orb_pointer_inside,
            focus_main,
            stage_show,
            stage_ready,
            stage_hide
        ])
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                tauri::WindowEvent::CloseRequested { .. } if window.label() == "main" => {
                    // 主窗口关闭时一并关闭悬浮球与大屏层，否则应用会残留看不见的窗口退不干净
                    for label in [ORB_LABEL, STAGE_LABEL] {
                        if let Some(w) = app.get_webview_window(label) {
                            let _ = w.close();
                        }
                    }
                }
                tauri::WindowEvent::Moved(_) if window.label() == ORB_LABEL => {
                    // 悬浮球被拖动（原生拖动会持续产生 Moved 事件）：松手后吸附到最近的左右边缘
                    if app.state::<OrbRuntime>().expanded.load(Ordering::SeqCst) {
                        schedule_snap(app.clone());
                    }
                }
                _ => {}
            }
        })
        .setup(|app| {
            #[cfg(windows)]
            {
                spawn_topmost_keeper(app.handle().clone());
            }
            #[cfg(not(windows))]
            {
                let _ = app;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running 点到为止");
}

/* ---------- 命令：供前端通过 window.__TAURI__.core.invoke 调用 ---------- */

#[tauri::command]
async fn toggle_orb(app: AppHandle) -> Result<(), String> {
    run_on_main(app, |a| toggle_orb_inner(a))
}

#[tauri::command]
async fn show_orb(app: AppHandle) -> Result<(), String> {
    run_on_main(app, |a| show_orb_inner(a))
}

#[tauri::command]
async fn hide_orb(app: AppHandle) -> Result<(), String> {
    run_on_main(app, |a| hide_orb_inner(a))
}

/// 调整悬浮球窗口大小与位置（收起把手 / 展开胶囊条 / 右键菜单加宽），返回吸附后的实际位置
#[tauri::command]
async fn orb_layout(
    app: AppHandle,
    expanded: bool,
    edge: String,
    center_y: Option<f64>,
    menu: Option<bool>,
) -> Result<serde_json::Value, String> {
    run_on_main(app, move |a| {
        apply_orb_layout(a, expanded, &edge, center_y, menu.unwrap_or(false))
    })
}

/// 显示大屏层并展示内容；payload 会同时存档，供刚创建的 stage 页面加载后主动拉取
#[tauri::command]
async fn stage_show(app: AppHandle, payload: serde_json::Value) -> Result<(), String> {
    run_on_main(app, move |a| {
        *a.state::<StageState>().0.lock().unwrap() = Some(payload.clone());
        show_stage(a, Some(payload.clone()))?;
        let _ = a.emit("diandao-stage", &payload);
        Ok(())
    })
}

/// stage 页面初始化时拉取最近一次要展示的内容（首次创建窗口时事件可能先于监听注册）
#[tauri::command]
fn stage_ready(app: AppHandle) -> Option<serde_json::Value> {
    app.state::<StageState>().0.lock().unwrap().clone()
}

#[tauri::command]
async fn stage_hide(app: AppHandle) -> Result<(), String> {
    run_on_main(app, |a| {
        // 收起后清空待显示内容：stage 页面之后重新创建时不会把旧结果再弹出来
        *a.state::<StageState>().0.lock().unwrap() = None;
        // 广播给 stage 页面：主窗口按 Esc / 悬浮球重置本轮也会走到这里，让它停止动效并清理舞台
        let _ = a.emit("diandao-stage-hide", ());
        hide_stage(a)
    })
}

/// 真实鼠标当前是否还在悬浮球窗口范围内（前端定时轮询：收不到 mouseleave 时也能自动收回）
#[tauri::command]
async fn orb_pointer_inside(app: AppHandle) -> Result<bool, String> {
    run_on_main(app, |a| {
        let Some(win) = a.get_webview_window(ORB_LABEL) else { return Ok(false) };
        let pos = a.cursor_position().map_err(|e| e.to_string())?;
        let wpos = win.outer_position().map_err(|e| e.to_string())?;
        let wsize = win.outer_size().map_err(|e| e.to_string())?;
        let left = wpos.x as f64;
        let top = wpos.y as f64;
        let right = left + wsize.width as f64;
        let bottom = top + wsize.height as f64;
        let inside = pos.x >= left && pos.x <= right && pos.y >= top && pos.y <= bottom;
        Ok(inside)
    })
}

/// 从悬浮球回到主窗口（中控台）：显示、取消最小化并置前聚焦
#[tauri::command]
async fn focus_main(app: AppHandle) -> Result<(), String> {
    run_on_main(app, |a| {
        let win = a
            .get_webview_window("main")
            .ok_or_else(|| "main window missing".to_string())?;
        let _ = win.unminimize();
        let _ = win.show();
        #[cfg(target_os = "macos")]
        {
            // 主窗口刚被最小化时 tao 的 set_focus 会跳过激活应用（isMiniaturized 检查），
            // 这里显式 activateIgnoringOtherApps，保证从 PPT 全屏 Space 也能切回中控台
            use objc::runtime::Object;
            use objc::{class, msg_send, sel, sel_impl};
            unsafe {
                let ns_app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
                let _: () = msg_send![ns_app, activateIgnoringOtherApps: true];
            }
        }
        win.set_focus().map_err(|e| e.to_string())
    })
}

/// macOS：把窗口操作投递到主线程执行，并等待结果返回给前端
#[cfg(target_os = "macos")]
fn run_on_main<T, F>(app: AppHandle, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&AppHandle) -> Result<T, String> + Send + 'static,
{
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    // 先克隆一份给闭包用：run_on_main_thread 调用期间会借用 app，不能直接把 app move 进闭包
    let app_in_closure = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(f(&app_in_closure));
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}

/// 其他平台（Windows 等）：就在当前工作线程执行，避免主线程阻塞死锁
#[cfg(not(target_os = "macos"))]
fn run_on_main<T, F>(app: AppHandle, f: F) -> Result<T, String>
where
    F: FnOnce(&AppHandle) -> Result<T, String>,
{
    f(&app)
}

/* ---------- 悬浮球：开关 ---------- */

fn toggle_orb_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(orb) = app.get_webview_window(ORB_LABEL) {
        if orb.is_visible().unwrap_or(false) {
            hide_orb_window(app, &orb).map_err(|e| e.to_string())?;
        } else {
            show_orb_window(app, &orb).map_err(|e| e.to_string())?;
            minimize_main(app);
        }
        return Ok(());
    }
    create_orb(app).map_err(|e| e.to_string())?;
    minimize_main(app);
    Ok(())
}

fn show_orb_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(orb) = app.get_webview_window(ORB_LABEL) {
        show_orb_window(app, &orb).map_err(|e| e.to_string())?;
        minimize_main(app);
        return Ok(());
    }
    create_orb(app).map_err(|e| e.to_string())?;
    minimize_main(app);
    Ok(())
}

/// 唤出悬浮球时把主控台（主窗口）收起来（最小化到 Dock / 任务栏），避免盖住 PPT；
/// 在悬浮球右键菜单点「进入中控台」（focus_main）或「关闭悬浮球」（前端再调 focus_main）会恢复。
fn minimize_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.minimize();
    }
}

fn hide_orb_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(orb) = app.get_webview_window(ORB_LABEL) {
        hide_orb_window(app, &orb).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/* ---------- 悬浮球：窗口创建、布局、拖动吸附 ---------- */

fn create_orb(app: &AppHandle) -> tauri::Result<()> {
    let win = WebviewWindowBuilder::new(app, ORB_LABEL, WebviewUrl::App("orb.html".into()))
        .title("点到为止")
        .inner_size(ORB_COLLAPSED_W, ORB_COLLAPSED_H)
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .transparent(true)
        .focused(false)
        .visible(false)
        // macOS：面板未激活时第一次点击也直接落到网页按钮上，不用点两下
        .accept_first_mouse(true)
        .build()?;
    configure_orb(&win);
    // 先放到右边缘中部；前端读到上次保存的位置后会立刻再调一次 orb_layout 校正
    let _ = apply_orb_layout(app, false, "right", None, false);
    show_orb_window(app, &win)?;
    Ok(())
}

#[allow(deprecated)]
fn configure_orb(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::WebviewWindowExt;
        if let Ok(panel) = win.to_panel() {
            setup_panel(&panel, false);
            // 让未激活的面板也能收到鼠标移动事件，悬停展开更可靠
            panel.set_accepts_mouse_moved_events(true);
        }
    }
    #[cfg(windows)]
    {
        apply_windows_overlay(win);
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = win;
    }
}

/// macOS：把悬浮球 / 大屏层窗口转成「不激活应用的置顶面板」，可浮在其他应用的全屏 Space 上
#[cfg(target_os = "macos")]
#[allow(deprecated)]
fn setup_panel(panel: &tauri_nspanel::Panel, with_shadow: bool) {
    use tauri_nspanel::cocoa::appkit::NSWindowCollectionBehavior;
    panel.set_level(PANEL_LEVEL);
    panel.set_style_mask(STYLE_NONACTIVATING_PANEL);
    panel.set_collection_behaviour(
        NSWindowCollectionBehavior::NSWindowCollectionBehaviorFullScreenAuxiliary
            | NSWindowCollectionBehavior::NSWindowCollectionBehaviorCanJoinAllSpaces,
    );
    panel.set_hides_on_deactivate(false);
    panel.set_becomes_key_only_if_needed(true);
    panel.set_floating_panel(true);
    panel.set_opaque(false);
    panel.set_has_shadow(with_shadow);
    // 悬浮球 / 大屏层只隐藏复用，不主动 close；保持 false 避免关闭时与 Rust 侧引用重复释放
    panel.set_released_when_closed(false);
}

/// 按屏幕边缘与竖直中心位置摆放悬浮球窗口。
/// edge: "left" / "right"；center_y: 相对所在屏幕顶部的逻辑像素（None 表示屏幕竖直居中）；
/// menu: 右键菜单打开时窗口向屏幕内侧加宽（靠屏幕边缘的一侧保持不动，竖直位置不变）。
fn apply_orb_layout(
    app: &AppHandle,
    expanded: bool,
    edge: &str,
    center_y: Option<f64>,
    menu: bool,
) -> Result<serde_json::Value, String> {
    let win = app
        .get_webview_window(ORB_LABEL)
        .ok_or_else(|| "orb window missing".to_string())?;
    let edge = if edge == "left" { "left" } else { "right" };
    let mon = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())
        .ok_or_else(|| "no monitor".to_string())?;
    let scale = mon.scale_factor();
    if scale <= 0.0 {
        return Err("invalid scale factor".into());
    }
    let mpos = mon.position();
    let msize = mon.size();

    let menu_open = expanded && menu;
    let (lw, lh) = if expanded {
        (
            ORB_EXPANDED_W + if menu_open { ORB_MENU_EXTRA_W } else { 0.0 },
            ORB_EXPANDED_H,
        )
    } else {
        (ORB_COLLAPSED_W, ORB_COLLAPSED_H)
    };
    let pw = (lw * scale).round().max(1.0) as u32;
    let ph = (lh * scale).round().max(1.0) as u32;

    let mon_h_logical = msize.height as f64 / scale;
    let cy_logical = center_y.unwrap_or(mon_h_logical / 2.0);
    let cy_phys = cy_logical * scale;
    let min_cy = mpos.y as f64 + ph as f64 / 2.0;
    let max_cy = mpos.y as f64 + msize.height as f64 - ph as f64 / 2.0;
    let cy_clamped = if max_cy >= min_cy {
        cy_phys.clamp(min_cy, max_cy)
    } else {
        mpos.y as f64 + msize.height as f64 / 2.0
    };

    let x = if edge == "left" {
        mpos.x
    } else {
        mpos.x + msize.width as i32 - pw as i32
    };
    let y = (cy_clamped - ph as f64 / 2.0).round() as i32;

    app.state::<OrbRuntime>()
        .expanded
        .store(expanded, Ordering::SeqCst);
    win.set_size(PhysicalSize::new(pw, ph))
        .map_err(|e| e.to_string())?;
    win.set_position(PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;

    let actual_cy = ((y as f64 + ph as f64 / 2.0) - mpos.y as f64) / scale;
    Ok(serde_json::json!({
        "edge": edge,
        "centerY": actual_cy,
        "expanded": expanded,
        "menu": menu_open,
    }))
}

/// 拖动防抖：每次移动都自增代号并起一个短睡眠线程，只有最后安静下来的那一次才执行吸附
fn schedule_snap(app: AppHandle) {
    let generation = app.state::<OrbRuntime>().move_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let app_bg = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(SNAP_DELAY_MS));
        if app_bg.state::<OrbRuntime>().move_gen.load(Ordering::SeqCst) != generation {
            return;
        }
        let app_main = app_bg.clone();
        let _ = app_bg.run_on_main_thread(move || {
            if let Err(e) = snap_orb(&app_main) {
                eprintln!("orb snap failed: {e}");
            }
        });
    });
}

/// 把展开中的悬浮球贴到最近的左 / 右屏幕边缘，并把新的边缘与中心位置广播给前端保存
fn snap_orb(app: &AppHandle) -> Result<(), String> {
    let win = app
        .get_webview_window(ORB_LABEL)
        .ok_or_else(|| "orb window missing".to_string())?;
    let Some(mon) = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())
    else {
        return Ok(());
    };
    let scale = mon.scale_factor();
    if scale <= 0.0 {
        return Ok(());
    }
    let mpos = mon.position();
    let msize = mon.size();
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let size = win.outer_size().map_err(|e| e.to_string())?;

    let win_w = (ORB_EXPANDED_W * scale).round() as i32;
    let win_h = (ORB_EXPANDED_H * scale).round() as i32;
    let center_x = pos.x as f64 + size.width as f64 / 2.0;
    let mid_x = mpos.x as f64 + msize.width as f64 / 2.0;
    let edge = if center_x < mid_x { "left" } else { "right" };
    let target_x = if edge == "left" {
        mpos.x
    } else {
        mpos.x + msize.width as i32 - win_w
    };
    let center_y_phys = pos.y as f64 + size.height as f64 / 2.0;
    let min_y = mpos.y as f64;
    let max_y = mpos.y as f64 + msize.height as f64 - win_h as f64;
    let target_y = (center_y_phys - win_h as f64 / 2.0)
        .clamp(min_y, max_y.max(min_y))
        .round() as i32;

    if (pos.x - target_x).abs() > 1 || (pos.y - target_y).abs() > 1 {
        win.set_position(PhysicalPosition::new(target_x, target_y))
            .map_err(|e| e.to_string())?;
    }

    let center_y_logical = ((target_y as f64 + win_h as f64 / 2.0) - mpos.y as f64) / scale;
    let _ = app.emit(
        "orb-snapped",
        serde_json::json!({ "edge": edge, "centerY": center_y_logical }),
    );
    Ok(())
}

fn show_orb_window(app: &AppHandle, win: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::ManagerExt;
        if let Ok(panel) = app.get_webview_panel(ORB_LABEL) {
            // orderFrontRegardless：不激活应用也能显示
            panel.order_front_regardless();
            return Ok(());
        }
    }
    let _ = app;
    win.show()?;
    #[cfg(windows)]
    apply_windows_overlay(win);
    Ok(())
}

fn hide_orb_window(app: &AppHandle, win: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::ManagerExt;
        if let Ok(panel) = app.get_webview_panel(ORB_LABEL) {
            panel.order_out(None);
            return Ok(());
        }
    }
    let _ = app;
    win.hide()
}

/* ---------- 大屏展示层 ---------- */

fn create_stage(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let win = WebviewWindowBuilder::new(app, STAGE_LABEL, WebviewUrl::App("stage.html".into()))
        .title("点到为止")
        .inner_size(800.0, 600.0)
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .transparent(true)
        .focused(false)
        .visible(false)
        .accept_first_mouse(true)
        .build()?;
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::WebviewWindowExt;
        if let Ok(panel) = win.to_panel() {
            setup_panel(&panel, false);
        }
    }
    #[cfg(windows)]
    {
        apply_windows_overlay(&win);
    }
    Ok(win)
}

fn show_stage(app: &AppHandle, stage_state: Option<serde_json::Value>) -> Result<(), String> {
    let win = match app.get_webview_window(STAGE_LABEL) {
        Some(w) => w,
        None => create_stage(app).map_err(|e| e.to_string())?,
    };
    // 覆盖悬浮球所在的那块屏幕
    let orb_mon = app
        .get_webview_window(ORB_LABEL)
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(mon) = orb_mon {
        let p = mon.position();
        let s = mon.size();
        let _ = win.set_position(PhysicalPosition::new(p.x, p.y));
        let _ = win.set_size(PhysicalSize::new(s.width, s.height));
    }
    // 抽人结果可点击关闭（关闭按钮 / 点任意处），倒计时保持点击穿透让鼠标落回 PPT
    let interactive = stage_state
        .as_ref()
        .and_then(|v| v.get("type"))
        .and_then(|v| v.as_str())
        == Some("draw");
    let _ = win.set_ignore_cursor_events(!interactive);
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::ManagerExt;
        if let Ok(panel) = app.get_webview_panel(STAGE_LABEL) {
            panel.order_front_regardless();
            if interactive {
                // 抽人层要接键盘（Esc 取消开奖 / 关闭结果）：非激活面板（NSNonactivatingPanelMask）
                // 可以在不激活本应用的前提下成为 key window；再把 WKWebView 设为第一响应者，
                // 键盘事件才会落进 stage 页面（悬浮球抽人时用户焦点可能还在 PPT 或主窗口上）
                panel.set_becomes_key_only_if_needed(false);
                panel.make_key_window();
                let _ = win.as_ref().set_focus();
            } else {
                // 倒计时保持点击穿透，不抢键盘
                panel.set_becomes_key_only_if_needed(true);
            }
            return Ok(());
        }
    }
    win.show().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        apply_windows_overlay(&win);
        // 与 macOS 保持一致：抽人层可点击关闭，倒计时保持穿透
        let _ = win.set_ignore_cursor_events(!interactive);
    }
    Ok(())
}

fn hide_stage(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(STAGE_LABEL) {
        #[cfg(target_os = "macos")]
        {
            use tauri_nspanel::ManagerExt;
            if let Ok(panel) = app.get_webview_panel(STAGE_LABEL) {
                panel.order_out(None);
                return Ok(());
            }
        }
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/* ---------- Windows：无边框置顶、不抢焦点 ---------- */

#[cfg(windows)]
fn apply_windows_overlay(win: &WebviewWindow) {
    if let Ok(hwnd) = win.hwnd() {
        win_overlay::make_overlay(hwnd.0 as *mut std::ffi::c_void);
    }
}

/// PPT 进入放映时会新建一个置顶窗口，可能把悬浮球 / 大屏层压在下面；
/// 定时把它们重新顶到最前（SWP_NOACTIVATE 不抢焦点）。先顶大屏层再顶悬浮球，保证球在最上面。
#[cfg(windows)]
fn spawn_topmost_keeper(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(1500));
        for label in [STAGE_LABEL, ORB_LABEL] {
            if let Some(w) = app.get_webview_window(label) {
                if w.is_visible().unwrap_or(false) {
                    if let Ok(hwnd) = w.hwnd() {
                        win_overlay::raise(hwnd.0 as *mut std::ffi::c_void);
                    }
                }
            }
        }
    });
}

#[cfg(windows)]
mod win_overlay {
    use std::ffi::c_void;
    type Hwnd = *mut c_void;

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOPMOST: isize = 0x0000_0008;
    const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
    const WS_EX_NOACTIVATE: isize = 0x0800_0000;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;
    const HWND_TOPMOST: Hwnd = usize::MAX as Hwnd;

    #[link(name = "user32")]
    extern "system" {
        fn GetWindowLongPtrW(hwnd: Hwnd, index: i32) -> isize;
        fn SetWindowLongPtrW(hwnd: Hwnd, index: i32, value: isize) -> isize;
        fn SetWindowPos(
            hwnd: Hwnd,
            insert_after: Hwnd,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            flags: u32,
        ) -> i32;
    }

    /// 置顶 + 不进任务栏 / Alt-Tab + 点击不激活（不抢 PPT 焦点）
    pub fn make_overlay(hwnd: Hwnd) {
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(
                hwnd,
                GWL_EXSTYLE,
                ex | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
            );
            raise(hwnd);
        }
    }

    /// 重新压到最前（不移动、不改尺寸、不激活）
    pub fn raise(hwnd: Hwnd) {
        unsafe {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }
}
