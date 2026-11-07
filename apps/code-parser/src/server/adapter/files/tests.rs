use super::*;
use crate::server::model::GRAPH_SCHEMA;

fn write_graph(data_dir: &Path, name: &str, generated_at: &str) {
    let directory = data_dir.join(name);
    fs::create_dir_all(&directory).unwrap();
    let graph = serde_json::json!({
        "schema": GRAPH_SCHEMA,
        "meta": { "name": name, "languages": ["rust"], "generatedAt": generated_at },
        "nodes": [{ "id": "x" }, { "id": "y" }, { "id": "z" }],
        "edges": [{ "source": "x", "target": "y", "kind": "calls" }],
    });
    fs::write(directory.join("graph.json"), graph.to_string()).unwrap();
}

#[test]
fn lists_projects_newest_first() {
    let data = tempfile::tempdir().unwrap();
    write_graph(data.path(), "old", "2025-01-01T00:00:00Z");
    write_graph(data.path(), "new", "2026-01-01T00:00:00Z");
    fs::create_dir(data.path().join("empty")).unwrap();

    let entries = FileProjects::new(data.path().to_path_buf()).list();

    let ids: Vec<_> = entries.iter().map(|entry| entry.id.as_str()).collect();
    assert_eq!(ids, ["new", "old"]);
    assert_eq!((entries[0].nodes, entries[0].edges), (3, 1));
    assert_eq!(entries[0].languages, ["rust"]);
}

#[test]
fn serialises_in_camel_case() {
    let data = tempfile::tempdir().unwrap();
    write_graph(data.path(), "demo", "2026-01-01T00:00:00Z");

    let entry = FileProjects::new(data.path().to_path_buf())
        .entry("demo")
        .unwrap();
    let value = serde_json::to_value(entry).unwrap();

    assert_eq!(value["languages"][0], "rust");
    assert_eq!(value["generatedAt"], "2026-01-01T00:00:00Z");
}

#[test]
fn config_roundtrip_and_delete() {
    let data = tempfile::tempdir().unwrap();
    write_graph(data.path(), "demo", "2026-01-01T00:00:00Z");
    let projects = FileProjects::new(data.path().to_path_buf());
    assert!(projects.config("demo").unwrap().is_empty());

    let mut config = Map::new();
    config.insert("title".into(), "Demo".into());
    projects.save_config("demo", &config).unwrap();
    assert_eq!(projects.config("demo").unwrap()["title"], "Demo");

    projects.delete("demo").unwrap();
    assert_eq!(
        projects.entry("demo"),
        Err(ProjectError::NotFound("demo".into()))
    );
}

#[test]
fn a_name_cannot_lead_outside_the_data_directory() {
    let data = tempfile::tempdir().unwrap();
    let projects = FileProjects::new(data.path().to_path_buf());
    assert_eq!(
        projects.entry("../x"),
        Err(ProjectError::InvalidName("../x".into()))
    );
}

#[test]
fn json_files_stay_inside_the_project() {
    let data = tempfile::tempdir().unwrap();
    write_graph(data.path(), "demo", "2026-01-01T00:00:00Z");
    fs::write(data.path().join("secret.json"), "{}").unwrap();
    fs::write(data.path().join("demo").join("notes.txt"), "").unwrap();
    let projects = FileProjects::new(data.path().to_path_buf());

    assert!(projects.document("demo", "graph.json").is_ok());
    assert!(projects.document("demo", "../secret.json").is_err());
    assert!(projects.document("demo", "notes.txt").is_err());
    assert!(projects.document("demo", "missing.json").is_err());
}
