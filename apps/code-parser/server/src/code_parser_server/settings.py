import os
import shlex
from dataclasses import dataclass
from pathlib import Path

# apps/code-parser/server/src/code_parser_server/settings.py -> the repository root
REPOSITORY = Path(__file__).resolve().parents[5]
LOCAL_HOSTS = ("localhost", "127.0.0.1")


@dataclass(frozen=True)
class Settings:
    """Where the projects live and how the parser is started."""

    data_dir: Path
    repo_root: Path
    parser_command: tuple[str, ...]
    allowed_hosts: tuple[str, ...] = LOCAL_HOSTS

    @classmethod
    def from_env(
        cls,
        data_dir: Path | None = None,
        parser_command: str | None = None,
        repo_root: Path | None = None,
    ) -> "Settings":
        """Arguments win over `CODE_ANALYZER_DATA` / `CODE_PARSER_BIN`, which win over the defaults.

        The default parser command is `cargo run --release`, always up to date with the sources;
        `CODE_PARSER_BIN` can name a built executable instead (it is split like a shell command).
        """
        repo = repo_root or REPOSITORY
        data = data_dir or Path(os.environ.get("CODE_ANALYZER_DATA", repo / "data" / "projects"))
        command = parser_command or os.environ.get("CODE_PARSER_BIN")
        manifest = repo / "apps" / "code-parser" / "Cargo.toml"
        argv = (
            tuple(shlex.split(command))
            if command
            else ("cargo", "run", "--quiet", "--release", "--manifest-path", str(manifest), "--")
        )
        return cls(data_dir=Path(data).resolve(), repo_root=repo, parser_command=argv)
