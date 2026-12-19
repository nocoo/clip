# clip

Bun workspace generating readable Commander TypeScript CLIs from `clip.yaml` with private local credential storage, plus an Astro docs site (`packages/web`).
Docs: [README](README.md) · [Architecture](docs/architecture/README.md) · [Features](docs/features/README.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Hooks: zero-dep `.githooks/` (`git config core.hooksPath .githooks`; no `prepare` script, never use Husky).
- Toolchain: Bun 1.5 native `bun fmt --no-script`, `bun lint --no-script --max-warnings=0`, `bun check --no-script` (configured in `bunfig.toml`); `bun run check` runs all three.
- Builds: `packages/cli` runs from source; run `bun run --cwd packages/web build` separately whenever docs site code changes.
- Tests: `test:unit` runs `bun test packages/cli/tests/unit --coverage`; `test:integration` is a stub; real CLI/HTTP tests run via `bun run test:e2e` (`--concurrency=1`); `demo-app` dev uses port `3100`.
- Full gate: `bun run quality:full` runs `check`, `test:unit`, `test:e2e`, `gitleaks`, and `osv-scanner` with no prod secrets required.

## Invariants

- Scope: own `clip.yaml`-to-CLI generation and auth storage only; never reintroduce OpenAPI input, output-formatting abstractions, or pagination frameworks.
- Auth names: canonical auth types are `header`, `browser-login`, and `cf-access`; never revive `oauth`.
- Credentials: `~/.clip/<alias>/credentials.json` uses mode `0600` (untracked); tests use temp `CLIP_HOME` + random loopback ports, never touching `~/.clip`.
- Codegen compatibility: `templates.ts` output stays readable and hand-editable; inspect consumers (e.g. Bogo) before removing `clip.yaml` fields.
- Release: no CD; version bumps align root `package.json`, `packages/cli/package.json`, and `packages/cli/src/index.ts` `.version()` after `quality:full`.

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml); `quality / Z1: Gate` required on `main`; no CD).

- `L2 Runtime`: `N/A` (not a Worker); `L4 E2E`: `N/A` (no Playwright browser runner); `P1 Package`: `N/A` (private workspace packages).
- `S2 Lint` gaps: `bun lint` has no `css/*`, `html/*`, `.astro` template, `performance/noDelete`, or `security.noSecrets` rules (`gitleaks` covers secrets; `bun fmt` ignores `**/*.css` and `**/*.astro`).
- `L1 Unit`: `base-ci` `bun-test` checks aggregate `LF/LH >= 90%`, `FNF/FNH >= 90%` on `packages/cli/src/**/*.ts` (fixture apps, `packages/web/**`, types, thin entrypoints excluded). `bun test --coverage` emits no `BRF/BRH` branch records and ignores `/* v8 ignore */` comments (79 uncovered lines in `auth.ts`, `templates.ts`, and `test-generator.ts` are marked `/* v8 ignore */`), leaving aggregate lines at `89.92% (767/853)` vs `90%`.
- `L3 Integration` runs `bun run test:e2e`; local `pre-push` (`.githooks/`) runs on working tree (push-ref scoping `planned`).
