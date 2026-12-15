# CI container image for Ubuntu jobs (ui-smoke, e2e-l1, static, rust-lint).
# Base matches @playwright/test in apps/desktop/package.json so Chromium + OS .so deps are preinstalled.
FROM mcr.microsoft.com/playwright:v1.65.2-noble

ARG NODE_MAJOR=24
ARG PNPM_VERSION=11.15.1
ARG CARGO_ABOUT_VERSION=0.6.6
ARG GITLEAKS_VERSION=8.30.1

ENV DEBIAN_FRONTEND=noninteractive

# Install Node.js matching .nvmrc and pnpm
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git jq python3 python3-venv pkg-config libssl-dev \
    && curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && npm install -g "pnpm@${PNPM_VERSION}" \
    && rm -rf /var/lib/apt/lists/*

# Install uv for tests/e2e
COPY --from=ghcr.io/astral-sh/uv:0.7.12 /uv /uvx /usr/local/bin/

# Install gitleaks for static secret scan
RUN arch="$(dpkg --print-architecture)" \
    && case "$arch" in amd64) garch="x64" ;; arm64) garch="arm64" ;; *) exit 1 ;; esac \
    && curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_${garch}.tar.gz" \
       | tar -xz -C /usr/local/bin gitleaks

# Install Rust toolchain + rustfmt + clippy + cargo-deny + cargo-about + cargo-nextest
ENV RUSTUP_HOME=/usr/local/rustup \
    CARGO_HOME=/usr/local/cargo \
    PATH=/usr/local/cargo/bin:$PATH
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
      | sh -s -- -y --default-toolchain stable --profile minimal --component rustfmt,clippy \
    && curl -fsSL https://github.com/taiki-e/cargo-binstall/releases/latest/download/cargo-binstall-x86_64-unknown-linux-musl.tgz \
      | tar -xz -C /usr/local/cargo/bin \
    && cargo binstall -y --no-confirm cargo-deny cargo-nextest "cargo-about@${CARGO_ABOUT_VERSION}" \
    && rm -rf /usr/local/cargo/registry /usr/local/cargo/git
