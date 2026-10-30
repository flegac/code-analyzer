import json
from pathlib import Path

import pytest

pytest.importorskip("tree_sitter")

from python_parser.cli import main  # noqa: E402

A_SOURCE = """import os
from pkg.b import Thing, other


class A:
    def run(self): ...

    def stop(self): ...
"""

B_SOURCE = """class Thing: ...


def other(): ...
"""


@pytest.fixture
def source_root(tmp_path: Path) -> Path:
    root = tmp_path / "src"
    (root / "pkg").mkdir(parents=True)
    (root / "pkg" / "__init__.py").write_text("")
    (root / "pkg" / "a.py").write_text(A_SOURCE)
    (root / "pkg" / "b.py").write_text(B_SOURCE)
    return root


def test_parse_writes_a_project(source_root: Path, tmp_path: Path):
    out = tmp_path / "projects"

    assert main([str(source_root), "--name", "demo", "--out", str(out)]) == 0

    project = out / "demo"
    relation = json.loads((project / "relation.json").read_text())
    assert {"os", "pkg.b", "pkg.b::Thing", "pkg.b::other"} <= set(relation["pkg.a"])
    assert relation["pkg"] == []

    classes = json.loads((project / "classes.json").read_text())
    assert classes["pkg.a::A"] == ["pkg.a::A/run", "pkg.a::A/stop"]
    assert classes["pkg.b::Thing"] == []

    categories = json.loads((project / "nodes" / "category.text.json").read_text())
    assert categories["pkg.a"] == "Module"
    assert categories["pkg.a::A/run"] == "Method"
    assert categories["pkg.b::other"] == "Function"

    lines = json.loads((project / "nodes" / "lines.number.json").read_text())
    assert lines["pkg.a"] == len(A_SOURCE.splitlines())

    assert json.loads((project / "config.json").read_text())["relation"] == "relation"


def test_existing_manifest_is_kept(source_root: Path, tmp_path: Path):
    project = tmp_path / "projects" / "demo"
    project.mkdir(parents=True)
    (project / "config.json").write_text('{"filter": {"excluded": ["os"]}}')

    main([str(source_root), "--name", "demo", "--out", str(tmp_path / "projects")])

    assert json.loads((project / "config.json").read_text()) == {"filter": {"excluded": ["os"]}}


def test_missing_root_fails(tmp_path: Path):
    assert main([str(tmp_path / "nope"), "--name", "demo", "--out", str(tmp_path)]) == 1
