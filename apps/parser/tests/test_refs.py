from pathlib import Path

import pytest

from python_parser.refs import ModuleRef, category_of, class_id, method_id


def test_module_ref_from_path():
    root = Path("/src")

    assert ModuleRef.from_path(root, root / "pkg" / "mod.py").ref_id == "pkg.mod"


def test_package_init_designates_the_package():
    root = Path("/src")

    assert ModuleRef.from_path(root, root / "pkg" / "__init__.py").ref_id == "pkg"


def test_ids_compose():
    owner = class_id("pkg.mod", "Cls")

    assert owner == "pkg.mod::Cls"
    assert method_id(owner, "run") == "pkg.mod::Cls/run"


@pytest.mark.parametrize(
    ("node_id", "category"),
    [
        ("pkg.mod", "Module"),
        ("pkg.mod::Cls", "Class"),
        ("pkg.mod::Cls/run", "Method"),
        ("pkg.mod::helper", "Function"),
        ("pkg.mod::LIMIT", "Constant"),
        ("pkg.mod::*", "Other"),
    ],
)
def test_category_of(node_id, category):
    assert category_of(node_id) == category
