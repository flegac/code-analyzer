import json

from python_parser.relation import Relation


def test_edges_create_both_nodes():
    relation = Relation("r")

    relation.add_edge("a", "b")

    assert relation.nodes == {"a", "b"}
    assert relation.edge_count == 1


def test_json_is_sorted():
    relation = Relation("r")
    relation.add_edge("a", "c")
    relation.add_edge("a", "b")

    assert relation.to_json() == {"a": ["b", "c"], "b": [], "c": []}


def test_dump_writes_a_file_named_after_the_relation(tmp_path):
    relation = Relation("relation")
    relation.add_edge("a", "b")

    path = relation.dump(tmp_path / "project")

    assert path.name == "relation.json"
    assert json.loads(path.read_text()) == {"a": ["b"], "b": []}
