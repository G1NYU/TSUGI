//! Optional Home-only projection of the last clean, idle Reader database.
//! Never parse or modify the database. Missing/changed state uses live history.
use super::{private_storage, Value, json};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::{Read, Write}, path::Path};
use std::os::windows::fs::OpenOptionsExt;

const FILE: &str = ".tsugi-home-history-v1.json";
const MAX_CACHE: u64 = 512 * 1024;
const MAX_DB: u64 = 256 * 1024 * 1024;
const INVALID: &str = "Home reading history cache is unavailable.";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Cache {
    version: u8,
    database: String,
    checksum: String,
    history: Value,
}

fn missing(path: &Path) -> Result<bool, &'static str> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(false),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(true),
        Err(_) => Err(INVALID),
    }
}

// This runs on the Reader worker, never the renderer/UI thread. A huge or
// inaccessible database simply falls back to authoritative history.
fn fingerprint(root: &Path) -> Result<String, &'static str> {
    if !missing(&root.join("extension-recovery/pending"))? { return Err(INVALID); }
    let path = root.join("database.mv.db");
    private_storage::CurrentUser::get()?.verify_descendant(&path, false)?;
    let mut file = fs::OpenOptions::new().read(true).share_mode(0).open(path).map_err(|_| INVALID)?;
    let size = file.metadata().map_err(|_| INVALID)?.len();
    if size == 0 || size > MAX_DB { return Err(INVALID); }
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    let mut read = 0u64;
    while read < size {
        let n = file.read(&mut buffer).map_err(|_| INVALID)?;
        if n == 0 { return Err(INVALID); }
        read += n as u64;
        if read > size { return Err(INVALID); }
        hash.update(&buffer[..n]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

fn project(history: &Value) -> Result<Value, &'static str> {
    let nodes = history["nodes"].as_array().filter(|nodes| nodes.len() <= 100).ok_or(INVALID)?;
    let rows = nodes.iter().map(|row| json!({
        "id":row["id"], "name":row["name"], "lastReadAt":row["lastReadAt"],
        "lastPageRead":row["lastPageRead"], "pageCount":row["pageCount"], "isRead":row["isRead"],
        "manga":{"id":row["manga"]["id"],"title":row["manga"]["title"]},
    })).collect::<Vec<_>>();
    // Preserve the exact data types; the existing renderer's mangaResumeRows
    // is the authority for which incomplete entries qualify.
    Ok(json!({"nodes": rows}))
}

fn checksum(history: &Value) -> Result<String, &'static str> {
    Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(history).map_err(|_| INVALID)?)))
}

pub(super) fn load(root: &Path) -> Result<Option<Value>, &'static str> {
    // A genuinely new Reader root is empty, with no need to create it.
    if missing(root)? { return Ok(Some(json!({"nodes": []}))); }
    let user = private_storage::CurrentUser::get()?;
    user.verify(root, true)?;
    let path = root.join(FILE);
    if missing(&path)? { return Ok(None); }
    let lock_path = root.join(".tsugi-read.lock");
    user.verify(&lock_path, false)?;
    user.verify(&root.join(".tsugi-read.key"), false)?;
    let lock = fs::OpenOptions::new().read(true).write(true).open(lock_path).map_err(|_| INVALID)?;
    lock.try_lock().map_err(|_| INVALID)?;
    user.verify_descendant(&path, false)?;
    let mut bytes = Vec::new();
    fs::File::open(&path).map_err(|_| INVALID)?.take(MAX_CACHE + 1)
        .read_to_end(&mut bytes).map_err(|_| INVALID)?;
    if bytes.len() as u64 > MAX_CACHE { return Err(INVALID); }
    let cache: Cache = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if cache.version != 1 || project(&cache.history)? != cache.history
        || checksum(&cache.history)? != cache.checksum || fingerprint(root)? != cache.database { return Ok(None); }
    Ok(Some(cache.history))
}

