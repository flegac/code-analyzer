from loguru import logger
from tqdm import tqdm

from python_parser.project import Project
from python_parser.relation import Relation
from python_parser.syntax import IMPORT_QUERY


def analyze_imports(project: Project) -> Relation:
    """Edges from each module to the modules (`a.b`) and symbols (`a.b::name`) it imports."""
    relation = Relation("relation")
    unresolved = 0

    for module in tqdm(list(project.iter_modules()), desc="imports", unit="module"):
        relation.add_node(module.ref_id)
        for captures in project.syntax.matches(IMPORT_QUERY, module.tree, module.source):
            if "module" not in captures:
                unresolved += 1
                continue
            imported_module = captures["module"][0]
            relation.add_edge(module.ref_id, imported_module)
            for name in captures.get("imported", []):
                relation.add_edge(module.ref_id, f"{imported_module}::{name}")

    logger.info("{} (ignored relative imports: {})", relation, unresolved)
    return relation
