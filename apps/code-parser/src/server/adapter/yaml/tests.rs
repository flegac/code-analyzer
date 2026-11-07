use super::*;

#[test]
fn a_new_folder_starts_with_the_shipped_files() {
    for seeds in [LAYOUT_SEEDS, PROFILE_SEEDS] {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("catalogue");

        let store = YamlStore::open(&dir, seeds).unwrap();

        let ids: Vec<_> = store.list().into_iter().map(|entry| entry.id).collect();
        for (id, _) in seeds {
            assert!(ids.iter().any(|known| known == id), "{id} is missing");
        }
        assert_eq!(ids.len(), seeds.len());
    }
}

#[test]
fn a_folder_of_the_current_revision_is_left_alone() {
    let root = tempfile::tempdir().unwrap();
    fs::write(root.path().join(REVISION_FILE), SEED_REVISION.to_string()).unwrap();

    let store = YamlStore::open(root.path(), LAYOUT_SEEDS).unwrap();

    assert!(store.list().is_empty());
}

#[test]
fn a_folder_of_an_older_revision_takes_the_new_files_and_keeps_what_it_changed() {
    let root = tempfile::tempdir().unwrap();
    let (id, text) = LAYOUT_SEEDS[0];
    fs::write(
        root.path().join(format!("{id}.yaml")),
        "name: mine\nphysics: {}\n",
    )
    .unwrap();
    fs::write(root.path().join("custom.yaml"), "name: custom\n").unwrap();

    let store = YamlStore::open(root.path(), LAYOUT_SEEDS).unwrap();

    assert_eq!(store.read_text(id).unwrap(), text);
    assert_eq!(
        fs::read_to_string(root.path().join(format!("{id}.yaml.bak"))).unwrap(),
        "name: mine\nphysics: {}\n"
    );
    assert!(store.read_text("custom").is_ok());
    assert_eq!(store.list().len(), LAYOUT_SEEDS.len() + 1);
}

#[test]
fn every_shipped_layout_is_a_valid_document() {
    for (id, text) in LAYOUT_SEEDS {
        let document = YamlStore::parse(text).unwrap_or_else(|error| panic!("{id}: {error}"));
        assert!(
            document.get("physics").is_some_and(Value::is_object),
            "{id} has no placement settings"
        );
    }
}

#[test]
fn every_shipped_filter_is_a_valid_document() {
    for (id, text) in FILTER_SEEDS {
        let document = YamlStore::parse(text).unwrap_or_else(|error| panic!("{id}: {error}"));
        for kinds in ["nodeKinds", "edgeKinds"] {
            assert!(
                document.get(kinds).is_some_and(Value::is_array),
                "{id} has no {kinds}"
            );
        }
    }
}

#[test]
fn every_shipped_profile_is_a_valid_document() {
    for (id, text) in PROFILE_SEEDS {
        let document = YamlStore::parse(text).unwrap_or_else(|error| panic!("{id}: {error}"));
        assert!(
            document.get("visual").is_some_and(Value::is_object),
            "{id} has no visual settings"
        );
    }
}

#[test]
fn saves_reads_and_deletes() {
    let root = tempfile::tempdir().unwrap();
    let store = YamlStore::open(&root.path().join("layouts"), LAYOUT_SEEDS).unwrap();
    let document = serde_json::json!({ "name": "Mine", "description": "test", "physics": { "layout": "radial" } });

    store.write("mine", &document).unwrap();

    assert_eq!(store.read("mine").unwrap(), document);
    assert!(store.read_text("mine").unwrap().contains("layout: radial"));
    assert!(
        store
            .list()
            .iter()
            .any(|layout| layout.id == "mine" && layout.name == "Mine")
    );
    store.delete("mine").unwrap();
    assert_eq!(
        store.read("mine"),
        Err(DocumentError::NotFound("mine".into()))
    );
}

#[test]
fn keeps_the_comments_of_a_yaml_text() {
    let root = tempfile::tempdir().unwrap();
    let store = YamlStore::open(&root.path().join("layouts"), LAYOUT_SEEDS).unwrap();

    store.write_text("noted", "# why\nname: Noted\n").unwrap();

    assert_eq!(store.read_text("noted").unwrap(), "# why\nname: Noted\n");
}

#[test]
fn refuses_what_is_not_a_layout() {
    let root = tempfile::tempdir().unwrap();
    let store = YamlStore::open(&root.path().join("layouts"), LAYOUT_SEEDS).unwrap();

    assert!(matches!(
        store.write_text("x", "name: [unclosed"),
        Err(DocumentError::Invalid(_))
    ));
    assert!(matches!(
        store.write_text("x", "- just\n- a list\n"),
        Err(DocumentError::Invalid(_))
    ));
    assert!(matches!(
        store.write_text("x", "description: no name\n"),
        Err(DocumentError::Invalid(_))
    ));
    assert!(matches!(
        store.write_text("../escape", "name: x\n"),
        Err(DocumentError::InvalidName(_))
    ));
    assert!(matches!(
        store.read("nope"),
        Err(DocumentError::NotFound(_))
    ));
}
