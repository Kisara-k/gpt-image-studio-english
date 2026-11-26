//! The CLI parses arguments and connects to the running app through the named pipe.
//! It runs the same operations as the interface and prints text or JSON. See pipe.
//! - Each command uses one connection. Print task IDs to stderr after submission. Started tasks continue if the command is interrupted.
//! - Resolve relative --image paths against the working directory and send files to the app as data URLs.
//!   Returned image paths point into the app data folder. --output copies the images to a separate folder.
//! - --json emits one line and escapes non-ASCII as \uXXXX. Errors always go to stderr.
//! - Exit codes: 0 success, 1 app unavailable or command failed, 2 invalid usage.
use std::ffi::OsString;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use base64::Engine;
use serde_json::{json, Map, Value};

const USAGE: &str = "Usage:
  gpt-image-studio generate <prompt> [--prompt <prompt>]... [--image <image>]... [--size <dimensions>]
                            [--aspect-ratio <ratio>] [--resolution <tier>]
                            [--quality <quality>] [--complexity auto|low|medium|high] [-n <count>]
                            [--format png|jpeg|webp|svg|gif] [--frames <2-16>] [--frame-duration <20-2000>]
                            [--compression <0-100>] [--moderation auto|low] [--transparent] [--output <folder>] [--json]
  gpt-image-studio history [<task-id>...] [--limit <count>] [--offset <count>] [--json]
  gpt-image-studio image <image-id-or-task-id> [--output <folder>] [--json]
  gpt-image-studio result delete <task-id> <result-index> [--json]
  gpt-image-studio settings [--json]
  gpt-image-studio parameters [--profile <profile-id>] [--model <model-id>] [--all]
                              [--format <format>] [--with-images] [--json]
  gpt-image-studio settings set <key> <value> [--json]
  gpt-image-studio profile use <profile-id> [--json]
  gpt-image-studio profile save <JSON> [--id <profile-id>] [--activate | --no-activate] [--json]
  gpt-image-studio profile delete <profile-id> [--json]
  gpt-image-studio provider save <JSON> [--id <provider-id>] [--json]
  gpt-image-studio provider delete <provider-id> [--json]

  Keep GPT Image Studio open to generate images, view history, or change settings.
  generate uses the active API profile and saves the requested parameter values in the app.
  It prints task IDs on submission and image paths after completion.
  Repeat --prompt to submit a batch. Repeat --image for reference paths or saved image IDs.
  Reference limits depend on the model. Requests above the limit do not create tasks.
  Quality values: auto, low, medium, high, xhigh, max. --output copies results to a folder.
  Pass task IDs to history to show just those tasks.
  Aspect ratio and resolution values depend on the profile. Use them separately from --size.
  The outputs field in history lists actual dimensions and one-based result indices.
  result delete removes an image or a failed result. To delete the last result, delete its task in the app.
  Run history again after deleting a result to see the updated indices.
  parameters shows values, available options, and disabled reasons for the active profile.
  Use --all for all profiles and models, --with-images for editing, and --format for a specific format.
  settings set accepts setting names, params.<name>, proxy.mode, and proxy.url.
  Values are read as JSON when valid, or as strings otherwise.
  Use - for <JSON> to read from stdin. profile save creates and activates a profile when --id is omitted.
  --json outputs JSON with non-ASCII characters escaped as \\uXXXX.
  Exit codes: 0 success, 1 command failed, 2 usage error.";

#[derive(Debug, PartialEq)]
pub struct Command {
    /// Operation name used by the frontend CLI bridge in src/lib/cliBridge.ts.
    pub tool: &'static str,
    pub arguments: Map<String, Value>,
    pub json: bool,
    pub output: Option<PathBuf>,
}

/// History image IDs are 64-character SHA-256 hex strings.
fn is_image_id(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

fn text(v: OsString, what: &str) -> Result<String, String> {
    v.into_string()
        .map_err(|_| format!("{what} contains invalid characters"))
}

/// Read "-" from stdin. Parse any other argument as a JSON object.
fn read_object(
    arg: String,
    read_stdin: impl FnOnce() -> io::Result<String>,
) -> Result<Value, String> {
    let raw = if arg == "-" {
        read_stdin().map_err(|err| format!("Could not read stdin: {err}"))?
    } else {
        arg
    };
    match serde_json::from_str::<Value>(raw.trim_start_matches('\u{feff}')) {
        Ok(v) if v.is_object() => Ok(v),
        Ok(_) => Err("<JSON> must be an object".into()),
        Err(err) => Err(format!("Could not parse <JSON>: {err}")),
    }
}

/// Encode local reference images as data URLs. Resolve relative paths from the working directory and forward image IDs as given.
fn reference_image(item: &str, cwd: &Path) -> Result<Value, String> {
    if is_image_id(item) || item.starts_with("data:") {
        return Ok(Value::String(item.into()));
    }
    let path = cwd.join(item);
    let mime = match path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        _ => {
            return Err(format!(
                "Unsupported reference image format (use PNG, JPEG, WebP, or GIF): {item}"
            ))
        }
    };
    let bytes = std::fs::read(&path)
        .map_err(|err| format!("Could not read reference image {}: {err}", path.display()))?;
    Ok(Value::String(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )))
}

