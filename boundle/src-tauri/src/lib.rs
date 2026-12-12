pub mod admin_service;
pub mod commands;
pub mod db;
pub mod models;

use commands::AppState;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, RunEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

struct ManagedServers(Arc<Mutex<Vec<Child>>>);

fn http_ok(port: u16, path: &str) -> bool {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(200)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
    let req = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 64];
    matches!(stream.read(&mut buf), Ok(n) if n > 0 && std::str::from_utf8(&buf[..n]).unwrap_or("").contains("200"))
}

fn find_bundleforge_root() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors().skip(1) {
            if ancestor.join("package.json").is_file() && ancestor.join("vite.config.ts").is_file()
            {
                return Some(ancestor.to_path_buf());
            }
        }
    }
    let compile_root = Path::new(env!("CARGO_MANIFEST_DIR")).parent()?;
    if compile_root.join("package.json").is_file() {
        return Some(compile_root.to_path_buf());
    }
    None
}

fn spawn_local_servers_async(slot: Arc<Mutex<Vec<Child>>>) {
    std::thread::spawn(move || {
        let Some(bf_root) = find_bundleforge_root() else {
            return;
        };

        // 1. BundleForge Node/Vite API (port 5173)
        if !http_ok(5173, "/api/ai/status") {
            #[cfg(target_os = "windows")]
            let mut cmd = {
                let mut c = Command::new("cmd");
                c.args([
                    "/C",
                    "npm.cmd",
                    "run",
                    "dev",
                    "--",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "5173",
                    "--strictPort",
                ]);
                c.creation_flags(CREATE_NO_WINDOW);
                c
            };

            #[cfg(not(target_os = "windows"))]
            let mut cmd = {
                let mut c = Command::new("npm");
                c.args([
                    "run",
                    "dev",
                    "--",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "5173",
                    "--strictPort",
                ]);
                c
            };

            if let Ok(child) = cmd
                .current_dir(&bf_root)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                if let Ok(mut guard) = slot.lock() {
                    guard.push(child);
                }
            }
        }

        // 2. CROWDOS Research & Optimization FastAPI backend (port 8000)
        if !http_ok(8000, "/api/health") {
            if let Some(repo_root) = bf_root.parent() {
                if repo_root.join("backend").join("main.py").is_file() {
                    let venv_py = repo_root.join(".venv").join("Scripts").join("python.exe");
                    let py_bin = if venv_py.is_file() {
                        venv_py.to_string_lossy().to_string()
                    } else {
                        "python".to_string()
                    };

                    let mut cmd = Command::new(&py_bin);
                    cmd.args([
                        "-m",
                        "uvicorn",
                        "backend.main:app",
                        "--host",
                        "127.0.0.1",
                        "--port",
                        "8000",
                    ])
                    .current_dir(repo_root)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());

                    #[cfg(target_os = "windows")]
                    cmd.creation_flags(CREATE_NO_WINDOW);

                    if let Ok(child) = cmd.spawn() {
                        if let Ok(mut guard) = slot.lock() {
                            guard.push(child);
                        }
                    }
                }
            }
        }
    });
}

fn stop_server(child: &mut Child) {
    #[cfg(target_os = "windows")]
    {
        let mut kill = Command::new("taskkill");
        kill.args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        let _ = kill.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let server_slot = Arc::new(Mutex::new(Vec::new()));
    spawn_local_servers_async(Arc::clone(&server_slot));

    let app = tauri::Builder::default()
        .setup(move |app| {
            let db_path: PathBuf = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from(".bundleforge"))
                .join("bundleforge.sqlite3");

            let pool = tauri::async_runtime::block_on(db::init_pool(&db_path))
                .expect("Failed to initialize BundleForge SQLite database");

            app.manage(AppState { pool });
            app.manage(ManagedServers(server_slot));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::admin_bootstrap_state,
            commands::admin_sync_workspaces,
            commands::admin_get_overview,
            commands::admin_list_resources,
            commands::admin_get_dependencies,
            commands::admin_update_idea,
            commands::admin_duplicate_idea,
            commands::admin_update_bundle,
            commands::admin_duplicate_bundle,
            commands::admin_archive_bundle,
            commands::admin_delete_resource,
            commands::admin_restore_resource,
            commands::admin_purge_trash_item,
            commands::admin_empty_trash,
            commands::admin_bulk_operation,
            commands::admin_list_trash,
            commands::admin_get_activity_log,
            commands::admin_list_members,
            commands::admin_set_active_actor,
            commands::admin_manage_permissions,
            commands::admin_remove_member,
            commands::admin_export_resources,
            commands::admin_preview_import,
            commands::admin_import_resources,
        ])
        .build(tauri::generate_context!())
        .expect("error while building BundleForge Tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(servers) = app_handle.try_state::<ManagedServers>() {
                if let Ok(mut guard) = servers.0.lock() {
                    for mut child in guard.drain(..) {
                        stop_server(&mut child);
                    }
                }
            }
        }
    });
}
