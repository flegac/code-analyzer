# The REST server, built against musl: one static binary
# same version as rust-toolchain.toml at the root of the repository
FROM rust:1.100-alpine AS build
# a C toolchain and cmake for the WebAssembly runtime and the keyring library, both built from source
RUN apk add --no-cache musl-dev gcc g++ make cmake
WORKDIR /src
COPY . .
ENV CARGO_PROFILE_RELEASE_STRIP=true \
    CARGO_PROFILE_RELEASE_LTO=thin
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked --features server --bin code-parser-server \
    && cp target/release/code-parser-server /usr/local/bin/

# git clones the repositories given by url; the data (catalogue, graphs, yaml) lives in /data, the code to parse in /workspace
FROM alpine:3.24
RUN apk add --no-cache git ca-certificates \
    && git config --system --add safe.directory '*' \
    && adduser -D -H -u 10001 analyzer \
    && mkdir -p /data /workspace \
    && chown analyzer /data /workspace
COPY --from=build /usr/local/bin/code-parser-server /usr/local/bin/
USER analyzer
WORKDIR /
VOLUME /data
EXPOSE 4201
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
    CMD wget -q --spider http://127.0.0.1:4201/api/health || exit 1
ENTRYPOINT ["code-parser-server", "--host", "0.0.0.0", "--workspace", "/workspace"]
