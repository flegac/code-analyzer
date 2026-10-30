set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

pm := "bun"
project := "code-analyzer"
projects := "data/projects"
parser_manifest := "apps/code-parser/Cargo.toml"

[private]
default:
    @just --list --unsorted

# Install the dependencies of every app
setup: code-parser-setup parser-setup viz-setup editor-setup

# Build every app
build: code-parser-build parser-build viz-build editor-build

# Lint and test every app
check: code-parser-lint code-parser-test parser-lint parser-test viz-check

# Format the Rust and Python sources
fmt: code-parser-fmt
    uv run --project apps/parser ruff check --fix apps/parser
    uv run --project apps/parser black apps/parser

# ---- the workflow: parse a code base, then explore it --------------------------------------------

# Parse a code base into `data/projects/<name>` (name defaults to the folder name); extra flags go to the parser
[group('workflow')]
parse root='.' name='' *flags:
    cargo run --quiet --release --manifest-path {{ parser_manifest }} -- {{ root }} --name {{ if name == '' { file_name(absolute_path(root)) } else { name } }} --out {{ projects }} {{ flags }}

# Serve the 3D viewer on http://localhost:4200 with `<name>` open (the catalogue lists every graph)
[group('workflow')]
[working-directory: 'apps/viz']
viz name=project:
    @echo Open http://localhost:4200/?project={{ name }}
    {{ pm }} run start

# Parse a code base, then serve the viewer on it
[group('workflow')]
open root='.' name='':
    {{ just_executable() }} parse {{ root }} {{ name }}
    {{ just_executable() }} viz {{ if name == '' { file_name(absolute_path(root)) } else { name } }}

# Parse this repository, then serve the viewer on it
[group('workflow')]
demo: (parse '.' project) (viz project)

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
