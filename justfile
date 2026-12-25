# Every task of the project: run `just` to list them.

set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]
# local settings, see .env.example
set dotenv-load

pm := "bun"
projects := "data/projects"
parser := "apps/code-parser/Cargo.toml"
# Compose file of the database `db` starts (CODE_ANALYZER_DB_COMPOSE, or `just db_compose=... db`)
db_compose := env("CODE_ANALYZER_DB_COMPOSE", "")
db_file := if db_compose == "" { "set-CODE_ANALYZER_DB_COMPOSE-see-.env.example" } else { db_compose }

[private]
default:
    @just --list --unsorted

# Install the prerequisites, then the dependencies of every app
[group('setup')]
setup: prerequisites viz-install
    cargo fetch --manifest-path {{ parser }}

# Install what is missing to build and run the apps: C/C++ toolchain, CMake, Rust, bun
[group('setup')]
[linux]
prerequisites:
    #!/usr/bin/env bash
    set -euo pipefail
    have() { command -v "$1" >/dev/null 2>&1; }
    if ! { have cc && have c++ && have make && have cmake && have git && have curl && have unzip; }; then
        sudo=""; [ "$(id -u)" -eq 0 ] || sudo="sudo"
        if have apt-get; then
            $sudo apt-get update
            $sudo apt-get install -y build-essential cmake git curl unzip
        elif have dnf; then
            $sudo dnf install -y gcc gcc-c++ make cmake git curl unzip
        elif have pacman; then
            $sudo pacman -S --needed --noconfirm base-devel cmake git curl unzip
        elif have zypper; then
            $sudo zypper install -y gcc gcc-c++ make cmake git curl unzip
        else
            echo "Unknown package manager: install a C/C++ compiler, make, cmake, git, curl and unzip" >&2
            exit 1
        fi
    fi
    export PATH="$HOME/.cargo/bin:$HOME/.bun/bin:$PATH"
    new=""
    if ! have rustup; then
        curl -fsSL https://sh.rustup.rs | sh -s -- -y
        new=1
    fi
    # the version of rust-toolchain.toml
    rustup toolchain install
    if [ "{{ pm }}" = bun ] && ! have bun; then
        curl -fsSL https://bun.sh/install | bash
        new=1
    fi
    if [ -n "$new" ]; then
        echo "New tools installed: open a new terminal, then run 'just setup' again" >&2
        exit 1
    fi

# Install what is missing to build and run the apps: MSVC build tools, CMake, git, Rust, bun
[group('setup')]
[windows]
prerequisites:
    if (-not (& "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null)) { winget install -e --id Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended" }
    if (-not (Get-Command cmake -ErrorAction SilentlyContinue)) { winget install -e --id Kitware.CMake }
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { winget install -e --id Git.Git }
    if (-not (Get-Command rustup -ErrorAction SilentlyContinue)) { winget install -e --id Rustlang.Rustup } else { rustup toolchain install }
    if ("{{ pm }}" -eq "bun" -and -not (Get-Command bun -ErrorAction SilentlyContinue)) { winget install -e --id Oven-sh.Bun }
    if (-not ((Get-Command cargo -ErrorAction SilentlyContinue) -and (Get-Command cmake -ErrorAction SilentlyContinue) -and (Get-Command {{ pm }} -ErrorAction SilentlyContinue))) { Write-Host "Open a new terminal so that the new tools are on the PATH, then run 'just setup' again"; exit 1 }

# Build every app
[group('build')]
build: viz-build
    cargo build --release --all-features --manifest-path {{ parser }}

# Lint and test every app
[group('quality')]
check: lint-parser test-parser lint-viz test-viz

# What the continuous integration runs: the checks, then the production builds
[group('quality')]
ci: check build

# Type-check the viewer and its specs
[group('quality')]
[working-directory: 'apps/viz']
lint-viz:
    {{ pm }} x tsc --noEmit -p tsconfig.app.json
    {{ pm }} x tsc --noEmit -p tsconfig.spec.json
    {{ pm }} x tsc --noEmit -p tsconfig.worker.json

# Format check and clippy of the parser
[group('quality')]
lint-parser:
    cargo fmt --manifest-path {{ parser }} --check
    cargo clippy --quiet --all-features --manifest-path {{ parser }} --all-targets -- -D warnings

# Tests of the parser, optionally those matching a name
[group('quality')]
test-parser *filter:
    cargo test --quiet --all-features --manifest-path {{ parser }} {{ filter }}

# Tests of the viewer (flags of `ng test`, e.g. --include src/app/x.spec.ts)
[group('quality')]
[working-directory: 'apps/viz']
test-viz *flags:
    {{ pm }} x ng test --no-watch --progress=false --reporters=dot {{ flags }}

# Remove the build outputs (not `data/`)
[group('build')]
clean: clean-viz
    cargo clean --manifest-path {{ parser }}

# Format the Rust sources
[group('quality')]
fmt:
    cargo fmt --manifest-path {{ parser }}

# Parse a code base into `data/projects/<name>` (flags: --name, --lang, --exclude, --scip...)
[group('run')]
parse root='.' *flags:
    cargo run --quiet --release --manifest-path {{ parser }} -- {{ root }} --out {{ projects }} {{ flags }}

# Run the REST server alone (parse jobs, catalogue) on http://127.0.0.1:4201
[group('run')]
api *flags:
    cargo run --quiet --release --manifest-path {{ parser }} --features server --bin code-parser-server -- {{ flags }}

# Serve the 3D viewer on http://localhost:4200 (or CODE_ANALYZER_VIZ_PORT), with the REST server it needs
[group('run')]
[working-directory: 'apps/viz']
viz:
    {{ pm }} run start

# Serve the 3D viewer alone: the server is joined later from Settings › Server connection
[group('run')]
[working-directory: 'apps/viz']
viz-front:
    {{ pm }} run start -- --front

# Start the database to import, then the viewer and its server
[group('run')]
dev: db viz

# Start the database to import
[group('run')]
db:
    docker compose -f "{{ db_file }}" up -d --wait

# Stop the database, keeping its data
[group('run')]
db-stop:
    docker compose -f "{{ db_file }}" stop

# Ask for a password and print its hash, to give an account in deploy/.env (needs Docker)
[group('run')]
password:
    docker run --rm -it httpd:alpine htpasswd -nBC 10 user

# Build the images and (re)start the deployment in Docker: see deploy/README.md
[group('build')]
[working-directory: 'deploy']
deploy *flags:
    docker compose up -d --build {{ flags }}

# Stop and remove the deployment; the data volume is kept (`just undeploy --volumes` deletes it, accounts included)
[group('run')]
[working-directory: 'deploy']
undeploy *flags:
    docker compose down {{ flags }}

[private]
[working-directory: 'apps/viz']
viz-install:
    {{ pm }} install

[private]
[linux]
[working-directory: 'apps/viz']
clean-viz:
    rm -rf dist .angular

[private]
[windows]
[working-directory: 'apps/viz']
clean-viz:
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue dist, .angular; exit 0

[private]
[working-directory: 'apps/viz']
viz-build: viz-install
    {{ pm }} run build
