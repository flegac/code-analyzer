"""Parse jobs: the Rust parser runs in a child process, one at a time."""

import itertools
import shlex
import subprocess
import threading
from pathlib import Path

from code_parser_server.catalog import project_directory
from code_parser_server.models import Job, ParseRequest
from code_parser_server.settings import Settings

MAX_LOG = 20_000
MAX_JOBS = 20


class InvalidRequest(ValueError):
    pass


class Busy(RuntimeError):
    pass


class JobManager:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._jobs: dict[str, Job] = {}
        self._ids = itertools.count(1)
        self._lock = threading.Lock()

    def start(self, request: ParseRequest) -> Job:
        name, argv = self._prepare(request)
        with self._lock:
            if any(job.status == "running" for job in self._jobs.values()):
                raise Busy("an analysis is already running")
            job = Job(id=str(next(self._ids)), name=name, status="running")
            self._jobs[job.id] = job
            for stale in list(self._jobs)[: max(0, len(self._jobs) - MAX_JOBS)]:
                del self._jobs[stale]
            snapshot = job.model_copy()
        threading.Thread(target=self._run, args=(job, argv), daemon=True).start()
        return snapshot

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.model_copy() if job else None

    def all(self) -> list[Job]:
        with self._lock:
            return [job.model_copy() for job in reversed(self._jobs.values())]

    def _prepare(self, request: ParseRequest) -> tuple[str, list[str]]:
        root = self._existing(request.root, "folder")
        name = request.name.strip() if request.name and request.name.strip() else root.name
        try:
            project_directory(self._settings.data_dir, name)
        except ValueError as error:
            raise InvalidRequest(str(error)) from error

        argv = [
            *self._settings.parser_command,
            str(root),
            "--name",
            name,
            "--out",
            str(self._settings.data_dir),
        ]
        if request.langs:
            argv += ["--lang", ",".join(request.langs)]
        for glob in request.exclude:
            argv += ["--exclude", glob]
        for index in request.scip:
            argv += ["--scip", str(self._existing(index, "file", file=True))]
        return name, argv

    def _existing(self, value: str, kind: str, *, file: bool = False) -> Path:
        path = Path(value.strip()).expanduser()
        resolved = (path if path.is_absolute() else self._settings.repo_root / path).resolve()
        if not (resolved.is_file() if file else resolved.is_dir()):
            raise InvalidRequest(f"{resolved} is not a {kind}")
        return resolved

    def _run(self, job: Job, argv: list[str]) -> None:
        note = (
            "  # the first run compiles the parser, it can take minutes"
            if argv[0] == "cargo"
            else ""
        )
        self._append(job, f"$ {shlex.join(argv)}{note}\n")
        try:
            with subprocess.Popen(
                argv,
                cwd=self._settings.repo_root,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
            ) as process:
                assert process.stdout is not None
                for line in process.stdout:
                    self._append(job, line)
            code = process.returncode
        except OSError as error:
            self._finish(job, "failed", f"\n{error}\n")
            return
        self._finish(
            job, "done" if code == 0 else "failed", "" if code == 0 else f"\nexit code {code}\n"
        )

    def _append(self, job: Job, text: str) -> None:
        with self._lock:
            job.log = (job.log + text)[-MAX_LOG:]

    def _finish(self, job: Job, status: str, text: str) -> None:
        with self._lock:
            job.log = (job.log + text)[-MAX_LOG:]
            job.status = status  # type: ignore[assignment]
