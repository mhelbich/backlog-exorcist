# Lint, typecheck and unit tests in a clean Linux container. No GUI, no Steam key.
# docker build -f docker/check.Dockerfile -t backlog-exorcist-check .
FROM node:26.14.0-bookworm-slim
WORKDIR /repo
RUN npm install -g pnpm@12.26.0
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/core/package.json packages/core/
COPY packages/adapters/package.json packages/adapters/
COPY apps/cli/package.json apps/cli/
RUN pnpm install --frozen-lockfile
COPY . .
CMD ["pnpm", "check"]
