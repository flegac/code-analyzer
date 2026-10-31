import json
import sys
import textwrap
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from code_parser_server.app import create_app
from code_parser_server.settings import Settings

FAKE_PARSER = textwrap.dedent("""
    import json, sys
    from pathlib import Path

    root, *rest = sys.argv[1:]
    options = dict(zip(rest[::2], rest[1::2]))
    if Path(root, "broken").exists():
        print("cannot parse", file=sys.stderr)
        sys.exit(2)
    target = Path(options["--out"]) / options["--name"]
    target.mkdir(parents=True, exist_ok=True)
    graph = {
        "schema": "code-graph/2",
        "meta": {"name": options["--name"], "languages": ["python"]},
        "nodes": [{"id": "a"}, {"id": "b"}],
        "edges": [{"source": "a", "target": "b", "kind": "calls"}],
    }
    (target / "graph.json").write_text(json.dumps(graph))
    print("parsed", root)
    """)


def write_graph(directory: Path, name: str, generated_at: str) -> None:
    project = directory / name
    project.mkdir(parents=True)
    graph = {
        "schema": "code-graph/2",
        "meta": {"name": name, "languages": ["rust"], "generatedAt": generated_at},
        "nodes": [{"id": "x"}, {"id": "y"}, {"id": "z"}],
        "edges": [{"source": "x", "target": "y", "kind": "calls"}],
    }
    (project / "graph.json").write_text(json.dumps(graph))


@pytest.fixture
def data_dir(tmp_path: Path) -> Path:
    directory = tmp_path / "projects"
    directory.mkdir()
    return directory


@pytest.fixture
def sources(tmp_path: Path) -> Path:
    folder = tmp_path / "sources"
    folder.mkdir()
    return folder


@pytest.fixture
def client(tmp_path: Path, data_dir: Path) -> TestClient:
    parser = tmp_path / "fake_parser.py"
    parser.write_text(FAKE_PARSER)
    settings = Settings(
        data_dir=data_dir,
        repo_root=tmp_path,
        parser_command=(sys.executable, str(parser)),
        allowed_hosts=("testserver",),
    )
    return TestClient(create_app(settings))
