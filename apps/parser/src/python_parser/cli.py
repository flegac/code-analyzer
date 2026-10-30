import argparse
import sys
from pathlib import Path

from loguru import logger

from python_parser.analyzers.classes import analyze_classes
from python_parser.analyzers.imports import analyze_imports
from python_parser.export import export_project
from python_parser.project import Project


def build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python-parser",
        description="Parse a python source tree into the JSON files read by the viewer.",
    )
    parser.add_argument("root", type=Path, help="source root of the project to parse")
    parser.add_argument("--name", required=True, help="project name, used as output folder")
    parser.add_argument("--out", type=Path, required=True, help="directory holding the projects")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_argument_parser().parse_args(argv)
    if not args.root.is_dir():
        logger.error("{} is not a directory", args.root)
        return 1

    project = Project(args.name, args.root).parse()
    relations = [analyze_imports(project), analyze_classes(project)]

    target = args.out / args.name
    export_project(project, relations, target)
    logger.success("project [{}] written to {}", args.name, target.resolve())
    return 0


if __name__ == "__main__":
    sys.exit(main())
