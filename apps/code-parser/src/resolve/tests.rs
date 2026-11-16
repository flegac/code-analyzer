use std::collections::BTreeMap;

use super::*;
use crate::facts::{Def, ImportedName, Inherit, TypeRef};
use crate::graph::{CodeGraph, Generator};

fn meta() -> Meta {
    Meta {
        name: "t".into(),
        languages: vec![],
        root: ".".into(),
        generator: Generator {
            name: "code-parser".into(),
            version: "0".into(),
        },
        generated_at: String::new(),
        revision: None,
        format: 0,
        domain: None,
    }
}

fn def(path: &str, kind: NodeKind, parent: Option<&str>, line: u32) -> Def {
    Def {
        path: path.to_owned(),
        kind,
        name: path.rsplit('/').next().unwrap().to_owned(),
        parent: parent.map(str::to_owned),
        line,
        end_line: line,
        name_pos: Pos { line, col: 0 },
        attrs: BTreeMap::new(),
    }
}

fn access(owner: &str, chain: &[&str], kind: AccessKind) -> Access {
    Access {
        owner: owner.to_owned(),
        chain: chain.iter().map(|s| (*s).to_owned()).collect(),
        kind,
        pos: Pos::default(),
    }
}

fn python(file: &str, module: &str) -> FileFacts {
    FileFacts::new(file.to_owned(), module.to_owned(), Lang::Python, 10)
}

fn edge(
    graph: &CodeGraph,
    source: &str,
    target: &str,
    kind: EdgeKind,
) -> Option<crate::graph::Edge> {
    graph
        .edges
        .iter()
        .find(|e| e.source == source && e.target == target && e.kind == kind)
        .cloned()
}

fn project() -> Vec<FileFacts> {
    let mut model = python("pkg/model.py", "pkg.model");
    model.defs = vec![
        def("Counter", NodeKind::Class, None, 1),
        def("Counter/value", NodeKind::Field, Some("Counter"), 2),
        def("Counter/history", NodeKind::Field, Some("Counter"), 3),
        def("Counter/bump", NodeKind::Method, Some("Counter"), 4),
        def("Counter/reset", NodeKind::Method, Some("Counter"), 8),
    ];
    model.accesses = vec![
        access("Counter/bump", &["self", "value"], AccessKind::Write),
        access(
            "Counter/bump",
            &["self", "history", "append"],
            AccessKind::Call,
        ),
        access("Counter/reset", &["self", "value"], AccessKind::Read),
        access("Counter/reset", &["self", "bump"], AccessKind::Call),
    ];

    let mut app = python("pkg/app.py", "pkg.app");
    app.imports = vec![Import {
        module: "pkg.model".into(),
        names: vec![ImportedName {
            name: "Counter".into(),
            alias: None,
        }],
        alias: None,
    }];
    app.defs = vec![
        def("main", NodeKind::Function, None, 1),
        def("Sub", NodeKind::Class, None, 5),
    ];
    app.inherits = vec![Inherit {
        owner: "Sub".into(),
        target: vec!["Counter".into()],
        kind: EdgeKind::Extends,
    }];
    app.locals
        .insert("main".into(), ["counter".to_owned()].into());
    app.accesses = vec![
        access("main", &["Counter"], AccessKind::Call),
        access("main", &["counter", "value"], AccessKind::Read),
        access("main", &["counter", "bump"], AccessKind::Call),
    ];
    vec![model, app]
}

#[test]
fn resolves_self_members_and_mutating_calls() {
    let graph = build_graph(&project(), None, meta());

    let write = edge(
        &graph,
        "pkg.model::Counter/bump",
        "pkg.model::Counter/value",
        EdgeKind::Writes,
    );
    assert!(write.is_some_and(|e| e.confidence == Confidence::Exact));
    assert!(
        edge(
            &graph,
            "pkg.model::Counter/bump",
            "pkg.model::Counter/history",
            EdgeKind::Writes
        )
        .is_some()
    );
    assert!(
        edge(
            &graph,
            "pkg.model::Counter/reset",
            "pkg.model::Counter/value",
            EdgeKind::Reads
        )
        .is_some()
    );
    assert!(
        edge(
            &graph,
            "pkg.model::Counter/reset",
            "pkg.model::Counter/bump",
            EdgeKind::Calls
        )
        .is_some()
    );
}

