use crate::walk::WalkOptions;

use super::*;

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

const MODEL: &str = "class Counter:\n    def __init__(self):\n        self.value = 0\n\n    def bump(self):\n        self.value += 1\n";
const APP: &str =
    "from pkg.model import Counter\n\ndef main():\n    counter = Counter()\n    counter.bump()\n";

fn project() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("pkg")).unwrap();
    fs::write(dir.path().join("pkg/model.py"), MODEL).unwrap();
    fs::write(dir.path().join("pkg/app.py"), APP).unwrap();
    dir
}

/// Nodes and edges, without the metadata that changes with every build.
fn content(graph: &CodeGraph) -> (Vec<Node>, Vec<Edge>) {
    (graph.nodes.clone(), graph.edges.clone())
}

#[test]
fn diff_finds_the_smallest_edit() {
    let edit = diff("let a = 1;\n", "let a = 42;\n");

    assert_eq!(
        edit,
        TextEdit {
            start: 8,
            end: 9,
            text: "42".into()
        }
    );
    assert_eq!(
        diff("same", "same"),
        TextEdit {
            start: 4,
            end: 4,
            text: String::new()
        }
    );
    let accents = diff("é1", "é2");
    assert_eq!(
        (accents.start, accents.end, accents.text.as_str()),
        (2, 3, "2")
    );
}

#[test]
fn a_change_on_disk_gives_the_same_graph_as_a_full_parse() {
    let dir = project();
    let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
    let before = workspace.graph().clone();
    let changed = MODEL.replace(
        "def bump",
        "def reset(self):\n        self.value = 0\n\n    def bump",
    );
    fs::write(dir.path().join("pkg/model.py"), &changed).unwrap();

    let change = workspace
        .refresh(&[dir.path().join("pkg/model.py")])
        .unwrap()
        .expect("the file changed");

    let fresh = crate::analyze(dir.path(), "demo", &options()).unwrap().0;
    assert_eq!(content(workspace.graph()), content(&fresh));
    assert_eq!(change.revision, 1);
    assert_eq!(change.files, ["pkg/model.py"]);
    assert!(
        change
            .delta
            .nodes
            .iter()
            .any(|node| node.id == "pkg.model::Counter/reset")
    );
    assert!(change.delta.removed_nodes.is_empty());
    assert_ne!(content(&before), content(workspace.graph()));
}

#[test]
fn an_untouched_file_gives_no_change() {
    let dir = project();
    let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();

    let change = workspace
        .refresh(&[dir.path().join("pkg/model.py")])
        .unwrap();

    assert!(change.is_none());
    assert_eq!(workspace.revision(), 0);
}

#[test]
fn creating_and_removing_files_updates_the_graph() {
    let dir = project();
    let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();

    fs::write(dir.path().join("pkg/extra.py"), "LIMIT = 3\n").unwrap();
    let added = workspace
        .refresh(&[dir.path().join("pkg/extra.py")])
        .unwrap()
        .unwrap();
    assert!(
        added
            .delta
            .nodes
            .iter()
            .any(|node| node.id == "pkg.extra::LIMIT")
    );

    fs::remove_file(dir.path().join("pkg/extra.py")).unwrap();
    let removed = workspace
        .refresh(&[dir.path().join("pkg/extra.py")])
        .unwrap()
        .unwrap();
    assert!(
        removed
            .delta
            .removed_nodes
            .contains(&"pkg.extra::LIMIT".to_owned())
    );
}

#[test]
fn a_removed_folder_removes_its_files() {
    let dir = project();
    let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
    fs::remove_dir_all(dir.path().join("pkg")).unwrap();

    let change = workspace
        .refresh(&[dir.path().join("pkg")])
        .unwrap()
        .unwrap();

    assert_eq!(change.files.len(), 2);
    assert!(workspace.graph().nodes.is_empty());
}

#[test]
fn ignored_files_are_left_alone() {
    let dir = project();
    fs::write(dir.path().join(".gitignore"), "generated.py\n").unwrap();
    let mut workspace = Workspace::open(dir.path(), "demo", options()).unwrap();
    fs::write(dir.path().join("generated.py"), "X = 1\n").unwrap();
    fs::write(dir.path().join("notes.txt"), "hello").unwrap();

    let change = workspace
        .refresh(&[
            dir.path().join("generated.py"),
            dir.path().join("notes.txt"),
        ])
        .unwrap();

    assert!(change.is_none());
}

#[test]
fn gives_the_source_of_a_node() {
    let dir = project();
    let workspace = Workspace::open(dir.path(), "demo", options()).unwrap();

    let bump = workspace.node_source("pkg.model::Counter/bump").unwrap();
    let file = workspace.node_source("pkg.model").unwrap();

    assert_eq!(bump.path, "pkg/model.py");
    assert_eq!((bump.start_line, bump.end_line), (5, 6));
    assert_eq!(bump.text, "    def bump(self):\n        self.value += 1\n");
    assert_eq!(file.text, MODEL);
    assert!(matches!(
        workspace.node_source("pkg"),
        Err(WorkspaceError::NotEditable(_))
    ));
    assert!(matches!(
        workspace.node_source("nope"),
        Err(WorkspaceError::NotEditable(_))
    ));
}

#[test]
fn line_ranges_include_the_newline_and_stop_at_the_end() {
    assert_eq!(line_range("a\nbb\nccc", 2, 2), (2, 5));
    assert_eq!(line_range("a\nbb\nccc", 3, 3), (5, 8));
    assert_eq!(line_range("a\nbb\nccc", 1, 3), (0, 8));
    assert_eq!(line_range("a\n", 5, 6), (2, 2));
}

#[test]
fn exposes_the_syntax_tree() {
    let dir = project();
    let workspace = Workspace::open(dir.path(), "demo", options()).unwrap();

    let tree = workspace.cst("pkg/app.py", 64).unwrap();
    let shallow = workspace.cst("pkg/app.py", 1).unwrap();

    assert_eq!(tree.kind, "module");
    assert!(
        tree.children
            .iter()
            .any(|child| child.kind == "function_definition")
    );
    assert!(
        shallow
            .children
            .iter()
            .all(|child| child.children.is_empty())
    );
    assert!(shallow.children.iter().any(|child| child.truncated));
    assert!(workspace.cst("pkg/missing.py", 4).is_none());
    assert_eq!(workspace.files().len(), 2);
}
