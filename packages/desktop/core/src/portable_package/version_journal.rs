//! Durable state-machine vocabulary for a versioned Windows installation.
//!
//! The active version is never changed until the independently verified
//! candidate actually starts. A pending launch is a trial owned by the
//! update transaction, not the normal launcher's default. If that owner
//! dies, normal startup still has the last committed version.
//!
//! The journal is deliberately not a package trust oracle: the caller must
//! retain the verified stage and lock before beginning or confirming a trial.
use serde::{Deserialize, Serialize};
use super::{hex, Result};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, tag = "layout", rename_all = "kebab-case")]
pub enum Version {
    /// The current in-place Setup layout, retained for the migration release.
    Legacy { commit: String },
    /// A private, independently verified stage; only safe fixed-format
    /// identifiers are ever used to derive its directory path.
    Staged {
        commit: String,
        nonce: String,
        package_sha256: String,
        tree_sha256: String,
    },
}

impl Version {
    fn valid(&self) -> bool {
        match self {
            Self::Legacy { commit } => hex(commit, 40),
            Self::Staged { commit, nonce, package_sha256, tree_sha256 } =>
                hex(commit, 40) && hex(nonce, 32) &&
                hex(package_sha256, 64) && hex(tree_sha256, 64),
        }
    }

    pub fn commit(&self) -> &str {
        match self {
            Self::Legacy { commit } | Self::Staged { commit, .. } => commit,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Trial {
    transaction: String,
    target: Version,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Journal {
    format: u8,
    active: Version,
    previous: Option<Version>,
    trial: Option<Trial>,
}

impl Journal {
    pub fn migration(legacy: Version) -> Result<Self> {
        if !matches!(legacy, Version::Legacy { .. }) || !legacy.valid() {
            return Err("Invalid installed version identity.");
        }
        Ok(Self { format: 1, active: legacy, previous: None, trial: None })
    }

    pub fn decode(bytes: &[u8]) -> Result<Self> {
        if bytes.len() > 4096 { return Err("Version journal exceeds size limit."); }
        let journal: Self = serde_json::from_slice(bytes)
            .map_err(|_| "Invalid version journal.")?;
        if !journal.valid() { return Err("Invalid version journal."); }
        Ok(journal)
    }

    pub fn encode(&self) -> Result<Vec<u8>> {
        if !self.valid() { return Err("Invalid version journal."); }
        serde_json::to_vec(self).map_err(|_| "Could not encode version journal.")
    }

    fn valid(&self) -> bool {
        self.format == 1 && self.active.valid() &&
        self.previous.as_ref().is_none_or(|v| v.valid() && v.commit() != self.active.commit()) &&
        self.trial.as_ref().is_none_or(|t| hex(&t.transaction, 32) &&
            t.target.valid() && matches!(t.target, Version::Staged { .. }) &&
            t.target.commit() != self.active.commit() &&
            self.previous.as_ref().is_none_or(|v| v.commit() != t.target.commit()))
    }

    /// The only selection ordinary launch may use, including recovery after
    /// a terminated updater. Uncommitted trials must never auto-promote.
    pub fn active(&self) -> &Version { &self.active }
    pub fn previous(&self) -> Option<&Version> { self.previous.as_ref() }

    /// The exclusive update owner selects an exact verified candidate. The
    /// independent release check is responsible for preventing downgrades.
    pub fn begin(&mut self, transaction: String, target: Version) -> Result<()> {
        if self.trial.is_some() || !hex(&transaction, 32) || !target.valid() ||
            !matches!(target, Version::Staged { .. }) ||
            target.commit() == self.active.commit() ||
            self.previous.as_ref().is_some_and(|v| v.commit() == target.commit())
        {
            return Err("Invalid or conflicting version trial.");
        }
        self.trial = Some(Trial { transaction, target });
        Ok(())
    }

    pub fn trial(&self, transaction: &str) -> Result<&Version> {
        self.trial.as_ref().filter(|t| t.transaction == transaction)
            .map(|t| &t.target).ok_or("Version trial does not belong to this transaction.")
    }

    /// Only call after a trusted launch-readiness acknowledgment from the
    /// exact new child, while its immutable stage remains verified.
    pub fn confirm(&mut self, transaction: &str, launched: &Version) -> Result<()> {
        if self.trial(transaction)? != launched {
            return Err("Started version differs from verified trial.");
        }
        let target = self.trial.take().expect("checked trial").target;
        self.previous = Some(std::mem::replace(&mut self.active, target));
        Ok(())
    }

    /// Rollback is a journal change only: the previous committed payload
    /// has never been copied over or removed.
    pub fn abandon(&mut self, transaction: &str) -> Result<()> {
        self.trial(transaction)?;
        self.trial = None;
        Ok(())
    }

    /// A new exclusive owner may clear a stranded trial after it has proven
    /// the former update owner/child has exited. No files are removed here.
    pub fn recover_abandoned(&mut self) { self.trial = None; }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn legacy() -> Version { Version::Legacy { commit: "a".repeat(40) } }
    fn staged(commit: char) -> Version {
        Version::Staged {
            commit: commit.to_string().repeat(40), nonce: "d".repeat(32),
            package_sha256: "e".repeat(64), tree_sha256: "f".repeat(64),
        }
    }
    fn token() -> String { "1".repeat(32) }

    #[test]
    fn trial_is_never_the_default_on_restart() {
        let mut state = Journal::migration(legacy()).unwrap();
        state.begin(token(), staged('b')).unwrap();
        let mut restarted = Journal::decode(&state.encode().unwrap()).unwrap();
        assert_eq!(restarted.active(), &legacy());
        assert_eq!(restarted.trial(&token()).unwrap(), &staged('b'));
        restarted.recover_abandoned();
        assert_eq!(restarted.active(), &legacy());
        assert!(restarted.trial(&token()).is_err());
    }

    #[test]
    fn exact_acknowledgment_promotes_and_retains_previous() {
        let mut state = Journal::migration(legacy()).unwrap();
        state.begin(token(), staged('b')).unwrap();
        assert!(state.confirm(&"2".repeat(32), &staged('b')).is_err());
        assert!(state.confirm(&token(), &staged('c')).is_err());
        assert_eq!(state.active(), &legacy());
        state.confirm(&token(), &staged('b')).unwrap();
        assert_eq!(state.active(), &staged('b'));
        assert_eq!(state.previous(), Some(&legacy()));
        assert!(state.confirm(&token(), &staged('b')).is_err());
        assert_eq!(Journal::decode(&state.encode().unwrap()).unwrap(), state);
    }

    #[test]
    fn refuses_wrong_owner_conflicts_and_reuse() {
        let mut state = Journal::migration(legacy()).unwrap();
        assert!(state.begin(token(), staged('a')).is_err());
        assert!(state.begin(token(), staged('/')).is_err());
        assert!(state.begin("../escape".into(), staged('b')).is_err());
        state.begin(token(), staged('b')).unwrap();
        assert!(state.begin("2".repeat(32), staged('c')).is_err());
        assert!(state.abandon("old").is_err());
        state.abandon(&token()).unwrap();
        assert_eq!(state.active(), &legacy());
    }

    #[test]
    fn malformed_or_oversized_state_is_refused() {
        assert!(Journal::decode(&[b' '; 4097]).is_err());
        let state = Journal::migration(legacy()).unwrap();
        let mut value: serde_json::Value = serde_json::from_slice(&state.encode().unwrap()).unwrap();
        value["format"] = 2.into();
        assert!(Journal::decode(&serde_json::to_vec(&value).unwrap()).is_err());
        value["format"] = 1.into();
        value["active"]["commit"] = "../malicious".into();
        assert!(Journal::decode(&serde_json::to_vec(&value).unwrap()).is_err());
    }
}