fn need(words: &mut impl Iterator<Item = String>, what: &str) -> Result<String, String> {
    words.next().ok_or_else(|| format!("Missing {what}"))
}

/// Parse args after the executable name.
pub fn parse(
    args: impl IntoIterator<Item = OsString>,
    cwd: &Path,
    read_stdin: impl FnOnce() -> io::Result<String>,
) -> Result<Command, String> {
    let mut args = args.into_iter();
    let cmd = args
        .next()
        .map(|a| text(a, "command"))
        .transpose()?
        .unwrap_or_default();
    let mut words = Vec::new();
    let mut opts: Vec<(String, Option<OsString>)> = Vec::new();
    let mut json = false;
    const FLAGS: [&str; 5] = [
        "--transparent",
        "--activate",
        "--no-activate",
        "--all",
        "--with-images",
    ];
    while let Some(arg) = args.next() {
        let flag = arg.to_string_lossy().into_owned();
        if flag == "--json" {
            json = true;
        } else if FLAGS.contains(&flag.as_str()) {
            opts.push((flag, None));
        } else if flag.starts_with("--") || flag == "-n" {
            let value = args
                .next()
                .ok_or_else(|| format!("Missing value after {flag}"))?;
            opts.push((flag, Some(value)));
        } else {
            words.push(text(arg, "argument")?);
        }
    }
    let allowed: &[&str] = match (cmd.as_str(), words.first().map(String::as_str)) {
        ("generate", _) => &[
            "--prompt",
            "--image",
            "--size",
            "--aspect-ratio",
            "--resolution",
            "--quality",
            "--complexity",
            "-n",
            "--format",
            "--frames",
            "--frame-duration",
            "--compression",
            "--moderation",
            "--transparent",
            "--output",
        ],
        ("history", _) => &["--limit", "--offset"],
        ("parameters", _) => &["--profile", "--model", "--all", "--format", "--with-images"],
        ("image", _) => &["--output"],
        ("profile", Some("save")) => &["--id", "--activate", "--no-activate"],
        ("provider", Some("save")) => &["--id"],
        _ => &[],
    };
    if let Some((flag, _)) = opts
        .iter()
        .find(|(flag, _)| !allowed.contains(&flag.as_str()))
    {
        return Err(format!("Unknown option: {flag}"));
    }

    let mut a = Map::new();
    let mut output = None;
    let mut prompts = Vec::new();
    let mut images = Vec::new();
    let int = |flag: &str, v: &str, min: i64, max: i64| {
        v.parse::<i64>()
            .ok()
            .filter(|n| (min..=max).contains(n))
            .ok_or_else(|| format!("{flag} must be an integer from {min} to {max}"))
    };
    for (flag, value) in opts {
        let Some(value) = value else {
            match flag.as_str() {
                "--transparent" => a.insert("transparent_output".into(), true.into()),
                "--activate" => a.insert("activate".into(), true.into()),
                "--all" => a.insert("all".into(), true.into()),
                "--with-images" => a.insert("has_input_images".into(), true.into()),
                _ => a.insert("activate".into(), false.into()),
            };
            continue;
        };
        if flag == "--output" {
            output = Some(cwd.join(value));
            continue;
        }
        let value = text(value, &flag)?;
        let (key, value): (&str, Value) = match flag.as_str() {
            "--prompt" => {
                prompts.push(value);
                continue;
            }
            "--image" => {
                images.push(reference_image(&value, cwd)?);
                continue;
            }
            "--size" => ("size", value.into()),
            "--aspect-ratio" => ("aspect_ratio", value.into()),
            "--resolution" => ("resolution", value.into()),
            "--quality" => ("quality", value.into()),
            "--profile" => ("profile_id", value.into()),
            "--model" => ("model", value.into()),
            "--complexity" => ("complexity", value.into()),
            "--frames" => ("frame_count", int(&flag, &value, 2, 16)?.into()),
            "--frame-duration" => ("frame_duration_ms", int(&flag, &value, 20, 2000)?.into()),
            "-n" => ("n", int(&flag, &value, 1, 100)?.into()),
            "--format" => ("output_format", value.into()),
            "--compression" => ("output_compression", int(&flag, &value, 0, 100)?.into()),
            "--moderation" => ("moderation", value.into()),
            "--limit" => ("limit", int(&flag, &value, 1, 50)?.into()),
            "--offset" => ("offset", int(&flag, &value, 0, i64::MAX)?.into()),
            _ => ("id", value.into()),
        };
        a.insert(key.into(), value);
    }

    let mut words = words.into_iter();
    let tool = match cmd.as_str() {
        "generate" => {
            let first = (words.len() > 0).then(|| words.by_ref().collect::<Vec<_>>().join(" "));
            let prompts: Vec<_> = first
                .into_iter()
                .chain(prompts)
                .filter(|p| !p.trim().is_empty())
                .collect();
            if prompts.is_empty() {
                return Err("Provide a prompt".into());
            }
            a.insert("prompts".into(), prompts.into());
            if !images.is_empty() {
                a.insert("reference_images".into(), images.into());
            }
            "generate_image"
        }
        "parameters" => {
            if a.contains_key("all") && (a.contains_key("profile_id") || a.contains_key("model")) {
                return Err("Use --all separately from --profile and --model".into());
            }
            "get_parameters"
        }
        "history" => {
            let ids: Vec<String> = words.by_ref().collect();
            if !ids.is_empty() {
                a.insert("task_ids".into(), ids.into());
            }
            "list_history"
        }
        "image" => {
            let id = need(&mut words, "image ID or task ID")?;
            a.insert(
                if is_image_id(&id) {
                    "image_id"
                } else {
                    "task_id"
                }
                .into(),
                id.into(),
            );
            "get_image"
        }
        "result" => {
            let action = need(&mut words, "action (delete)")?;
            if action != "delete" {
                return Err(format!("Unknown action: result {action}"));
            }
            a.insert("task_id".into(), need(&mut words, "task ID")?.into());
            let index = need(&mut words, "result index")?;
            a.insert(
                "index".into(),
                int("result index", &index, 1, i32::MAX as i64)?.into(),
            );
            "delete_task_result"
        }
        "settings" => match words.next().as_deref() {
            None => "get_settings",
            Some("set") => {
                let key = need(&mut words, "setting key")?;
                let raw = need(&mut words, "setting value")?;
                let value = serde_json::from_str(&raw).unwrap_or(Value::String(raw));
                let (group, key) = match key.split_once('.') {
                    Some(("params", k)) => ("params", k.to_string()),
                    Some(("proxy", k)) => ("proxy", k.to_string()),
                    _ => ("settings", key),
                };
                a.insert(group.into(), json!({ key: value }));
                "update_settings"
            }
            Some(other) => return Err(format!("Unknown argument: {other}")),
        },
        "profile" | "provider" => {
            let action = need(&mut words, "action (save, delete, etc.)")?;
            match (cmd.as_str(), action.as_str()) {
                ("profile", "use") => {
                    a.insert(
                        "active_profile_id".into(),
                        need(&mut words, "profile ID")?.into(),
                    );
                    "update_settings"
                }
                (_, "save") => {
                    let body = read_object(need(&mut words, "<JSON>")?, read_stdin)?;
                    a.insert(
                        if cmd == "profile" {
                            "profile"
                        } else {
                            "provider"
                        }
                        .into(),
                        body,
                    );
                    if cmd == "profile" {
                        "save_api_profile"
                    } else {
                        "save_custom_provider"
                    }
                }
                (_, "delete") => {
                    a.insert("id".into(), need(&mut words, "ID")?.into());
                    if cmd == "profile" {
                        "delete_api_profile"
                    } else {
                        "delete_custom_provider"
                    }
                }
                _ => return Err(format!("Unknown action: {cmd} {action}")),
            }
        }
        "" => return Err("Provide a command".into()),
        _ => return Err(format!("Unknown command: {cmd}")),
    };
    if let Some(extra) = words.next() {
        return Err(format!("Unexpected argument: {extra}"));
    }
    Ok(Command {
        tool,
        arguments: a,
        json,
        output,
    })
}