#[test]
fn resolves_imports_and_instantiation() {
    let graph = build_graph(&project(), None, meta());

    assert!(
        edge(
            &graph,
            "pkg.app::main",
            "pkg.model::Counter",
            EdgeKind::Calls
        )
        .is_some()
    );
    assert!(edge(&graph, "pkg.app", "pkg.model", EdgeKind::Imports).is_some());
    assert!(edge(&graph, "pkg.app", "pkg.model::Counter", EdgeKind::Imports).is_some());
    assert!(
        edge(
            &graph,
            "pkg.app::Sub",
            "pkg.model::Counter",
            EdgeKind::Extends
        )
        .is_some()
    );
}

#[test]
fn matches_unknown_receivers_by_unique_member_name() {
    let graph = build_graph(&project(), None, meta());

    let read = edge(
        &graph,
        "pkg.app::main",
        "pkg.model::Counter/value",
        EdgeKind::Reads,
    );
    assert!(read.is_some_and(|e| e.confidence == Confidence::Heuristic));
    assert!(
        edge(
            &graph,
            "pkg.app::main",
            "pkg.model::Counter/bump",
            EdgeKind::Calls
        )
        .is_some()
    );
}

#[test]
fn never_matches_a_name_of_another_language() {
    let mut files = project();
    let mut script = FileFacts::new(
        "web/app.ts".to_owned(),
        "web.app".to_owned(),
        Lang::TypeScript,
        10,
    );
    script.defs = vec![def("main", NodeKind::Function, None, 1)];
    script
        .locals
        .insert("main".into(), ["counter".to_owned()].into());
    script.accesses = vec![
        access("main", &["counter", "value"], AccessKind::Read),
        access("main", &["counter", "bump"], AccessKind::Call),
    ];
    files.push(script);
    let graph = build_graph(&files, None, meta());

    assert!(
        graph
            .edges
            .iter()
            .all(|e| e.source != "web.app::main" || e.kind == EdgeKind::Contains)
    );
    assert!(
        edge(
            &graph,
            "pkg.app::main",
            "pkg.model::Counter/bump",
            EdgeKind::Calls
        )
        .is_some()
    );
}

#[test]
fn leaves_external_imports_as_external_nodes() {
    let mut file = python("pkg/app.py", "pkg.app");
    file.imports = vec![Import {
        module: "numpy".into(),
        names: vec![ImportedName {
            name: "array".into(),
            alias: None,
        }],
        alias: None,
    }];

    let graph = build_graph(&[file], None, meta());

    let numpy = graph
        .nodes
        .iter()
        .find(|n| n.id == "numpy")
        .expect("external module");
    assert_eq!(numpy.origin, Origin::External);
    assert_eq!(
        numpy.attrs.get("library"),
        Some(&AttrValue::Text("numpy".into()))
    );
    assert_eq!(
        numpy.attrs.get("libraryKind"),
        Some(&AttrValue::Text("third-party".into()))
    );
    assert!(edge(&graph, "pkg.app", "numpy::array", EdgeKind::Imports).is_some());
}

