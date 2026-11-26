//! Originals and thumbnails use two-character filename buckets under images/ and thumbnails/. Metadata tables use the same names.
use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::sync::atomic::{AtomicU64, Ordering};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};

use super::{now_ms, Result, Storage, StorageError};

/// MIME value for verbatim non-Base64 data URLs, which the frontend reads back as text.
pub const RAW_DATA_URL_MIME: &str = "text/x-data-url";

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Image,
    Thumbnail,
}

impl Kind {
    /// Table and folder names match.
    fn name(self) -> &'static str {
        match self {
            Kind::Image => "images",
            Kind::Thumbnail => "thumbnails",
        }
    }
}

/// Serialized image metadata at the front of image_get and thumbnail_get responses.
#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMeta {
    #[serde(skip)]
    pub id: String,
    pub mime: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    /// Original images only.
    pub source: Option<String>,
    /// Original images only.
    pub created_at: Option<i64>,
    /// Thumbnails only.
    pub thumbnail_version: Option<i64>,
}

/// One image_stats entry.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageStat {
    pub id: String,
    pub bytes: i64,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub thumbnail_bytes: Option<i64>,
    pub thumbnail_version: Option<i64>,
}

/// Basename without extension. Use the frontend's SHA-256 IDs directly only when they contain 64 lowercase hex characters.
/// Also accept lowercase fallback-<16 hex characters> from hashDataUrlFallback. Hash any other ID, including arbitrary backup values.
/// Use h-<sha256> for those IDs. Lowercase files and buckets prevent collisions and wrong deletions on case-insensitive NTFS.
/// The same rules exclude directory traversal and reserved Windows names such as con and nul.
pub fn file_stem(id: &str) -> String {
    let is_hex = |s: &str| {
        s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    };
    let safe = (id.len() == 64 && is_hex(id))
        || id
            .strip_prefix("fallback-")
            .is_some_and(|rest| rest.len() == 16 && is_hex(rest));
    if safe {
        return id.to_string();
    }
    let hash: String = Sha256::digest(id.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("h-{hash}")
}

pub fn ext_for_mime(mime: &str) -> &'static str {
    let base = mime.split(';').next().unwrap_or("").trim();
    match base.to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        "image/bmp" => "bmp",
        "image/svg+xml" => "svg",
        RAW_DATA_URL_MIME => "txt",
        _ => "bin",
    }
}

/// Return a four-byte little-endian JSON length, the metadata JSON, and the file contents. Return empty bytes if absent.
pub fn encode_file(found: Option<(FileMeta, Vec<u8>)>) -> Vec<u8> {
    let Some((meta, bytes)) = found else {
        return Vec::new();
    };
    let json = serde_json::to_vec(&meta).expect("metadata serialization succeeds");
    let mut out = Vec::with_capacity(4 + json.len() + bytes.len());
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(&json);
    out.extend_from_slice(&bytes);
    out
}

fn remove_files(storage: &Storage, files: &[String]) {
    for file in files {
        match fs::remove_file(storage.root.join(file)) {
            Err(err) if err.kind() != ErrorKind::NotFound => {
                log::warn!("Could not delete file {file}: {err}")
            }
            _ => {}
        }
    }
}

fn query_file(conn: &Connection, kind: Kind, id: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        &format!("SELECT file FROM {} WHERE id = ?1", kind.name()),
        [id],
        |row| row.get(0),
    )
    .optional()
}

fn insert_row(conn: &Connection, kind: Kind, meta: &FileMeta, rel: &str, len: usize) -> Result<()> {
    match kind {
        Kind::Image => conn.execute(
            "INSERT OR REPLACE INTO images (id, mime, file, bytes, width, height, source, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                meta.id,
                meta.mime,
                rel,
                len as i64,
                meta.width,
                meta.height,
                meta.source,
                meta.created_at.unwrap_or_else(now_ms)
            ],
        )?,
        Kind::Thumbnail => conn.execute(
            "INSERT OR REPLACE INTO thumbnails (id, mime, file, width, height, version)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                meta.id,
                meta.mime,
                rel,
                meta.width,
                meta.height,
                meta.thumbnail_version
            ],
        )?,
    };
    Ok(())
}

