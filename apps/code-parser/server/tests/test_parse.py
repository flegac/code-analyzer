import time
from pathlib import Path

from fastapi.testclient import TestClient


def wait_for(client: TestClient, job_id: str) -> dict:
    for _ in range(100):
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] != "running":
            return job
        time.sleep(0.05)
    raise AssertionError("the job did not finish")


def test_parse_creates_a_catalogue_entry(client: TestClient, sources: Path) -> None:
    response = client.post(
        "/api/parse", json={"root": str(sources), "name": "demo", "langs": ["python"]}
    )

    assert response.status_code == 202
    job = wait_for(client, response.json()["id"])
    assert job["status"] == "done"
    assert "parsed" in job["log"]
    assert [project["id"] for project in client.get("/api/projects").json()] == ["demo"]


def test_name_defaults_to_the_folder_name(client: TestClient, sources: Path) -> None:
    response = client.post("/api/parse", json={"root": str(sources)})

    assert response.json()["name"] == "sources"
    wait_for(client, response.json()["id"])


def test_parser_failure_is_reported_in_the_job(client: TestClient, sources: Path) -> None:
    (sources / "broken").touch()

    job = wait_for(client, client.post("/api/parse", json={"root": str(sources)}).json()["id"])

    assert job["status"] == "failed"
    assert "cannot parse" in job["log"]
    assert "exit code 2" in job["log"]


def test_rejects_a_missing_folder(client: TestClient, sources: Path) -> None:
    response = client.post("/api/parse", json={"root": str(sources / "nowhere")})

    assert response.status_code == 400
    assert "is not a folder" in response.json()["detail"]


def test_rejects_an_invalid_name(client: TestClient, sources: Path) -> None:
    response = client.post("/api/parse", json={"root": str(sources), "name": "../escape"})

    assert response.status_code == 400


def test_rejects_an_unknown_language(client: TestClient, sources: Path) -> None:
    response = client.post("/api/parse", json={"root": str(sources), "langs": ["cobol"]})

    assert response.status_code == 422


def test_unknown_job_is_not_found(client: TestClient) -> None:
    assert client.get("/api/jobs/999").status_code == 404