#[test]
fn follows_declared_field_types() {
    let mut engine = python("engine.py", "engine");
    engine.defs = vec![
        def("Engine", NodeKind::Class, None, 1),
        def("Engine/start", NodeKind::Method, Some("Engine"), 2),
        def("Car", NodeKind::Class, None, 5),
        def("Car/engine", NodeKind::Field, Some("Car"), 6),
        def("Car/drive", NodeKind::Method, Some("Car"), 7),
    ];
    engine.type_refs = vec![TypeRef {
        owner: "Car/engine".into(),
        target: vec!["Engine".into()],
    }];
    engine.accesses = vec![access(
        "Car/drive",
        &["self", "engine", "start"],
        AccessKind::Call,
    )];

    let graph = build_graph(&[engine], None, meta());

    assert!(
        edge(
            &graph,
            "engine::Car/drive",
            "engine::Car/engine",
            EdgeKind::Reads
        )
        .is_some()
    );
    assert!(
        edge(
            &graph,
            "engine::Car/drive",
            "engine::Engine/start",
            EdgeKind::Calls
        )
        .is_some()
    );
    assert!(
        edge(
            &graph,
            "engine::Car/engine",
            "engine::Engine",
            EdgeKind::TypeOf
        )
        .is_some()
    );
}

#[test]
fn resolves_relative_python_imports() {
    let mut init = python("pkg/__init__.py", "pkg");
    init.is_package = true;
    let mut a = python("pkg/a.py", "pkg.a");
    a.defs = vec![def("helper", NodeKind::Function, None, 1)];
    let mut b = python("pkg/b.py", "pkg.b");
    b.imports = vec![Import {
        module: ".a".into(),
        names: vec![ImportedName {
            name: "helper".into(),
            alias: None,
        }],
        alias: None,
    }];
    b.defs = vec![def("run", NodeKind::Function, None, 1)];
    b.accesses = vec![access("run", &["helper"], AccessKind::Call)];

    let graph = build_graph(&[init, a, b], None, meta());

    assert!(edge(&graph, "pkg.b::run", "pkg.a::helper", EdgeKind::Calls).is_some());
    assert!(edge(&graph, "pkg", "pkg.a", EdgeKind::Contains).is_some());
}

#[test]
fn prefers_the_script_folder_for_absolute_python_imports() {
    let script = |folder: &str| {
        let mut helper = python(&format!("{folder}/helper.py"), &format!("{folder}.helper"));
        helper.defs = vec![def("h", NodeKind::Function, None, 1)];
        let mut main = python(&format!("{folder}/main.py"), &format!("{folder}.main"));
        main.imports = vec![Import {
            module: "helper".into(),
            names: vec![ImportedName {
                name: "h".into(),
                alias: None,
            }],
            alias: None,
        }];
        main.defs = vec![def("go", NodeKind::Function, None, 1)];
        main.accesses = vec![access("go", &["h"], AccessKind::Call)];
        [helper, main]
    };
    let files: Vec<FileFacts> = ["one", "two"].into_iter().flat_map(script).collect();

    let graph = build_graph(&files, None, meta());

    assert!(edge(&graph, "one.main::go", "one.helper::h", EdgeKind::Calls).is_some());
    assert!(edge(&graph, "two.main::go", "two.helper::h", EdgeKind::Calls).is_some());
}

#[test]
fn resolves_typescript_relative_imports() {
    let mut util = FileFacts::new("src/util.ts".into(), "src.util".into(), Lang::TypeScript, 5);
    util.defs = vec![def("helper", NodeKind::Function, None, 1)];
    let mut app = FileFacts::new(
        "src/app/main.ts".into(),
        "src.app.main".into(),
        Lang::TypeScript,
        5,
    );
    app.imports = vec![Import {
        module: "../util".into(),
        names: vec![ImportedName {
            name: "helper".into(),
            alias: None,
        }],
        alias: None,
    }];
    app.defs = vec![def("run", NodeKind::Function, None, 1)];
    app.accesses = vec![access("run", &["helper"], AccessKind::Call)];

    let graph = build_graph(&[util, app], None, meta());

    assert!(
        edge(
            &graph,
            "src.app.main::run",
            "src.util::helper",
            EdgeKind::Calls
        )
        .is_some()
    );
}

