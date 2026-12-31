#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod health;
mod runtime;
mod storage;
#[cfg(test)]
mod tests;
mod usage;
mod vault;

use commands::Native;
use std::{env, path::PathBuf, ptr::null, sync::atomic::Ordering};
use tauri::{Emitter, Manager, WebviewWindowBuilder, WindowEvent};
use windows_sys::Win32::{
    Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE},
    System::Threading::CreateMutexW,
};

struct Instance(HANDLE);
impl Drop for Instance {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}

fn instance(isolated: bool) -> Option<Instance> {
    let name = if isolated {
        r"Local\TavilyCodex.KeyDesk.Sandbox"
    } else {
        r"Local\TavilyCodex.KeyDesk.1"
    };
    let wide: Vec<_> = name.encode_utf16().chain([0]).collect();
    // Keep the same process mutex as the old manager. It is held until the event loop exits.
    unsafe {
        let handle = CreateMutexW(null(), 0, wide.as_ptr());
        if handle.is_null() {
            return None;
        }
        let instance = Instance(handle);
        (GetLastError() != ERROR_ALREADY_EXISTS).then_some(instance)
    }
}

// The configured 1100 x 740 is a preferred size in logical pixels. On a
// scaled laptop display the taskbar can otherwise cover the bottom actions.
fn fit_axis(requested: u32, available: u32, scale: f64) -> u32 {
    let margin = (24.0 * scale).round() as u32;
    requested.min(available.saturating_sub(margin).max(1))
}

fn fit_window(win: &tauri::WebviewWindow) -> tauri::Result<()> {
    let Some(screen) = win.current_monitor()? else {
        return Ok(());
    };
    let area = screen.work_area();
    let scale = screen.scale_factor();
    let current = win.outer_size()?;
    let width = fit_axis(current.width, area.size.width, scale);
    let height = fit_axis(current.height, area.size.height, scale);
    if width != current.width || height != current.height {
        win.set_min_size(Some(tauri::LogicalSize::new(
            (width as f64 / scale).min(760.0),
            (height as f64 / scale).min(520.0),
        )))?;
        win.set_size(tauri::PhysicalSize::new(width, height))?;
        win.set_position(tauri::PhysicalPosition::new(
            area.position.x + (area.size.width.saturating_sub(width) / 2) as i32,
            area.position.y + (area.size.height.saturating_sub(height) / 2) as i32,
        ))?;
    }
    Ok(())
}

fn open_store(app: &tauri::App, isolated: bool) -> storage::Result<storage::Store> {
    let dir = if isolated {
        env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .map(|p| {
                p.join("codex-tavily-pool-sandbox")
                    .join(&app.config().identifier)
            })
    } else {
        app.path().app_local_data_dir().ok()
    }
    .ok_or("无法确定本地应用数据目录。\nCouldn’t find the local application data folder.")?;
    let store = storage::Store::new(dir);
    runtime::migrate(&store, isolated)?;
    Ok(store)
}

fn main() {
    let isolated = cfg!(debug_assertions) || env::args_os().any(|v| v == "--isolated");
    let Some(_instance) = instance(isolated) else {
        rfd::MessageDialog::new()
            .set_title("codex-tavily-pool")
            .set_description("密钥管理器已在运行，或无法获得独占访问权限。\nThe manager is already running or couldn’t get exclusive access.")
            .show();
        return;
    };
    tauri::Builder::default()
        .setup(move |app| {
            // No renderer, commands or WebView writes until migration has finished.
            let store = match open_store(app, isolated) {
                Ok(store) => store,
                Err(error) => {
                    rfd::MessageDialog::new()
                        .set_title("codex-tavily-pool")
                        .set_description(error)
                        .show();
                    app.handle().exit(1);
                    return Ok(());
                }
            };
            let dir = store.app_dir().to_owned();
            app.manage(Native::new(store, isolated));
            let win = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .data_directory(dir)
                .build()?;
            // A disconnected monitor during startup should not prevent opening.
            let _ = fit_window(&win);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::profile,
            commands::open_about_link,
            commands::snapshot,
            commands::change_key,
            commands::choose_import,
            commands::finish_import,
            commands::check_key,
            commands::stop_check,
            commands::component,
        ])
        .on_window_event(|win, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if win.state::<Native>().setting_up.load(Ordering::Acquire) {
                    api.prevent_close();
                    let _ = win.emit("setup-busy", ());
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Cannot start codex-tavily-pool");
}
