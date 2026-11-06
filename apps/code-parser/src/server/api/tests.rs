//! The routes, end to end, over a data directory in a temporary folder.

use axum::body::Body;
use axum::http::Method;
use http_body_util::BodyExt;
use std::time::Duration;
use tower::ServiceExt;

use std::fs;
use std::path::PathBuf;

use super::*;
use crate::server::{CatalogueBackend, Settings, model, router};

struct Workspace {
    _directory: tempfile::TempDir,
    root: PathBuf,
    app: Router,
}

fn workspace() -> Workspace {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().to_path_buf();
    fs::create_dir_all(root.join("projects")).unwrap();
    let app = router(Settings {
        data_dir: root.join("projects"),
        catalogue: CatalogueBackend::Files,
        layouts_dir: root.join("layouts"),
        filters_dir: root.join("filters"),
        profiles_dir: root.join("styles"),
        plugins_dir: root.join("plugins"),
        repo_root: root.clone(),
    })
    .unwrap();
    Workspace {
        _directory: directory,
        root,
        app,
    }
}

async fn call(app: &Router, method: Method, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
    let mut builder = axum::http::Request::builder()
        .method(method)
        .uri(uri)
        .header(header::HOST, "localhost:4201");
    let payload = match body {
        Some(body) => {
            builder = builder.header(header::CONTENT_TYPE, "application/json");
            Body::from(body.to_string())
        }
        None => Body::empty(),
    };
    let response = app
        .clone()
        .oneshot(builder.body(payload).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn write_graph(root: &std::path::Path, name: &str) {
    let directory = root.join("projects").join(name);
    fs::create_dir_all(&directory).unwrap();
    let graph = json!({
        "schema": model::GRAPH_SCHEMA,
        "meta": { "name": name, "languages": ["python"] },
        "nodes": [{ "id": "a" }, { "id": "b" }],
        "edges": [{ "source": "a", "target": "b", "kind": "calls" }],
    });
    fs::write(directory.join("graph.json"), graph.to_string()).unwrap();
}

#[tokio::test]
async fn digests_the_problems_of_a_project() {
    let space = workspace();
    let directory = space.root.join("projects/demo");
    fs::create_dir_all(&directory).unwrap();
    let node = |id: &str| json!({ "id": id, "kind": "function", "name": id });
    let mut nodes: Vec<Value> = (0..12).map(|index| node(&format!("u{index}"))).collect();
    nodes.push(node("hub"));
    let edges: Vec<Value> = (0..12).map(|index| json!({ "source": format!("u{index}"), "target": "hub", "kind": "calls", "count": 30 })).collect();
    let graph = json!({
        "schema": model::GRAPH_SCHEMA,
        "meta": { "name": "demo", "languages": ["python"], "root": ".", "generator": { "name": "t", "version": "0" }, "generatedAt": "" },
        "nodes": nodes,
        "edges": edges,
    });
    fs::write(directory.join("graph.json"), graph.to_string()).unwrap();

    let (status, digest) = call(
        &space.app,
        Method::GET,
        "/api/projects/demo/report?perRule=2",
        None,
    )
    .await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(digest["schema"], "problem-digest/1");
    assert_eq!(digest["project"]["name"], "demo");
    assert!(
        digest["rules"]
            .as_array()
            .unwrap()
            .iter()
            .all(|rule| rule["count"].as_u64().unwrap() >= 1)
    );
    assert!(digest["findings"].as_array().unwrap().len() >= 2);
    let nodes = digest["nodes"].as_object().unwrap();
    assert!(
        !nodes.is_empty()
            && nodes
                .values()
                .all(|node| node["usedBy"].is_number() && node["uses"].is_number())
    );

    let (status, _) = call(
        &space.app,
        Method::GET,
        "/api/projects/missing/report",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn lists_the_catalogue() {
    let space = workspace();
    write_graph(&space.root, "demo");

    let (status, projects) = call(&space.app, Method::GET, "/api/projects", None).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(projects[0]["id"], "demo");
    assert_eq!(projects[0]["nodes"], 2);
}

#[tokio::test]
async fn returns_graph_and_config() {
    let space = workspace();
    write_graph(&space.root, "demo");

    let (_, graph) = call(&space.app, Method::GET, "/api/projects/demo/graph", None).await;
    let (_, empty) = call(&space.app, Method::GET, "/api/projects/demo/config", None).await;
    let put = call(
        &space.app,
        Method::PUT,
        "/api/projects/demo/config",
        Some(json!({ "title": "Demo" })),
    )
    .await;
    let (_, config) = call(&space.app, Method::GET, "/api/projects/demo/config", None).await;
    let bad = call(
        &space.app,
        Method::PUT,
        "/api/projects/demo/config",
        Some(json!([1])),
    )
    .await;

    assert_eq!(graph["schema"], model::GRAPH_SCHEMA);
    assert_eq!(empty, json!({}));
    assert_eq!(put.0, StatusCode::OK);
    assert_eq!(config["title"], "Demo");
    assert_eq!(bad.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn deletes_a_project() {
    let space = workspace();
    write_graph(&space.root, "demo");

    let (deleted, _) = call(&space.app, Method::DELETE, "/api/projects/demo", None).await;
    let (after, body) = call(&space.app, Method::GET, "/api/projects/demo", None).await;

    assert_eq!(deleted, StatusCode::NO_CONTENT);
    assert_eq!(after, StatusCode::NOT_FOUND);
    assert!(body["detail"].as_str().unwrap().contains("demo"));
}

#[tokio::test]
async fn project_files_stay_inside_the_project() {
    let space = workspace();
    write_graph(&space.root, "demo");
    fs::write(space.root.join("projects/secret.json"), "{}").unwrap();

    let ok = call(
        &space.app,
        Method::GET,
        "/api/projects/demo/files/graph.json",
        None,
    )
    .await;
    let escape = call(
        &space.app,
        Method::GET,
        "/api/projects/demo/files/..%2Fsecret.json",
        None,
    )
    .await;
    let invalid = call(
        &space.app,
        Method::GET,
        "/api/projects/..x/files/graph.json",
        None,
    )
    .await;

    assert_eq!(ok.0, StatusCode::OK);
    assert_eq!(escape.0, StatusCode::NOT_FOUND);
    assert_eq!(invalid.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn lists_saves_and_deletes_layouts() {
    let space = workspace();

    let (status, listed) = call(&space.app, Method::GET, "/api/layouts", None).await;
    let (_, seeded) = call(&space.app, Method::GET, "/api/layouts/data-oriented", None).await;
    let saved = call(
        &space.app,
        Method::PUT,
        "/api/layouts/mine",
        Some(json!({ "name": "Mine", "physics": { "layout": "radial" } })),
    )
    .await;
    let (_, reread) = call(&space.app, Method::GET, "/api/layouts/mine", None).await;
    let bad = call(
        &space.app,
        Method::PUT,
        "/api/layouts/bad",
        Some(json!({ "description": "no name" })),
    )
    .await;
    let invalid = call(&space.app, Method::GET, "/api/layouts/..x", None).await;
    let deleted = call(&space.app, Method::DELETE, "/api/layouts/mine", None).await;
    let gone = call(&space.app, Method::GET, "/api/layouts/mine", None).await;

    assert_eq!(status, StatusCode::OK);
    assert!(
        listed
            .as_array()
            .unwrap()
            .iter()
            .any(|layout| layout["id"] == "data-oriented")
    );
    assert_eq!(seeded["name"], "Data oriented");
    assert_eq!(saved.0, StatusCode::OK);
    assert_eq!(reread["physics"]["layout"], "radial");
    assert_eq!(bad.0, StatusCode::BAD_REQUEST);
    assert_eq!(invalid.0, StatusCode::BAD_REQUEST);
    assert_eq!(deleted.0, StatusCode::NO_CONTENT);
    assert_eq!(gone.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn serves_the_shipped_filters() {
    let space = workspace();

    let (status, filter) = call(&space.app, Method::GET, "/api/filters/hierarchy", None).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(filter["hierarchyLinks"], true);
}

#[tokio::test]
async fn serves_the_shipped_styles() {
    let space = workspace();

    let (status, listed) = call(&space.app, Method::GET, "/api/styles", None).await;
    let (_, profile) = call(&space.app, Method::GET, "/api/styles/data-oriented", None).await;

    assert_eq!(status, StatusCode::OK);
    assert!(
        listed
            .as_array()
            .unwrap()
            .iter()
            .any(|entry| entry["id"] == "data-oriented")
    );
    assert_eq!(profile["visual"]["types"]["merge"]["data"], true);
}

#[tokio::test]
async fn edits_the_yaml_text_of_a_layout() {
    let space = workspace();
    let put = |text: &'static str| {
        let request = axum::http::Request::builder()
            .method(Method::PUT)
            .uri("/api/layouts/noted/yaml")
            .header(header::HOST, "localhost:4201")
            .header(header::CONTENT_TYPE, "text/plain")
            .body(Body::from(text))
            .unwrap();
        space.app.clone().oneshot(request)
    };

    let saved = put("# why\nname: Noted\n").await.unwrap();
    let broken = put("name: [unclosed").await.unwrap();
    let request = axum::http::Request::builder()
        .uri("/api/layouts/noted/yaml")
        .header(header::HOST, "localhost:4201")
        .body(Body::empty())
        .unwrap();
    let text = space
        .app
        .clone()
        .oneshot(request)
        .await
        .unwrap()
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes();

    assert_eq!(saved.status(), StatusCode::NO_CONTENT);
    assert_eq!(broken.status(), StatusCode::BAD_REQUEST);
    assert_eq!(&text[..], b"# why\nname: Noted\n");
}

#[tokio::test]
async fn browses_folders() {
    let space = workspace();

    let (status, listing) = call(&space.app, Method::GET, "/api/browse", None).await;
    let relative = call(&space.app, Method::GET, "/api/browse?path=sources", None).await;
    let (_, places) = call(&space.app, Method::GET, "/api/places", None).await;

    assert_eq!(status, StatusCode::OK);
    assert!(listing["folders"].is_array());
    assert_eq!(relative.0, StatusCode::BAD_REQUEST);
    assert_eq!(places[0]["name"], "Repository");
}

#[tokio::test]
async fn refuses_foreign_hosts() {
    let space = workspace();
    let request = axum::http::Request::builder()
        .uri("/api/health")
        .header(header::HOST, "evil.example")
        .body(Body::empty())
        .unwrap();

    let response = space.app.clone().oneshot(request).await.unwrap();

    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert!(is_local_host("localhost:4201"));
    assert!(is_local_host("[::1]:4201"));
    assert!(!is_local_host("localhost.evil.example"));
}

#[tokio::test]
async fn parses_a_folder_then_serves_it() {
    let space = workspace();
    let sources = space.root.join("sources");
    fs::create_dir(&sources).unwrap();
    fs::write(sources.join("app.py"), "def run():\n    return 1\n").unwrap();

    let (status, started) = call(
        &space.app,
        Method::POST,
        "/api/parse",
        Some(json!({ "root": "sources", "langs": ["python"] })),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(started["name"], "sources");

    let uri = format!("/api/jobs/{}", started["id"].as_str().unwrap());
    let mut job = Value::Null;
    for _ in 0..600 {
        job = call(&space.app, Method::GET, &uri, None).await.1;
        if job["status"] != "running" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let (_, projects) = call(&space.app, Method::GET, "/api/projects", None).await;

    assert_eq!(job["status"], "done", "{job}");
    assert_eq!(projects[0]["id"], "sources");
}

async fn parse_sources(space: &Workspace) {
    let sources = space.root.join("sources");
    fs::create_dir(&sources).unwrap();
    fs::write(sources.join("app.py"), "def run():\n    return 1\n").unwrap();
    let (_, started) = call(
        &space.app,
        Method::POST,
        "/api/parse",
        Some(json!({ "root": "sources" })),
    )
    .await;
    let uri = format!("/api/jobs/{}", started["id"].as_str().unwrap());
    for _ in 0..600 {
        let job = call(&space.app, Method::GET, &uri, None).await.1;
        if job["status"] == "done" {
            return;
        }
        assert_ne!(job["status"], "failed", "{job}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the job did not finish");
}

#[tokio::test]
async fn serves_files_syntax_tree_and_edits_of_a_live_project() {
    let space = workspace();
    parse_sources(&space).await;

    let (_, files) = call(&space.app, Method::GET, "/api/live/sources/files", None).await;
    let (_, tree) = call(
        &space.app,
        Method::GET,
        "/api/live/sources/cst/app.py?depth=3",
        None,
    )
    .await;
    let (status, change) = call(
        &space.app,
        Method::PATCH,
        "/api/live/sources/files/app.py",
        Some(json!({ "changes": [{ "start": 0, "end": 0, "text": "# hi\n" }] })),
    )
    .await;
    let (_, graph) = call(&space.app, Method::GET, "/api/live/sources/graph", None).await;

    assert_eq!(files[0]["path"], "app.py");
    assert_eq!(tree["kind"], "module");
    assert_eq!(status, StatusCode::OK);
    assert_eq!(change["revision"], 1);
    assert_eq!(graph["revision"], 1);
    let on_disk = fs::read_to_string(space.root.join("sources/app.py")).unwrap();
    assert!(on_disk.starts_with("# hi\n"));
}

#[tokio::test]
async fn edits_a_node_after_checking_it() {
    let space = workspace();
    parse_sources(&space).await;
    let (_, node) = call(
        &space.app,
        Method::GET,
        "/api/live/sources/node?id=app::run",
        None,
    )
    .await;
    let original = node["text"].as_str().unwrap().to_owned();
    assert_eq!(node["path"], "app.py");

    let broken = call(
        &space.app,
        Method::POST,
        "/api/live/sources/check",
        Some(json!({ "path": "app.py", "changes": [{ "start": node["start"], "end": node["end"], "text": "def run(:\n" }] })),
    )
    .await;
    let applied = call(
        &space.app,
        Method::PUT,
        "/api/live/sources/node?id=app::run",
        Some(json!({ "original": original, "text": "def run():\n    return 2\n" })),
    )
    .await;
    let stale = call(
        &space.app,
        Method::PUT,
        "/api/live/sources/node?id=app::run",
        Some(json!({ "original": original, "text": "pass\n" })),
    )
    .await;
    let folder = call(
        &space.app,
        Method::GET,
        "/api/live/sources/node?id=nothing",
        None,
    )
    .await;

    assert_eq!(broken.0, StatusCode::OK);
    assert!(!broken.1.as_array().unwrap().is_empty());
    assert_eq!(applied.0, StatusCode::OK);
    assert_eq!(applied.1["node"]["text"], "def run():\n    return 2\n");
    assert_eq!(stale.0, StatusCode::CONFLICT);
    assert_eq!(folder.0, StatusCode::NOT_FOUND);
    let on_disk = fs::read_to_string(space.root.join("sources/app.py")).unwrap();
    assert_eq!(on_disk, "def run():\n    return 2\n");
}

#[tokio::test]
async fn refuses_bad_edits_and_creates_files() {
    let space = workspace();
    parse_sources(&space).await;
    let outside = json!({ "changes": [{ "start": 0, "end": 999, "text": "" }] });

    let bad = call(
        &space.app,
        Method::PATCH,
        "/api/live/sources/files/app.py",
        Some(outside),
    )
    .await;
    let unknown = call(
        &space.app,
        Method::GET,
        "/api/live/sources/cst/nope.py",
        None,
    )
    .await;
    let missing = call(&space.app, Method::GET, "/api/live/nothing/files", None).await;
    let created = call(
        &space.app,
        Method::POST,
        "/api/live/sources/files/lib.py",
        Some(json!({ "text": "X = 1\n" })),
    )
    .await;

    assert_eq!(bad.0, StatusCode::BAD_REQUEST);
    assert_eq!(unknown.0, StatusCode::NOT_FOUND);
    assert_eq!(missing.0, StatusCode::NOT_FOUND);
    assert_eq!(created.0, StatusCode::CREATED);
    assert!(space.root.join("sources/lib.py").is_file());
}

#[tokio::test]
async fn rejects_a_bad_parse_request() {
    let space = workspace();

    let (status, body) = call(
        &space.app,
        Method::POST,
        "/api/parse",
        Some(json!({ "root": "nowhere" })),
    )
    .await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["detail"].as_str().unwrap().contains("is not a folder"));
    assert_eq!(
        call(&space.app, Method::GET, "/api/jobs/999", None).await.0,
        StatusCode::NOT_FOUND
    );
}

async fn raw(app: &Router, method: Method, uri: &str, body: Vec<u8>) -> (StatusCode, Vec<u8>) {
    let request = axum::http::Request::builder()
        .method(method)
        .uri(uri)
        .header(header::HOST, "localhost:4201")
        .body(Body::from(body))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    (
        status,
        response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
}

/// The archive of a plugin with its manifest changed by `edit`.
fn edited_archive(archive: &[u8], edit: impl FnOnce(&mut Value)) -> Vec<u8> {
    use std::io::{Cursor, Read, Write};
    let mut zip = zip::ZipArchive::new(Cursor::new(archive)).unwrap();
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let mut edit = Some(edit);
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).unwrap();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if entry.name() == "plugin.json" {
            let mut manifest: Value = serde_json::from_slice(&bytes).unwrap();
            (edit.take().unwrap())(&mut manifest);
            bytes = serde_json::to_vec(&manifest).unwrap();
        }
        writer
            .start_file(entry.name(), zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(&bytes).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

#[tokio::test]
async fn lists_the_default_languages() {
    let space = workspace();
    let (status, body) = call(&space.app, Method::GET, "/api/plugins", None).await;
    assert_eq!(status, StatusCode::OK);
    let ids: Vec<&str> = body
        .as_array()
        .unwrap()
        .iter()
        .filter(|plugin| plugin["builtin"] == true)
        .filter_map(|plugin| plugin["id"].as_str())
        .collect();
    for id in [
        "python",
        "typescript",
        "rust",
        "java",
        "cpp",
        "glsl",
        "slang",
        "sql",
    ] {
        assert!(ids.contains(&id), "{id} is a default language");
    }
    let (status, detail) = call(&space.app, Method::GET, "/api/plugins/rust", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(detail["manifest"]["id"], "rust");
    assert!(
        detail["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|file| file["path"] == "rust.wasm")
    );
    let (status, _) = call(&space.app, Method::GET, "/api/plugins/nope", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn adds_a_language_while_running() {
    let space = workspace();
    let (status, archive) = raw(
        &space.app,
        Method::GET,
        "/api/plugins/python/archive",
        Vec::new(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // a copy of the Python plugin under another name and extension
    let hot = edited_archive(&archive, |manifest| {
        manifest["id"] = json!("hotpy");
        manifest["name"] = json!("Hot Python");
        manifest["aliases"] = json!([]);
        manifest["files"]["extensions"] = json!(["hotpy"]);
    });
    let (status, body) = raw(&space.app, Method::POST, "/api/plugins", hot.clone()).await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "{}",
        String::from_utf8_lossy(&body)
    );
    assert!(space.root.join("plugins/hotpy/plugin.json").is_file());

    // the language parses files right away
    let lang = crate::lang::Lang::find("hotpy").expect("the plugin is registered");
    let facts = lang
        .extract(
            "pkg/mod.hotpy",
            b"def greet(name):\n    return name\n",
            std::path::Path::new("/nowhere"),
        )
        .expect("the grammar loads");
    assert!(facts.defs.iter().any(|def| def.path == "greet"));
    assert_eq!(
        crate::lang::Lang::from_path(std::path::Path::new("a/b.hotpy")),
        Some(lang)
    );

    // a plugin cannot take a file another one owns
    let clash = edited_archive(&archive, |manifest| {
        manifest["id"] = json!("hotclash");
        manifest["aliases"] = json!([]);
        manifest["files"]["extensions"] = json!(["hotpy"]);
    });
    let (status, _) = raw(&space.app, Method::POST, "/api/plugins", clash).await;
    assert_eq!(status, StatusCode::CONFLICT);

    // the archive must be the plugin of the URL
    let (status, _) = raw(&space.app, Method::PUT, "/api/plugins/other", hot.clone()).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = raw(&space.app, Method::PUT, "/api/plugins/hotpy", hot).await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = raw(
        &space.app,
        Method::POST,
        "/api/plugins",
        b"not an archive".to_vec(),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, removed) = call(&space.app, Method::DELETE, "/api/plugins/hotpy", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(removed["enabled"], false);
    assert!(!space.root.join("plugins/hotpy").exists());
    assert_eq!(
        crate::lang::Lang::from_path(std::path::Path::new("a/b.hotpy")),
        None
    );

    // a default language that has not been replaced stays
    let (status, _) = call(&space.app, Method::DELETE, "/api/plugins/python", None).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn a_replaced_default_language_is_restored_by_its_removal() {
    let space = workspace();
    let (_, archive) = raw(
        &space.app,
        Method::GET,
        "/api/plugins/glsl/archive",
        Vec::new(),
    )
    .await;
    let newer = edited_archive(&archive, |manifest| manifest["version"] = json!("9.9.9"));
    let (status, _) = raw(&space.app, Method::PUT, "/api/plugins/glsl", newer).await;
    assert_eq!(status, StatusCode::OK);
    let (_, detail) = call(&space.app, Method::GET, "/api/plugins/glsl", None).await;
    assert_eq!(detail["version"], "9.9.9");
    assert_eq!(detail["builtin"], false);
    let (status, _) = call(&space.app, Method::DELETE, "/api/plugins/glsl", None).await;
    assert_eq!(status, StatusCode::OK);
    let (_, detail) = call(&space.app, Method::GET, "/api/plugins/glsl", None).await;
    assert_eq!(detail["builtin"], true);
    assert_ne!(detail["version"], "9.9.9");
}

#[tokio::test]
async fn answers_a_local_page_from_another_port_and_nobody_else() {
    let space = workspace();
    let ask = |method: Method, origin: &'static str| {
        let request = axum::http::Request::builder()
            .method(method)
            .uri("/api/projects")
            .header(header::HOST, "localhost:4201")
            .header(header::ORIGIN, origin)
            .body(Body::empty())
            .unwrap();
        space.app.clone().oneshot(request)
    };

    let listing = ask(Method::GET, "http://localhost:4200").await.unwrap();
    let preflight = ask(Method::OPTIONS, "http://127.0.0.1:4200").await.unwrap();
    let stranger = ask(Method::GET, "https://example.com").await.unwrap();

    assert_eq!(
        listing.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
        "http://localhost:4200"
    );
    assert_eq!(preflight.status(), StatusCode::NO_CONTENT);
    assert_eq!(
        preflight.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
        "http://127.0.0.1:4200"
    );
    assert!(
        stranger
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
            .is_none()
    );
}
