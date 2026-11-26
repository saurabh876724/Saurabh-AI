use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, RunEvent};

const BACKEND_ADDR: &str = "127.0.0.1:8000";
const STARTUP_TIMEOUT: Duration = Duration::from_secs(60);

/// The backend process this shell started, if any. Killed when the app exits.
struct Backend(Mutex<Option<Child>>);

/// True once something on the port answers an HTTP request.
///
/// A bare TCP connect is not enough: the port can be bound by an unrelated
/// process, and the window would then load a stranger's page.
fn backend_answers() -> bool {
    let Ok(mut stream) = TcpStream::connect(BACKEND_ADDR) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(900)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(900)));
    let request = format!("GET /api/health HTTP/1.1\r\nHost: {BACKEND_ADDR}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut response = String::new();
    if stream.read_to_string(&mut response).is_err() {
        return false;
    }
    response.starts_with("HTTP/1.1 ") || response.starts_with("HTTP/1.0 ")
}

fn is_project_root(path: &Path) -> bool {
    path.join("backend").join("app").join("main.py").is_file()
}

/// Where the Python backend lives: an explicit override, the bundled resources,
/// or the checkout the executable was launched from.
fn project_root(resource_dir: Option<PathBuf>) -> Option<PathBuf> {
    if let Ok(home) = std::env::var("SAURABH_AI_HOME") {
        let path = PathBuf::from(home);
        if is_project_root(&path) {
            return Some(path);
        }
    }
    if let Some(path) = resource_dir {
        if is_project_root(&path) {
            return Some(path);
        }
    }
    let mut dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    for _ in 0..8 {
        if is_project_root(&dir) {
            return Some(dir);
        }
        if !dir.pop() {
            break;
        }
    }
    None
}

fn python_executable(root: &Path) -> PathBuf {
    for candidate in [
        root.join("backend/.venv/Scripts/python.exe"),
        root.join("backend/.venv/bin/python"),
    ] {
        if candidate.is_file() {
            return candidate;
        }
    }
    PathBuf::from("python")
}

fn spawn_backend(root: &Path) -> std::io::Result<Child> {
    let mut command = Command::new(python_executable(root));
    command
        .args([
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            "8000",
        ])
        .current_dir(root.join("backend"))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    command.spawn()
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(Backend(Mutex::new(None)));
            let resource_dir = app.path().resource_dir().ok();
            let handle = app.handle().clone();

            // The window stays hidden until the API is reachable, so the first
            // paint is the real app rather than a connection error.
            std::thread::spawn(move || {
                if !backend_answers() {
                    match project_root(resource_dir).map(|root| spawn_backend(&root)) {
                        Some(Ok(child)) => {
                            *handle.state::<Backend>().0.lock().unwrap() = Some(child);
                        }
                        Some(Err(error)) => {
                            eprintln!("could not start the backend: {error}");
                        }
                        None => {
                            eprintln!("no backend found; set SAURABH_AI_HOME to the project folder");
                        }
                    }
                }

                let deadline = Instant::now() + STARTUP_TIMEOUT;
                while Instant::now() < deadline && !backend_answers() {
                    std::thread::sleep(Duration::from_millis(300));
                }
                let ready = backend_answers();

                if let Some(window) = handle.get_webview_window("main") {
                    if !ready {
                        let _ = window.set_title("Saurabh AI — backend not running on 127.0.0.1:8000");
                    }
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Saurabh AI")
        .run(|handle, event| {
            if matches!(event, RunEvent::Exit) {
                if let Some(mut child) = handle.state::<Backend>().0.lock().unwrap().take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        });
}