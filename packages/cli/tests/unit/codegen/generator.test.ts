import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

import { generateCli } from "../../../src/codegen/generator";
import type { ClipSchema } from "../../../src/schema/types";

async function listAllFiles(dir: string, base = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listAllFiles(full, base)));
    } else {
      out.push(relative(base, full).split(sep).join("/"));
    }
  }
  return out;
}

async function listCommandsDir(outputDir: string): Promise<string[]> {
  const dir = join(outputDir, "src", "commands");
  const entries = await readdir(dir).catch(() => []);
  return entries
    .filter((n) => n.endsWith(".ts"))
    .map((n) => `src/commands/${n}`);
}

let tempDir: string;

const SAMPLE_SCHEMA: ClipSchema = {
  name: "Todo API",
  alias: "todo",
  version: "1.0.0",
  baseUrl: "http://localhost:3000",
  auth: {
    type: "header",
    headerName: "X-API-Key",
  },
  endpoints: [
    {
      name: "list",
      method: "GET",
      path: "/todos",
      description: "List all todos",
      response: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: "string",
            title: "string",
            completed: "boolean",
          },
        },
      },
    },
    {
      name: "create",
      method: "POST",
      path: "/todos",
      description: "Create a new todo",
      params: {
        body: {
          title: { type: "string", required: true },
        },
      },
      response: {
        type: "object",
        properties: {
          id: "string",
          title: "string",
          completed: "boolean",
        },
      },
    },
    {
      name: "get",
      method: "GET",
      path: "/todos/:id",
      description: "Get a todo by ID",
      params: {
        path: {
          id: { type: "string", required: true },
        },
      },
      response: {
        type: "object",
        properties: {
          id: "string",
          title: "string",
          completed: "boolean",
        },
      },
    },
    {
      name: "update",
      method: "PATCH",
      path: "/todos/:id",
      description: "Update a todo",
      params: {
        path: {
          id: { type: "string", required: true },
        },
        body: {
          title: { type: "string" },
          completed: { type: "boolean" },
        },
      },
      response: {
        type: "object",
        properties: {
          id: "string",
          title: "string",
          completed: "boolean",
        },
      },
    },
    {
      name: "delete",
      method: "DELETE",
      path: "/todos/:id",
      description: "Delete a todo",
      params: {
        path: {
          id: { type: "string", required: true },
        },
      },
    },
  ],
};

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "clip-codegen-test-"));
});

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("generateCli", () => {
  it("generates correct directory structure", async () => {
    const outputDir = join(tempDir, "structure-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const files = await listAllFiles(outputDir);

    expect(files).toContain("src/index.ts");
    expect(files).toContain("src/client.ts");
    expect(files).toContain("src/config.ts");
    expect(files).toContain("package.json");
    expect(files).toContain("tsconfig.json");
    expect(files).toContain("clip-metadata.json");
  });

  it("generates one command file per endpoint", async () => {
    const outputDir = join(tempDir, "commands-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const commandFiles = await listCommandsDir(outputDir);

    expect(commandFiles).toContain("src/commands/list.ts");
    expect(commandFiles).toContain("src/commands/create.ts");
    expect(commandFiles).toContain("src/commands/get.ts");
    expect(commandFiles).toContain("src/commands/update.ts");
    expect(commandFiles).toContain("src/commands/delete.ts");
    expect(commandFiles).toHaveLength(5);
  });

  it("generated index.ts imports all commands", async () => {
    const outputDir = join(tempDir, "index-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const indexContent = await readFile(
      join(outputDir, "src/index.ts"),
      "utf-8",
    );

    expect(indexContent).toContain("#!/usr/bin/env bun");
    expect(indexContent).toContain('from "./commands/list"');
    expect(indexContent).toContain('from "./commands/create"');
    expect(indexContent).toContain('from "./commands/get"');
    expect(indexContent).toContain('from "./commands/update"');
    expect(indexContent).toContain('from "./commands/delete"');
    expect(indexContent).toContain("program.parse()");
  });

  it("generated client.ts uses correct baseUrl", async () => {
    const outputDir = join(tempDir, "client-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const clientContent = await readFile(
      join(outputDir, "src/client.ts"),
      "utf-8",
    );

    expect(clientContent).toContain(
      'process.env.CLIP_BASE_URL || "http://localhost:3000"',
    );
    expect(clientContent).toContain("loadConfig");
    expect(clientContent).toContain("...config.headers");
  });

  it("generated config.ts reads correct alias path", async () => {
    const outputDir = join(tempDir, "config-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const configContent = await readFile(
      join(outputDir, "src/config.ts"),
      "utf-8",
    );

    expect(configContent).toContain('"todo"');
    expect(configContent).toContain("CLIP_HOME");
    expect(configContent).toContain("credentials.json");
  });

  it("path params are correctly substituted in command templates", async () => {
    const outputDir = join(tempDir, "path-params-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const getContent = await readFile(
      join(outputDir, "src/commands/get.ts"),
      "utf-8",
    );

    // Path params should be replaced in the path string
    expect(getContent).toContain('.replace(":id"');
    expect(getContent).toContain("args.id");
  });

  it("required params generate requiredOption in Commander", async () => {
    const outputDir = join(tempDir, "required-opts-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const indexContent = await readFile(
      join(outputDir, "src/index.ts"),
      "utf-8",
    );

    // The create endpoint has title as required body param
    expect(indexContent).toContain("requiredOption");
    expect(indexContent).toContain("--title");
  });

  it("optional params generate option in Commander", async () => {
    const outputDir = join(tempDir, "optional-opts-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const indexContent = await readFile(
      join(outputDir, "src/index.ts"),
      "utf-8",
    );

    // The update endpoint has title and completed as optional body params
    expect(indexContent).toContain('.option("--title');
    expect(indexContent).toContain('.option("--completed');
  });

  it("body params are sent as JSON in POST commands", async () => {
    const outputDir = join(tempDir, "body-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const createContent = await readFile(
      join(outputDir, "src/commands/create.ts"),
      "utf-8",
    );

    expect(createContent).toContain("body:");
    expect(createContent).toContain("title");
    expect(createContent).toContain('"POST"');
  });

  it("query params are appended to URL in GET commands", async () => {
    // Create a schema with query params
    const querySchema: ClipSchema = {
      ...SAMPLE_SCHEMA,
      endpoints: [
        {
          name: "search",
          method: "GET",
          path: "/todos",
          description: "Search todos",
          params: {
            query: {
              q: { type: "string" },
              limit: { type: "number" },
            },
          },
        },
      ],
    };

    const outputDir = join(tempDir, "query-test");
    await generateCli(querySchema, outputDir);

    const searchContent = await readFile(
      join(outputDir, "src/commands/search.ts"),
      "utf-8",
    );

    expect(searchContent).toContain("query:");
  });

  it("required query params generate requiredOption in Commander", async () => {
    const querySchema: ClipSchema = {
      ...SAMPLE_SCHEMA,
      endpoints: [
        {
          name: "search",
          method: "GET",
          path: "/todos",
          description: "Search todos",
          params: {
            query: {
              q: { type: "string", required: true, description: "Search term" },
            },
          },
        },
      ],
    };

    const outputDir = join(tempDir, "required-query-test");
    await generateCli(querySchema, outputDir);

    const indexContent = await readFile(
      join(outputDir, "src/index.ts"),
      "utf-8",
    );

    expect(indexContent).toContain('.requiredOption("--q <q>", "Search term")');
  });

  it("generates valid package.json with commander dependency", async () => {
    const outputDir = join(tempDir, "pkg-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const pkgContent = await readFile(join(outputDir, "package.json"), "utf-8");
    const pkg = JSON.parse(pkgContent);

    expect(pkg.name).toBe("todo");
    expect(pkg.bin).toBeDefined();
    expect(pkg.dependencies.commander).toBeDefined();
  });

  it("generates valid tsconfig.json", async () => {
    const outputDir = join(tempDir, "tsconfig-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const tsContent = await readFile(join(outputDir, "tsconfig.json"), "utf-8");
    const ts = JSON.parse(tsContent);

    expect(ts.compilerOptions).toBeDefined();
    expect(ts.compilerOptions.strict).toBe(true);
  });

  it("generates clip-metadata.json with correct content", async () => {
    const outputDir = join(tempDir, "metadata-test");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const metaContent = await readFile(
      join(outputDir, "clip-metadata.json"),
      "utf-8",
    );
    const meta = JSON.parse(metaContent);

    expect(meta.alias).toBe("todo");
    expect(meta.baseUrl).toBe("http://localhost:3000");
    expect(meta.auth.type).toBe("header");
    expect(meta.auth.headerName).toBe("X-API-Key");
    expect(meta.generatedAt).toBeDefined();
  });

  it("coerces number types in commands", async () => {
    const numSchema: ClipSchema = {
      ...SAMPLE_SCHEMA,
      endpoints: [
        {
          name: "get-page",
          method: "GET",
          path: "/items",
          description: "Get items",
          params: {
            query: {
              page: { type: "number" },
              active: { type: "boolean" },
            },
          },
        },
      ],
    };

    const outputDir = join(tempDir, "coerce-test");
    await generateCli(numSchema, outputDir);

    const cmdContent = await readFile(
      join(outputDir, "src/commands/get-page.ts"),
      "utf-8",
    );

    // Number params should be coerced from string
    expect(cmdContent).toContain("Number(");
    // Boolean params should have a coercion
    expect(cmdContent).toMatch(/true|=== "true"/);
  });
});

describe("generateCli — browser-login schemas", () => {
  const OAUTH_SCHEMA: ClipSchema = {
    name: "browser-login API",
    alias: "oapi",
    version: "1.0.0",
    baseUrl: "https://api.example.com",
    auth: {
      type: "browser-login",
      loginUrl: "https://app.example.com/auth/cli",
      tokenParam: "token",
      loginPath: "/auth/cli",
      headerName: "Authorization",
      headerPrefix: "Bearer",
    },
    endpoints: [
      {
        name: "list",
        method: "GET",
        path: "/items",
        description: "List items",
      },
    ],
  };

  it("emits a _login.ts command file", async () => {
    const outputDir = join(tempDir, "browser-login-login-cmd");
    await generateCli(OAUTH_SCHEMA, outputDir);

    const loginContent = await readFile(
      join(outputDir, "src/commands/_login.ts"),
      "utf-8",
    );

    expect(loginContent).toContain('from "@nocoo/base-cli"');
    expect(loginContent).toContain("performLogin");
    expect(loginContent).toContain("openBrowser");
    expect(loginContent).toContain('"oapi"');
    // loginUrl was provided, so apiUrl/loginPath should be derived from it
    expect(loginContent).toContain('"https://app.example.com"');
    expect(loginContent).toContain('"/auth/cli"');
    expect(loginContent).toContain('"token"');
    // Persists browser-login credentials with type tag and 0600 permissions
    expect(loginContent).toContain('type: "browser-login"');
    expect(loginContent).toContain("0o600");
    expect(loginContent).toContain("0o700");
  });

  it("login command honours CLIP_BASE_URL to redirect to a self-hosted deployment", async () => {
    const outputDir = join(tempDir, "browser-login-env-override");
    await generateCli(OAUTH_SCHEMA, outputDir);

    const loginContent = await readFile(
      join(outputDir, "src/commands/_login.ts"),
      "utf-8",
    );

    // Source URL from clip.yaml stays in as the default …
    expect(loginContent).toContain('"https://app.example.com"');
    // … but is wrapped in a CLIP_BASE_URL override so self-hosters can
    // redirect without rebuilding the CLI (same env var the client uses).
    expect(loginContent).toContain(
      'process.env.CLIP_BASE_URL ?? "https://app.example.com"',
    );
  });

  it("registers a 'login' subcommand in index.ts", async () => {
    const outputDir = join(tempDir, "browser-login-index");
    await generateCli(OAUTH_SCHEMA, outputDir);

    const indexContent = await readFile(
      join(outputDir, "src/index.ts"),
      "utf-8",
    );

    expect(indexContent).toContain('from "./commands/_login"');
    expect(indexContent).toContain('.command("login")');
    expect(indexContent).toContain("loginCommand()");
  });

  it("renders a unified loadConfig that resolves browser-login credentials", async () => {
    const outputDir = join(tempDir, "browser-login-config");
    await generateCli(OAUTH_SCHEMA, outputDir);

    const configContent = await readFile(
      join(outputDir, "src/config.ts"),
      "utf-8",
    );

    // Returns the uniform { headers } shape
    expect(configContent).toContain("headers: Record<string, string>");
    // Branch on the credential type tag
    expect(configContent).toContain('parsed.type === "browser-login"');
    // Uses the configured headerName + prefix when constructing the value
    expect(configContent).toContain('"Authorization"');
    expect(configContent).toContain('"Bearer"');
    // Login hint points users at the login subcommand for browser-login aliases
    expect(configContent).toContain("oapi login");
  });

  it("adds @nocoo/base-cli to generated package.json for browser-login schemas", async () => {
    const outputDir = join(tempDir, "browser-login-pkg");
    await generateCli(OAUTH_SCHEMA, outputDir);

    const pkg = JSON.parse(
      await readFile(join(outputDir, "package.json"), "utf-8"),
    );

    expect(pkg.dependencies["@nocoo/base-cli"]).toBeDefined();
    expect(pkg.dependencies.commander).toBeDefined();
  });

  it("does NOT add @nocoo/base-cli for header-auth schemas", async () => {
    const outputDir = join(tempDir, "header-pkg");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const pkg = JSON.parse(
      await readFile(join(outputDir, "package.json"), "utf-8"),
    );

    expect(pkg.dependencies["@nocoo/base-cli"]).toBeUndefined();
  });

  it("clip-metadata.json captures the browser-login login parameters", async () => {
    const outputDir = join(tempDir, "browser-login-meta");
    await generateCli(OAUTH_SCHEMA, outputDir);

    const meta = JSON.parse(
      await readFile(join(outputDir, "clip-metadata.json"), "utf-8"),
    );

    expect(meta.auth.type).toBe("browser-login");
    expect(meta.auth.headerName).toBe("Authorization");
    expect(meta.auth.headerPrefix).toBe("Bearer");
    expect(meta.auth.loginPath).toBe("/auth/cli");
    expect(meta.auth.tokenParam).toBe("token");
    expect(meta.auth.loginUrl).toBe("https://app.example.com/auth/cli");
  });

  it("falls back to baseUrl + loginPath when loginUrl is omitted", async () => {
    const noLoginUrlSchema: ClipSchema = {
      ...OAUTH_SCHEMA,
      auth: {
        type: "browser-login",
        tokenParam: "api_key",
        loginPath: "/api/auth/cli",
        headerName: "Authorization",
        headerPrefix: "Bearer",
      },
    };

    const outputDir = join(tempDir, "browser-login-no-login-url");
    await generateCli(noLoginUrlSchema, outputDir);

    const loginContent = await readFile(
      join(outputDir, "src/commands/_login.ts"),
      "utf-8",
    );

    expect(loginContent).toContain('"https://api.example.com"');
    expect(loginContent).toContain('"/api/auth/cli"');
  });

  it("does not generate _login.ts for header-auth schemas", async () => {
    const outputDir = join(tempDir, "header-no-login");
    await generateCli(SAMPLE_SCHEMA, outputDir);

    const files = await listCommandsDir(outputDir);
    expect(files).not.toContain("src/commands/_login.ts");
  });
});

describe("generateCli — cf-access schemas", () => {
  const CF_SCHEMA: ClipSchema = {
    name: "Bogo",
    alias: "bogo",
    version: "0.2.0",
    baseUrl: "https://bogo.example.com",
    auth: {
      type: "cf-access",
      clientIdHeader: "CF-Access-Client-Id",
      clientSecretHeader: "CF-Access-Client-Secret",
    },
    endpoints: [
      {
        name: "list",
        method: "GET",
        path: "/items",
        description: "List items",
      },
    ],
  };

  it("writes cf-access auth metadata to clip-metadata.json", async () => {
    const outputDir = join(tempDir, "cfa-meta");
    await generateCli(CF_SCHEMA, outputDir);

    const metaContent = await readFile(
      join(outputDir, "clip-metadata.json"),
      "utf-8",
    );
    const meta = JSON.parse(metaContent);

    expect(meta.auth.type).toBe("cf-access");
    expect(meta.auth.clientIdHeader).toBe("CF-Access-Client-Id");
    expect(meta.auth.clientSecretHeader).toBe("CF-Access-Client-Secret");
  });

  it("renders config.ts that emits both CF-Access headers", async () => {
    const outputDir = join(tempDir, "cfa-config");
    await generateCli(CF_SCHEMA, outputDir);

    const configContent = await readFile(
      join(outputDir, "src/config.ts"),
      "utf-8",
    );

    expect(configContent).toContain('parsed.type === "cf-access"');
    expect(configContent).toContain("clientIdHeader");
    expect(configContent).toContain("clientSecretHeader");
    expect(configContent).toContain("clientId");
    expect(configContent).toContain("clientSecret");
    // Login hint mentions the cf-access flags
    expect(configContent).toContain("--client-id");
  });

  it("does not generate _login.ts for cf-access schemas", async () => {
    const outputDir = join(tempDir, "cfa-no-login");
    await generateCli(CF_SCHEMA, outputDir);

    const files = await listCommandsDir(outputDir);
    expect(files).not.toContain("src/commands/_login.ts");
  });
});
