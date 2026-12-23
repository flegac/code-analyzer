use super::*;
use crate::graph::EdgeKind;

fn options() -> Options {
    Options {
        walk: WalkOptions {
            owner: None,
            langs: Vec::new(),
            excludes: Vec::new(),
            respect_ignore_files: true,
            max_bytes: 1 << 20,
        },
        scip: Vec::new(),
    }
}

#[test]
fn links_data_and_transformations_across_languages() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("pkg")).unwrap();
    fs::write(
            dir.path().join("pkg/model.py"),
            "class Counter:\n    def __init__(self):\n        self.value = 0\n\n    def bump(self):\n        self.value += 1\n",
        )
        .unwrap();
    fs::write(
            dir.path().join("pkg/app.py"),
            "from pkg.model import Counter\n\ndef main():\n    counter = Counter()\n    counter.bump()\n",
        )
        .unwrap();
    fs::write(
        dir.path().join("lib.ts"),
        "export class Box {\n  size = 0;\n  grow() { this.size += 1; }\n}\n",
    )
    .unwrap();

    let (graph, stats) = analyze(dir.path(), "demo", &options()).unwrap();

    assert_eq!(stats.files, 3);
    assert_eq!(graph.meta.languages, ["python", "typescript"]);
    let has = |source: &str, target: &str, kind: EdgeKind| {
        graph
            .edges
            .iter()
            .any(|e| e.source == source && e.target == target && e.kind == kind)
    };
    assert!(has(
        "pkg.model::Counter/bump",
        "pkg.model::Counter/value",
        EdgeKind::Writes
    ));
    assert!(has("pkg.app::main", "pkg.model::Counter", EdgeKind::Calls));
    assert!(has(
        "pkg.app::main",
        "pkg.model::Counter/bump",
        EdgeKind::Calls
    ));
    assert!(has("lib::Box/grow", "lib::Box/size", EdgeKind::Writes));
}

#[test]
fn rejects_a_missing_directory() {
    let missing = Path::new("/definitely/not/there");

    assert!(analyze(missing, "x", &options()).is_err());
}
