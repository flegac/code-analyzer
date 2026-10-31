"""Start the REST API of the viewer."""

import argparse
from pathlib import Path

import uvicorn

from code_parser_server.app import create_app
from code_parser_server.settings import Settings


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="code-parser-server", description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4201)
    parser.add_argument("--data", type=Path, help="projects folder (default: data/projects)")
    parser.add_argument(
        "--parser", help="command running code-parser (default: cargo run --release)"
    )
    args = parser.parse_args(argv)

    settings = Settings.from_env(data_dir=args.data, parser_command=args.parser)
    uvicorn.run(create_app(settings), host=args.host, port=args.port, log_level="info")
