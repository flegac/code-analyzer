# Deployment

Two containers, started together by `compose.yaml`:

| Container | From | Contents |
|---|---|---|
| `server` | `apps/code-parser/Dockerfile` | the REST server (static musl binary) on Alpine, with `git` to clone repositories by url |
| `viz` | `apps/viz/Dockerfile` | the viewer (static files) served by unprivileged nginx, which passes `/api` to the server |

Only the viewer is published.

## Start

Run `just deploy` from the root of the repository, then open `http://localhost:8080`. **The first visit asks for the
password of the administrator account**: nothing has to be set beforehand.

`just undeploy` stops and removes the containers; the data (accounts, projects) is kept for the next `just deploy`.

On an application published beyond this machine (`CODE_ANALYZER_BIND` or `CODE_ANALYZER_PUBLIC_URL` changed), that
first visit also asks for a setup code, written in the log of the server (`docker compose logs server`), so that a
stranger cannot claim it.

## Setting things before the start

Copy `.env.example` to `.env`; it describes every setting. To skip the first-visit screen, give the administrator:

```sh
CODE_ANALYZER_ADMIN_NAME=admin
CODE_ANALYZER_ADMIN_HASH='$2y$10$…'   # from `just password`; or CODE_ANALYZER_ADMIN_PASSWORD
```

`CODE_ANALYZER_USER_NAME` with its `…_PASSWORD` or `…_HASH` adds a second account, without administration rights, and
`CODE_ANALYZER_GUESTS=true` lets people try the application without an account. Each user has a space of their own;
guests share one. What each role may do is in the README of the server (`apps/code-parser/README.md`, "Authentication
and spaces").

The accounts are kept, passwords hashed, in `accounts.json` of the data volume. **A forgotten password** is reset by
giving a new one in `.env` and restarting.

## Accounts in an identity provider

For more accounts, single sign-on or a directory, the server hands the sign-in to an OpenID Connect provider; it then
keeps no password. `compose.dex.yaml` does it with [Dex](https://dexidp.io): in `.env`, set
`COMPOSE_FILE=compose.yaml:compose.dex.yaml` (`;` on Windows), the client secret, the administrator's email and hash.
Its accounts are those of `dex/config.yaml`; its [connectors](https://dexidp.io/docs/connectors/) reach a directory.

## Another identity provider

The server only speaks OpenID Connect, so Keycloak or a hosted provider takes the place of Dex by settings alone:

1. Register a confidential client with the redirect address `<public url>/api/auth/callback`.
2. In a `compose.override.yaml`, set `CODE_ANALYZER_AUTH: oidc`, `CODE_ANALYZER_ADMINS`, `CODE_ANALYZER_OIDC_ISSUER`, `CODE_ANALYZER_OIDC_CLIENT_ID` and
   `CODE_ANALYZER_OIDC_CLIENT_SECRET` of `server`, and empty `CODE_ANALYZER_OIDC_INTERNAL_URL` (the address of the
   provider inside the network, needed only when it differs from the issuer).

A person is known by the issuer and their id there: changing how one signs in gives everyone a new, empty space.

## Data

The `data` volume holds every space (`spaces/<id>/`): back it up. **Folders:** the server only sees `CODE_ANALYZER_WORKSPACE` (default `deploy/workspace`, empty), shown as
`/workspace`; set it in `.env` to the folder holding your code bases. **Databases:** `localhost` in an address means the
host, which must listen beyond `127.0.0.1` (a database published by Docker does). A server running in a container has no keyring: the
login of a database is asked again each time it is read.

## Security

It listens on this machine only by default. To open it wider, put a proxy with **HTTPS** in front and set
`CODE_ANALYZER_PUBLIC_URL` to its address: the session cookie is then only sent over HTTPS.

Users are trusted to some extent: a language plugin or a large repository they add costs the server's time and memory.
Guests can neither add plugins nor change settings, and fetch public repositories only.
