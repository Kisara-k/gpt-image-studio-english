//! Tauri commands backing dbTauri.ts.
//! Perform filesystem IO and lock waits in the blocking pool so neither the main thread nor async workers stall.
use std::collections::HashMap;
use std::sync::Arc;

use tauri::http::HeaderMap;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;

use super::images::encode_file;
use super::{
    Doc, FileMeta, ImageStat, Kind, Result, Storage, StorageError, StorageInfo, StorageState,
    CONVERSATIONS, TASKS,
};

const SOURCES: [&str; 3] = ["upload", "generated", "mask"];

async fn run<T: Send + 'static>(
    state: State<'_, StorageState>,
    f: impl FnOnce(&Storage) -> Result<T> + Send + 'static,
) -> Result<T> {
    let storage: Arc<Storage> = state.0.clone()?;
    tauri::async_runtime::spawn_blocking(move || f(&storage))
        .await
        .map_err(|err| {
            StorageError::new(
                "io",
                format!("The storage operation ended unexpectedly: {err}"),
            )
        })?
}

fn header(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
}

/// Ignore invalid numeric metadata from imports without losing the image.
fn number_header(headers: &HeaderMap, name: &str) -> Option<i64> {
    header(headers, name)?
        .parse::<f64>()
        .ok()
        .filter(|n| n.is_finite())
        .map(|n| n.round() as i64)
}

/// The raw body contains the file and x-* headers contain metadata.
async fn put_from_request(
    state: State<'_, StorageState>,
    request: Request<'_>,
    kind: Kind,
) -> Result<()> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(StorageError::new(
            "invalid_argument",
            "The request body must be binary",
        ));
    };
    let headers = request.headers();
    let meta = FileMeta {
        // The frontend uses encodeURIComponent so IDs can include arbitrary characters.
        id: percent_encoding::percent_decode_str(&header(headers, "x-id").unwrap_or_default())
            .decode_utf8()
            .map_err(|_| StorageError::new("invalid_argument", "x-id is not valid UTF-8"))?
            .into_owned(),
        mime: match headers.get("x-mime") {
            None => return Err(StorageError::new("invalid_argument", "Missing x-mime")),
            Some(v) => v
                .to_str()
                .map_err(|_| {
                    StorageError::new(
                        "invalid_argument",
                        "x-mime must contain only ASCII characters",
                    )
                })?
                .to_string(),
        },
        width: number_header(headers, "x-width"),
        height: number_header(headers, "x-height"),
        source: header(headers, "x-source").filter(|s| SOURCES.contains(&s.as_str())),
        created_at: number_header(headers, "x-created-at"),
        thumbnail_version: number_header(headers, "x-thumbnail-version"),
    };
    // Copy the borrowed IPC body before moving it to a blocking thread.
    let bytes = bytes.clone();
    run(state, move |s| s.put_file(kind, &meta, &bytes)).await
}

#[tauri::command]
pub async fn tasks_get_all(state: State<'_, StorageState>) -> Result<Response> {
    run(state, |s| s.docs_get_all(TASKS))
        .await
        .map(Response::new)
}

#[tauri::command]
pub async fn task_put(state: State<'_, StorageState>, id: String, data: String) -> Result<()> {
    run(state, move |s| s.doc_put(TASKS, &Doc { id, data })).await
}

#[tauri::command]
pub async fn task_delete(state: State<'_, StorageState>, id: String) -> Result<()> {
    run(state, move |s| s.doc_delete(TASKS, &id)).await
}

#[tauri::command]
pub async fn tasks_clear(state: State<'_, StorageState>) -> Result<()> {
    run(state, |s| s.docs_clear(TASKS)).await
}

#[tauri::command]
pub async fn tasks_commit_deletion(
    state: State<'_, StorageState>,
    deleted_ids: Vec<String>,
    tasks: Vec<Doc>,
    conversations: Vec<Doc>,
) -> Result<()> {
    run(state, move |s| {
        s.commit_task_deletion(&deleted_ids, &tasks, &conversations)
    })
    .await
}

#[tauri::command]
pub async fn conversations_get_all(state: State<'_, StorageState>) -> Result<Response> {
    run(state, |s| s.docs_get_all(CONVERSATIONS))
        .await
        .map(Response::new)
}

