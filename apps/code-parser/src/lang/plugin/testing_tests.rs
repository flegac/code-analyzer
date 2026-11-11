use std::path::Path;

use crate::facts::FileFacts;
use crate::graph::{AttrValue, TEST_ATTR};
use crate::lang::Lang;

fn facts(lang: Lang, rel: &str, source: &str) -> FileFacts {
    lang.extract(rel, source.as_bytes(), Path::new("/definitely/not/there"))
        .expect("parsed")
}

fn is_test(facts: &FileFacts, path: &str) -> bool {
    facts.def(path).expect(path).attrs.get(TEST_ATTR) == Some(&AttrValue::Bool(true))
}

#[test]
fn python_tests_are_found_by_name_class_and_decorator() {
    let source = "import pytest\n\ndef helper():\n    pass\n\ndef test_it():\n    helper()\n\nclass TestThing:\n    def check(self):\n        pass\n\n@pytest.fixture\ndef sample():\n    return 1\n";
    let facts = facts(Lang::Python, "pkg/core.py", source);
    assert!(!facts.is_test);
    assert!(!is_test(&facts, "helper"));
    assert!(is_test(&facts, "test_it"));
    assert!(is_test(&facts, "TestThing"));
    assert!(is_test(&facts, "TestThing/check"));
    assert!(is_test(&facts, "sample"));
}

#[test]
fn everything_a_test_file_defines_is_a_test() {
    let facts = facts(
        Lang::Python,
        "tests/test_core.py",
        "def helper():\n    pass\n",
    );
    assert!(facts.is_test);
    assert!(is_test(&facts, "helper"));
    let spec = self::facts(
        Lang::TypeScript,
        "src/app/hub.spec.ts",
        "export function make() {}\n",
    );
    assert!(spec.is_test && is_test(&spec, "make"));
}

#[test]
fn rust_attributes_mark_tests_and_leave_the_rest() {
    let source = "fn run() {}\n\n#[test]\nfn it_runs() {\n    run();\n}\n";
    let facts = facts(Lang::Rust, "src/lib.rs", source);
    assert!(!is_test(&facts, "run"));
    assert!(is_test(&facts, "it_runs"));
}

#[test]
fn java_annotations_mark_tests() {
    let source = "class Box {\n  @Test\n  void works() {}\n  void plain() {}\n}\n";
    let facts = facts(Lang::Java, "src/Box.java", source);
    assert!(!facts.is_test);
    assert!(is_test(&facts, "Box/works"));
    assert!(!is_test(&facts, "Box/plain"));
}