impl Storage {
    /// Flush the temporary file first. Hold the lock through rename and database insert.
    /// A crash can leave an orphaned file but cannot commit a database row with no file.
    pub fn put_file(&self, kind: Kind, meta: &FileMeta, bytes: &[u8]) -> Result<()> {
        let stem = file_stem(&meta.id);
        let bucket = &stem
            .trim_start_matches("h-")
            .trim_start_matches("fallback-")[..2];
        let rel = format!(
            "{}/{bucket}/{stem}.{}",
            kind.name(),
            ext_for_mime(&meta.mime)
        );
        let path = self.root.join(&rel);

        // Image contents are fixed by the data URL hash. If the row and file exist, update metadata without rewriting the file.
        // Always rewrite thumbnails because their content can change between releases.
        if kind == Kind::Image {
            let conn = self.lock();
            let existing: Option<(String, i64)> = conn
                .query_row(
                    "SELECT file, bytes FROM images WHERE id = ?1",
                    [&meta.id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;
            // A different length means the existing file is damaged or not the expected content, so rewrite it.
            let same = existing.is_some_and(|(file, len)| file == rel && len == bytes.len() as i64);
            if same && path.is_file() {
                conn.execute(
                    "UPDATE images SET mime = ?2, width = ?3, height = ?4, source = ?5,
                     created_at = COALESCE(?6, created_at) WHERE id = ?1",
                    params![
                        meta.id,
                        meta.mime,
                        meta.width,
                        meta.height,
                        meta.source,
                        meta.created_at
                    ],
                )?;
                return Ok(());
            }
        }

        let tmp = self.root.join("tmp").join(format!(
            "{stem}.{}.tmp",
            TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let written = File::create(&tmp).and_then(|mut f| {
            f.write_all(bytes)?;
            f.sync_all()
        });
        if let Err(err) = written {
            let _ = fs::remove_file(&tmp);
            return Err(err.into());
        }

        // Hold the same lock for bucket creation, rename, and the database write so cleanup cannot run between them.
        let conn = self.lock();
        let placed = query_file(&conn, kind, &meta.id)
            .map_err(StorageError::from)
            .and_then(|old| {
                fs::create_dir_all(path.parent().expect("path has a parent"))?;
                fs::rename(&tmp, &path)?;
                Ok(old)
            });
        let old_file = match placed {
            Ok(old) => old,
            Err(err) => {
                let _ = fs::remove_file(&tmp);
                return Err(err);
            }
        };
        if let Err(err) = insert_row(&conn, kind, meta, &rel, bytes.len()) {
            // Remove the new file unless the existing row already refers to the same path.
            if old_file.as_deref() != Some(rel.as_str()) {
                remove_files(self, &[rel]);
            }
            return Err(err);
        }
        // When an ID changes file extension, its old file has no reference.
        if let Some(old) = old_file.filter(|old| *old != rel) {
            remove_files(self, &[old]);
        }
        Ok(())
    }

    /// Treat a missing file as absent, as in IndexedDB, and log the inconsistent record.
    pub fn get_file(&self, kind: Kind, id: &str) -> Result<Option<(FileMeta, Vec<u8>)>> {
        let row = {
            let conn = self.lock();
            let sql = match kind {
                Kind::Image => "SELECT mime, width, height, source, created_at, NULL, file FROM images WHERE id = ?1",
                Kind::Thumbnail => "SELECT mime, width, height, NULL, NULL, version, file FROM thumbnails WHERE id = ?1",
            };
            conn.query_row(sql, [id], |row| {
                Ok((
                    FileMeta {
                        id: id.to_string(),
                        mime: row.get(0)?,
                        width: row.get(1)?,
                        height: row.get(2)?,
                        source: row.get(3)?,
                        created_at: row.get(4)?,
                        thumbnail_version: row.get(5)?,
                    },
                    row.get::<_, String>(6)?,
                ))
            })
            .optional()?
        };
        let Some((meta, file)) = row else {
            return Ok(None);
        };
        match fs::read(self.root.join(&file)) {
            Ok(bytes) => Ok(Some((meta, bytes))),
            Err(err) if err.kind() == ErrorKind::NotFound => {
                log::warn!("A database record refers to a missing file: {file}");
                Ok(None)
            }
            Err(err) => Err(err.into()),
        }
    }

    pub fn image_meta(&self, id: &str) -> Result<Option<FileMeta>> {
        Ok(self
            .lock()
            .query_row(
                "SELECT mime, width, height, source, created_at FROM images WHERE id = ?1",
                [id],
                |row| {
                    Ok(FileMeta {
                        id: id.to_string(),
                        mime: row.get(0)?,
                        width: row.get(1)?,
                        height: row.get(2)?,
                        source: row.get(3)?,
                        created_at: row.get(4)?,
                        thumbnail_version: None,
                    })
                },
            )
            .optional()?)
    }

    /// Update only existing images so asynchronous probing cannot restore a deleted record.
    pub fn update_image_dimensions(&self, id: &str, width: i64, height: i64) -> Result<bool> {
        if width <= 0 || height <= 0 {
            return Err(StorageError::new("invalid", "Invalid image dimensions"));
        }
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let updated = tx.execute(
            "UPDATE images SET width = ?2, height = ?3 WHERE id = ?1",
            params![id, width, height],
        )? > 0;
        if updated {
            tx.execute(
                "UPDATE thumbnails SET width = ?2, height = ?3 WHERE id = ?1",
                params![id, width, height],
            )?;
        }
        tx.commit()?;
        Ok(updated)
    }

    /// Return paths for the CLI to open in AI tools. Missing records and files return None.
    pub fn image_paths(&self, ids: &[String]) -> Result<Vec<Option<String>>> {
        let conn = self.lock();
        let mut stmt = conn.prepare("SELECT file FROM images WHERE id = ?1")?;
        ids.iter()
            .map(|id| {
                let file: Option<String> = stmt.query_row([id], |row| row.get(0)).optional()?;
                // Split stored forward-slash paths and join them using the local filesystem.
                Ok(file
                    .map(|file| {
                        file.split('/')
                            .fold(self.root.clone(), |path, part| path.join(part))
                    })
                    .filter(|path| path.is_file())
                    .map(|path| path.to_string_lossy().into_owned()))
            })
            .collect()
    }

    pub fn image_ids(&self, include_thumbnails: bool) -> Result<Vec<String>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(if include_thumbnails {
            "SELECT id FROM images UNION SELECT id FROM thumbnails ORDER BY id"
        } else {
            "SELECT id FROM images ORDER BY id"
        })?;
        let ids = stmt
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(ids)
    }

    /// Read original sizes and thumbnail metadata to estimate backup parts and find missing thumbnails without opening image data.
    /// The thumbnail table has no size column, so use file metadata. Missing files count as absent thumbnails.
    pub fn image_stats(&self) -> Result<Vec<ImageStat>> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT i.id, i.bytes, i.width, i.height, t.file, t.version
             FROM images i LEFT JOIN thumbnails t ON t.id = i.id ORDER BY i.id",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, Option<i64>>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<i64>>(5)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        // File metadata queries do not require the database lock.
        drop(stmt);
        drop(conn);
        Ok(rows
            .into_iter()
            .map(|(id, bytes, width, height, file, version)| {
                let thumbnail_bytes = file
                    .and_then(|file| fs::metadata(self.root.join(file)).ok())
                    .map(|m| m.len() as i64);
                ImageStat {
                    id,
                    bytes,
                    width,
                    height,
                    thumbnail_version: version.filter(|_| thumbnail_bytes.is_some()),
                    thumbnail_bytes,
                }
            })
            .collect())
    }

    /// Delete original and thumbnail records in one transaction, then remove the files.
    /// Keep the lock through deletion so a concurrent write for the same ID cannot be removed.
    pub fn delete_image(&self, id: &str) -> Result<()> {
        self.delete_where("WHERE id = ?1", Some(id))
    }

    pub fn clear_images(&self) -> Result<()> {
        self.delete_where("", None)
    }

    fn delete_where(&self, filter: &str, id: Option<&str>) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let mut files = Vec::new();
        for table in [Kind::Image.name(), Kind::Thumbnail.name()] {
            let args: Vec<&str> = id.into_iter().collect();
            let mut stmt = tx.prepare(&format!("SELECT file FROM {table} {filter}"))?;
            let rows = stmt.query_map(rusqlite::params_from_iter(&args), |row| row.get(0))?;
            files.extend(rows.collect::<rusqlite::Result<Vec<String>>>()?);
            drop(stmt);
            tx.execute(
                &format!("DELETE FROM {table} {filter}"),
                rusqlite::params_from_iter(&args),
            )?;
        }
        tx.commit()?;
        remove_files(self, &files);
        Ok(())
    }

    /// Delete unreferenced image files and return the count.
    /// Check and delete each file under the same lock used by put_file for buckets, renames, and database writes.
    pub fn cleanup_orphans(&self) -> Result<usize> {
        let mut removed = 0;
        for kind in [Kind::Image, Kind::Thumbnail] {
            let dir = self.root.join(kind.name());
            for bucket in fs::read_dir(&dir)?.flatten() {
                if !bucket.path().is_dir() {
                    continue;
                }
                let bucket_name = bucket.file_name().to_string_lossy().into_owned();
                for entry in fs::read_dir(bucket.path())?.flatten() {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    let rel = format!("{}/{bucket_name}/{name}", kind.name());
                    let conn = self.lock();
                    let referenced: bool = conn.query_row(
                        &format!(
                            "SELECT EXISTS(SELECT 1 FROM {} WHERE file = ?1)",
                            kind.name()
                        ),
                        [&rel],
                        |row| row.get(0),
                    )?;
                    if referenced {
                        continue;
                    }
                    let removed_ok = if entry.path().is_dir() {
                        fs::remove_dir_all(entry.path())
                    } else {
                        fs::remove_file(entry.path())
                    };
                    match removed_ok {
                        Ok(()) => removed += 1,
                        Err(err) => log::warn!("Could not delete orphaned file {rel}: {err}"),
                    }
                }
                // Remove empty buckets. Failure to remove a nonempty bucket is expected.
                let _conn = self.lock();
                let _ = fs::remove_dir(bucket.path());
            }
        }
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(id: &str, mime: &str) -> FileMeta {
        FileMeta {
            id: id.into(),
            mime: mime.into(),
            width: Some(10),
            height: Some(20),
            source: Some("generated".into()),
            created_at: Some(123),
            thumbnail_version: None,
        }
    }

    const ID: &str = "ab00000000000000000000000000000000000000000000000000000000000001";

    #[test]
    fn file_stem_hashes_unsafe_ids() {
        assert_eq!(file_stem(ID), ID);
        assert_eq!(
            file_stem("fallback-0123456789abcdef"),
            "fallback-0123456789abcdef"
        );
        // Hash uppercase hex, wrong lengths, Windows reserved names, and uppercase H- prefixes.
        for other in [
            &ID.to_uppercase()[..],
            &ID[..63],
            "con",
            "nul",
            "H-abc",
            "ABcdef",
            "fallback-0123",
        ] {
            assert!(file_stem(other).starts_with("h-"), "{other}");
        }
        assert_eq!(
            file_stem("fallback-0011223344556677"),
            "fallback-0011223344556677"
        );
        for bad in [
            "", "a", "../etc", "ab/cd", "ab\\cd", "ab.cd", "ab:cd", "中文", "a b", "h-abc",
        ] {
            let stem = file_stem(bad);
            assert!(stem.starts_with("h-") && stem.len() == 66, "{bad}");
            assert!(stem[2..].bytes().all(|b| b.is_ascii_hexdigit()));
        }
        assert!(file_stem(&"a".repeat(129)).starts_with("h-"));
        assert_ne!(file_stem("../x"), file_stem("../y"));
    }

    #[test]
    fn ext_follows_mime() {
        assert_eq!(ext_for_mime("image/png"), "png");
        assert_eq!(ext_for_mime("image/JPEG"), "jpg");
        assert_eq!(ext_for_mime("image/svg+xml;charset=utf-8"), "svg");
        assert_eq!(ext_for_mime(RAW_DATA_URL_MIME), "txt");
        assert_eq!(ext_for_mime("application/x-whatever"), "bin");
    }

    #[test]
    fn image_put_get_delete() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        let bytes: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        storage
            .put_file(Kind::Image, &meta(ID, "image/png"), &bytes)
            .unwrap();
        let mut thumb = meta(ID, "image/webp");
        thumb.source = None;
        thumb.created_at = None;
        thumb.thumbnail_version = Some(2);
        storage.put_file(Kind::Thumbnail, &thumb, b"thumb").unwrap();

        let image_path = dir.path().join(format!("images/ab/{ID}.png"));
        let thumb_path = dir.path().join(format!("thumbnails/ab/{ID}.webp"));
        assert_eq!(fs::read(&image_path).unwrap(), bytes);
        assert!(thumb_path.is_file());
        assert_eq!(fs::read_dir(dir.path().join("tmp")).unwrap().count(), 0);

        let (got, got_bytes) = storage.get_file(Kind::Image, ID).unwrap().unwrap();
        assert_eq!(got, meta(ID, "image/png"));
        assert_eq!(got_bytes, bytes);
        let (got, got_bytes) = storage.get_file(Kind::Thumbnail, ID).unwrap().unwrap();
        assert_eq!(got, thumb);
        assert_eq!(got_bytes, b"thumb");
        assert_eq!(storage.image_ids(false).unwrap(), vec![ID.to_string()]);

        storage.delete_image(ID).unwrap();
        assert!(storage.get_file(Kind::Image, ID).unwrap().is_none());
        assert!(storage.get_file(Kind::Thumbnail, ID).unwrap().is_none());
        assert!(!image_path.exists());
        assert!(!thumb_path.exists());
        assert!(storage.image_ids(false).unwrap().is_empty());
    }

    #[test]
    fn cleanup_candidates_include_thumbnails_without_originals() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        storage
            .put_file(Kind::Thumbnail, &meta(ID, "image/webp"), b"thumb")
            .unwrap();
        assert!(storage.image_ids(false).unwrap().is_empty());
        assert_eq!(storage.image_ids(true).unwrap(), vec![ID.to_string()]);
        storage.delete_image(ID).unwrap();
        assert!(storage.image_ids(true).unwrap().is_empty());
        assert!(storage.get_file(Kind::Thumbnail, ID).unwrap().is_none());
    }

