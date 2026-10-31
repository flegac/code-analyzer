import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

Language = Literal["python", "typescript", "rust"]

#: Project names are folder names: no separator, no leading dot.
NAME_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")


class CamelModel(BaseModel):
    """JSON in camelCase, like the graph documents the viewer reads."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class CatalogEntry(CamelModel):
    id: str
    name: str
    format: Literal["code-graph/2", "legacy"]
    languages: list[str] = Field(default_factory=list)
    nodes: int
    edges: int
    generated_at: str | None = None
    revision: str | None = None


class ParseRequest(BaseModel):
    root: str = Field(
        min_length=1, description="folder to parse, absolute or relative to the repository"
    )
    name: str | None = Field(default=None, description="project name, default: the folder name")
    langs: list[Language] = Field(default_factory=list, description="empty: every language")
    exclude: list[str] = Field(default_factory=list, description="globs of paths to skip")
    scip: list[str] = Field(
        default_factory=list, description="SCIP indexes refining the resolution"
    )


class Job(BaseModel):
    id: str
    name: str
    status: Literal["running", "done", "failed"]
    log: str = ""
