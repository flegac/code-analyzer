//! Signing in and out, and the sessions that say who calls. Sessions live in memory: a restart signs everyone out.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

use crate::server::model::{Identity, Principal, Role};
use crate::server::port::{Account, AccountStore, IdentityProvider, SignIn};

/// How long a session lasts from its opening.
pub const SESSION_LIFE: Duration = Duration::from_secs(12 * 60 * 60);
const SIGN_IN_LIFE: Duration = Duration::from_secs(10 * 60);
/// Bounds on what anonymous requests can make the server keep.
const MAX_SESSIONS: usize = 10_000;
const MAX_SIGN_INS: usize = 1_000;

#[derive(Debug, PartialEq, Eq)]
pub enum AccessError {
    /// A name, a password or a setup code that cannot be taken.
    Invalid(String),
    /// Too many wrong passwords: the account waits.
    Throttled,
    /// The server cannot keep or read its accounts.
    Storage(String),
    /// No such way in on this server.
    Disabled(&'static str),
    /// The sign-in did not start here, or took too long.
    Expired,
    Refused(String),
}

impl std::fmt::Display for AccessError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Invalid(reason) => f.write_str(reason),
            Self::Throttled => f.write_str("too many wrong passwords: try again in a few minutes"),
            Self::Storage(reason) => write!(f, "the accounts cannot be used: {reason}"),
            Self::Disabled(what) => write!(f, "{what} is not enabled on this server"),
            Self::Expired => f.write_str("the sign-in expired: start again"),
            Self::Refused(reason) => write!(f, "sign-in refused: {reason}"),
        }
    }
}

/// How people get in.
pub enum Gate {
    /// No authentication: everyone who reaches the server is its single local user.
    Open,
    Guarded {
        way: Way,
        /// Whether the server can be tried without an account.
        guests: bool,
    },
}

/// Who checks that people are who they say.
pub enum Way {
    /// The server, with the accounts it holds.
    Accounts {
        store: Arc<dyn AccountStore>,
        /// Asked to create the first administrator, when others than this machine reach the server.
        setup_code: Option<String>,
    },
    /// An identity provider.
    Provider {
        provider: Arc<dyn IdentityProvider>,
        /// Emails or subjects of the administrators.
        admins: Vec<String>,
    },
}

/// What the way in asks for, for the viewer to show it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Entry {
    /// A name and a password given to the server, rather than a provider to go to.
    pub password: bool,
    /// No administrator yet: the first one is to be created.
    pub setup: bool,
    pub setup_code: bool,
}

/// The shortest password of an account without administration rights; the administrator chooses theirs freely.
const MIN_PASSWORD: usize = 12;
/// bcrypt reads no further.
const MAX_PASSWORD: usize = 72;
const MAX_NAME: usize = 100;
const COST: u32 = 12;
const MAX_FAILURES: usize = 8;
const FAILURE_WINDOW: Duration = Duration::from_secs(5 * 60);
/// The issuer of the accounts of the server, which keeps their spaces apart from those of a provider.
const OWN_ISSUER: &str = "local-accounts";

/// Creates or replaces an account from a password, for the settings given before the start.
pub fn set_account(
    store: &dyn AccountStore,
    name: &str,
    password: &str,
    admin: bool,
) -> Result<(), AccessError> {
    check_name(name)?;
    check_password(password, admin)?;
    let hash = bcrypt::hash(password, COST).map_err(storage)?;
    keep_account(store, name, hash, admin)
}

/// The same from a bcrypt hash, so that no password is written in a settings file.
pub fn keep_account(
    store: &dyn AccountStore,
    name: &str,
    hash: String,
    admin: bool,
) -> Result<(), AccessError> {
    check_name(name)?;
    if hash.parse::<bcrypt::HashParts>().is_err() {
        return Err(AccessError::Invalid(format!(
            "the hash given for {name:?} is not a bcrypt hash"
        )));
    }
    store
        .save(&Account {
            name: name.to_owned(),
            hash,
            admin,
        })
        .map_err(AccessError::Storage)
}

fn check_name(name: &str) -> Result<(), AccessError> {
    if name.is_empty()
        || name.len() > MAX_NAME
        || name.trim() != name
        || name.chars().any(char::is_control)
    {
        return Err(AccessError::Invalid("give the account a name".to_owned()));
    }
    Ok(())
}