    #[test]
    fn dimensions_update_preserves_files_and_does_not_restore_deleted_images() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        storage
            .put_file(Kind::Image, &meta(ID, "image/png"), b"original")
            .unwrap();
        storage
            .put_file(Kind::Thumbnail, &meta(ID, "image/webp"), b"thumbnail")
            .unwrap();
        assert!(storage.update_image_dimensions(ID, 2496, 1664).unwrap());
        let image = storage.image_meta(ID).unwrap().unwrap();
        assert_eq!(image.width, Some(2496));
        assert_eq!(image.height, Some(1664));
        assert_eq!(image.source, meta(ID, "image/png").source);
        assert_eq!(
            storage.get_file(Kind::Image, ID).unwrap().unwrap().1,
            b"original"
        );
        let (thumbnail, bytes) = storage.get_file(Kind::Thumbnail, ID).unwrap().unwrap();
        assert_eq!(thumbnail.width, Some(2496));
        assert_eq!(bytes, b"thumbnail");
        storage.delete_image(ID).unwrap();
        assert!(!storage.update_image_dimensions(ID, 2496, 1664).unwrap());
        assert!(storage.image_meta(ID).unwrap().is_none());
    }

    #[test]
    fn existing_image_only_updates_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        let path = dir.path().join(format!("images/ab/{ID}.png"));
        storage
            .put_file(Kind::Image, &meta(ID, "image/png"), b"original")
            .unwrap();
        // Replace the image file with a sentinel to verify that saving the same image does not rewrite it.
        fs::write(&path, b"marker").unwrap();
        let mut updated = meta(ID, "image/png");
        updated.width = Some(99);
        updated.created_at = None;
        storage
            .put_file(Kind::Image, &updated, b"original")
            .unwrap();
        let (got, got_bytes) = storage.get_file(Kind::Image, ID).unwrap().unwrap();
        assert_eq!(got.width, Some(99));
        assert_eq!(got.created_at, Some(123));
        assert_eq!(got_bytes, b"marker");
        assert_eq!(fs::read_dir(dir.path().join("tmp")).unwrap().count(), 0);

        // Rewrite when the request body length does not match the record.
        storage
            .put_file(Kind::Image, &updated, b"other content")
            .unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"other content");

        // Rewrite when the file is missing.
        fs::remove_file(&path).unwrap();
        storage
            .put_file(Kind::Image, &updated, b"original")
            .unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"original");
    }

    #[test]
    fn unsafe_id_is_stored_under_hashed_name() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        let id = "../../evil 图";
        storage
            .put_file(Kind::Image, &meta(id, "image/png"), b"x")
            .unwrap();
        assert!(!dir.path().join("evil.png").exists());
        let stem = file_stem(id);
        assert!(dir
            .path()
            .join(format!("images/{}/{stem}.png", &stem[2..4]))
            .is_file());
        assert_eq!(storage.image_ids(false).unwrap(), vec![id.to_string()]);
        assert_eq!(storage.get_file(Kind::Image, id).unwrap().unwrap().1, b"x");
        // Compare paths during orphan cleanup so hashed filenames are preserved.
        assert_eq!(storage.cleanup_orphans().unwrap(), 0);
        storage.delete_image(id).unwrap();
        assert!(storage.get_file(Kind::Image, id).unwrap().is_none());
    }

    #[test]
    fn failed_insert_removes_new_file_only_when_unreferenced() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        let mut thumb = meta(ID, "image/webp");
        thumb.thumbnail_version = Some(1);
        storage.put_file(Kind::Thumbnail, &thumb, b"v1").unwrap();
        storage
            .lock()
            .execute_batch(
                "CREATE TRIGGER fail BEFORE INSERT ON thumbnails BEGIN SELECT RAISE(ABORT, 'fail'); END",
            )
            .unwrap();

        // Keep the file when the old row references the same path.
        assert!(storage.put_file(Kind::Thumbnail, &thumb, b"v2").is_err());
        assert!(dir
            .path()
            .join(format!("thumbnails/ab/{ID}.webp"))
            .is_file());

        // Remove the new file immediately when no old row exists.
        assert!(storage
            .put_file(
                Kind::Thumbnail,
                &meta(
                    "cd00000000000000000000000000000000000000000000000000000000000001",
                    "image/webp"
                ),
                b"x"
            )
            .is_err());
        assert!(!dir.path().join("thumbnails/cd/cd00000000000000000000000000000000000000000000000000000000000001.webp").exists());
        assert_eq!(fs::read_dir(dir.path().join("tmp")).unwrap().count(), 0);
    }

    #[test]
    fn missing_file_reads_as_none() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        storage
            .put_file(Kind::Image, &meta(ID, "image/png"), b"x")
            .unwrap();
        fs::remove_file(dir.path().join(format!("images/ab/{ID}.png"))).unwrap();
        assert!(storage.get_file(Kind::Image, ID).unwrap().is_none());
        assert!(storage.get_file(Kind::Image, "nope").unwrap().is_none());
    }

    #[test]
    fn mime_change_removes_old_file() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        storage
            .put_file(Kind::Image, &meta(ID, "image/png"), b"x")
            .unwrap();
        storage
            .put_file(Kind::Image, &meta(ID, "image/jpeg"), b"y")
            .unwrap();
        assert!(!dir.path().join(format!("images/ab/{ID}.png")).exists());
        assert_eq!(
            fs::read(dir.path().join(format!("images/ab/{ID}.jpg"))).unwrap(),
            b"y"
        );
    }

    #[test]
    fn clear_images_removes_rows_and_files() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        for id in [
            "aa00000000000000000000000000000000000000000000000000000000000001",
            "bb00000000000000000000000000000000000000000000000000000000000002",
        ] {
            storage
                .put_file(Kind::Image, &meta(id, "image/png"), b"x")
                .unwrap();
            storage
                .put_file(Kind::Thumbnail, &meta(id, "image/webp"), b"t")
                .unwrap();
        }
        storage.clear_images().unwrap();
        assert!(storage.image_ids(false).unwrap().is_empty());
        assert!(storage
            .get_file(
                Kind::Thumbnail,
                "aa00000000000000000000000000000000000000000000000000000000000001"
            )
            .unwrap()
            .is_none());
        assert!(!dir
            .path()
            .join("images/aa/aa00000000000000000000000000000000000000000000000000000000000001.png")
            .exists());
        assert!(!dir.path().join("thumbnails/bb/bb00000000000000000000000000000000000000000000000000000000000002.webp").exists());
    }

    #[test]
    fn cleanup_removes_only_orphans() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        storage
            .put_file(Kind::Image, &meta(ID, "image/png"), b"x")
            .unwrap();
        storage
            .put_file(Kind::Thumbnail, &meta(ID, "image/webp"), b"t")
            .unwrap();
        // Test an unreferenced file, a wrong extension, and an entirely unreferenced bucket.
        fs::write(dir.path().join(format!("images/ab/{ID}.jpg")), b"o").unwrap();
        fs::write(dir.path().join("images/ab/ab999999.png"), b"o").unwrap();
        fs::create_dir_all(dir.path().join("thumbnails/zz")).unwrap();
        fs::write(dir.path().join("thumbnails/zz/zz000000.webp"), b"o").unwrap();
        // WebView2 data in webview/ is outside the image buckets and must stay in place.
        fs::create_dir_all(dir.path().join("webview/EBWebView")).unwrap();
        fs::write(dir.path().join("webview/EBWebView/Local State"), b"w").unwrap();

        assert_eq!(storage.cleanup_orphans().unwrap(), 3);
        assert!(dir.path().join("webview/EBWebView/Local State").is_file());
        assert!(dir.path().join(format!("images/ab/{ID}.png")).is_file());
        assert!(dir
            .path()
            .join(format!("thumbnails/ab/{ID}.webp"))
            .is_file());
        assert!(!dir.path().join("images/ab/ab999999.png").exists());
        assert!(!dir.path().join("thumbnails/zz").exists());
        assert_eq!(storage.cleanup_orphans().unwrap(), 0);
    }

    #[test]
    fn write_after_cleanup_removed_empty_bucket() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        fs::create_dir_all(dir.path().join("images/cd")).unwrap();
        storage.cleanup_orphans().unwrap();
        assert!(!dir.path().join("images/cd").exists());
        storage
            .put_file(
                Kind::Image,
                &meta(
                    "cd00000000000000000000000000000000000000000000000000000000000001",
                    "image/png",
                ),
                b"x",
            )
            .unwrap();
        assert_eq!(
            storage
                .get_file(
                    Kind::Image,
                    "cd00000000000000000000000000000000000000000000000000000000000001"
                )
                .unwrap()
                .unwrap()
                .1,
            b"x"
        );
    }

    #[test]
    fn mixed_case_ids_share_bucket_without_being_removed() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        // Find a mixed-case ID whose hash bucket matches the ID bucket ab.
        let mixed = (0..)
            .map(|i| format!("ABcdef{i}"))
            .find(|id| file_stem(id)[2..4] == ID[..2])
            .unwrap();
        for id in [mixed.as_str(), ID, "H-abc"] {
            storage
                .put_file(Kind::Image, &meta(id, "image/png"), id.as_bytes())
                .unwrap();
        }
        // An uppercase H- ID cannot collide with a generated hash basename.
        let h_id = format!("H-{}", &file_stem("x")[2..]);
        storage
            .put_file(Kind::Image, &meta(&h_id, "image/png"), b"h")
            .unwrap();
        storage
            .put_file(Kind::Image, &meta("x", "image/png"), b"x")
            .unwrap();

        assert_eq!(storage.cleanup_orphans().unwrap(), 0);
        for id in [mixed.as_str(), ID, "H-abc"] {
            assert_eq!(
                storage.get_file(Kind::Image, id).unwrap().unwrap().1,
                id.as_bytes()
            );
        }
        assert_eq!(
            storage.get_file(Kind::Image, &h_id).unwrap().unwrap().1,
            b"h"
        );
        assert_eq!(storage.get_file(Kind::Image, "x").unwrap().unwrap().1, b"x");
        // All bucket directories are lowercase.
        for entry in fs::read_dir(dir.path().join("images")).unwrap().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            assert_eq!(name, name.to_lowercase());
        }
    }

    #[test]
    fn image_stats_reports_sizes_without_reading_files() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        let other = "cd00000000000000000000000000000000000000000000000000000000000002";
        storage
            .put_file(Kind::Image, &meta(ID, "image/png"), b"12345")
            .unwrap();
        storage
            .put_file(Kind::Image, &meta(other, "image/png"), b"123")
            .unwrap();
        let thumb = FileMeta {
            thumbnail_version: Some(2),
            ..meta(ID, "image/webp")
        };
        storage.put_file(Kind::Thumbnail, &thumb, b"ab").unwrap();
        let stats = storage.image_stats().unwrap();
        assert_eq!(stats.len(), 2);
        assert_eq!(
            (
                stats[0].id.as_str(),
                stats[0].bytes,
                stats[0].thumbnail_bytes,
                stats[0].thumbnail_version
            ),
            (ID, 5, Some(2), Some(2))
        );
        assert_eq!((stats[0].width, stats[0].height), (Some(10), Some(20)));
        assert_eq!(
            (
                stats[1].bytes,
                stats[1].thumbnail_bytes,
                stats[1].thumbnail_version
            ),
            (3, None, None)
        );

        // A missing thumbnail file counts as no thumbnail.
        let file: String = storage
            .lock()
            .query_row("SELECT file FROM thumbnails", [], |row| row.get(0))
            .unwrap();
        fs::remove_file(storage.root.join(file)).unwrap();
        let stats = storage.image_stats().unwrap();
        assert_eq!(
            (stats[0].thumbnail_bytes, stats[0].thumbnail_version),
            (None, None)
        );
    }

    #[test]
    fn encode_file_layout() {
        assert!(encode_file(None).is_empty());
        let out = encode_file(Some((meta(ID, "image/png"), vec![1, 2, 3])));
        let len = u32::from_le_bytes(out[..4].try_into().unwrap()) as usize;
        let json: serde_json::Value = serde_json::from_slice(&out[4..4 + len]).unwrap();
        assert_eq!(json["mime"], "image/png");
        assert_eq!(json["createdAt"], 123);
        assert_eq!(json["thumbnailVersion"], serde_json::Value::Null);
        assert_eq!(&out[4 + len..], &[1, 2, 3]);
    }
}
