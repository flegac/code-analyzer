import json
from pathlib import Path

from fastapi.testclient import TestClient

from tests.conftest import write_graph


def test_lists_projects_newest_first_in_camel_case(client: TestClient, data_dir: Path) -> None:
    write_graph(data_dir, "old", "2025-01-01T00:00:00Z")
    write_graph(data_dir, "new", "2026-01-01T00:00:00Z")
    (data_dir / "empty").mkdir()

    projects = client.get("/api/projects").json()

    assert [project["id"] for project in projects] == ["new", "old"]
    assert projects[0] == {
        "id": "new",
        "name": "new",
        "format": "code-graph/2",
        "languages": ["rust"],
        "nodes": 3,
        "edges": 1,
        "generatedAt": "2026-01-01T00:00:00Z",
        "revision": None,
    }


def test_lists_legacy_projects(client: TestClient, data_dir: Path) -> None:
    legacy = data_dir / "legacy"
    legacy.mkdir()
    (legacy / "relation.json").write_text(json.dumps({"a": ["b", "c"], "b": ["c"]}))

    [entry] = client.get("/api/projects").json()

    assert (entry["format"], entry["nodes"], entry["edges"]) == ("legacy", 3, 3)


def test_serves_the_catalogue_where_the_viewer_reads_it(client: TestClient, data_dir: Path) -> None:
    write_graph(data_dir, "demo", "2026-01-01T00:00:00Z")

    body = client.get("/api/data/catalog.json").json()

    assert [project["id"] for project in body["projects"]] == ["demo"]


def test_returns_graph_and_config(client: TestClient, data_dir: Path) -> None:
    write_graph(data_dir, "demo", "2026-01-01T00:00:00Z")

    assert client.get("/api/projects/demo/graph").json()["schema"] == "code-graph/2"
    assert client.get("/api/projects/demo/config").json() == {}

    saved = client.put("/api/projects/demo/config", json={"graph": "graph", "title": "Demo"})
    assert saved.status_code == 200
    assert client.get("/api/projects/demo/config").json()["title"] == "Demo"


def test_deletes_a_project(client: TestClient, data_dir: Path) -> None:
    write_graph(data_dir, "demo", "2026-01-01T00:00:00Z")

    assert client.delete("/api/projects/demo").status_code == 204
    assert client.get("/api/projects/demo").status_code == 404
    assert not (data_dir / "demo").exists()


def test_unknown_project_is_not_found(client: TestClient) -> None:
    assert client.get("/api/projects/missing").status_code == 404
    assert client.get("/api/projects/missing/graph").status_code == 404


def test_data_files_stay_inside_the_data_directory(client: TestClient, data_dir: Path) -> None:
    write_graph(data_dir, "demo", "2026-01-01T00:00:00Z")
    (data_dir.parent / "secret.json").write_text("{}")

    assert client.get("/api/data/demo/graph.json").status_code == 200
    assert client.get("/api/data/..%2Fsecret.json").status_code == 404
    assert client.get("/api/data/demo/../../secret.json").status_code == 404
    assert client.get("/api/data/demo/config.txt").status_code == 404


def test_refuses_foreign_hosts(client: TestClient) -> None:
    assert client.get("/api/health", headers={"host": "evil.example"}).status_code == 400


def test_root_redirects_to_the_docs(client: TestClient) -> None:
    response = client.get("/", follow_redirects=False)

    assert response.status_code == 307
    assert response.headers["location"] == "/docs"
