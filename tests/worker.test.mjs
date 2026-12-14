import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createFixture, credentials, login, rootPath, tokenHash } from "./test-fixture.mjs";

test("health and CORS answer correctly, and the API denies unknown origins", async (t) => {
  const fixture = await createFixture();
  t.after(fixture.close);
  const health = await fixture.request("/health");
  assert.equal(health.status, 200);
  assert.equal(health.payload.database, "connected");
  assert.equal(health.headers.get("access-control-allow-origin"), "http://127.0.0.1:5173");
  const preflight = await fixture.request("/api/sessions", { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/i);
  const deniedOrigin = await fixture.request("/health", { origin: "https://outside.example" });
  assert.equal(deniedOrigin.status, 403);
});

test("production CORS accepts only the Netlify origin and rejects ChatGPT Sites and local hosts", async (t) => {
  const fixture = await createFixture({ allowedOrigins: "https://pormenor.netlify.app" });
  t.after(fixture.close);
  const production = await fixture.request("/health", { origin: "https://pormenor.netlify.app" });
  assert.equal(production.status, 200);
  assert.equal(production.headers.get("access-control-allow-origin"), "https://pormenor.netlify.app");
  for (const origin of [
    "https://pormenor-observabilidade.boundlessanchovy32.chatgpt.site",
    "http://127.0.0.1:5173",
    "https://pormenor.netlify.app.attacker.example",
  ]) {
    assert.equal((await fixture.request("/health", { origin })).status, 403, origin);
  }
});

test("login checks every seeded profile server-side and returns only a short-lived bearer session", async (t) => {
  const fixture = await createFixture();
  t.after(fixture.close);
  for (const [role, profile] of Object.entries(credentials)) {
    const result = await login(fixture.request, { ...profile, role: "admin" }, { ip: `192.0.2.${Object.keys(credentials).indexOf(role) + 1}` });
    assert.equal(result.status, 201);
    assert.equal(result.payload.ok, true);
    assert.match(result.token, /^[a-f0-9]{64}$/);
    assert.equal(result.payload.user.role, role);
    assert.equal("password_hash" in result.payload.user, false);
    assert.ok(Date.parse(result.payload.expires_at) > Date.now());
    assert.ok(Math.abs(Date.parse(result.payload.expires_at) - Date.now() - 8 * 60 * 60 * 1000) < 5000);
    const current = await fixture.request("/api/sessions/current", { token: result.token });
    assert.equal(current.status, 200);
    assert.equal(current.payload.user.role, role);
  }
  const wrongPassword = await fixture.request("/api/sessions", { method: "POST", body: { ...credentials.admin, password: "senha-incorreta" }, ip: "192.0.2.40" });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.payload.error, "E-mail ou senha inválidos.");
  const unknownAccount = await fixture.request("/api/sessions", { method: "POST", body: { email: "desconhecido@pormenor.test", password: "qualquer-senha" }, ip: "192.0.2.41" });
  assert.equal(unknownAccount.status, 401);
  assert.equal(unknownAccount.payload.error, wrongPassword.payload.error);
  const malformed = await fixture.request("/api/sessions", { method: "POST", body: { email: "invalido", password: "x" } });
  assert.equal(malformed.status, 400);
});

test("API reads require a valid session and expired or revoked sessions stop working", async (t) => {
  const fixture = await createFixture();
  t.after(fixture.close);
  assert.equal((await fixture.request("/api/bootstrap")).status, 401);
  assert.equal((await fixture.request("/api/bootstrap", { token: "a".repeat(64) })).status, 401);
  const logged = await login(fixture.request, credentials.admin, { ip: "192.0.2.50" });
  const hash = tokenHash(logged.token);
  fixture.nativeDb.prepare("UPDATE auth_sessions SET expires_at=? WHERE token_hash=?").run("2000-01-01T00:00:00.000Z", hash);
  assert.equal((await fixture.request("/api/bootstrap", { token: logged.token })).status, 401);
  const renewed = await login(fixture.request, credentials.admin, { ip: "192.0.2.51" });
  assert.equal((await fixture.request("/api/sessions/logout", { method: "POST", token: renewed.token })).status, 200);
  assert.equal((await fixture.request("/api/sessions/current", { token: renewed.token })).status, 401);
});

test("repeated invalid login attempts are rate limited per account and network", async (t) => {
  const fixture = await createFixture();
  t.after(fixture.close);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const failed = await fixture.request("/api/sessions", {
      method: "POST",
      body: { email: credentials.admin.email, password: "senha-errada" },
      ip: "192.0.2.60",
    });
    assert.equal(failed.status, 401);
  }
  const limited = await fixture.request("/api/sessions", {
    method: "POST",
    body: credentials.admin,
    ip: "192.0.2.60",
  });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
});

