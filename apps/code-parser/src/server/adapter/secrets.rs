//! The logins of the databases, kept in the keyring of the operating system (Windows Credential Manager, macOS
//! Keychain, the Secret Service on Linux): nothing of them is written in the data folder.

#[cfg(test)]
use std::collections::HashMap;
use std::sync::Arc;
#[cfg(test)]
use std::sync::{Mutex, PoisonError};

use crate::datamodel::Credentials;
use crate::server::port::Secrets;

const SERVICE: &str = "code-analyzer";

/// The keyring of the operating system.
#[derive(Debug, Default)]
pub struct KeyringSecrets;

impl KeyringSecrets {
    fn entry(key: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, key).map_err(|error| error.to_string())
    }
}

impl Secrets for KeyringSecrets {
    fn get(&self, key: &str) -> Option<Credentials> {
        let text = match Self::entry(key).ok()?.get_password() {
            Ok(text) => text,
            Err(keyring::Error::NoEntry) => return None,
            Err(error) => {
                tracing::warn!("the keyring cannot be read: {error}");
                return None;
            }
        };
        serde_json::from_str(&text).ok()
    }

    fn set(&self, key: &str, login: &Credentials) -> Result<(), String> {
        let text = serde_json::to_string(login).map_err(|error| error.to_string())?;
        Self::entry(key)?
            .set_password(&text)
            .map_err(|error| format!("the keyring refused it: {error}"))
    }

    fn delete(&self, key: &str) {
        if let Ok(entry) = Self::entry(key) {
            let _ = entry.delete_credential();
        }
    }
}

/// The logins of one space: its own names in a store shared with the others.
pub struct ScopedSecrets {
    store: Arc<dyn Secrets>,
    prefix: String,
}

impl ScopedSecrets {
    pub fn new(store: Arc<dyn Secrets>, space: &str) -> Self {
        Self {
            store,
            prefix: format!("{space}/"),
        }
    }

    fn key(&self, key: &str) -> String {
        format!("{}{key}", self.prefix)
    }
}

impl Secrets for ScopedSecrets {
    fn get(&self, key: &str) -> Option<Credentials> {
        self.store.get(&self.key(key))
    }

    fn set(&self, key: &str, login: &Credentials) -> Result<(), String> {
        self.store.set(&self.key(key), login)
    }

    fn delete(&self, key: &str) {
        self.store.delete(&self.key(key));
    }
}

/// Logins kept in memory only, for the tests.
#[cfg(test)]
#[derive(Debug, Default)]
pub struct MemorySecrets {
    kept: Mutex<HashMap<String, Credentials>>,
}

#[cfg(test)]
impl Secrets for MemorySecrets {
    fn get(&self, key: &str) -> Option<Credentials> {
        self.kept
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(key)
            .cloned()
    }

    fn set(&self, key: &str, login: &Credentials) -> Result<(), String> {
        self.kept
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(key.to_owned(), login.clone());
        Ok(())
    }

    fn delete(&self, key: &str) {
        self.kept
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(key);
    }
}
