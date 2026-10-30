import json
from pathlib import Path

from python_parser.project import Project
from python_parser.refs import category_of
from python_parser.relation import Relation

DEFAULT_CONFIG = {
    "relation": "relation",
    "nodeValues": ["category.text", "lines.number"],
}


def export_project(project: Project, relations: list[Relation], directory: Path) -> None:
    """Writes the relations, the node data and, when missing, the viewer manifest of a project."""
    directory.mkdir(parents=True, exist_ok=True)
    for relation in relations:
        relation.dump(directory)

    node_ids = set(project.modules).union(*(relation.nodes for relation in relations))
    _write_node_data(directory, "category.text", {node: category_of(node) for node in node_ids})
    _write_node_data(
        directory,
        "lines.number",
        {module.ref_id: module.line_count for module in project.iter_modules()},
    )

    config = directory / "config.json"
    if not config.exists():
        config.write_text(json.dumps(DEFAULT_CONFIG, indent=2), encoding="utf-8")


def _write_node_data(directory: Path, name: str, values: dict[str, object]) -> None:
    path = directory / "nodes" / f"{name}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(values, indent=2, sort_keys=True), encoding="utf-8")
