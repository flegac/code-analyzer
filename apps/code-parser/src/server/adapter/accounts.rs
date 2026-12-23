//! The accounts of the server in one json file, readable by its owner only.

use std::fs;
use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use crate::server::port::{Account, AccountStore};

pub struct FileAccounts {
    file: PathBuf,
    /// A save reads the file before writing it.
    writing: Mutex<()>,
}

impl FileAccounts {
    pub fn new(file: PathBuf) -> Self {
        Self {
            file,
            writing: Mutex::default(),
        }
    }

    /// Writes beside the file then renames, so that a stop in the middle loses no account.
    fn write(&self, accounts: &[Account]) -> io::Result<()> {
        if let Some(folder) = self.file.parent() {
            fs::create_dir_all(folder)?;
        }
        let beside = self.file.with_extension("tmp");
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&beside)?;
        file.write_all(&serde_json::to_vec_pretty(accounts)?)?;
        file.sync_all()?;
        fs::rename(beside, &self.file)
    }
}

impl AccountStore for FileAccounts {
    fn all(&self) -> Result<Vec<Account>, String> {
        match fs::read(&self.file) {
            // a file that cannot be read is an error, never "no account": anyone could then create the first one
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(error.to_string()),
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| error.to_string()),
        }
    }

    fn save(&self, account: &Account) -> Result<(), String> {
        let _turn = self.writing.lock().unwrap_or_else(PoisonError::into_inner);
        let mut accounts = self.all()?;
        accounts.retain(|other| other.name != account.name);
        accounts.push(account.clone());
        self.write(&accounts).map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_accounts_and_refuses_a_damaged_file() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("accounts.json");
        let store = FileAccounts::new(file.clone());
        let account = |hash: &str| Account {
            name: "ada".to_owned(),
            hash: hash.to_owned(),
            admin: true,
        };

        assert_eq!(store.all().unwrap(), []);
        store.save(&account("first")).unwrap();
        store.save(&account("second")).unwrap();
        assert_eq!(store.all().unwrap(), [account("second")]);

        fs::write(&file, "not json").unwrap();
        assert!(store.all().is_err());
        assert!(store.save(&account("third")).is_err());
    }
}