#[tauri::command]
pub async fn conversation_put(
    state: State<'_, StorageState>,
    id: String,
    data: String,
) -> Result<()> {
    run(state, move |s| s.doc_put(CONVERSATIONS, &Doc { id, data })).await
}

#[tauri::command]
pub async fn conversations_clear(state: State<'_, StorageState>) -> Result<()> {
    run(state, |s| s.docs_clear(CONVERSATIONS)).await
}

#[tauri::command]
pub async fn conversations_replace(
    state: State<'_, StorageState>,
    conversations: Vec<Doc>,
) -> Result<()> {
    run(state, move |s| s.replace_conversations(&conversations)).await
}

#[tauri::command]
pub async fn image_get(state: State<'_, StorageState>, id: String) -> Result<Response> {
    run(state, move |s| s.get_file(Kind::Image, &id))
        .await
        .map(|found| Response::new(encode_file(found)))
}

#[tauri::command]
pub async fn image_meta(state: State<'_, StorageState>, id: String) -> Result<Option<FileMeta>> {
    run(state, move |s| s.image_meta(&id)).await
}

#[tauri::command]
pub async fn image_dimensions_update(
    state: State<'_, StorageState>,
    id: String,
    width: i64,
    height: i64,
) -> Result<bool> {
    run(state, move |s| {
        s.update_image_dimensions(&id, width, height)
    })
    .await
}

#[tauri::command]
pub async fn image_put(state: State<'_, StorageState>, request: Request<'_>) -> Result<()> {
    put_from_request(state, request, Kind::Image).await
}

#[tauri::command]
pub async fn image_delete(state: State<'_, StorageState>, id: String) -> Result<()> {
    run(state, move |s| s.delete_image(&id)).await
}

#[tauri::command]
pub async fn images_clear(state: State<'_, StorageState>) -> Result<()> {
    run(state, |s| s.clear_images()).await
}

#[tauri::command]
pub async fn image_ids(
    state: State<'_, StorageState>,
    include_thumbnails: Option<bool>,
) -> Result<Vec<String>> {
    run(state, move |s| {
        s.image_ids(include_thumbnails.unwrap_or(false))
    })
    .await
}

#[tauri::command]
pub async fn image_paths(
    state: State<'_, StorageState>,
    ids: Vec<String>,
) -> Result<Vec<Option<String>>> {
    run(state, move |s| s.image_paths(&ids)).await
}

#[tauri::command]
pub async fn image_stats(state: State<'_, StorageState>) -> Result<Vec<ImageStat>> {
    run(state, |s| s.image_stats()).await
}

#[tauri::command]
pub async fn thumbnail_get(state: State<'_, StorageState>, id: String) -> Result<Response> {
    run(state, move |s| s.get_file(Kind::Thumbnail, &id))
        .await
        .map(|found| Response::new(encode_file(found)))
}

#[tauri::command]
pub async fn thumbnail_put(state: State<'_, StorageState>, request: Request<'_>) -> Result<()> {
    put_from_request(state, request, Kind::Thumbnail).await
}

#[tauri::command]
pub async fn kv_get_all(state: State<'_, StorageState>) -> Result<HashMap<String, String>> {
    run(state, |s| s.kv_get_all()).await
}

#[tauri::command]
pub async fn kv_set(state: State<'_, StorageState>, key: String, value: String) -> Result<()> {
    run(state, move |s| s.kv_set(&key, &value)).await
}

#[tauri::command]
pub async fn kv_remove(state: State<'_, StorageState>, key: String) -> Result<()> {
    run(state, move |s| s.kv_remove(&key)).await
}

#[tauri::command]
pub async fn storage_info(state: State<'_, StorageState>) -> Result<StorageInfo> {
    run(state, |s| s.info()).await
}

/// Open only the data folder. The frontend cannot pass an arbitrary path.
#[tauri::command]
pub async fn storage_open_dir(state: State<'_, StorageState>) -> Result<()> {
    run(state, |s| {
        tauri_plugin_opener::open_path(s.root(), None::<&str>).map_err(|err| {
            StorageError::new("io", format!("Could not open the data folder: {err}"))
        })
    })
    .await
}