fn check_password(password: &str, admin: bool) -> Result<(), AccessError> {
    let least = if admin { 1 } else { MIN_PASSWORD };
    if !(least..=MAX_PASSWORD).contains(&password.len()) {
        return Err(AccessError::Invalid(format!(
            "a password has {least} to {MAX_PASSWORD} characters"
        )));
    }
    Ok(())
}

fn storage(error: impl std::fmt::Display) -> AccessError {
    AccessError::Storage(error.to_string())
}

struct Timed<T> {
    value: T,
    ends: Instant,
}

#[derive(Default)]
struct Store {
    sessions: HashMap<String, Timed<Principal>>,
    sign_ins: HashMap<String, Timed<SignIn>>,
    /// The wrong passwords of late, by account name.
    failures: HashMap<String, Vec<Instant>>,
}

pub struct Access {
    gate: Gate,
    store: Mutex<Store>,
    /// One first administrator: two setups at once must not both pass.
    setting_up: Mutex<()>,
}

impl Access {
    pub fn new(gate: Gate) -> Self {
        Self {
            gate,
            store: Mutex::default(),
            setting_up: Mutex::default(),
        }
    }

    pub fn guarded(&self) -> bool {
        matches!(self.gate, Gate::Guarded { .. })
    }

    pub fn guests(&self) -> bool {
        matches!(self.gate, Gate::Guarded { guests: true, .. })
    }

    /// Who holds `session`; on an open server, the local user whatever it is.
    pub fn principal(&self, session: Option<&str>) -> Option<Principal> {
        if !self.guarded() {
            return Some(Principal::local());
        }
        let mut store = self.lock();
        let key = session?;
        let now = Instant::now();
        match store.sessions.get(key) {
            Some(found) if found.ends > now => Some(found.value.clone()),
            Some(_) => {
                store.sessions.remove(key);
                None
            }
            None => None,
        }
    }

    /// What the way in asks for. Blocking: the accounts are read.
    pub fn entry(&self) -> Result<Entry, AccessError> {
        let Gate::Guarded {
            way: Way::Accounts { store, setup_code },
            ..
        } = &self.gate
        else {
            return Ok(Entry {
                password: false,
                setup: false,
                setup_code: false,
            });
        };
        let setup = !store
            .all()
            .map_err(AccessError::Storage)?
            .iter()
            .any(|account| account.admin);
        Ok(Entry {
            password: true,
            setup,
            setup_code: setup && setup_code.is_some(),
        })
    }

    /// Creates the first administrator and signs them in; refused once there is one. Blocking.
    pub fn set_up(&self, name: &str, password: &str, code: &str) -> Result<String, AccessError> {
        let (store, setup_code) = self.accounts()?;
        let _turn = self
            .setting_up
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if !self.entry()?.setup {
            return Err(AccessError::Disabled("creating the first administrator"));
        }
        if setup_code.is_some_and(|expected| expected != code.trim()) {
            return Err(AccessError::Invalid(
                "that is not the setup code of the server log".to_owned(),
            ));
        }
        set_account(store.as_ref(), name, password, true)?;
        self.open_for(name, true)
    }

    /// Signs in with an account of the server. Blocking: hashing a password is slow on purpose.
    pub fn sign_in(&self, name: &str, password: &str) -> Result<String, AccessError> {
        let (store, _) = self.accounts()?;
        if self.recent_failures(name) >= MAX_FAILURES {
            return Err(AccessError::Throttled);
        }
        let account = store
            .all()
            .map_err(AccessError::Storage)?
            .into_iter()
            .find(|account| account.name == name);
        let matches = match &account {
            Some(account) => bcrypt::verify(password, &account.hash).map_err(storage)?,
            None => {
                // as long as for a known name, so that the time tells nothing
                let _ = bcrypt::hash(password, COST);
                false
            }
        };
        match account {
            Some(account) if matches => {
                self.lock().failures.remove(name);
                self.open_for(&account.name, account.admin)
            }
            _ => {
                let mut store = self.lock();
                if store.failures.len() >= MAX_SIGN_INS {
                    store.failures.clear();
                }
                store
                    .failures
                    .entry(name.to_owned())
                    .or_default()
                    .push(Instant::now());
                Err(AccessError::Invalid("wrong name or password".to_owned()))
            }
        }
    }

