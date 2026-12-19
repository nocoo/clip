/**
 * Shared support for E2E tests — boot the demo-app on a random port,
 * run the clip CLI, exec the generated CLI, and clean up after each test.
 *
 * These are real-process tests: nothing is mocked. Tests prove that
 *   clip generate → install generated dependencies →
 *   `bun run <generated>/src/index.ts <cmd>`
 *   → HTTP request → demo-app
 * produces the expected behavior end-to-end.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { spawn } from "bun";

export interface DemoAppHandle {
  port: number;
  baseUrl: string;
  loginToken: string;
  /** Kill the demo-app process. */
  stop: () => Promise<void>;
}

/**
 * Boot demo-app on a random port. Resolves once the server answers /health.
 *
 * If readiness fails (bad port bind, server boot regression, /health
 * regression), kills the spawned process and includes captured stderr/stdout
 * in the thrown error — exactly the failure modes this helper exists to
 * surface clearly instead of timing out at the test layer.
 */
export async function startDemoApp(
  opts: { loginToken?: string } = {},
): Promise<DemoAppHandle> {
  const port = await pickFreePort();
  const loginToken = opts.loginToken ?? "e2e-token-default";

  const proc = spawn({
    cmd: ["bun", "run", "packages/demo-app/src/index.ts"],
    env: {
      ...process.env,
      PORT: String(port),
      DEMO_LOGIN_TOKEN: loginToken,
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  const baseUrl = `http://localhost:${port}`;
  try {
    await waitForHealth(baseUrl, 5000);
  } catch (err) {
    // Kill the child, drain its streams, and re-throw with diagnostics.
    proc.kill("SIGKILL");
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text().catch(() => ""),
      new Response(proc.stderr).text().catch(() => ""),
    ]);
    await proc.exited;
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `startDemoApp failed: ${reason}\n--- demo-app stdout ---\n${stdout}\n--- demo-app stderr ---\n${stderr}`,
      { cause: err },
    );
  }

  return {
    port,
    baseUrl,
    loginToken,
    stop: async () => {
      // SIGTERM is ignored by Bun.serve, so go straight to SIGKILL —
      // we don't want stray demo-app processes outliving the test run.
      proc.kill("SIGKILL");
      await proc.exited;
    },
  };
}

/**
 * Pick a free TCP port by binding to :0 and reading what the OS assigned.
 */
async function pickFreePort(): Promise<number> {
  const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
  const { port } = server;
  server.stop(true);
  if (port === undefined) {
    throw new Error("Bun.serve did not assign a port");
  }
  return port;
}

