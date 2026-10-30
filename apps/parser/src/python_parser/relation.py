import json
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Relation:
    """Directed graph stored as an adjacency list."""

    name: str
    graph: dict[str, set[str]] = field(default_factory=dict)

    def add_node(self, node: str) -> None:
        self.graph.setdefault(node, set())

    def add_edge(self, source: str, target: str) -> None:
        self.add_node(target)
        self.graph.setdefault(source, set()).add(target)

    @property
    def nodes(self) -> set[str]:
        return set(self.graph)

    @property
    def edge_count(self) -> int:
        return sum(map(len, self.graph.values()))

    def to_json(self) -> dict[str, list[str]]:
        return {node: sorted(targets) for node, targets in self.graph.items()}

    def dump(self, directory: Path) -> Path:
        path = directory / f"{self.name}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self.to_json(), indent=2, sort_keys=True), encoding="utf-8")
        return path

    def __repr__(self) -> str:
        return f"{self.name}(V={len(self.graph)}, E={self.edge_count})"