test("observer can read every view but cannot mutate services, scenarios, or incidents", async (t) => {
  const fixture = await createFixture();
  t.after(fixture.close);
  const observer = await login(fixture.request, credentials.observer, { ip: "192.0.2.70" });
  const bootstrap = await fixture.request("/api/bootstrap?range=30d", { token: observer.token });
  assert.equal(bootstrap.status, 200);
  assert.equal(bootstrap.payload.services.length, 6);
  const writes = [
    ["/api/services", { method: "POST", body: validService }],
    ["/api/services/svc-orders/thresholds", { method: "POST", body: validThresholds }],
    ["/api/scenarios", { method: "POST", body: { mode: "failure", service_id: "svc-orders" } }],
    ["/api/events/evt-2026-039/incidents", { method: "POST", body: validIncident }],
    ["/api/incidents/INC-2026-040/actions", { method: "POST", body: { action: "update", actor: "Lia Martins", note: "Atualização válida." } }],
  ];
  for (const [pathname, options] of writes) {
    const response = await fixture.request(pathname, { ...options, token: observer.token });
    assert.equal(response.status, 403, pathname);
  }
  assert.equal(fixture.nativeDb.prepare("SELECT COUNT(*) AS total FROM services").get().total, 6);
});

const validService = {
  name: "Fila de Mensagens",
  owner: "Marina Costa",
  description: "Transporta mensagens operacionais.",
  environment: "production",
  criticality: "high",
  slo_target: 99.9,
  latency_threshold_ms: 450,
  error_threshold_pct: 1.2,
  image_key: "none",
};
const validThresholds = { slo_target: 99.95, latency_threshold_ms: 600, error_threshold_pct: 1.5 };
const validIncident = { assignee: "Marina Costa", priority: "P2", summary: "Investigar evento associado.", title: "Investigar latência" };

