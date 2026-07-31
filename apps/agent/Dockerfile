# syntax=docker/dockerfile:1.7
# Netlens MITM agent. Build context is ./apps/agent — the crate is self-contained.
#
# Base image notes:
#   * rust:1-bookworm, NOT a pinned 1.83. Cargo.toml declares rust-version 1.75,
#     but that is only this crate's own floor; the locked dependencies (clap 4.6,
#     tokio 1.53, hyper 1.10, time 0.3.53) enforce much higher MSRVs of their own.
#     Latest-stable-1.x guarantees headroom.
#   * debian:bookworm-slim runtime matches the builder's Debian release, so there
#     is no glibc version skew at run time.
#   * No build-time system deps are needed: the whole dependency tree is pure
#     Rust (rustls/ring for TLS, flate2/brotli for compression). Nothing pulls in
#     openssl-sys, libz-sys, or cmake.
#
# The release profile uses thin-LTO with codegen-units=1, so the final link is
# slow. BuildKit cache mounts keep the cargo registry and target/ warm across
# rebuilds. They are NOT part of the resulting layer, which is why the binary has
# to be copied out inside the very same RUN.

FROM rust:1-bookworm AS builder
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src ./src
# No --locked: renaming the crate (vik-agent -> netlens-agent) changes this
# package's sort position in Cargo.lock, which --locked would reject even though
# every dependency version is unchanged. Cargo still honours the pinned versions.
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,target=/build/target,sharing=locked \
    cargo build --release \
 && install -Dm755 target/release/netlens-agent /out/netlens-agent

FROM debian:bookworm-slim AS runtime
# Upstream TLS uses the compiled-in webpki-roots, so ca-certificates is strictly
# belt-and-braces — but it is 200 KB and removes a whole class of surprise.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY --from=builder /out/netlens-agent /usr/local/bin/netlens-agent
COPY docker-entrypoint.sh /usr/local/bin/netlens-entrypoint
# Required: the repo is checked out on Windows with core.filemode=false, so the
# executable bit never survives into the build context.
RUN chmod +x /usr/local/bin/netlens-entrypoint

ENV AGENT_DATA_DIR=/data \
    AGENT_PROXY_HOST=0.0.0.0 \
    AGENT_PROXY_PORT=9090 \
    RUST_LOG=info

EXPOSE 9090
ENTRYPOINT ["/usr/local/bin/netlens-entrypoint"]