async function waitForHealth(
  baseUrl: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/health`);
      if (r.ok) return;
    } catch {
      // not yet listening
    }
    await sleep(50);
  }
  throw new Error(`demo-app did not become healthy at ${baseUrl}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Make a temporary CLIP_HOME for tests so they don't touch the user's ~/.clip.
 */
export async function makeTempClipHome(): Promise<{
  path: string;
  cleanup: () => Promise<void>;
}> {
  const path = await mkdtemp(join(tmpdir(), "clip-e2e-home-"));
  return {
    path,
    cleanup: async () => rm(path, { recursive: true, force: true }),
  };
}

export interface RunProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Spawn a command, drain stdout/stderr concurrently with proc.exited, and
 * enforce an optional timeout. Returning all three streams at once avoids
 * the classic pipe-buffer deadlock where the child blocks on a full pipe
 * because the parent only reads stderr after .exited resolves.
 */
export async function runProcess(
  cmd: string[],
  opts: {
    cwd?: string;
    env?: Record<string, string>;
    timeoutMs?: number;
  } = {},
): Promise<RunProcessResult> {
  const proc = spawn({
    cmd,
    cwd: opts.cwd,
    env: { ...process.env, ...(opts.env ?? {}) },
    stdout: "pipe",
    stderr: "pipe",
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  if (opts.timeoutMs !== undefined) {
    timer = setTimeout(() => {
      timedOut = true;
      proc.kill("SIGKILL");
    }, opts.timeoutMs);
  }

  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (timedOut) {
      throw new Error(
        `process timed out after ${opts.timeoutMs}ms: ${cmd.join(" ")}\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`,
      );
    }
    return { code, stdout, stderr };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Run `clip generate` on a yaml at `schemaPath`, writing output to a temp dir.
 * Streams both stdout and stderr in error messages so a failed generate is
 * actually diagnosable.
 */
export async function runGenerate(
  schemaPath: string,
  outputDir: string,
): Promise<void> {
  const r = await runProcess(
    [
      "bun",
      "run",
      "packages/cli/src/index.ts",
      "generate",
      schemaPath,
      "--output",
      outputDir,
    ],
    { timeoutMs: 30_000 },
  );
  if (r.code !== 0) {
    throw new Error(
      `clip generate failed (exit ${r.code})\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`,
    );
  }
}

export type RunGeneratedResult = RunProcessResult;

/**
 * Install the dependencies declared by a generated standalone CLI project.
 */
export async function installGenerated(generatedDir: string): Promise<void> {
  const r = await runProcess(["bun", "install", "--ignore-scripts"], {
    cwd: generatedDir,
    timeoutMs: 30_000,
  });
  if (r.code !== 0) {
    throw new Error(
      `generated CLI dependency installation failed (exit ${r.code})\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`,
    );
  }
}

/**
 * Exec the generated CLI's index.ts with args, returning code + captured streams.
 */
export async function runGenerated(
  generatedDir: string,
  args: string[],
  env: Record<string, string>,
): Promise<RunGeneratedResult> {
  return runProcess(
    ["bun", "run", join(generatedDir, "src", "index.ts"), ...args],
    { env, timeoutMs: 30_000 },
  );
}

/**
 * Pre-seed a credentials.json for an alias under the given CLIP_HOME, with
 * the discriminated-union shape the runtime expects.
 */
export async function seedCredentials(
  clipHome: string,
  alias: string,
  creds:
    | { type: "header"; headerName: string; headerValue: string }
    | { type: "browser-login"; token: string; email?: string }
    | {
        type: "cf-access";
        clientId: string;
        clientSecret: string;
        clientIdHeader: string;
        clientSecretHeader: string;
      },
): Promise<void> {
  const { mkdir, writeFile, chmod } = await import("node:fs/promises");
  const dir = join(clipHome, alias);
  await mkdir(dir, { recursive: true });
  await chmod(dir, 0o700);
  const credPath = join(dir, "credentials.json");
  await writeFile(credPath, JSON.stringify(creds, null, 2));
  await chmod(credPath, 0o600);
}

/**
 * Narrow a possibly-unset setup value, throwing a clear message if a test
 * fired before `beforeAll` completed (typical when setup itself errored
 * and the runner still attempted the tests).
 */
export function requireSetup<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`e2e setup did not initialize ${label}`);
  }
  return value;
}

/**
 * Drain a list of cleanup steps in order: every step runs even when an
 * earlier one throws, and any captured errors are surfaced as a single
 * aggregated error at the end. Using this in `afterAll` prevents silent
 * masking of leaked processes or undeleted tmp dirs while still allowing
 * a partial `beforeAll` failure to clean what it can.
 */
export async function runCleanups(
  steps: Array<{ name: string; fn: () => Promise<unknown> }>,
): Promise<void> {
  const errors: Array<{ name: string; err: unknown }> = [];
  for (const step of steps) {
    try {
      await step.fn();
    } catch (err) {
      errors.push({ name: step.name, err });
    }
  }
  if (errors.length === 0) return;
  const summary = errors
    .map(({ name, err }) => {
      const msg = err instanceof Error ? err.message : String(err);
      return `  - ${name}: ${msg}`;
    })
    .join("\n");
  throw new Error(`e2e cleanup failed (${errors.length}):\n${summary}`);
}
