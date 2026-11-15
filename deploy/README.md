# Deployment

Two images, started together by `compose.yaml`:

| Image | Built from | Contents |
|---|---|---|
| `code-analyzer-server` | `apps/code-parser/Dockerfile` | the REST server (static musl binary) on Alpine, with `git` to clone repositories by url |
| `code-analyzer-viz` | `apps/viz/Dockerfile` | the viewer (static files) served by unprivileged nginx, which passes `/api` and its WebSocket to the server |

Only the viewer is published; the server is reached through it.

## Start

```sh
cp .env.example .env   # then adapt it
docker compose up -d --build   # or `just deploy` from the root of the repository
```

The viewer is then on `http://127.0.0.1:8080`.

## Settings

| Variable | Default | |
|---|---|---|
| `CODE_ANALYZER_WORKSPACE` | `./workspace` | folder holding the code bases to parse, mounted as `/workspace`: the file explorer opens there |
| `CODE_ANALYZER_BIND` | `127.0.0.1` | address the viewer listens on; `0.0.0.0` for every interface |
| `CODE_ANALYZER_PORT` | `8080` | port of the viewer |
| `CODE_ANALYZER_HOSTS` | | host names the viewer is reached under besides `localhost`, comma separated (`code.example.com`); the server refuses any other name |

The server runs as uid `10001`: it must be able to read the workspace, and to write it for the files edited from the
viewer. The catalogue, the graphs, the layouts, filters and styles and the added language plugins are kept in the
`data` volume.

## Security

The server has no authentication: whoever reaches the viewer can browse and edit the files the server sees (the
workspace) and make it clone repositories. It therefore listens on this machine only by default. To open it wider,
put an authenticating proxy (with TLS) in front, and give its host name in `CODE_ANALYZER_HOSTS`.