// Called only with the verified ReadStorage root lock held.
pub(super) fn invalidate(root: &Path) {
    let path = root.join(FILE);
    if private_storage::CurrentUser::get().and_then(|user| user.verify_descendant(&path, false)).is_ok() {
        let _ = fs::remove_file(path);
    }
}

pub(super) fn save(root: &Path, history: &Value) -> Result<(), &'static str> {
    let user = private_storage::CurrentUser::get()?;
    user.verify(root, true)?;
    let history = project(history)?;
    let cache = Cache {version: 1, database: fingerprint(root)?, checksum: checksum(&history)?, history};
    let bytes = serde_json::to_vec(&cache).map_err(|_| INVALID)?;
    if bytes.len() as u64 > MAX_CACHE { return Err(INVALID); }
    let target = root.join(FILE);
    if !missing(&target)? { user.verify_descendant(&target, false)?; }
    let mut entropy = [0u8;16];
    getrandom::fill(&mut entropy).map_err(|_| INVALID)?;
    let temporary = root.join(format!("{FILE}.{:x}.tmp", u128::from_le_bytes(entropy)));
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&temporary).map_err(|_| INVALID)?;
    let written = file.write_all(&bytes).and_then(|_| file.sync_all());
    drop(file);
    let result = (|| {
        written.map_err(|_| INVALID)?;
        user.verify_descendant(&temporary, false)?;
        fs::rename(&temporary, &target).map_err(|_| INVALID)
    })();
    if result.is_err() { let _ = fs::remove_file(&temporary); }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_home_history_cache_only_matches_private_unchanged_database() {
        let user = private_storage::CurrentUser::get().unwrap();
        let mut entropy = [0u8;16];
        getrandom::fill(&mut entropy).unwrap();
        let root = std::env::temp_dir().join(format!("tsugi-home-history-{:x}",u128::from_le_bytes(entropy)));
        assert_eq!(load(&root).unwrap(),Some(json!({"nodes":[]})));
        assert!(!root.exists());
        user.create_root(&root).unwrap();
        struct Cleanup(std::path::PathBuf);
        impl Drop for Cleanup { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
        let _cleanup = Cleanup(root.clone());
        fs::write(root.join(".tsugi-read.lock"), b"").unwrap();
        fs::write(root.join(".tsugi-read.key"), b"fixture").unwrap();
        let database = root.join("database.mv.db");
        fs::write(&database, b"synthetic database bytes").unwrap();
        assert_eq!(load(&root).unwrap(),None);
        let history = json!({"nodes":[{"id":11,"name":"Chapter 4","lastReadAt":"1700000000","lastPageRead":6,"pageCount":18,
            "isRead":false,"manga":{"id":9,"title":"Exact fixture","thumbnailUrl":"private"},"realUrl":"private"}]});
        save(&root,&history).unwrap();
        assert_eq!(load(&root).unwrap(),Some(project(&history).unwrap()));
        let encoded=fs::read_to_string(root.join(FILE)).unwrap();
        assert!(!encoded.contains("private"));
        fs::write(root.join(FILE), encoded.replace("Exact fixture", "Wrong fixture")).unwrap();
        assert!(load(&root).unwrap().is_none());
        fs::write(root.join(FILE), encoded).unwrap();
        let lock=fs::OpenOptions::new().read(true).write(true).open(root.join(".tsugi-read.lock")).unwrap();
        lock.try_lock().unwrap();
        assert!(load(&root).is_err());
        drop(lock);
        // Same length mutation must invalidate, even when timestamps match.
        fs::write(&database, b"Synthetic database bytes").unwrap();
        assert!(load(&root).unwrap().is_none());
        fs::write(&database, b"synthetic database bytes").unwrap();
        fs::create_dir_all(root.join("extension-recovery/pending")).unwrap();
        assert!(load(&root).is_err());
        fs::remove_dir(root.join("extension-recovery/pending")).unwrap();
        invalidate(&root);
        assert!(load(&root).unwrap().is_none());
    }
}
