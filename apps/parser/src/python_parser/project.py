from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

from loguru import logger
from tqdm import tqdm
from tree_sitter import Tree

from python_parser.config import PYTHON_FILE_GLOB, PYTHON_FILE_NAME, SKIPPED_DIRECTORIES
from python_parser.refs import ModuleRef
from python_parser.syntax import PythonSyntax


@dataclass(frozen=True)
class Module:
    ref: ModuleRef
    path: Path
    source: bytes
    tree: Tree

    @property
    def ref_id(self) -> str:
        return self.ref.ref_id

    @property
    def line_count(self) -> int:
        return len(self.source.splitlines())


@dataclass
class Project:
    name: str
    root: Path
    syntax: PythonSyntax = field(default_factory=PythonSyntax)
    modules: dict[str, Module] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.root = self.root.resolve()

    def parse(self) -> "Project":
        paths = sorted(self._python_files())
        logger.info("project [{}]: parsing {} files from {}", self.name, len(paths), self.root)
        for path in tqdm(paths, desc="parsing", unit="file"):
            module = self._parse_file(path)
            if module.ref_id in self.modules:
                logger.warning("module {} is defined twice, keeping {}", module.ref_id, path)
            self.modules[module.ref_id] = module
        return self

    def iter_modules(self) -> Iterator[Module]:
        return iter(self.modules.values())

    def _python_files(self) -> Iterator[Path]:
        for path in self.root.rglob(PYTHON_FILE_GLOB):
            relative_dirs = path.relative_to(self.root).parts[:-1]
            if PYTHON_FILE_NAME.match(path.name) and SKIPPED_DIRECTORIES.isdisjoint(relative_dirs):
                yield path

    def _parse_file(self, path: Path) -> Module:
        source = path.read_bytes()
        return Module(
            ref=ModuleRef.from_path(self.root, path),
            path=path,
            source=source,
            tree=self.syntax.parse(source),
        )
