set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

pm := "bun"
projects := "data/projects"
parser := "apps/code-parser/Cargo.toml"

[private]
default:
    @just --list --unsorted

# Install the dependencies of every app
setup: viz-install
    cargo fetch --manifest-path {{ parser }}

# Build every app
build: viz-build
    cargo build --release --all-features --manifest-path {{ parser }}

# Lint and test every app
check: viz-check
    cargo fmt --manifest-path {{ parser }} --check
    cargo clippy --all-features --manifest-path {{ parser }} --all-targets -- -D warnings
    cargo test --all-features --manifest-path {{ parser }}

# Format the Rust sources
fmt:
    cargo fmt --manifest-path {{ parser }}

# Parse a code base into `data/projects/<name>` (flags: --name, --lang, --exclude, --scip...)
parse root='.' *flags:
    cargo run --quiet --release --manifest-path {{ parser }} -- {{ root }} --out {{ projects }} {{ flags }}

# Run the REST server alone (parse jobs, catalogue) on http://127.0.0.1:4201
api *flags:
    cargo run --quiet --release --manifest-path {{ parser }} --features server --bin code-parser-server -- {{ flags }}

# Serve the 3D viewer on http://localhost:4200, with the REST server it needs
[working-directory: 'apps/viz']
viz:
    {{ pm }} run start

# Serve the 3D viewer alone: the server is joined later from Settings › Server connection
[working-directory: 'apps/viz']
viz-front:
    {{ pm }} run start -- --front

# Build the images and (re)start the deployment in Docker: see deploy/README.md
[working-directory: 'deploy']
deploy *flags:
    docker compose up -d --build {{ flags }}

[private]
[working-directory: 'apps/viz']
viz-install:
    {{ pm }} install

[private]
[working-directory: 'apps/viz']
viz-build: viz-install
    {{ pm }} run build

[private]
[working-directory: 'apps/viz']
viz-check:
    {{ pm }} x ng test --no-watch
