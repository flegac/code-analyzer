set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

pm := "bun"
project := "code-analyzer"
projects := "data/projects"
parser_manifest := "apps/code-parser/Cargo.toml"
transform_manifest := "apps/code-transform/Cargo.toml"

[private]
default:
    @just --list --unsorted

# Install the dependencies of every app
setup: code-parser-setup code-parser-server-setup code-transform-setup parser-setup viz-setup editor-setup

# Build every app
build: code-parser-build code-transform-build parser-build viz-build editor-build

# Lint and test every app
check: code-parser-lint code-parser-test code-parser-server-lint code-parser-server-test code-transform-lint code-transform-test parser-lint parser-test viz-check

# Format the Rust and Python sources
fmt: code-parser-fmt code-parser-server-fmt code-transform-fmt
    uv run --project apps/parser ruff check --fix apps/parser
    uv run --project apps/parser black apps/parser

# ---- the workflow: parse a code base, then explore it --------------------------------------------

# Parse a code base into `data/projects/<name>`; the name is the folder name unless `--name <name>` is given
[group('workflow')]
parse root='.' *flags:
    cargo run --quiet --release --manifest-path {{ parser_manifest }} -- {{ root }} --out {{ projects }} {{ flags }}

# Propose a data-oriented regrouping of a parsed project, written as `<name>-dop` (flags: --resolution, --min-similarity, --include-heuristic...)
[group('workflow')]
transform name=project *flags:
    cargo run --quiet --release --manifest-path {{ transform_manifest }} -- {{ projects }}/{{ name }} --out {{ projects }} {{ flags }}

# Run the REST API of the viewer (parse jobs, catalogue) on http://127.0.0.1:4201, docs on /docs
[group('workflow')]
api *flags:
    uv run --project apps/code-parser/server code-parser-server {{ flags }}

# Serve the 3D viewer on http://localhost:4200 with `<name>` open (the catalogue lists every graph)
[group('workflow')]
[working-directory: 'apps/viz']
viz name=project:
    @echo Open http://localhost:4200/?project={{ name }}
    {{ pm }} run start

# Parse a code base under the given project name, then serve the viewer on it
[group('workflow')]
open root name:
    just parse {{ root }} --name {{ name }}
    just viz {{ name }}

# Parse this repository, then serve the viewer on it
[group('workflow')]
demo:
    just parse . --name {{ project }}
    just viz {{ project }}

# List the graphs the viewer can show
[group('workflow')]
graphs:
    node apps/viz/scripts/catalog.mjs {{ projects }}

# ---- code-parser (Rust) ---------------------------------------------------------------------------

[group('code-parser')]
code-parser-setup:
    cargo fetch --manifest-path {{ parser_manifest }}

[group('code-parser')]
code-parser-build:
    cargo build --release --manifest-path {{ parser_manifest }}

[group('code-parser')]
code-parser-test:
    cargo test --manifest-path {{ parser_manifest }}

[group('code-parser')]
code-parser-lint:
    cargo fmt --manifest-path {{ parser_manifest }} --check
    cargo clippy --manifest-path {{ parser_manifest }} --all-targets -- -D warnings

[group('code-parser')]
code-parser-fmt:
    cargo fmt --manifest-path {{ parser_manifest }}

# ---- code-parser server (FastAPI) -----------------------------------------------------------------

[group('code-parser-server')]
code-parser-server-setup:
    uv sync --project apps/code-parser/server

[group('code-parser-server')]
code-parser-server-test:
    uv run --project apps/code-parser/server pytest apps/code-parser/server/tests

[group('code-parser-server')]
code-parser-server-lint:
    uv run --project apps/code-parser/server ruff check apps/code-parser/server
    uv run --project apps/code-parser/server black --check apps/code-parser/server

[group('code-parser-server')]
code-parser-server-fmt:
    uv run --project apps/code-parser/server ruff check --fix apps/code-parser/server
    uv run --project apps/code-parser/server black apps/code-parser/server

# ---- code-transform (Rust) ------------------------------------------------------------------------

[group('code-transform')]
code-transform-setup:
    cargo fetch --manifest-path {{ transform_manifest }}

[group('code-transform')]
code-transform-build:
    cargo build --release --manifest-path {{ transform_manifest }}

[group('code-transform')]
code-transform-test:
    cargo test --manifest-path {{ transform_manifest }}

[group('code-transform')]
code-transform-lint:
    cargo fmt --manifest-path {{ transform_manifest }} --check
    cargo clippy --manifest-path {{ transform_manifest }} --all-targets -- -D warnings

[group('code-transform')]
code-transform-fmt:
    cargo fmt --manifest-path {{ transform_manifest }}

# ---- python-parser (legacy `relation.json` format) -------------------------------------------------

# Parse a Python source tree with the legacy parser into `data/projects/<name>`
[group('parser')]
parse-py root='apps/parser/src' name=project:
    uv run --project apps/parser python-parser {{ root }} --name {{ name }} --out {{ projects }}

[group('parser')]
parser-setup:
    uv sync --project apps/parser

[group('parser')]
parser-build:
    uv build apps/parser

[group('parser')]
parser-test:
    uv run --project apps/parser pytest apps/parser/tests

[group('parser')]
parser-lint:
    uv run --project apps/parser ruff check apps/parser
    uv run --project apps/parser black --check apps/parser

# ---- viz -------------------------------------------------------------------------------------------

[group('viz')]
[working-directory: 'apps/viz']
viz-setup:
    {{ pm }} install

[group('viz')]
[working-directory: 'apps/viz']
viz-build:
    {{ pm }} run build

[group('viz')]
[working-directory: 'apps/viz']
viz-check:
    {{ pm }} x ng test --no-watch

# ---- editor ----------------------------------------------------------------------------------------

[group('editor')]
[working-directory: 'apps/editor']
editor-setup:
    {{ pm }} install

[group('editor')]
[working-directory: 'apps/editor']
editor-build:
    {{ pm }} run build

[group('editor')]
[working-directory: 'apps/editor']
editor-dev:
    {{ pm }} run dev
