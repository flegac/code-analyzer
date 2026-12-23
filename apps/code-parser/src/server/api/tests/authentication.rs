//! Who gets in, what each role may do, and that no space reaches another.

use std::io::{Cursor, Write};

use super::*;
use crate::server::model::Identity;
use crate::server::port::{IdentityProvider, SignIn};
use crate::server::{
    AccountAuth, AuthSettings, OidcAuth, OidcSettings, PresetAccount, Secret, assemble,
};

/// Signs in whoever the code names; the state is unique to each sign-in.
#[derive(Default)]
struct Provider(std::sync::atomic::AtomicUsize);

impl IdentityProvider for Provider {
    fn begin(&self) -> Result<SignIn, String> {
        let state = self.0.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        Ok(SignIn {
            url: format!("https://id.example/auth?state={state}"),
            state: state.to_string(),
            nonce: "n".to_owned(),
            verifier: "v".to_owned(),
        })
    }

    fn complete(&self, _: &SignIn, code: &str) -> Result<Identity, String> {
        Ok(Identity {
            issuer: "https://id.example".to_owned(),
            subject: code.to_owned(),
            name: code.to_owned(),
            email: Some(format!("{code}@example.com")),
        })
    }
}

fn guarded() -> (tempfile::TempDir, Router) {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().to_path_buf();
    let app = assemble(
        Settings {
            data_dir: root.join("projects"),
            catalogue: CatalogueBackend::Sqlite(root.join("catalogue.db")),
            layouts_dir: root.join("layouts"),
            filters_dir: root.join("filters"),
            profiles_dir: root.join("styles"),
            plugins_dir: root.join("plugins"),
            repo_root: root.clone(),
            workspace: None,
            vault_config: root.join("vault.yaml"),
            machine_host: None,
            allowed_hosts: Vec::new(),
            spaces_dir: root.join("spaces"),
            auth: AuthSettings::Oidc(Box::new(OidcAuth {
                provider: OidcSettings {
                    issuer: "https://id.example".to_owned(),
                    internal_url: None,
                    client_id: "code-analyzer".to_owned(),
                    client_secret: "secret".to_owned(),
                    redirect_url: "http://localhost/api/auth/callback".to_owned(),
                },
                public_url: "http://localhost:4200".to_owned(),
                admins: vec!["root@example.com".to_owned()],
                guests: true,
            })),
        },
        Some(Arc::new(Provider::default())),
    )
    .unwrap();
    (directory, app)
}

struct Answer {
    status: StatusCode,
    cookies: Vec<String>,
    location: String,
    body: Value,
}

