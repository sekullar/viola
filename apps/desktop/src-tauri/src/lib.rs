mod downloader;
mod library;
mod phoneix_bridge;
mod stream;
mod sync;

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};

/// Pencere kapatılınca uygulama tepsiye küçülsün mü (müzik çalmaya devam eder). Arayüz açılışta ve ayar değişince bildirir.
struct CloseToTray(AtomicBool);

#[tauri::command]
fn set_close_to_tray(state: State<CloseToTray>, on: bool) {
    state.0.store(on, Ordering::Relaxed);
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(CloseToTray(AtomicBool::new(true)))
        .manage(sync::SyncService::new())
        .manage(downloader::DownloadService::new())
        .manage(stream::StreamService::new())
        .setup(|app| {
            library::allow_saved_folders(app.handle());
            downloader::allow_dirs(app.handle());
            app.state::<sync::SyncService>()
                .initialize(app.handle().clone());

            // Sistem tepsisi: sol tık pencereyi açar, menüden oynatma kontrolü ve çıkış.
            let toggle = MenuItem::with_id(app, "toggle", "Oynat / Duraklat", true, None::<&str>)?;
            let prev = MenuItem::with_id(app, "previous", "Önceki", true, None::<&str>)?;
            let next = MenuItem::with_id(app, "next", "Sonraki", true, None::<&str>)?;
            let show = MenuItem::with_id(app, "show", "Viola'yı aç", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Çık", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&toggle, &prev, &next, &sep, &show, &quit])?;
            let mut tray = TrayIconBuilder::new()
                .tooltip("Viola")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quit" => app.exit(0),
                    "show" => show_main(app),
                    id => {
                        // oynatma eylemleri arayüzdeki ses motoruna gider
                        let _ = app.emit("tray-action", id.to_string());
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<CloseToTray>().0.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            set_close_to_tray,
            library::get_folders,
            library::add_folder,
            library::remove_folder,
            library::scan_music,
            library::get_cover,
            library::delete_files,
            sync::sync_status,
            sync::sync_pair_start,
            sync::sync_pair_cancel,
            sync::sync_unpair,
            sync::sync_phoneix_enable,
            sync::sync_phoneix_disable,
            sync::sync_reply,
            sync::peer_reply,
            sync::phoneix_send,
            sync::phoneix_request,
            sync::sync_set_auto_phoneix,
            sync::phoneix_status,
            downloader::dl_tools_status,
            downloader::dl_tools_install,
            downloader::dl_resolve,
            downloader::dl_search,
            downloader::dl_start,
            downloader::dl_cancel,
            downloader::dl_save_cover,
            stream::stream_open,
        ])
        .build(tauri::generate_context!())
        .expect("Viola başlatılamadı")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<stream::StreamService>().stop();
            }
        });
}
