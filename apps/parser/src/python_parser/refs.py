from dataclasses import dataclass
from pathlib import Path

from python_parser.config import (
    CLASS_SEPARATOR,
    METHOD_SEPARATOR,
    MODULE_SEPARATOR,
    PYTHON_INIT,
)


@dataclass(frozen=True, slots=True)
class ModuleRef:
    parts: tuple[str, ...]

    @classmethod
    def from_path(cls, root: Path, path: Path) -> "ModuleRef":
        parts = path.relative_to(root).with_suffix("").parts
        if parts[-1] == PYTHON_INIT:
            parts = parts[:-1]
        return cls(parts)

    @property
    def ref_id(self) -> str:
        return MODULE_SEPARATOR.join(self.parts)

    def __str__(self) -> str:
        return self.ref_id


def class_id(module_id: str, name: str) -> str:
    return f"{module_id}{CLASS_SEPARATOR}{name}"


def method_id(owner_class_id: str, name: str) -> str:
    return f"{owner_class_id}{METHOD_SEPARATOR}{name}"


def category_of(node_id: str) -> str:
    """Kind of code element designated by a node id (module, symbol, class or method)."""
    if METHOD_SEPARATOR in node_id:
        return "Method"
    if CLASS_SEPARATOR not in node_id:
        return "Module"
    name = node_id.rsplit(CLASS_SEPARATOR, 1)[-1]
    if name.endswith("*"):
        return "Other"
    if name.isupper():
        return "Constant"
    return "Class" if name[:1].isupper() else "Function"
