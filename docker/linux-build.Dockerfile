# Linux release build: AppImage and deb (ADR 0010). Windows and macOS installers come from CI later.
# pnpm desktop:build:linux   → writes the bundles to dist/linux/
FROM node:26.14.0-bookworm AS build

# Tauri 2 build dependencies (WebKitGTK 4.1) plus D-Bus for the keyring crate's Secret Service backend.
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl wget file pkg-config \
      libssl-dev libdbus-1-dev libwebkit2gtk-4.1-dev libxdo-dev \
      libayatana-appindicator3-dev librsvg2-dev \
  && rm -rf /var/lib/apt/lists/*

ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
  | sh -s -- -y --profile minimal --default-toolchain 1.100.1
RUN npm install -g pnpm@12.26.0

WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/core/package.json packages/core/
COPY packages/adapters/package.json packages/adapters/
COPY apps/cli/package.json apps/cli/
COPY apps/desktop/package.json apps/desktop/
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY . .

# linuxdeploy is itself an AppImage: no FUSE in Docker, so extract-and-run.
# NO_STRIP: linuxdeploy's bundled strip fails on binaries from newer toolchains.
ENV APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=true
RUN pnpm --filter @backlog-exorcist/desktop exec nuxt prepare \
  && pnpm --filter @backlog-exorcist/desktop tauri build --bundles appimage,deb

FROM scratch AS export
COPY --from=build /repo/apps/desktop/src-tauri/target/release/bundle/appimage/*.AppImage /
COPY --from=build /repo/apps/desktop/src-tauri/target/release/bundle/deb/*.deb /