    fn recent_failures(&self, name: &str) -> usize {
        let mut store = self.lock();
        let Some(failures) = store.failures.get_mut(name) else {
            return 0;
        };
        failures.retain(|at| at.elapsed() < FAILURE_WINDOW);
        failures.len()
    }

    fn accounts(&self) -> Result<(&Arc<dyn AccountStore>, Option<&String>), AccessError> {
        match &self.gate {
            Gate::Guarded {
                way: Way::Accounts { store, setup_code },
                ..
            } => Ok((store, setup_code.as_ref())),
            _ => Err(AccessError::Disabled("signing in with a password")),
        }
    }

    fn open_for(&self, name: &str, admin: bool) -> Result<String, AccessError> {
        let identity = Identity {
            issuer: OWN_ISSUER.to_owned(),
            subject: name.to_owned(),
            name: name.to_owned(),
            email: None,
        };
        self.open(Principal {
            space: space_of(&identity),
            role: if admin { Role::Admin } else { Role::User },
            name: identity.name,
        })
    }

    /// Starts a sign-in with the provider. Blocking: the provider is asked for its configuration.
    pub fn begin(&self) -> Result<SignIn, AccessError> {
        let Gate::Guarded {
            way: Way::Provider { provider, .. },
            ..
        } = &self.gate
        else {
            return Err(AccessError::Disabled("signing in with a provider"));
        };
        let sign_in = provider.begin().map_err(AccessError::Refused)?;
        let mut store = self.lock();
        keep(
            &mut store.sign_ins,
            sign_in.state.clone(),
            sign_in.clone(),
            SIGN_IN_LIFE,
            MAX_SIGN_INS,
        );
        Ok(sign_in)
    }

    /// Ends the sign-in of `state` and opens a session; returns its token. A state is good once. Blocking.
    pub fn complete(&self, state: &str, code: &str) -> Result<String, AccessError> {
        let Gate::Guarded {
            way: Way::Provider { provider, admins },
            ..
        } = &self.gate
        else {
            return Err(AccessError::Disabled("signing in with a provider"));
        };
        let sign_in = self
            .lock()
            .sign_ins
            .remove(state)
            .filter(|found| found.ends > Instant::now())
            .ok_or(AccessError::Expired)?
            .value;
        let identity = provider
            .complete(&sign_in, code)
            .map_err(AccessError::Refused)?;
        let admin = admins.iter().any(|admin| {
            *admin == identity.subject
                || identity
                    .email
                    .as_ref()
                    .is_some_and(|email| email.eq_ignore_ascii_case(admin))
        });
        self.open(Principal {
            space: space_of(&identity),
            role: if admin { Role::Admin } else { Role::User },
            name: identity.name,
        })
    }

    /// Opens a session in the shared guest space.
    pub fn enter_as_guest(&self) -> Result<String, AccessError> {
        if !self.guests() {
            return Err(AccessError::Disabled("guest access"));
        }
        self.open(Principal::guest())
    }

    pub fn end(&self, session: &str) {
        self.lock().sessions.remove(session);
    }

    fn open(&self, principal: Principal) -> Result<String, AccessError> {
        let token = token()?;
        keep(
            &mut self.lock().sessions,
            token.clone(),
            principal,
            SESSION_LIFE,
            MAX_SESSIONS,
        );
        Ok(token)
    }

    fn lock(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Keeps an entry for `life`; when full, the ones about to end make room.
fn keep<T>(
    entries: &mut HashMap<String, Timed<T>>,
    key: String,
    value: T,
    life: Duration,
    most: usize,
) {
    let now = Instant::now();
    entries.retain(|_, entry| entry.ends > now);
    while entries.len() >= most {
        let Some(oldest) = entries
            .iter()
            .min_by_key(|(_, entry)| entry.ends)
            .map(|(key, _)| key.clone())
        else {
            break;
        };
        entries.remove(&oldest);
    }
    entries.insert(
        key,
        Timed {
            value,
            ends: now + life,
        },
    );
}

/// 256 bits from the operating system.
pub fn token() -> Result<String, AccessError> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| AccessError::Refused(error.to_string()))?;
    Ok(hex(&bytes))
}

/// The space of a person: a name safe for a folder, the same at each sign-in, that two providers cannot share.
fn space_of(identity: &Identity) -> String {
    let digest = Sha256::digest(format!("{}\n{}", identity.issuer, identity.subject));
    format!("u-{}", hex(&digest[..16]))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests;
