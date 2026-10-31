"""The catalogue: one entry per folder of the data directory holding a graph."""

import json
import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from code_parser_server.models import NAME_PATTERN, CatalogEntry

GRAPH_SCHEMA = "code-graph/2"


class InvalidName(ValueError):
    pass


class ProjectNotFound(LookupError):
    pass


def read_json(path: Path) -> Any | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def project_directory(data_dir: Path, name: str) -> Path:
    """Folder of a project; the name cannot lead outside the data directory."""
    if not NAME_PATTERN.fullmatch(name):
        raise InvalidName(f"{name!r} is not a valid project name")
    return data_dir / name


def read_config(directory: Path) -> dict[str, Any]:
    config = read_json(directory / "config.json")
    return config if isinstance(config, dict) else {}


def config_file(directory: Path, config: dict[str, Any], key: str, default: str) -> Path:
    """The document a config key points to, always a plain `.json` file of the project folder."""
    return directory / f"{Path(str(config.get(key, default))).name}.json"


def describe(directory: Path) -> CatalogEntry | None:
    """The catalogue entry of a folder, `None` when it holds no graph."""
    config = read_config(directory)

    graph = read_json(config_file(directory, config, "graph", "graph"))
    if (
        isinstance(graph, dict)
        and graph.get("schema") == GRAPH_SCHEMA
        and isinstance(graph.get("nodes"), list)
        and isinstance(graph.get("edges"), list)
    ):
        meta = graph.get("meta") if isinstance(graph.get("meta"), dict) else {}
        return CatalogEntry(
            id=directory.name,
            name=meta.get("name", directory.name),
            format="code-graph/2",
            languages=list(meta.get("languages", [])),
            nodes=len(graph["nodes"]),
            edges=len(graph["edges"]),
            generated_at=meta.get("generatedAt"),
            revision=meta.get("revision"),
        )

    relation_file = config_file(directory, config, "relation", "relation")
    relation = read_json(relation_file)
    if isinstance(relation, dict):
        ids = set(relation)
        edges = 0
        for targets in relation.values():
            ids.update(targets)
            edges += len(targets)
        modified = datetime.fromtimestamp(relation_file.stat().st_mtime, UTC)
        return CatalogEntry(
            id=directory.name,
            name=directory.name,
            format="legacy",
            nodes=len(ids),
            edges=edges,
            generated_at=modified.strftime("%Y-%m-%dT%H:%M:%SZ"),
        )
    return None


def list_projects(data_dir: Path) -> list[CatalogEntry]:
    """Every project, the most recently generated first."""
    if not data_dir.is_dir():
        return []
    entries = [
        entry
        for directory in sorted(data_dir.iterdir())
        if directory.is_dir() and (entry := describe(directory)) is not None
    ]
    entries.sort(key=lambda entry: entry.generated_at or "", reverse=True)
    return entries


def graph_file(directory: Path) -> Path:
    return config_file(directory, read_config(directory), "graph", "graph")


def get_project(data_dir: Path, name: str) -> tuple[Path, CatalogEntry]:
    directory = project_directory(data_dir, name)
    entry = describe(directory) if directory.is_dir() else None
    if entry is None:
        raise ProjectNotFound(name)
    return directory, entry


def delete_project(data_dir: Path, name: str) -> None:
    directory, _ = get_project(data_dir, name)
    shutil.rmtree(directory)


def write_config(directory: Path, config: dict[str, Any]) -> None:
    (directory / "config.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")


def json_file_within(root: Path, relative: str) -> Path:
    """A `.json` file under `root`; anything else, or any way out of `root`, is refused."""
    base = root.resolve()
    target = (base / relative).resolve()
    if not target.is_relative_to(base) or target.suffix != ".json" or not target.is_file():
        raise FileNotFoundError(relative)
    return target