/// Escape non-ASCII as \uXXXX. Use surrogate pairs outside the Basic Multilingual Plane.
fn ascii_json(value: &Value) -> String {
    let mut out = String::new();
    for c in value.to_string().chars() {
        if c.is_ascii() {
            out.push(c);
            continue;
        }
        let mut buf = [0u16; 2];
        for unit in c.encode_utf16(&mut buf) {
            out.push_str(&format!("\\u{unit:04x}"));
        }
    }
    out
}

/// Write to stdout. A reader closing the pipe early is a normal exit.
fn emit(text: &str) {
    let mut out = io::stdout().lock();
    let _ = writeln!(out, "{text}").and_then(|()| out.flush());
}

#[cfg(windows)]
async fn forward(tool: &str, args: &Map<String, Value>) -> Result<Value, String> {
    use std::io::ErrorKind;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    let pipe = match super::pipe::open().await {
        Ok(pipe) => pipe,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return Err("Open GPT Image Studio and try again".into());
        }
        Err(err) => return Err(format!("Could not connect to GPT Image Studio: {err}")),
    };
    let (read, mut write) = tokio::io::split(pipe);
    let mut request = json!({ "tool": tool, "arguments": args })
        .to_string()
        .into_bytes();
    request.push(b'\n');
    write
        .write_all(&request)
        .await
        .map_err(|err| format!("Could not send the command: {err}"))?;
    let mut read = BufReader::new(read);
    loop {
        let mut line = Vec::new();
        read.read_until(b'\n', &mut line)
            .await
            .map_err(|err| format!("Could not read the app reply: {err}"))?;
        if line.is_empty() {
            return Err("The app closed the connection before replying. It may have exited".into());
        }
        let reply: Value = serde_json::from_slice(&line)
            .map_err(|err| format!("Invalid reply from the app: {err}"))?;
        // Write progress to stderr and reserve stdout for the final result, as a single JSON line with --json.
        if let Some(text) = reply["progress"].as_str() {
            eprintln!("{text}");
            continue;
        }
        return match reply["error"].as_str() {
            Some(message) => Err(message.into()),
            None => Ok(reply),
        };
    }
}

