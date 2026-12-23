use std::fs;

use super::*;

fn options() -> WalkOptions {
    WalkOptions {
        owner: None,
        langs: Vec::new(),
        excludes: Vec::new(),
        respect_ignore_files: true,
        max_bytes: 1024,
    }
}

#[test]
fn finds_supported_files_and_skips_the_rest() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("pkg")).unwrap();
    fs::create_dir_all(dir.path().join("node_modules/lib")).unwrap();
    fs::write(dir.path().join("pkg/a.py"), "x = 1").unwrap();
    fs::write(dir.path().join("pkg/b.txt"), "no").unwrap();
    fs::write(dir.path().join("node_modules/lib/c.js"), "var c").unwrap();
    fs::write(dir.path().join("big.rs"), "x".repeat(4096)).unwrap();

    let found = discover(dir.path(), &options()).unwrap();

    assert_eq!(
        found
            .files
            .iter()
            .map(|f| f.rel.as_str())
            .collect::<Vec<_>>(),
        ["pkg/a.py"]
    );
    assert_eq!(found.too_large, 1);
}

#[test]
fn honours_language_filter_and_excludes() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("a.py"), "").unwrap();
    fs::write(dir.path().join("b.rs"), "").unwrap();
    fs::write(dir.path().join("c.rs"), "").unwrap();

    let only_rust = WalkOptions {
        owner: None,
        langs: vec![Lang::Rust],
        excludes: vec!["c.rs".into()],
        ..options()
    };
    let found = discover(dir.path(), &only_rust).unwrap();

    assert_eq!(
        found
            .files
            .iter()
            .map(|f| f.rel.as_str())
            .collect::<Vec<_>>(),
        ["b.rs"]
    );
}
