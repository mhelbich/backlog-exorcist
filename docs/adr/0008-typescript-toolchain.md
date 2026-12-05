# 0008. TypeScript 6.0, erasable syntax only, Node runs .ts directly

- Status: Accepted
- Date: 2026-12-05
- Deciders: Matthias

## Context
TypeScript 7, the native compiler, is the current release, but typescript-eslint 8.x only supports versions below 6.1 (checked: peer dependency `>=4.8.4 <6.1.0`). Node 26 can run `.ts` files by stripping the types, but only for syntax that can be removed without changing the code.

## Options considered

| Option | For | Against |
|---|---|---|
| **TypeScript 6.0 + typescript-eslint** | Type-aware lint rules (`strictTypeChecked`), mature | Stays one major version behind until typescript-eslint catches up |
| TypeScript 7 + oxlint or Biome | Faster compiler, current version | Fewer type-aware rules; a second toolchain to learn |
| TypeScript 7 for typecheck, 6.0 only for ESLint | Fast typecheck | Two compilers can disagree; confusing |

## Decision
- Pin `typescript@~6.0` until typescript-eslint supports 7.
- `erasableSyntaxOnly: true`: no enums, namespaces or constructor parameter properties. Use `#private` fields and assign them in the constructor.
- Imports use explicit `.ts` extensions (`allowImportingTsExtensions`).
- Strict settings beyond `strict`: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`.

## Consequences
- The CLI runs with plain `node src/main.ts`, without a bundler or tsx.
- Node won't strip types in files under `node_modules`. The CLI only works because pnpm symlinks the workspace packages and Node follows the symlink to the real path in `packages/`. Turning on `--preserve-symlinks` or publishing the packages to npm would break this and need a build step.
- Revisit this once typescript-eslint supports TS 7.
