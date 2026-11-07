use super::*;

#[test]
fn links_a_use_to_its_definition() {
    let mut index = ScipIndex::default();
    index.add(
        "src/a.rs",
        &[3, 7, 12],
        "rust-analyzer cargo demo 0.1.0 a/Foo#",
        DEFINITION_ROLE,
    );
    index.add(
        "src/b.rs",
        &[10, 4, 7],
        "rust-analyzer cargo demo 0.1.0 a/Foo#",
        8,
    );
    index.add(
        "src/b.rs",
        &[11, 4, 7],
        "rust-analyzer cargo std 1.0.0 vec/Vec#",
        8,
    );
    index.add("src/b.rs", &[12, 0, 1], "local 3", 8);

    assert_eq!(
        index.lookup("src/b.rs", Pos { line: 10, col: 4 }),
        ScipLookup::Definition {
            file: "src/a.rs".into(),
            pos: Pos { line: 3, col: 7 }
        }
    );
    assert_eq!(
        index.lookup("src/b.rs", Pos { line: 11, col: 4 }),
        ScipLookup::External
    );
    assert_eq!(
        index.lookup("src/b.rs", Pos { line: 12, col: 0 }),
        ScipLookup::Unknown
    );
    assert_eq!(index.occurrence_count(), 3);
}

#[test]
fn finds_the_parsed_folder_inside_the_indexed_project() {
    let project = std::env::current_dir().unwrap();
    let slashed = project.to_string_lossy().replace('\\', "/");
    let uri = if slashed.starts_with('/') {
        format!("file://{slashed}")
    } else {
        format!("file:///{slashed}")
    };

    let prefix = project_prefix(&uri, &project.join("apps").join("tool"));

    assert_eq!(prefix, "apps/tool");
    assert_eq!(relative("apps/tool/src/lib.rs", &prefix), "src/lib.rs");
    assert_eq!(relative("other/lib.rs", &prefix), "other/lib.rs");
    assert_eq!(project_prefix(&uri, &project), "");
}