test("admin and operator can create services, validate thresholds, and apply all scenario types", async (t) => {
  const fixture = await createFixture();
  t.after(fixture.close);
  for (const [index, role] of ["admin", "operator"].entries()) {
    const user = await login(fixture.request, credentials[role], { ip: `192.0.2.${80 + index}` });
    const invalid = await fixture.request("/api/services", { method: "POST", token: user.token, body: { ...validService, name: "X" } });
    assert.equal(invalid.status, 400);
    assert.match(invalid.payload.error, /nome/i);
    const created = await fixture.request("/api/services", { method: "POST", token: user.token, body: validService });
    assert.equal(created.status, 201);
    const serviceId = created.payload.service_id;
    assert.match(serviceId, /^svc-[a-f0-9-]+$/);
    assert.equal((await fixture.request(`/api/services/${serviceId}/thresholds`, { method: "POST", token: user.token, body: validThresholds })).status, 200);
    const invalidThreshold = await fixture.request(`/api/services/${serviceId}/thresholds`, { method: "POST", token: user.token, body: { ...validThresholds, latency_threshold_ms: 0 } });
    assert.equal(invalidThreshold.status, 400);
    assert.equal((await fixture.request("/api/services/missing-service/thresholds", { method: "POST", token: user.token, body: validThresholds })).status, 404);
    for (const mode of ["normal", "degradation", "failure"]) {
      const scenario = await fixture.request("/api/scenarios", { method: "POST", token: user.token, body: { mode, service_id: serviceId } });
      assert.equal(scenario.status, 201, `${role}: ${mode}`);
      assert.equal(scenario.payload.mode, mode);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    const filtered = await fixture.request(`/api/bootstrap?range=24h&service=${serviceId}&environment=production`, { token: user.token });
    assert.equal(filtered.status, 200);
    assert.equal(filtered.payload.services.length, 1);
    assert.equal(filtered.payload.events.length, 5);
    assert.equal(filtered.payload.services[0].slo_target, 99.95);
  }
});

test("incident workflow supports open, duplicate protection, recognition, assignment, notes, and resolution", async (t) => {
  const fixture = await createFixture();
  t.after(fixture.close);
  const admin = await login(fixture.request, credentials.admin, { ip: "192.0.2.90" });
  const failedScenario = await fixture.request("/api/scenarios", { method: "POST", token: admin.token, body: { mode: "failure", service_id: "svc-orders" } });
  const eventId = failedScenario.payload.event_id;
  const opened = await fixture.request(`/api/events/${eventId}/incidents`, { method: "POST", token: admin.token, body: { ...validIncident, actor: "Identidade forjada" } });
  assert.equal(opened.status, 201);
  assert.equal(opened.payload.already_open, false);
  assert.equal(fixture.nativeDb.prepare("SELECT actor FROM incident_activity WHERE incident_id=? AND action='opened'").get(opened.payload.incident_id).actor, "Marina Costa");
  const duplicate = await fixture.request(`/api/events/${eventId}/incidents`, { method: "POST", token: admin.token, body: validIncident });
  assert.equal(duplicate.status, 201);
  assert.equal(duplicate.payload.already_open, true);
  assert.equal(duplicate.payload.incident_id, opened.payload.incident_id);

  const incidentId = opened.payload.incident_id;
  const acknowledge = await fixture.request(`/api/incidents/${incidentId}/actions`, { method: "POST", token: admin.token, body: { action: "acknowledge", actor: "Identidade forjada", note: "Equipe acionada." } });
  assert.equal(acknowledge.status, 200);
  assert.equal(acknowledge.payload.status, "acknowledged");
  const duplicateAcknowledge = await fixture.request(`/api/incidents/${incidentId}/actions`, { method: "POST", token: admin.token, body: { action: "acknowledge", actor: "Marina Costa", note: "Repetição." } });
  assert.equal(duplicateAcknowledge.status, 409);
  const assign = await fixture.request(`/api/incidents/${incidentId}/actions`, { method: "POST", token: admin.token, body: { action: "assign", actor: "Marina Costa", assignee: "Rafael Nunes", note: "Responsabilidade transferida." } });
  assert.equal(assign.payload.assignee, "Rafael Nunes");
  const update = await fixture.request(`/api/incidents/${incidentId}/actions`, { method: "POST", token: admin.token, body: { action: "update", actor: "Rafael Nunes", note: "Análise em andamento." } });
  assert.equal(update.payload.status, "acknowledged");
  const resolved = await fixture.request(`/api/incidents/${incidentId}/actions`, { method: "POST", token: admin.token, body: { action: "resolve", actor: "Rafael Nunes", note: "Serviço restabelecido." } });
  assert.equal(resolved.payload.status, "resolved");
  const lateAssign = await fixture.request(`/api/incidents/${incidentId}/actions`, { method: "POST", token: admin.token, body: { action: "assign", actor: "Rafael Nunes", assignee: "Lia Martins", note: "Transferência tardia." } });
  assert.equal(lateAssign.status, 409);
  const finalNote = await fixture.request(`/api/incidents/${incidentId}/actions`, { method: "POST", token: admin.token, body: { action: "update", actor: "Rafael Nunes", note: "Nota após encerramento." } });
  assert.equal(finalNote.payload.status, "resolved");
  assert.equal(fixture.nativeDb.prepare("SELECT COUNT(*) AS total FROM incident_activity WHERE incident_id=?").get(incidentId).total, 6);
  assert.equal(fixture.nativeDb.prepare("SELECT COUNT(DISTINCT actor) AS total FROM incident_activity WHERE incident_id=?").get(incidentId).total, 1);
  assert.equal(fixture.nativeDb.prepare("SELECT actor FROM incident_activity WHERE incident_id=? ORDER BY created_at DESC LIMIT 1").get(incidentId).actor, "Marina Costa");
  assert.equal((await fixture.request("/api/events/not-an-event/incidents", { method: "POST", token: admin.token, body: validIncident })).status, 404);
  assert.equal((await fixture.request(`/api/incidents/${incidentId}/actions`, { method: "POST", token: admin.token, body: { action: "invalid" } })).status, 400);
});

test("invalid JSON, wrong content type, and missing request fields return client errors", async (t) => {
  const fixture = await createFixture();
  t.after(fixture.close);
  const admin = await login(fixture.request, credentials.admin, { ip: "192.0.2.100" });
  const badJson = await fixture.request("/api/scenarios", { method: "POST", token: admin.token, body: "{", rawBody: true, contentType: "application/json" });
  assert.equal(badJson.status, 400);
  const wrongType = await fixture.request("/api/scenarios", { method: "POST", token: admin.token, body: { mode: "normal" }, contentType: "text/plain" });
  assert.equal(wrongType.status, 415);
  const emptyObject = await fixture.request("/api/services", { method: "POST", token: admin.token, body: {} });
  assert.equal(emptyObject.status, 400);
  const noService = await fixture.request("/api/scenarios", { method: "POST", token: admin.token, body: { mode: "invalid" } });
  assert.equal(noService.status, 400);
});

test("page footers are the only visible place that explains the illustrative environment", async () => {
  for (const filename of ["index.html", "login.html", "painel.html"]) {
    const html = await readFile(path.join(rootPath, "dist", filename), "utf8");
    const footers = [...html.matchAll(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi)].map((match) => match[0]);
    assert.equal(footers.length, 1, `${filename} has one footer`);
    assert.match(footers[0], /demonstração[\s\S]*fictícios/i);
    const visibleOutsideFooter = html.replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, "");
    assert.doesNotMatch(visibleOutsideFooter, /demonstração|demonstrativo|fictícios|pormenor\.demo|prévia visual/i, filename);
  }
  const loginSource = await readFile(path.join(rootPath, "dist/public.js"), "utf8");
  assert.match(loginSource, /fetch\(API \+ "\/api\/sessions"/);
  assert.doesNotMatch(loginSource, /item\.email === email && item\.password === passwordValue/);
  const page = await readFile(path.join(rootPath, "dist/login.html"), "utf8");
  assert.match(page, /data-profile="observer"/);
  assert.match(page, /src="\/config\.js"/);
});
