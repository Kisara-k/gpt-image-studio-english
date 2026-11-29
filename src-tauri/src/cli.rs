//! Each gpt-image-studio-cli command opens a named pipe to the running app.
//! If the app is closed, the command fails immediately.
//! The backend forwards commands through cli-request. The frontend handles generation, settings, and history, then replies with cli_respond.
//! - One command per connection. The CLI sends one line with tool and arguments. The app returns text, data, and files, or error.
//!   Progress lines can precede the result. For example, cli_progress reports task IDs after submission.
//! - The frontend calls cli_ready after registering its listener. Reload resets readiness and interrupts pending calls.
//! - Settings installs the bundled Skill. See skill.
//! - The CLI is available on Windows.
pub mod command;
#[cfg(windows)]
mod pipe;
pub mod skill;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{mpsc, oneshot};

/// Pending frontend replies include the final result and updates forwarded to the CLI.
struct Waiting {
    done: oneshot::Sender<Result<Value, String>>,
    progress: mpsc::UnboundedSender<String>,
}

/// Managed state tracks frontend readiness and pending commands.
#[derive(Default)]
pub struct Cli {
    ready: AtomicBool,
    pending: Mutex<HashMap<u64, Waiting>>,
    next_id: AtomicU64,
}

impl Cli {
    /// Reload drops requests the old page can no longer answer. Waiters receive an interruption error.
    pub fn reset(&self) {
        self.ready.store(false, Ordering::SeqCst);
        self.pending
            .lock()
            .unwrap_or_else(|err| err.into_inner())
            .clear();
    }
}

/// Start accepting CLI connections at startup. If the pipe name is already in use, log it and leave the app running.
pub fn start(app: &AppHandle) {
    #[cfg(windows)]
    {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut listener = match pipe::Listener::bind() {
                Ok(listener) => listener,
                Err(err) => {
                    log::warn!(
                        "Could not create the CLI pipe. The CLI cannot contact the app: {err}"
                    );
                    return;
                }
            };
            loop {
                match listener.accept().await {
                    Ok(Some(conn)) => {
                        tauri::async_runtime::spawn(serve(app.clone(), conn));
                    }
                    Ok(None) => {}
                    Err(err) => {
                        log::warn!("The CLI pipe could not accept another connection: {err}");
                        return;
                    }
                }
            }
        });
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(windows)]
async fn serve(app: AppHandle, conn: tokio::net::windows::named_pipe::NamedPipeServer) {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    let (read, mut write) = tokio::io::split(conn);
    let mut line = Vec::new();
    if BufReader::new(read)
        .read_until(b'\n', &mut line)
        .await
        .is_err()
    {
        return;
    }
    let (tx, mut rx) = mpsc::unbounded_channel();
    let reply = async {
        match serde_json::from_slice::<Value>(&line) {
            Ok(request) => call(&app, request, tx).await,
            Err(err) => json!({ "error": format!("Unrecognized request: {err}") }),
        }
    };
    tokio::pin!(reply);
    // If the CLI disconnects first, such as after Ctrl+C, the app still finishes the task.
    let reply = loop {
        tokio::select! {
            reply = &mut reply => break reply,
            Some(text) = rx.recv() => {
                let mut out = json!({ "progress": text }).to_string().into_bytes();
                out.push(b'\n');
                let _ = write.write_all(&out).await;
            }
        }
    };
    let mut out = reply.to_string().into_bytes();
    out.push(b'\n');
    let _ = write.write_all(&out).await;
}

async fn call(app: &AppHandle, request: Value, progress: mpsc::UnboundedSender<String>) -> Value {
    let cli = app.state::<Cli>();
    if !cli.ready.load(Ordering::SeqCst) {
        return json!({ "error": "GPT Image Studio is still loading. Try again shortly" });
    }
    let id = cli.next_id.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = oneshot::channel();
    cli.pending
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .insert(id, Waiting { done: tx, progress });
    let payload = json!({ "id": id, "tool": request["tool"], "arguments": request["arguments"] });
    if let Err(err) = app.emit_to("main", "cli-request", payload) {
        cli.pending
            .lock()
            .unwrap_or_else(|err| err.into_inner())
            .remove(&id);
        return json!({ "error": format!("Could not reach the main app window: {err}") });
    }
    match rx.await {
        Ok(Ok(result)) => result,
        Ok(Err(message)) => json!({ "error": message }),
        Err(_) => {
            json!({ "error": "The app reloaded and interrupted the command. Started tasks may continue. Run history to check" })
        }
    }
}

/// The frontend is registering or removing the cli-request listener.
#[tauri::command]
pub fn cli_ready(ready: bool, cli: State<'_, Cli>) {
    cli.ready.store(ready, Ordering::SeqCst);
}

/// Forward one line of progress from a running cli-request to the CLI.
#[tauri::command]
pub fn cli_progress(id: u64, text: String, cli: State<'_, Cli>) {
    if let Some(waiting) = cli
        .pending
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .get(&id)
    {
        let _ = waiting.progress.send(text);
    }
}

/// Return the final cli-request result. A nonempty error means the command failed.
#[tauri::command]
pub fn cli_respond(id: u64, result: Option<Value>, error: Option<String>, cli: State<'_, Cli>) {
    let waiting = cli
        .pending
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .remove(&id);
    if let Some(waiting) = waiting {
        let _ = waiting.done.send(match (result, error) {
            (Some(result), None) => Ok(result),
            (_, error) => Err(error.unwrap_or_else(|| "No result from the frontend".into())),
        });
    }
}
