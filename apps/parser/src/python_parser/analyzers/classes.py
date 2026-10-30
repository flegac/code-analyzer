from loguru import logger
from tqdm import tqdm

from python_parser.project import Project
from python_parser.refs import class_id, method_id
from python_parser.relation import Relation
from python_parser.syntax import CLASS_QUERY, METHOD_QUERY


def analyze_classes(project: Project) -> Relation:
    """Edges from each class (`module::Class`) to its methods (`module::Class/method`)."""
    relation = Relation("classes")

    for module in tqdm(list(project.iter_modules()), desc="classes", unit="module"):
        for captures in project.syntax.matches(CLASS_QUERY, module.tree, module.source):
            for name in captures["class_name"]:
                relation.add_node(class_id(module.ref_id, name))

        for captures in project.syntax.matches(METHOD_QUERY, module.tree, module.source):
            owner = class_id(module.ref_id, captures["class_name"][0])
            for name in captures["method_name"]:
                relation.add_edge(owner, method_id(owner, name))

    logger.info("{}", relation)
    return relation