#[cfg(not(windows))]
async fn forward(_tool: &str, _args: &Map<String, Value>) -> Result<Value, String> {
    Err("The CLI is available in the Windows desktop app".into())
}

/// Copy app images to dir using the supplied names, such as task-<task-id>-01.png, and return the copied paths.
fn copy_files(dir: &Path, files: &[Value]) -> Result<Vec<String>, String> {
    std::fs::create_dir_all(dir)
        .map_err(|err| format!("Could not create folder {}: {err}", dir.display()))?;
    files
        .iter()
        .filter_map(|f| Some((f["path"].as_str()?, f["name"].as_str()?)))
        .map(|(file, name)| {
            let from = Path::new(file);
            let to = dir.join(name);
            std::fs::copy(from, &to)
                .map_err(|err| format!("Could not copy {file} to {}: {err}", to.display()))?;
            Ok(to.to_string_lossy().into_owned())
        })
        .collect()
}

pub fn run() -> ExitCode {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    if args.is_empty() || args.iter().any(|a| a == "-h" || a == "--help") {
        emit(USAGE);
        return if args.is_empty() {
            ExitCode::from(2)
        } else {
            ExitCode::SUCCESS
        };
    }
    if args[0] == "--version" {
        emit(env!("CARGO_PKG_VERSION"));
        return ExitCode::SUCCESS;
    }
    let cwd = std::env::current_dir().unwrap_or_default();
    let cmd = match parse(args, &cwd, || io::read_to_string(io::stdin().lock())) {
        Ok(cmd) => cmd,
        Err(message) => {
            eprintln!("{message}. Run gpt-image-studio --help for usage");
            return ExitCode::from(2);
        }
    };
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(err) => {
            eprintln!("Could not start the async runtime: {err}");
            return ExitCode::from(1);
        }
    };
    let reply = runtime
        .block_on(forward(cmd.tool, &cmd.arguments))
        .and_then(|mut reply| {
            if let Some(dir) = &cmd.output {
                let files = reply["files"].as_array().cloned().unwrap_or_default();
                let copied = copy_files(dir, &files)?;
                reply["data"]["copied"] = copied.clone().into();
                let text = reply["text"].as_str().unwrap_or_default().to_string();
                let lines: Vec<_> = copied.iter().map(|p| format!("Copied to: {p}")).collect();
                reply["text"] = format!("{text}\n{}", lines.join("\n")).into();
            }
            Ok(reply)
        });
    match reply {
        Ok(reply) if cmd.json => emit(&ascii_json(&reply["data"])),
        Ok(reply) => emit(reply["text"].as_str().unwrap_or_default()),
        Err(message) => {
            eprintln!("{message}");
            return ExitCode::from(1);
        }
    }
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests;