async fn send(
    app: &Router,
    method: Method,
    uri: &str,
    cookie: &str,
    origin: Option<&str>,
    body: Vec<u8>,
) -> Answer {
    let mut builder = axum::http::Request::builder()
        .method(method)
        .uri(uri)
        .header(header::HOST, "localhost:4200")
        .header(header::COOKIE, cookie)
        .header(header::CONTENT_TYPE, "application/json");
    if let Some(origin) = origin {
        builder = builder.header(header::ORIGIN, origin);
    }
    let response = app
        .clone()
        .oneshot(builder.body(Body::from(body)).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let text = |name: header::HeaderName| {
        response
            .headers()
            .get_all(name)
            .iter()
            .map(|value| value.to_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    let (cookies, location) = (text(header::SET_COOKIE), text(header::LOCATION).join(""));
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    Answer {
        status,
        cookies,
        location,
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    }
}

async fn get(app: &Router, uri: &str, session: &str) -> Answer {
    send(app, Method::GET, uri, session, None, Vec::new()).await
}

/// The `name=value` of a cookie the answer sets.
fn pair(answer: &Answer, name: &str) -> String {
    let cookie = answer
        .cookies
        .iter()
        .find(|cookie| cookie.starts_with(&format!("{name}=")))
        .unwrap_or_else(|| panic!("no {name} cookie"));
    cookie.split(';').next().unwrap().to_owned()
}

async fn sign_in(app: &Router, who: &str) -> String {
    let started = get(app, "/api/auth/login", "").await;
    assert_eq!(started.status, StatusCode::SEE_OTHER);
    let state = started.location.rsplit('=').next().unwrap();
    let back = get(
        app,
        &format!("/api/auth/callback?code={who}&state={state}"),
        &pair(&started, "ca_signin"),
    )
    .await;
    assert_eq!(back.location, "http://localhost:4200/");
    assert!(back.cookies[0].contains("HttpOnly; SameSite=Lax"));
    pair(&back, "ca_session")
}

async fn guest(app: &Router) -> String {
    let answer = send(app, Method::POST, "/api/auth/guest", "", None, Vec::new()).await;
    assert_eq!(answer.status, StatusCode::NO_CONTENT);
    pair(&answer, "ca_session")
}

#[tokio::test]
async fn everything_but_the_way_in_needs_a_session() {
    let (_directory, app) = guarded();

    for uri in [
        "/api/projects",
        "/api/layouts",
        "/api/plugins",
        "/api/jobs",
        "/api/places",
        "/api/live/x/graph",
        "/api/ws",
        "/api/audit/rules",
    ] {
        let answer = get(&app, uri, "ca_session=forged").await;
        assert_eq!(answer.status, StatusCode::UNAUTHORIZED, "{uri}");
    }
    let me = get(&app, "/api/auth/me", "").await;
    assert_eq!(
        (me.status, &me.body["user"]),
        (StatusCode::OK, &Value::Null)
    );
    assert_eq!(me.body["guests"], true);
}

#[tokio::test]
async fn an_answer_is_only_taken_from_the_browser_that_asked() {
    let (_directory, app) = guarded();
    let started = get(&app, "/api/auth/login", "").await;
    let state = started.location.rsplit('=').next().unwrap();

    let back = get(
        &app,
        &format!("/api/auth/callback?code=eve&state={state}"),
        "",
    )
    .await;

    assert_eq!(back.location, "http://localhost:4200/?signin=failed");
    assert!(
        back.cookies
            .iter()
            .all(|cookie| !cookie.starts_with("ca_session="))
    );
}

#[tokio::test]
async fn a_space_reaches_no_other() {
    let (directory, app) = guarded();
    let (ada, bob) = (sign_in(&app, "ada").await, sign_in(&app, "bob").await);
    let anonymous = guest(&app).await;
    // one request puts ada's space together; then give it a project
    assert_eq!(get(&app, "/api/projects", &ada).await.body, json!([]));
    let layout = b"{\"name\":\"Mine\"}".to_vec();
    let saved = send(&app, Method::PUT, "/api/layouts/mine", &ada, None, layout).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);

    assert_eq!(
        get(&app, "/api/layouts/mine", &ada).await.status,
        StatusCode::OK
    );
    for other in [&bob, &anonymous] {
        assert_eq!(
            get(&app, "/api/layouts/mine", other).await.status,
            StatusCode::NOT_FOUND
        );
        // each starts from the shipped settings
        assert_eq!(
            get(&app, "/api/layouts/structure", other).await.status,
            StatusCode::OK
        );
    }
    let spaces = std::fs::read_dir(directory.path().join("spaces")).unwrap();
    assert_eq!(spaces.count(), 3);
    assert!(!directory.path().join("layouts/mine.yaml").exists());
}

/// A copy of a shipped plugin under another id, claiming another extension.
async fn archive(app: &Router, session: &str, id: &str) -> Vec<u8> {
    let response = app
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri("/api/plugins/python/archive")
                .header(header::HOST, "localhost")
                .header(header::COOKIE, session)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let mut source = zip::ZipArchive::new(Cursor::new(bytes.to_vec())).unwrap();
    let mut target = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for index in 0..source.len() {
        let mut file = source.by_index(index).unwrap();
        let name = file.name().to_owned();
        let mut content = Vec::new();
        std::io::Read::read_to_end(&mut file, &mut content).unwrap();
        if name == "plugin.json" {
            let mut manifest: Value = serde_json::from_slice(&content).unwrap();
            manifest["id"] = json!(id);
            manifest["aliases"] = json!([]);
            manifest["files"] = json!({ "extensions": [id] });
            content = manifest.to_string().into_bytes();
        }
        target
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        target.write_all(&content).unwrap();
    }
    target.finish().unwrap().into_inner()
}

#[tokio::test]
async fn a_plugin_belongs_to_the_space_that_added_it() {
    let (_directory, app) = guarded();
    let (ada, bob) = (sign_in(&app, "carol").await, sign_in(&app, "dan").await);
    let plugin = archive(&app, &ada, "carolang").await;

    let added = send(&app, Method::POST, "/api/plugins", &ada, None, plugin).await;
    assert_eq!(added.status, StatusCode::CREATED, "{}", added.body);

    let ids = |answer: Answer| {
        let list = answer.body.as_array().unwrap().clone();
        list.iter().any(|plugin| plugin["id"] == "carolang")
    };
    assert!(ids(get(&app, "/api/plugins", &ada).await));
    assert!(!ids(get(&app, "/api/plugins", &bob).await));
    assert_eq!(
        get(&app, "/api/plugins/carolang", &bob).await.status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn a_guest_reads_the_settings_but_does_not_change_them() {
    let (_directory, app) = guarded();
    let session = guest(&app).await;

    assert_eq!(
        get(&app, "/api/layouts", &session).await.status,
        StatusCode::OK
    );
    for (method, uri) in [
        (Method::PUT, "/api/layouts/x"),
        (Method::DELETE, "/api/filters/structure"),
        (Method::PUT, "/api/styles/x/yaml"),
        (Method::POST, "/api/plugins"),
        (Method::DELETE, "/api/plugins/python"),
        (Method::DELETE, "/api/projects/x"),
        (Method::PUT, "/api/projects/x/config"),
    ] {
        let answer = send(&app, method.clone(), uri, &session, None, b"{}".to_vec()).await;
        assert_eq!(answer.status, StatusCode::FORBIDDEN, "{method} {uri}");
    }
}

#[tokio::test]
async fn only_an_administrator_reaches_the_server_and_its_databases() {
    let (_directory, app) = guarded();
    let anonymous = guest(&app).await;
    let user = sign_in(&app, "ada").await;
    let admin = sign_in(&app, "root").await;

    for request in [
        json!({ "root": "/etc" }),
        json!({ "database": "postgres://localhost/db" }),
        json!({ "git": "https://example.org/a/b", "scip": ["/etc/passwd"] }),
    ] {
        for session in [&anonymous, &user] {
            let body = request.to_string().into_bytes();
            let answer = send(&app, Method::POST, "/api/parse", session, None, body).await;
            assert_eq!(answer.status, StatusCode::FORBIDDEN, "{request}");
        }
    }
    for uri in ["/api/browse", "/api/places"] {
        assert_eq!(get(&app, uri, &user).await.status, StatusCode::FORBIDDEN);
        assert_eq!(get(&app, uri, &admin).await.status, StatusCode::OK);
    }
}

#[tokio::test]
async fn another_site_changes_nothing() {
    let (_directory, app) = guarded();
    let session = sign_in(&app, "ada").await;

    for uri in ["/api/auth/logout", "/api/parse"] {
        let origin = Some("https://evil.example");
        let answer = send(&app, Method::POST, uri, &session, origin, b"{}".to_vec()).await;
        assert_eq!(answer.status, StatusCode::FORBIDDEN, "{uri}");
    }
    assert_eq!(
        get(&app, "/api/projects", &session).await.status,
        StatusCode::OK
    );

    let out = send(
        &app,
        Method::POST,
        "/api/auth/logout",
        &session,
        None,
        Vec::new(),
    )
    .await;
    assert_eq!(out.status, StatusCode::NO_CONTENT);
    assert_eq!(
        get(&app, "/api/projects", &session).await.status,
        StatusCode::UNAUTHORIZED
    );
}

fn with_accounts(root: &std::path::Path, preset: Vec<PresetAccount>) -> Router {
    router(Settings {
        data_dir: root.join("projects"),
        catalogue: CatalogueBackend::Files,
        layouts_dir: root.join("layouts"),
        filters_dir: root.join("filters"),
        profiles_dir: root.join("styles"),
        plugins_dir: root.join("plugins"),
        repo_root: root.to_path_buf(),
        workspace: None,
        vault_config: root.join("vault.yaml"),
        machine_host: None,
        allowed_hosts: Vec::new(),
        spaces_dir: root.join("spaces"),
        auth: AuthSettings::Accounts(Box::new(AccountAuth {
            accounts: root.join("accounts.json"),
            preset,
            public_url: None,
            local_only: true,
            guests: false,
        })),
    })
    .unwrap()
}

async fn post(app: &Router, uri: &str, body: Value) -> Answer {
    let body = body.to_string().into_bytes();
    send(app, Method::POST, uri, "", None, body).await
}

#[tokio::test]
async fn the_first_visit_creates_the_administrator() {
    let directory = tempfile::tempdir().unwrap();
    let app = with_accounts(directory.path(), Vec::new());
    let me = get(&app, "/api/auth/me", "").await.body;
    assert_eq!(
        (&me["password"], &me["setup"], &me["setupCode"]),
        (&json!(true), &json!(true), &json!(false))
    );

    let given = json!({ "name": "admin", "password": "a long enough one" });
    let created = post(&app, "/api/auth/setup", given.clone()).await;
    assert_eq!(created.status, StatusCode::NO_CONTENT, "{}", created.body);
    let session = pair(&created, "ca_session");
    assert_eq!(
        get(&app, "/api/places", &session).await.status,
        StatusCode::OK
    );
    assert_eq!(
        post(&app, "/api/auth/setup", given.clone()).await.status,
        StatusCode::NOT_FOUND
    );

    // the account outlives the server
    let again = with_accounts(directory.path(), Vec::new());
    assert_eq!(get(&again, "/api/auth/me", "").await.body["setup"], false);
    let signed = post(&again, "/api/auth/password", given).await;
    assert_eq!(signed.status, StatusCode::NO_CONTENT);
    let wrong = json!({ "name": "admin", "password": "not that one at all" });
    assert_eq!(
        post(&again, "/api/auth/password", wrong).await.status,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn an_administrator_given_before_the_start_skips_the_setup() {
    let directory = tempfile::tempdir().unwrap();
    let preset = vec![PresetAccount {
        name: "root".to_owned(),
        secret: Secret::Password("given in the settings".to_owned()),
        admin: true,
    }];

    let app = with_accounts(directory.path(), preset);

    assert_eq!(get(&app, "/api/auth/me", "").await.body["setup"], false);
    let given = json!({ "name": "root", "password": "given in the settings" });
    assert_eq!(
        post(&app, "/api/auth/password", given).await.status,
        StatusCode::NO_CONTENT
    );
}
