import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workerSource = await readFile(path.join(root, "worker/src/index.js"), "utf8");
const workerModule = await import("data:text/javascript;base64," + Buffer.from(workerSource).toString("base64"));
const worker = workerModule.default;
const migrations = ["0001_init.sql", "0002_product_language.sql", "0003_auth_sessions.sql"];

class TestStatement {
  constructor(database, sql) {
    this.database = database;
    this.sql = sql;
    this.values = [];
  }
  bind(...values) { this.values = values; return this; }
  async first() { return this.database.prepare(this.sql).get(...this.values) || null; }
  async all() { return { results: this.database.prepare(this.sql).all(...this.values) }; }
  async run() {
    const result = this.database.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
  }
}

class TestD1 {
  constructor(database) { this.database = database; }
  prepare(sql) { return new TestStatement(this.database, sql); }
  async batch(statements) {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = [];
      for (const statement of statements) result.push(await statement.run());
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

export async function createFixture({ allowedOrigins = "http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:4173,http://localhost:4173" } = {}) {
  const nativeDb = new DatabaseSync(":memory:");
  nativeDb.exec("PRAGMA foreign_keys = ON");
  for (const migration of migrations) nativeDb.exec(await readFile(path.join(root, "worker/migrations", migration), "utf8"));
  const env = { DB: new TestD1(nativeDb), ALLOWED_ORIGINS: allowedOrigins };

  async function request(pathname, options = {}) {
    const method = options.method || "GET";
    const headers = new Headers({ origin: options.origin || "http://127.0.0.1:5173" });
    if (options.token) headers.set("authorization", "Bearer " + options.token);
    if (options.body !== undefined && options.rawBody !== true) {
      headers.set("content-type", options.contentType || "application/json");
    } else if (options.contentType) headers.set("content-type", options.contentType);
    if (options.ip) headers.set("cf-connecting-ip", options.ip);
    if (options.headers) for (const [key, value] of Object.entries(options.headers)) headers.set(key, value);
    const body = options.body === undefined ? undefined : options.rawBody ? options.body : JSON.stringify(options.body);
    const response = await worker.fetch(new Request("https://pormenor-api.test" + pathname, { method, headers, body }), env);
    const text = await response.text();
    let payload;
    try { payload = JSON.parse(text); } catch { payload = text; }
    return { status: response.status, headers: response.headers, payload };
  }

  return { request, handle: (request) => worker.fetch(request, env), env, nativeDb, close: () => nativeDb.close() };
}

export function tokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

export const credentials = {
  admin: { email: "admin@pormenor.test", password: "Admin@Pormenor26" },
  operator: { email: "operacao@pormenor.test", password: "Operacao@Pormenor26" },
  observer: { email: "observador@pormenor.test", password: "Observador@Pormenor26" },
};

export async function login(request, profile, extra = {}) {
  const response = await request("/api/sessions", { method: "POST", body: profile, ...extra });
  return { ...response, token: response.payload && response.payload.access_token };
}

export const rootPath = root;
