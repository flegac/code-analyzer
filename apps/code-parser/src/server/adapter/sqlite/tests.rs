use super::*;

fn entry(id: &str, generated_at: &str) -> CatalogEntry {
    CatalogEntry {
        id: id.into(),
        name: id.into(),
        languages: vec!["rust".into()],
        nodes: 3,
        edges: 1,
        generated_at: Some(generated_at.into()),
        revision: None,
        stale: false,
        refreshing: false,
        domain: None,
    }
}

#[test]
fn lists_newest_first_and_updates_in_place() {
    let catalogue = SqliteCatalogue::in_memory().unwrap();
    catalogue.record(&entry("old", "2025-01-01")).unwrap();
    catalogue.record(&entry("new", "2026-01-01")).unwrap();

    let mut again = entry("old", "2027-01-01");
    again.nodes = 9;
    catalogue.record(&again).unwrap();

    let listed = catalogue.list();
    assert_eq!(
        listed.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(),
        ["old", "new"]
    );
    assert_eq!(catalogue.entry("old").unwrap().nodes, 9);
    assert_eq!(listed[1].languages, ["rust"]);
}

#[test]
fn sources_are_kept_apart_and_forgotten_with_the_project() {
    let catalogue = SqliteCatalogue::in_memory().unwrap();
    let source = ProjectSource::of_folder("/code".into());
    catalogue.save_source("demo", &source).unwrap();
    catalogue.record(&entry("demo", "2026-01-01")).unwrap();
    assert_eq!(catalogue.source("demo").unwrap(), Some(source));

    catalogue.forget("demo").unwrap();

    assert_eq!(
        catalogue.entry("demo"),
        Err(ProjectError::NotFound("demo".into()))
    );
    assert_eq!(catalogue.source("demo").unwrap(), None);
}

#[test]
fn a_name_cannot_be_anything() {
    let catalogue = SqliteCatalogue::in_memory().unwrap();
    assert!(matches!(
        catalogue.entry("a/b"),
        Err(ProjectError::InvalidName(_))
    ));
}

#[test]
fn a_database_of_another_version_is_emptied() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("catalogue.db");
    SqliteCatalogue::open(&path)
        .unwrap()
        .record(&entry("demo", "2026-01-01"))
        .unwrap();
    Connection::open(&path)
        .unwrap()
        .pragma_update(None, "user_version", SCHEMA_VERSION - 1)
        .unwrap();

    let reopened = SqliteCatalogue::open(&path).unwrap();

    assert!(reopened.list().is_empty());
    reopened.record(&entry("again", "2026-01-01")).unwrap();
    assert_eq!(SqliteCatalogue::open(&path).unwrap().list().len(), 1);
}

#[test]
fn survives_a_restart() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("nested/catalogue.db");
    SqliteCatalogue::open(&path)
        .unwrap()
        .record(&entry("demo", "2026-01-01"))
        .unwrap();

    assert_eq!(SqliteCatalogue::open(&path).unwrap().list().len(), 1);
}
