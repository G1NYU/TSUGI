//! Manual, exact-engine device handoff for a user-selected SyncYomi v2 service.
//! The real credential is encrypted outside Reader's checkpoint roots.
use super::*;
use super::sync_gateway::{Gateway, endpoint, token_valid, check};
use crate::read_tracker_provider::reader_secret_crypt;
use serde::{Deserialize, Serialize};
use std::os::windows::fs::OpenOptionsExt;

const FILE: &str = ".tsugi-reader-sync-v1.dpapi";
const STORAGE: &str = "Could not verify private Reader sync storage.";
const MAX_SECRET: u64 = 16 * 1024;
const MAGIC: &[u8] = b"TSUGI-READER-SYNC-V1\0";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Pairing { base: String, token: String, last_sync: Option<u64> }

fn pairing(data: &Path) -> Result<Option<Pairing>, &'static str> {
    let path = data.join(FILE);
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(STORAGE),
        Ok(_) => (),
    }
    private_storage::CurrentUser::get()?.verify_descendant(&path, false)?;
    let mut bytes = Vec::new();
    fs::OpenOptions::new().read(true).custom_flags(0x00200000).open(&path).map_err(|_| STORAGE)?
        .take(MAX_SECRET + 1).read_to_end(&mut bytes).map_err(|_| STORAGE)?;
    if bytes.len() as u64 > MAX_SECRET { return Err(STORAGE); }
    let clear = reader_secret_crypt(&bytes, false).map_err(|_| STORAGE)?;
    let value: Pairing = serde_json::from_slice(clear.strip_prefix(MAGIC).ok_or(STORAGE)?).map_err(|_| STORAGE)?;
    if endpoint(&value.base).ok().as_deref() != Some(value.base.as_str()) || !token_valid(&value.token) {
        return Err(STORAGE);
    }
    Ok(Some(value))
}

fn save(data: &Path, value: &Pairing) -> Result<(), &'static str> {
    let user = private_storage::CurrentUser::get()?;
    user.verify(data, true)?;
    let target = data.join(FILE);
    match fs::symlink_metadata(&target) {
        Ok(_) => user.verify_descendant(&target, false)?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(_) => return Err(STORAGE),
    }
    let mut clear = MAGIC.to_vec();
    clear.extend(serde_json::to_vec(value).map_err(|_| STORAGE)?);
    let sealed = reader_secret_crypt(&clear, true).map_err(|_| STORAGE)?;
    let mut entropy = [0; 16]; getrandom::fill(&mut entropy).map_err(|_| STORAGE)?;
    let suffix: String = entropy.iter().map(|b| format!("{b:02x}")).collect();
    let stage = data.join(format!(".tsugi-reader-sync-{suffix}.tmp"));
    let result = (|| {
        let mut file = fs::OpenOptions::new().create_new(true).write(true).open(&stage).map_err(|_| STORAGE)?;
        file.write_all(&sealed).and_then(|_| file.sync_all()).map_err(|_| STORAGE)?;
        drop(file);
        user.verify_descendant(&stage, false)?;
        fs::rename(&stage, &target).map_err(|_| STORAGE)
    })();
    if result.is_err() { let _ = fs::remove_file(&stage); }
    result
}

fn sync_millis(value: &Value) -> Option<u64> { value.as_u64().or_else(|| value.as_str()?.parse().ok()) }

fn status(value: Option<Pairing>) -> Value {
    match value {
        Some(value) => json!({"connected":true,"server":value.base,"lastSync":value.last_sync}),
        None => json!({"connected":false,"server":null,"lastSync":null}),
    }
}

