import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { rootPath } from "./test-fixture.mjs";

test("Netlify config builds the reviewed static app and applies strict script CSP", async () => {
  const config = await readFile(path.join(rootPath, "netlify.toml"), "utf8");
  assert.match(config, /^\"\$schema\" = \"https:\/\/open-api\.netlify\.com\/netlify\.schema\.json\"/);
  assert.match(config, /command\s*=\s*"npm test"/);
  assert.match(config, /publish\s*=\s*"dist"/);
  assert.match(config, /NODE_VERSION\s*=\s*"24"/);
  assert.match(config, /from\s*=\s*"\/login"[\s\S]*?to\s*=\s*"\/login\.html"/);
  assert.match(config, /from\s*=\s*"\/painel"[\s\S]*?to\s*=\s*"\/painel\.html"/);
  assert.match(config, /script-src 'self'/);
  assert.doesNotMatch(config, /script-src[^;]*'unsafe-inline'/);
  assert.match(config, /connect-src 'self' https:\/\/pormenor-api\.aresta-mobilidade\.workers\.dev/);
  assert.match(config, /X-Content-Type-Options/);
  assert.match(config, /Referrer-Policy/);
});

test("Cloudflare production bindings and public source exclusions are explicit", async () => {
  const workerConfig = await readFile(path.join(rootPath, "wrangler.toml"), "utf8");
  const ignore = await readFile(path.join(rootPath, ".gitignore"), "utf8");
  assert.match(workerConfig, /account_id\s*=\s*"cd77fa501ade6ff87d24a6f5b7744be0"/);
  assert.match(workerConfig, /ALLOWED_ORIGINS\s*=\s*"https:\/\/pormenor\.netlify\.app"/);
  assert.match(workerConfig, /database_name\s*=\s*"pormenor-demo"/);
  assert.match(ignore, /^\.openai\/$/m);
  assert.match(ignore, /^\.netlify\/$/m);
});

test("public pages use responsive viewports and external scripts; panel reloads session identity", async () => {
  for (const filename of ["index.html", "login.html", "painel.html"]) {
    const html = await readFile(path.join(rootPath, "dist", filename), "utf8");
    assert.match(html, /<meta name="viewport"/);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i, filename);
  }
  const panelSource = await readFile(path.join(rootPath, "dist/app.js"), "utf8");
  assert.match(panelSource, /request\("\/api\/sessions\/current"\)/);
  assert.match(panelSource, /\["admin", "operator"\]\.includes\(currentSession\.role\)/);
  assert.doesNotMatch(panelSource, /field\("Pessoa que registra", "actor"/);
});
