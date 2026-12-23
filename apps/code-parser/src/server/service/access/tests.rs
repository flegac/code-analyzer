use super::*;

struct Provider;

impl IdentityProvider for Provider {
    fn begin(&self) -> Result<SignIn, String> {
        Ok(SignIn {
            url: "https://id.example/auth".to_owned(),
            state: "s1".to_owned(),
            nonce: "n".to_owned(),
            verifier: "v".to_owned(),
        })
    }

    /// The code is the subject.
    fn complete(&self, _: &SignIn, code: &str) -> Result<Identity, String> {
        Ok(Identity {
            issuer: "https://id.example".to_owned(),
            subject: code.to_owned(),
            name: code.to_owned(),
            email: Some(format!("{code}@example.com")),
        })
    }
}

fn guarded(guests: bool) -> Access {
    Access::new(Gate::Guarded {
        way: Way::Provider {
            provider: Arc::new(Provider),
            admins: vec!["Root@example.com".to_owned()],
        },
        guests,
    })
}

fn sign_in(access: &Access, who: &str) -> Principal {
    let state = access.begin().unwrap().state;
    let session = access.complete(&state, who).unwrap();
    access.principal(Some(&session)).unwrap()
}

#[test]
fn each_person_has_a_space_and_keeps_it() {
    let access = guarded(false);
    let (ada, bob) = (sign_in(&access, "ada"), sign_in(&access, "bob"));

    assert_ne!(ada.space, bob.space);
    assert_eq!(ada.space, sign_in(&access, "ada").space);
    assert_eq!(
        (ada.role, sign_in(&access, "root").role),
        (Role::User, Role::Admin)
    );
}

#[test]
fn a_sign_in_is_good_once() {
    let access = guarded(false);
    let state = access.begin().unwrap().state;
    access.complete(&state, "ada").unwrap();

    assert_eq!(access.complete(&state, "ada"), Err(AccessError::Expired));
    assert_eq!(access.complete("forged", "ada"), Err(AccessError::Expired));
}

#[test]
fn nobody_gets_in_without_a_session() {
    let access = guarded(true);
    assert_eq!(access.principal(None), None);
    assert_eq!(access.principal(Some("forged")), None);

    let session = access.enter_as_guest().unwrap();
    assert_eq!(access.principal(Some(&session)).unwrap().role, Role::Guest);
    access.end(&session);
    assert_eq!(access.principal(Some(&session)), None);
}

#[test]
fn guests_come_in_only_when_allowed() {
    assert!(guarded(false).enter_as_guest().is_err());
    assert_eq!(
        Access::new(Gate::Open).principal(None).unwrap().role,
        Role::Local
    );
}

#[derive(Default)]
struct Kept(Mutex<Vec<Account>>);

impl AccountStore for Kept {
    fn all(&self) -> Result<Vec<Account>, String> {
        Ok(self.0.lock().unwrap().clone())
    }

    fn save(&self, account: &Account) -> Result<(), String> {
        let mut accounts = self.0.lock().unwrap();
        accounts.retain(|other| other.name != account.name);
        accounts.push(account.clone());
        Ok(())
    }
}

fn with_accounts(setup_code: Option<&str>) -> (Access, Arc<Kept>) {
    let store = Arc::new(Kept::default());
    let access = Access::new(Gate::Guarded {
        way: Way::Accounts {
            store: store.clone(),
            setup_code: setup_code.map(str::to_owned),
        },
        guests: false,
    });
    (access, store)
}

const PASSWORD: &str = "a long enough one";

#[test]
fn the_first_administrator_is_created_once() {
    let (access, store) = with_accounts(None);
    assert!(access.entry().unwrap().setup);
    assert!(matches!(
        access.set_up("admin", "", ""),
        Err(AccessError::Invalid(_))
    ));

    let session = access.set_up("admin", PASSWORD, "").unwrap();

    assert_eq!(access.principal(Some(&session)).unwrap().role, Role::Admin);
    assert!(!access.entry().unwrap().setup);
    assert!(matches!(
        access.set_up("eve", PASSWORD, ""),
        Err(AccessError::Disabled(_))
    ));
    let kept = store.all().unwrap();
    assert_eq!(kept.len(), 1);
    assert!(!kept[0].hash.contains(PASSWORD));
}

#[test]
fn only_the_administrator_may_choose_a_short_password() {
    let (access, store) = with_accounts(None);

    assert!(set_account(store.as_ref(), "ada", "short", false).is_err());
    assert!(access.set_up("admin", "short", "").is_ok());
}

#[test]
fn an_exposed_server_asks_for_the_setup_code() {
    let (access, _) = with_accounts(Some("c0de"));
    assert!(access.entry().unwrap().setup_code);

    assert!(access.set_up("eve", PASSWORD, "guess").is_err());
    assert!(access.set_up("admin", PASSWORD, " c0de ").is_ok());
}

#[test]
fn a_password_signs_in_and_wrong_ones_are_slowed_down() {
    let (access, store) = with_accounts(None);
    set_account(store.as_ref(), "ada", PASSWORD, false).unwrap();

    let session = access.sign_in("ada", PASSWORD).unwrap();
    assert_eq!(access.principal(Some(&session)).unwrap().role, Role::User);
    for _ in 0..MAX_FAILURES {
        assert!(matches!(
            access.sign_in("ada", "wrong"),
            Err(AccessError::Invalid(_))
        ));
    }
    assert_eq!(access.sign_in("ada", PASSWORD), Err(AccessError::Throttled));
}
