// 点到为止 · 桌面版（Tauri v2）
//
// 主窗口加载完整课堂工具（web/index.html）；悬浮条是独立的无边框置顶小窗（web/bar.html），
// 让老师在 PPT 全屏放映时也能点名、计时。两个窗口共用同一份本地数据（同源 localStorage），
// 写入后通过 Tauri 事件互相通知刷新。
//
// 平台差异：
//   - Windows：悬浮条加 WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST，
//     点击不抢焦点、不进任务栏；并定时重新置顶，避免被 PPT 放映窗口压下去。
//   - macOS：悬浮条窗口转成 NSPanel（tauri-nspanel），设 NSWindowStyleMaskNonActivatingPanel、
//     NSStatusWindowLevel 与 FullScreenAuxiliary | CanJoinAllSpaces，可浮在其他应用的全屏 Space 上。
#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const BAR_LABEL: &str = "bar";
const BAR_W: f64 = 680.0;
const BAR_H: f64 = 164.0;

fn main() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();

    #[cfg(target_os = "macos")]
    {
        builder = builder.plugin(tauri_nspanel::init());
    }

    builder
        .invoke_handler(tauri::generate_handler![toggle_bar, show_bar, hide_bar])
        .on_window_event(|window, event| {
            // 主窗口关闭时一并关闭悬浮条，否则应用会残留一个看不见的窗口退不干净
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { .. } = event {
                    if let Some(bar) = window.app_handle().get_webview_window(BAR_LABEL) {
                        let _ = bar.close();
                    }
                }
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
/* 线程模型（两端相反，别改回去）：
 *   - macOS：AppKit（建窗、setLevel、NSPanel 等）只能在主线程调用。async 命令跑在
 *     tokio 工作线程上，直接调 AppKit 会触发 "Must only be used from the main thread"
 *     并让整个应用立刻退出（SIGTRAP）。所以 macOS 一律投递到主线程执行。
 *   - Windows：同步命令里建窗会死锁（wry#583），命令必须保持 async 在工作线程建窗。 */

#[tauri::command]
async fn toggle_bar(app: AppHandle) -> Result<(), String> {
    run_on_main(app, |a| toggle_bar_inner(a))
}

#[tauri::command]
async fn show_bar(app: AppHandle) -> Result<(), String> {
    run_on_main(app, |a| show_bar_inner(a))
}

#[tauri::command]
async fn hide_bar(app: AppHandle) -> Result<(), String> {
    run_on_main(app, |a| hide_bar_inner(a))
}

/// macOS：把窗口操作投递到主线程执行，并等待结果返回给前端
#[cfg(target_os = "macos")]
fn run_on_main<F>(app: AppHandle, f: F) -> Result<(), String>
where
    F: FnOnce(&AppHandle) -> Result<(), String> + Send + 'static,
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
fn run_on_main<F>(app: AppHandle, f: F) -> Result<(), String>
where
    F: FnOnce(&AppHandle) -> Result<(), String>,
{
    f(&app)
}

fn toggle_bar_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(bar) = app.get_webview_window(BAR_LABEL) {
        if bar.is_visible().unwrap_or(false) {
            hide_bar_window(app, &bar).map_err(|e| e.to_string())?;
        } else {
            show_bar_window(app, &bar).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    create_bar(app).map_err(|e| e.to_string())
}

fn show_bar_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(bar) = app.get_webview_window(BAR_LABEL) {
        show_bar_window(app, &bar).map_err(|e| e.to_string())?;
        return Ok(());
    }
    create_bar(app).map_err(|e| e.to_string())
}

fn hide_bar_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(bar) = app.get_webview_window(BAR_LABEL) {
        hide_bar_window(app, &bar).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/* ---------- 悬浮条窗口 ---------- */

fn create_bar(app: &AppHandle) -> tauri::Result<()> {
    let win = WebviewWindowBuilder::new(app, BAR_LABEL, WebviewUrl::App("bar.html".into()))
        .title("点到为止 · 悬浮条")
        .inner_size(BAR_W, BAR_H)
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .focused(false)
        .visible(false)
        .build()?;
    place_bar(&win);
    configure_bar(&win);
    show_bar_window(app, &win)?;
    Ok(())
}

/// 首次创建时放到主屏底部居中、任务栏 / Dock 上方一点的位置
fn place_bar(win: &WebviewWindow) {
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let scale = monitor.scale_factor();
        if scale <= 0.0 {
            return;
        }
        let size = monitor.size();
        let w = size.width as f64 / scale;
        let h = size.height as f64 / scale;
        let x = ((w - BAR_W) / 2.0).max(0.0);
        let y = (h - BAR_H - 96.0).max(0.0);
        let _ = win.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(x, y)));
    }
}

#[allow(deprecated)]
fn configure_bar(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        // tauri-nspanel 的 cocoa 依赖在新版 cocoa 里标了 deprecated，但 API 仍可用，这里静音警告
        #[allow(deprecated)]
        use tauri_nspanel::cocoa::appkit::NSWindowCollectionBehavior;
        use tauri_nspanel::WebviewWindowExt;
        if let Ok(panel) = win.to_panel() {
            // NSStatusWindowLevel = 25：高于普通全屏窗口，低于屏幕保护层
            panel.set_level(25);
            // NSWindowStyleMaskNonActivatingPanel = 1 << 7：点击悬浮条不激活本应用，PPT 保持焦点
            panel.set_style_mask(1 << 7);
            // 允许出现在其他应用的全屏 Space 上（Keynote / PowerPoint 放映时仍可见）
            panel.set_collection_behaviour(
                NSWindowCollectionBehavior::NSWindowCollectionBehaviorFullScreenAuxiliary
                    | NSWindowCollectionBehavior::NSWindowCollectionBehaviorCanJoinAllSpaces,
            );
            panel.set_hides_on_deactivate(false);
            panel.set_becomes_key_only_if_needed(true);
            panel.set_floating_panel(true);
            panel.set_has_shadow(true);
            // 悬浮条只是隐藏复用，不主动 close；保持 false 避免关闭时与 Rust 侧引用重复释放
            panel.set_released_when_closed(false);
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

fn show_bar_window(app: &AppHandle, win: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::ManagerExt;
        if let Ok(panel) = app.get_webview_panel(BAR_LABEL) {
            // orderFrontRegardless：不激活应用也能显示
            panel.order_front_regardless();
            return Ok(());
        }
        let _ = app;
        win.show()
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        win.show()?;
        #[cfg(windows)]
        apply_windows_overlay(win);
        Ok(())
    }
}

fn hide_bar_window(app: &AppHandle, win: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        use tauri_nspanel::ManagerExt;
        if let Ok(panel) = app.get_webview_panel(BAR_LABEL) {
            panel.order_out(None);
            return Ok(());
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
    win.hide()
}

/* ---------- Windows：无边框置顶、不抢焦点 ---------- */

#[cfg(windows)]
fn apply_windows_overlay(win: &WebviewWindow) {
    if let Ok(hwnd) = win.hwnd() {
        win_overlay::make_overlay(hwnd.0 as *mut std::ffi::c_void);
    }
}

/// PPT 进入放映时会新建一个置顶窗口，可能把悬浮条压在下面；
/// 定时把悬浮条重新顶到最前（SWP_NOACTIVATE 不抢焦点）。
#[cfg(windows)]
fn spawn_topmost_keeper(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(1500));
        if let Some(bar) = app.get_webview_window(BAR_LABEL) {
            if bar.is_visible().unwrap_or(false) {
                if let Ok(hwnd) = bar.hwnd() {
                    win_overlay::raise(hwnd.0 as *mut std::ffi::c_void);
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
