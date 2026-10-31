"""REST API of the viewer: parse projects, list the catalogue, serve graphs and configs."""

from pathlib import Path
from typing import Annotated, Any

from fastapi import Body, FastAPI, HTTPException
from fastapi.responses import FileResponse, RedirectResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from code_parser_server import catalog
from code_parser_server.jobs import Busy, InvalidRequest, JobManager
from code_parser_server.models import CatalogEntry, Job, ParseRequest
from code_parser_server.settings import Settings

NO_STORE = {"Cache-Control": "no-store"}


def json_response(path: Path) -> FileResponse:
    return FileResponse(path, media_type="application/json", headers=NO_STORE)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    jobs = JobManager(settings)
    data_dir = settings.data_dir

    app = FastAPI(title="code-parser server", version="0.1.0", description=__doc__)
    # Only local clients: a page served under another name (DNS rebinding) is refused.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts))

    def project(name: str) -> tuple[Path, CatalogEntry]:
        try:
            return catalog.get_project(data_dir, name)
        except catalog.InvalidName as error:
            raise HTTPException(400, str(error)) from error
        except catalog.ProjectNotFound as error:
            raise HTTPException(404, f"unknown project {name!r}") from error

    @app.get("/", include_in_schema=False)
    def root() -> RedirectResponse:
        return RedirectResponse("/docs")

    @app.get("/api/health")
    def health() -> dict[str, bool]:
        return {"ok": True}

    @app.get("/api/projects", response_model_by_alias=True)
    def list_projects() -> list[CatalogEntry]:
        return catalog.list_projects(data_dir)

    @app.get("/api/projects/{name}", response_model_by_alias=True)
    def get_project(name: str) -> CatalogEntry:
        return project(name)[1]

    @app.get("/api/projects/{name}/graph")
    def get_graph(name: str) -> FileResponse:
        directory, entry = project(name)
        if entry.format != catalog.GRAPH_SCHEMA:
            raise HTTPException(404, f"{name!r} has no {catalog.GRAPH_SCHEMA} document")
        return json_response(catalog.graph_file(directory))

    @app.get("/api/projects/{name}/config")
    def get_config(name: str) -> dict[str, Any]:
        return catalog.read_config(project(name)[0])

    @app.put("/api/projects/{name}/config")
    def put_config(name: str, config: Annotated[dict[str, Any], Body()]) -> dict[str, Any]:
        catalog.write_config(project(name)[0], config)
        return config

    @app.delete("/api/projects/{name}", status_code=204)
    def delete_project(name: str) -> None:
        project(name)
        catalog.delete_project(data_dir, name)

    @app.post("/api/parse", status_code=202)
    def parse(request: ParseRequest) -> dict[str, str]:
        try:
            job = jobs.start(request)
        except InvalidRequest as error:
            raise HTTPException(400, str(error)) from error
        except Busy as error:
            raise HTTPException(409, str(error)) from error
        return {"id": job.id, "name": job.name}

    @app.get("/api/jobs")
    def list_jobs() -> list[Job]:
        return jobs.all()

    @app.get("/api/jobs/{job_id}")
    def get_job(job_id: str) -> Job:
        job = jobs.get(job_id)
        if job is None:
            raise HTTPException(404, "unknown job")
        return job

    # The files of the data directory under the paths the viewer fetches them from.
    @app.get("/api/data/catalog.json")
    def data_catalog() -> dict[str, list[CatalogEntry]]:
        return {"projects": catalog.list_projects(data_dir)}

    @app.get("/api/data/{path:path}")
    def data_file(path: str) -> FileResponse:
        try:
            return json_response(catalog.json_file_within(data_dir, path))
        except FileNotFoundError as error:
            raise HTTPException(404, "not found") from error

    return app
