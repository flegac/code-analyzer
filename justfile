set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

pm := "bun"
project := "code-analyzer"
source := "apps/parser/src"
projects := "data/projects"

[private]
default:
    @just --list --unsorted

# Install the dependencies of every app
setup: parser-setup viz-setup editor-setup

# Build every app
build: parser-build viz-build editor-build

# Parse a source tree into `data/projects/<name>` (defaults to this very repo)
parse name=project root=source:
    uv run --project apps/parser python-parser {{ root }} --name {{ name }} --out {{ projects }}

# Serve the 3D viewer on http://localhost:4200/?project=<name>
[working-directory: 'apps/viz']
viz name=project:
    @echo Open http://localhost:4200/?project={{ name }}
    {{ pm }} run start

# Parse this repo, then serve the viewer
demo: parse viz

# Lint and test every app
check: parser-lint parser-test viz-check

# Format the Python sources
fmt:
    uv run --project apps/parser ruff check --fix apps/parser
    uv run --project apps/parser black apps/parser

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