impl ReadRuntime {
    pub fn device_sync_status(&self) -> Result<Value, &'static str> {
        Ok(status(pairing(&self.data_path)?))
    }

    fn device_sync_idle(&self) -> Result<(), &'static str> {
        self.require_empty_download_queue()?;
        if self.library_update_status()?["jobsInfo"]["isRunning"] != false {
            return Err("Finish the library update before syncing.");
        }
        let settings = self.client.document("query TsugiSyncSchedules { settings { autoDownloadNewChapters globalUpdateInterval } }", "settings", json!({}))?;
        if settings["autoDownloadNewChapters"] != false || settings["globalUpdateInterval"].as_f64() != Some(0.0) {
            return Err("Pause automatic downloads and library updates before syncing.");
        }
        Ok(())
    }

    fn sync_settings(&self, gateway: Option<&Gateway>) -> Result<(), &'static str> {
        let result = self.client.mutation(
            "mutation TsugiDeviceSyncSettings($input:SetSettingsInput!){setSettings(input:$input){settings{syncYomiEnabled syncYomiHost syncInterval syncDataManga syncDataChapters syncDataHistory syncDataTracking syncDataCategories}}}",
            "setSettings", json!({"settings":{
                "syncYomiEnabled":gateway.is_some(),
                "syncYomiHost":gateway.map(|g|g.address.as_str()).unwrap_or(""),
                "syncYomiApiKey":gateway.map(|g|g.capability.as_str()).unwrap_or(""),
                "syncInterval":"0s","syncDataManga":true,"syncDataChapters":true,"syncDataHistory":true,
                "syncDataTracking":false,"syncDataCategories":false
            }}))?;
        let settings = &result["settings"];
        if settings["syncYomiEnabled"] != gateway.is_some() || settings["syncInterval"] != "PT0S"
            || settings["syncYomiHost"] != gateway.map(|g|g.address.as_str()).unwrap_or("")
            || settings["syncDataManga"] != true || settings["syncDataChapters"] != true
            || settings["syncDataHistory"] != true || settings["syncDataTracking"] != false
            || settings["syncDataCategories"] != false { return Err("The Reader did not confirm the requested sync settings."); }
        Ok(())
    }

    // Pairing a new library must not reuse the previous service's cursor.
    // The pinned runtime stores only sync state at settings/sync.xml.
    fn reset_sync_state(&mut self) -> Result<(), &'static str> {
        self.device_sync_idle()?;
        self.sync_settings(None)?;
        self.shutdown()?;
        let result = (|| {
            let path = self.data_path.join("settings/sync.xml");
            match fs::symlink_metadata(&path) {
                Ok(_) => {
                    let user = private_storage::CurrentUser::get()?;
                    user.verify_descendant(&self.data_path.join("settings"), true)?;
                    user.verify_descendant(&path, false)?;
                    fs::remove_file(path).map_err(|_| STORAGE)?;
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                Err(_) => return Err(STORAGE),
            }
            Ok(())
        })();
        self.restart_after_stop()?;
        result
    }

    pub fn pair_device_sync(&mut self, base: &str, token: String, confirm: impl FnOnce(&str) -> bool) -> Result<Value, &'static str> {
        let base = endpoint(base)?;
        if !token_valid(&token) { return Err("Enter the SyncYomi device API key."); }
        if pairing(&self.data_path)?.is_some() { return Err("Disconnect the existing device sync connection before pairing again."); }
        if !confirm(&format!("Connect this device's manga library to {base}?\n\nA later Sync now will merge your manga library, chapter progress and reading history with that server. Use the same private key in Komikku. No automatic uploads will be enabled.")) {
            return Err("Device sync connection cancelled.");
        }
        check(&base, &token)?;
        self.reset_sync_state()?;
        save(&self.data_path, &Pairing { base, token, last_sync: None })?;
        self.device_sync_status()
    }

    pub fn disconnect_device_sync(&mut self) -> Result<Value, &'static str> {
        self.sync_settings(None)?;
        let path = self.data_path.join(FILE);
        match fs::symlink_metadata(&path) {
            Ok(_) => {
                private_storage::CurrentUser::get()?.verify_descendant(&path, false)?;
                fs::remove_file(path).map_err(|_| STORAGE)?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(STORAGE),
        }
        Ok(status(None))
    }

    fn last_sync_job(&self) -> Result<Value, &'static str> {
        let reply = self.client.send_document(
            "query TsugiLastDeviceSync { lastSyncStatus { startDate endDate state backupRestoreId } }",
            json!({}), Some(&self.client.authorization))?;
        if reply.status != 200 || reply.body.get("errors").is_some_and(|e| !e.is_null()) ||
            !reply.body["data"].is_object() { return Err("Could not verify the Reader sync result."); }
        Ok(reply.body["data"]["lastSyncStatus"].clone())
    }

    fn sync_once(&self, stopped: &AtomicBool) -> Result<u64, &'static str> {
        let previous = self.last_sync_job()?;
        let result = self.client.mutation(
            "mutation TsugiStartDeviceSync($input:StartSyncInput!){startSync(input:$input){result}}",
            "startSync", json!({}))?;
        if result["result"] != "SUCCESS" { return Err("The Reading engine could not start sync."); }
        let deadline = Instant::now()+Duration::from_secs(150);
        let mut restore_id = None::<String>;
        loop {
            if stopped.load(Ordering::Acquire) || Instant::now() >= deadline {
                return Err("Sync confirmation timed out. Your local reading data will be recovered; sync again when connected.");
            }
            let job = self.last_sync_job()?;
            if !job.is_null() && job["startDate"] != previous["startDate"] {
                if let Some(id) = job["backupRestoreId"].as_str() { restore_id = Some(id.to_owned()); }
                if sync_millis(&job["endDate"]).is_some() {
                    if job["state"] != "SUCCESS" { return Err("Sync failed. Check your server, key and Komikku sync-data settings; local progress was retained."); }
                    if let Some(id) = restore_id {
                        let state = self.client.document("query TsugiSyncRestore($id:String!){restoreStatus(id:$id){state}}","restoreStatus",json!({"id":id}))?;
                        if state["state"] != "SUCCESS" { return Err("The server sync returned but local restore did not complete."); }
                    }
                    return sync_millis(&job["endDate"]).ok_or("Could not verify the Reader sync completion.");
                }
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    pub fn sync_device_now(&mut self, stopped: &AtomicBool) -> Result<Value, &'static str> {
        self.device_sync_idle()?;
        let mut value = pairing(&self.data_path)?.ok_or("Connect a SyncYomi service first.")?;
        check(&value.base, &value.token)?;
        // A consistent local recovery point precedes the first network write.
        self.sync_settings(None)?;
        self.shutdown()?;
        let checkpoint = match crate::read_checkpoint::create(&self.data_path) {
            Ok(checkpoint) => checkpoint,
            Err(error) => { self.restart_after_stop()?; return Err(error); }
        };
        let result = (|| {
            self.restart_after_stop()?;
            let gateway = Gateway::start(value.base.clone(), value.token.clone(), mihon_import::validate_sync_upload, mihon_import::validate_sync_download)?;
            self.sync_settings(Some(&gateway))?;
            let result = self.sync_once(stopped);
            let disabled = self.sync_settings(None);
            disabled?;
            let time = result.map_err(|error| gateway.failure().unwrap_or(error))?;
            mihon_import::verify_sync_progress(&gateway.receipt()?, &self.sync_progress_snapshot()?)?;
            Ok(time)
        })();
        match result {
            Ok(time) => {
                checkpoint.commit()?;
                value.last_sync = Some(time);
                save(&self.data_path, &value)?;
                self.device_sync_status()
            }
            Err(error) => {
                // A relay may have committed remotely despite a lost response.
                // Recover local data but never claim remote rollback or retry automatically.
                let _ = self.shutdown();
                if !self.owned_processes_exited() { return Err("Reader sync recovery requires restarting the app."); }
                checkpoint.rollback()?;
                self.restart_after_stop()?;
                Err(error)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encrypted_device_pairing_is_private_and_never_echoes_the_key() {
        let root = std::env::temp_dir().join(format!("tsugi-device-sync-{}",std::process::id()));
        let _ = fs::remove_dir_all(&root);
        private_storage::CurrentUser::get().unwrap().create_root(&root).unwrap();
        let data = Pairing { base:"https://sync.example.org".into(),token:"synthetic-private-device-key".into(),last_sync:Some(1700000000000) };
        save(&root,&data).unwrap();
        let raw=fs::read(root.join(FILE)).unwrap();
        assert!(!raw.windows(data.token.len()).any(|row| row==data.token.as_bytes()));
        let restored=pairing(&root).unwrap().unwrap();
        assert_eq!(restored.token,data.token);
        assert_eq!(status(Some(restored)),json!({"connected":true,"server":"https://sync.example.org","lastSync":1700000000000u64}));
        fs::remove_file(root.join(FILE)).unwrap();
        assert!(pairing(&root).unwrap().is_none());
        fs::remove_dir_all(root).unwrap();
    }
}
