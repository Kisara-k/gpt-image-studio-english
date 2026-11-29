mod cli;
mod close_watch;
mod data_dir;
mod diagnostics;
mod files;
mod http;
mod migrate;
mod proxy;
mod storage;
mod update;

use tauri::Manager;

/// CLI entry point used by src/bin/cli.rs. See cli::command.
pub fn run_cli() -> std::process::ExitCode {
    cli::command::run()
}

pub fn run() {
    // Resolve the data folder and complete migration before initializing logging, storage, or WebView2.
    data_dir::prepare();
    // reqwest is built without a bundled crypto backend for API requests and updates. Install the shared ring provider.
    let _ = rustls::crypto::ring::default_provider().install_default();
    tauri::Builder::default()
        // Register single-instance first so a second instance focuses the existing main window and exits.
        // With the deep-link feature, the second instance forwards its link to the plugin for frontend import.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let Some(win) = app.get_webview_window("main") else {
                return;
            };
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }))
        // Register logging after single-instance so two processes cannot write the same log.
        .plugin(diagnostics::plugin())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        // Rust save commands use the dialog plugin. The frontend has no plugin permissions.
        .plugin(tauri_plugin_dialog::init())
        // Use the decorations set by tauri.conf.json so saved window state cannot restore system chrome over TitleBar.tsx.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        .difference(tauri_plugin_window_state::StateFlags::DECORATIONS),
                )
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        // The plugin replaces window.Notification, so the frontend can use the standard Web Notification API.
        .plugin(tauri_plugin_notification::init())
        // Rust update commands use the plugin. The frontend has no plugin permissions.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            storage::commands::tasks_get_all,
            storage::commands::task_put,
            storage::commands::task_delete,
            storage::commands::tasks_clear,
            storage::commands::tasks_commit_deletion,
            storage::commands::conversations_get_all,
            storage::commands::conversation_put,
            storage::commands::conversations_clear,
            storage::commands::conversations_replace,
            storage::commands::image_get,
            storage::commands::image_meta,
            storage::commands::image_dimensions_update,
            storage::commands::image_put,
            storage::commands::image_delete,
            storage::commands::images_clear,
            storage::commands::image_ids,
            storage::commands::image_paths,
            storage::commands::image_stats,
            storage::commands::thumbnail_get,
            storage::commands::thumbnail_put,
            storage::commands::kv_get_all,
            storage::commands::kv_set,
            storage::commands::kv_remove,
            storage::commands::storage_info,
            storage::commands::storage_open_dir,
            data_dir::data_dir_notice,
            data_dir::data_dir_pick,
            data_dir::data_dir_change,
            diagnostics::log_set_enabled,
            diagnostics::log_open_dir,
            files::save_file,
            files::save_dir_pick,
            files::save_dir_begin,
            files::save_write,
            files::save_commit,
            files::save_abort,
            files::download_dir_get,
            files::download_dir_pick,
            files::download_dir_use,
            files::download_dir_open,
            files::download_dir_migrate,
            http::http_send,
            http::http_read,
            http::http_cancel,
            proxy::proxy_get,
            proxy::proxy_set,
            update::update_ready,
            update::update_download,
            update::update_install,
            close_watch::close_ack,
            cli::cli_ready,
            cli::cli_progress,
            cli::cli_respond,
            cli::skill::skill_info,
            cli::skill::skill_install,
            cli::skill::skill_remove,
            cli::skill::skill_open_dir,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                close_watch::on_close_requested(window);
            }
        })
        .manage(files::SaveDirs::default())
        .manage(files::Writes::default())
        .manage(files::MigrateSource::default())
        .manage(data_dir::PickedDir::default())
        .manage(http::Requests::default())
        .manage(cli::Cli::default())
        // Reload closes pending requests and removes unfinished saves because the previous page cannot finish them.
        // It also interrupts CLI commands waiting for that frontend to reply.
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                webview.state::<http::Requests>().clear();
                webview.state::<files::Writes>().clear();
                webview.state::<cli::Cli>().reset();
            }
        })
        .setup(|app| {
            data_dir::log_notice();
            // NSIS registers the protocol for installed builds. Development builds register only when GPT_IMAGE_STUDIO_REGISTER_DEEP_LINK is set.
            // Development registration points the HKCU protocol entry at the current dev executable.
            // Reinstall the release or remove HKCU\Software\Classes\gpt-image-studio to undo the development registration.
            #[cfg(all(debug_assertions, windows))]
            if std::env::var_os("GPT_IMAGE_STUDIO_REGISTER_DEEP_LINK").is_some() {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(err) = app.deep_link().register_all() {
                    log::error!("Could not register the deep link protocol: {err}");
                }
            }
            // Initialize storage before creating the main window because the frontend immediately reads tasks and images.
            let state = storage::init();
            // Put WebView2 under the data folder's webview/ subdirectory. Fall back to its normal location if the data folder is unavailable.
            let webview_dir = state
                .0
                .as_ref()
                .ok()
                .map(|s| s.root().join("webview"))
                .filter(|dir| match std::fs::create_dir_all(dir) {
                    Ok(()) => true,
                    Err(err) => {
                        log::warn!("Could not create the WebView data folder. Using the default location: {err}");
                        false
                    }
                });
            // Apply proxy settings before creating the window so the first frontend request uses them.
            app.manage(proxy::Proxy::load(&state));
            app.manage(state);
            cli::start(app.handle());
            let info = app.package_info().clone();
            tauri::async_runtime::spawn_blocking(move || {
                update::cleanup(&info.name, &info.version)
            });
            // WebView2 starts with a white background, which can flash on a dark desktop.
            // Set the initial window background to the body's light or dark color before the WebView appears.
            // Fall back to the light color if the theme query fails.
            #[cfg(windows)]
            let dark = windows_registry::CURRENT_USER
                .open(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
                .and_then(|key| key.get_u32("AppsUseLightTheme"))
                .is_ok_and(|light| light == 0);
            #[cfg(not(windows))]
            let dark = false;
            let bg = if dark {
                tauri::window::Color(3, 7, 18, 255)
            } else {
                tauri::window::Color(249, 250, 251, 255)
            };
            // Create the main window in code so new window requests can be intercepted.
            // Open external links in the system browser and deny other target="_blank" and window.open requests to avoid unmanaged WebView2 windows.
            let builder = tauri::WebviewWindowBuilder::from_config(
                app.handle(),
                &app.config().app.windows[0],
            )?
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .background_color(bg);
            match webview_dir {
                Some(dir) => builder.data_directory(dir).build()?,
                None => builder.build()?,
            };
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Could not start the app")
        // Clean up temporary saves in the exit handler because managed state is not dropped at normal app exit.
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<files::Writes>().clear();
            }
        })
}