#[test]
fn resolves_rust_crate_paths() {
    let mut graph_file = FileFacts::new("src/graph.rs".into(), "graph".into(), Lang::Rust, 5);
    graph_file.defs = vec![
        def("Node", NodeKind::Class, None, 1),
        def("Node/new", NodeKind::Method, Some("Node"), 2),
    ];
    let mut main = FileFacts::new("src/main.rs".into(), "crate".into(), Lang::Rust, 5);
    main.imports = vec![Import {
        module: "crate::graph".into(),
        names: vec![ImportedName {
            name: "Node".into(),
            alias: None,
        }],
        alias: None,
    }];
    main.defs = vec![def("run", NodeKind::Function, None, 1)];
    main.accesses = vec![access("run", &["Node", "new"], AccessKind::Call)];

    let graph = build_graph(&[graph_file, main], None, meta());

    assert!(edge(&graph, "crate::run", "graph::Node/new", EdgeKind::Calls).is_some());
    assert!(edge(&graph, "crate", "graph", EdgeKind::Imports).is_some());
}

#[test]
fn attaches_impl_blocks_of_types_declared_in_other_files() {
    let mut types = FileFacts::new("src/types.rs".into(), "types".into(), Lang::Rust, 5);
    types.defs = vec![
        def("Foo", NodeKind::Class, None, 1),
        def("Foo/value", NodeKind::Field, Some("Foo"), 2),
    ];
    let mut behaviour =
        FileFacts::new("src/behaviour.rs".into(), "behaviour".into(), Lang::Rust, 5);
    behaviour.defs = vec![def("Foo/get", NodeKind::Method, Some("Foo"), 1)];
    behaviour.accesses = vec![access("Foo/get", &["self", "value"], AccessKind::Read)];

    let graph = build_graph(&[types, behaviour], None, meta());

    assert!(
        edge(
            &graph,
            "behaviour::Foo/get",
            "types::Foo/value",
            EdgeKind::Reads
        )
        .is_some()
    );
    assert!(
        edge(
            &graph,
            "types::Foo",
            "behaviour::Foo/get",
            EdgeKind::Contains
        )
        .is_some()
    );
}

/// `shapes` (a `mod.rs`) re-exports `area` from `shapes.circle`; `main` imports it through `shapes`.
fn rust_facade() -> Vec<FileFacts> {
    let mut circle = FileFacts::new(
        "src/shapes/circle.rs".into(),
        "shapes.circle".into(),
        Lang::Rust,
        5,
    );
    circle.defs = vec![def("area", NodeKind::Function, None, 1)];
    let mut facade = FileFacts::new("src/shapes/mod.rs".into(), "shapes".into(), Lang::Rust, 5);
    facade.imports = vec![Import {
        module: "self::circle".into(),
        names: vec![ImportedName {
            name: "area".into(),
            alias: None,
        }],
        alias: None,
    }];
    let mut main = FileFacts::new("src/main.rs".into(), "crate".into(), Lang::Rust, 5);
    main.imports = vec![Import {
        module: "shapes".into(),
        names: vec![ImportedName {
            name: "area".into(),
            alias: None,
        }],
        alias: None,
    }];
    main.defs = vec![
        def("run", NodeKind::Function, None, 1),
        def("other", NodeKind::Function, None, 2),
    ];
    main.accesses = vec![
        access("run", &["area"], AccessKind::Call),
        access("other", &["crate", "shapes", "area"], AccessKind::Call),
    ];
    vec![circle, facade, main]
}

#[test]
fn a_call_through_a_rust_mod_file_reaches_the_definition() {
    let graph = build_graph(&rust_facade(), None, meta());

    assert!(edge(&graph, "crate::run", "shapes.circle::area", EdgeKind::Calls).is_some());
    assert!(
        edge(
            &graph,
            "crate::other",
            "shapes.circle::area",
            EdgeKind::Calls
        )
        .is_some()
    );
}

#[test]
fn an_import_through_a_rust_mod_file_is_one_of_the_definition() {
    let graph = build_graph(&rust_facade(), None, meta());

    assert!(edge(&graph, "crate", "shapes.circle::area", EdgeKind::Imports).is_some());
    assert!(edge(&graph, "crate", "shapes", EdgeKind::Imports).is_none());
    assert!(edge(&graph, "shapes", "shapes.circle::area", EdgeKind::Imports).is_none());
}
