# clip

Bun workspace generating readable Commander TypeScript CLIs from `clip.yaml` with private local credential storage, plus an Astro docs site (`packages/web`).
Docs: [README](README.md) · [Architecture](docs/architecture/README.md) · [Features](docs/features/README.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Hooks: `bun run prepare` points `core.hooksPath` to `scripts/hooks`; never replace with Husky.
- Builds: `packages/cli` runs from source; run `bun run --cwd packages/web build` separately whenever docs site code changes.
- Tests: `test:integration` is a stub; real CLI/HTTP tests run via `bun run test:e2e` (`--concurrency=1`); `demo-app` dev uses port `3100`.
- Full gate: `bun run quality:full` runs lint, typecheck, `test:unit`, `test:e2e`, `gitleaks`, and `osv-scanner` with no prod secrets required.

## Invariants

- Scope: own `clip.yaml`-to-CLI generation and auth storage only; never reintroduce OpenAPI input, output-formatting abstractions, or pagination frameworks.
- Auth names: canonical auth types are `header`, `browser-login`, and `cf-access`; never revive `oauth`.
- Credentials: `~/.clip/<alias>/credentials.json` uses mode `0600` (untracked); tests use temp `CLIP_HOME` + random loopback ports, never touching `~/.clip`.
- Codegen compatibility: `templates.ts` output stays readable and hand-editable; inspect consumers (e.g. Bogo) before removing `clip.yaml` fields.
- Release: no CD; version bumps align root `package.json`, `packages/cli/package.json`, and `packages/cli/src/index.ts` `.version()` after `quality:full`.

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml); `quality / Z1: Gate` required on `main`; no CD).

- `L2 Runtime`: `N/A` (not a Worker); `L4 E2E`: `N/A` (no Playwright browser runner); `P1 Package`: `N/A` (private workspace packages).
- `L1 Unit`: >=90% stmts/funcs/lines, >=85% branches on `packages/cli/src/**/*.ts` (fixture apps, `packages/web/**`, types, thin entrypoints excluded).
- `L3 Integration` runs `bun run test:e2e`; local `pre-push` (`scripts/hooks/`) runs on working tree (push-ref scoping `planned`).
