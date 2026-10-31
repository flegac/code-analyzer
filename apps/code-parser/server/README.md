# code-parser-server

REST backend of the viewer, a [FastAPI](https://fastapi.tiangolo.com) app shipped with `code-parser`.
It runs the Rust parser on folders of the machine and manages the catalogue of graphs
(`data/projects/<name>/graph.json` + optional `config.json`).

```sh
just api                 # http://127.0.0.1:4201, interactive docs on /docs
just code-parser-server-test   # pytest
```

`just viz` starts it next to the Angular dev server, which proxies `/api` to it.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/projects` | catalogue, newest first (`code-graph/2` and legacy `relation.json` projects) |
| `GET` | `/api/projects/{name}` | one catalogue entry |
| `GET` | `/api/projects/{name}/graph` | the `code-graph/2` document |
| `GET` `PUT` | `/api/projects/{name}/config` | project configuration (`config.json`, `{}` when absent) |
| `DELETE` | `/api/projects/{name}` | remove the project folder |
| `POST` | `/api/parse` | start a parse job: `{root, name?, langs?, exclude?, scip?}` → `202 {id, name}` |
| `GET` | `/api/jobs`, `/api/jobs/{id}` | job status (`running` / `done` / `failed`) and log tail |
| `GET` | `/api/data/catalog.json`, `/api/data/<path>.json` | the data directory under the paths the viewer reads |
| `GET` | `/api/health` | liveness |

One parse runs at a time (`409` otherwise). `root` is absolute or relative to the repository.

## Configuration

| Option / variable | Default |
| --- | --- |
| `--data`, `CODE_ANALYZER_DATA` | `<repository>/data/projects` |
| `--parser`, `CODE_PARSER_BIN` | `cargo run --release` on `apps/code-parser` (always up to date; the first run compiles) |
| `--host`, `--port` | `127.0.0.1`, `4201` |

The server only answers local hosts, serves `.json` files below the data directory only and sends no CORS headers,
so other sites cannot start a parse or read the graphs.
