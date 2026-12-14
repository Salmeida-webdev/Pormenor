const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
];

const jsonHeaders = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 8;
const PASSWORD_ITERATIONS = 100000;
const DUMMY_SALT = "00000000000000000000000000000000";

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowedOrigins = new Set((env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS.join(","))
      .split(",").map((item) => item.trim()).filter(Boolean));
    if (!allowedOrigins.has(origin)) return new Response("Origin not allowed", { status: 403 });
    const cors = {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "Authorization,Content-Type",
      "access-control-max-age": "86400",
      "vary": "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    try {
      if (url.pathname === "/health" && request.method === "GET") {
        await env.DB.prepare("SELECT 1 AS connected").first();
        return reply({ ok: true, data: "Pormenor API · observabilidade", database: "connected" }, cors);
      }
      if (url.pathname === "/api/sessions" && request.method === "POST") {
        return reply(await createSession(env.DB, request, await jsonBody(request)), cors, 201);
      }
      const session = await requireSession(env.DB, request);
      if (url.pathname === "/api/sessions/current" && request.method === "GET") {
        return reply({ ok: true, user: session.user, expires_at: session.expiresAt }, cors);
      }
      if (url.pathname === "/api/sessions/logout" && request.method === "POST") {
        await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(session.tokenHash).run();
        return reply({ ok: true }, cors);
      }
      if (url.pathname === "/api/bootstrap" && request.method === "GET") {
        return reply(await bootstrap(env.DB, url.searchParams), cors);
      }
      if (url.pathname === "/api/services" && request.method === "POST") {
        assertCanMutate(session.user);
        return reply(await createService(env.DB, await jsonBody(request)), cors, 201);
      }
      const thresholdMatch = url.pathname.match(/^\/api\/services\/([a-zA-Z0-9_-]+)\/thresholds$/);
      if (thresholdMatch && request.method === "POST") {
        assertCanMutate(session.user);
        return reply(await updateThresholds(env.DB, thresholdMatch[1], await jsonBody(request)), cors);
      }
      if (url.pathname === "/api/scenarios" && request.method === "POST") {
        assertCanMutate(session.user);
        return reply(await simulateScenario(env.DB, await jsonBody(request)), cors, 201);
      }
      const incidentFromEvent = url.pathname.match(/^\/api\/events\/([a-zA-Z0-9_-]+)\/incidents$/);
      if (incidentFromEvent && request.method === "POST") {
        assertCanMutate(session.user);
        return reply(await openIncident(env.DB, incidentFromEvent[1], await jsonBody(request), session.user), cors, 201);
      }
      const incidentAction = url.pathname.match(/^\/api\/incidents\/([a-zA-Z0-9_-]+)\/actions$/);
      if (incidentAction && request.method === "POST") {
        assertCanMutate(session.user);
        return reply(await recordIncidentAction(env.DB, incidentAction[1], await jsonBody(request), session.user), cors);
      }
      return reply({ ok: false, error: "Rota não encontrada." }, cors, 404);
    } catch (error) {
      const status = error.status || 500;
      return reply({ ok: false, error: status < 500 ? error.message : "Não foi possível concluir a ação." }, cors, status, error.headers);
    }
  },
};

async function createSession(db, request, input) {
  const email = normalizeEmail(input.email);
  const password = input.password;
  if (!email || typeof password !== "string" || password.length < 1 || password.length > 128) {
    throw httpError(400, "Informe um e-mail e uma senha válidos.");
  }
  const keys = await loginRateLimitKeys(email, request.headers.get("CF-Connecting-IP") || "unknown");
  const now = Date.now();
  const waitMs = await loginThrottleWait(db, keys, now);
  if (waitMs > 0) throw httpError(429, "Muitas tentativas seguidas. Aguarde antes de tentar novamente.", { "retry-after": String(Math.ceil(waitMs / 1000)) });

  const user = await db.prepare("SELECT id,email,password_salt,password_hash,display_name,role,role_label,initials FROM auth_users WHERE email=? COLLATE NOCASE")
    .bind(email).first();
  const candidate = await derivePasswordHash(password, user ? user.password_salt : DUMMY_SALT);
  const passwordMatches = constantTimeEqual(candidate, user ? user.password_hash : "0".repeat(64));
  const valid = Boolean(user) && passwordMatches;
  if (!valid) {
    await recordLoginFailure(db, keys, now);
    throw httpError(401, "E-mail ou senha inválidos.");
  }

  await db.batch(keys.map((key) => db.prepare("DELETE FROM auth_rate_limits WHERE bucket_hash=?").bind(key)));
  await db.prepare("DELETE FROM auth_sessions WHERE expires_at<=?").bind(new Date(now).toISOString()).run();
  const accessToken = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256Hex(accessToken);
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
  await db.prepare("INSERT INTO auth_sessions(token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)")
    .bind(tokenHash,user.id,new Date(now).toISOString(),expiresAt).run();
  return {
    ok: true,
    access_token: accessToken,
    token_type: "Bearer",
    expires_at: expiresAt,
    user: publicUser(user),
  };
}

async function requireSession(db, request) {
  const match = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/i);
  if (!match) throw httpError(401, "Entre novamente para continuar.");
  const tokenHash = await sha256Hex(match[1].toLowerCase());
  const row = await db.prepare("SELECT s.expires_at,u.id,u.email,u.display_name,u.role,u.role_label,u.initials FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id WHERE s.token_hash=?")
    .bind(tokenHash).first();
  if (!row || Date.parse(row.expires_at) <= Date.now()) {
    if (row) await db.prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(tokenHash).run();
    throw httpError(401, "Sua sessão expirou. Entre novamente.");
  }
  return { tokenHash, expiresAt: row.expires_at, user: publicUser(row) };
}

function publicUser(user) {
  return { id: user.id, email: user.email, name: user.display_name, role: user.role, roleLabel: user.role_label, initials: user.initials };
}

function assertCanMutate(user) {
  if (!user || user.role === "observer") throw httpError(403, "Este perfil pode consultar os dados, mas não alterá-los.");
}

function normalizeEmail(value) {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

async function loginRateLimitKeys(email, address) {
  return [await sha256Hex("email:" + email), await sha256Hex("ip:" + address)];
}

async function loginThrottleWait(db, keys, now) {
  const rows = await db.prepare("SELECT bucket_hash,window_started_at,attempts FROM auth_rate_limits WHERE bucket_hash IN (?,?)")
    .bind(...keys).all();
  return (rows.results || []).reduce((wait, row) => {
    const started = Date.parse(row.window_started_at);
    if (!Number.isFinite(started) || now - started >= LOGIN_WINDOW_MS) return wait;
    return Number(row.attempts) >= LOGIN_MAX_ATTEMPTS ? Math.max(wait, LOGIN_WINDOW_MS - (now - started)) : wait;
  }, 0);
}

async function recordLoginFailure(db, keys, now) {
  const started = new Date(now).toISOString();
  await db.batch(keys.map((key) => db.prepare(`
    INSERT INTO auth_rate_limits(bucket_hash,window_started_at,attempts) VALUES (?,?,1)
    ON CONFLICT(bucket_hash) DO UPDATE SET
      window_started_at=CASE WHEN auth_rate_limits.window_started_at<=? THEN excluded.window_started_at ELSE auth_rate_limits.window_started_at END,
      attempts=CASE WHEN auth_rate_limits.window_started_at<=? THEN 1 ELSE auth_rate_limits.attempts+1 END
  `).bind(key,started,new Date(now - LOGIN_WINDOW_MS).toISOString(),new Date(now - LOGIN_WINDOW_MS).toISOString())));
}

async function derivePasswordHash(password, saltHex) {
  const baseKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: hexToBytes(saltHex), iterations: PASSWORD_ITERATIONS }, baseKey, 256);
  return bytesToHex(new Uint8Array(bits));
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  return difference === 0;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

function bytesToHex(bytes) { return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join(""); }
function hexToBytes(value) { return Uint8Array.from(value.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16)); }

async function jsonBody(request) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) throw httpError(415, "Envie os dados em JSON.");
  const maxBytes = 16384;
  const length = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(length) && length > maxBytes) throw httpError(413, "A solicitação excede o tamanho permitido.");
  if (!request.body) throw httpError(400, "O conteúdo enviado é inválido.");
  const reader = request.body.getReader();
  const chunks = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw httpError(413, "A solicitação excede o tamanho permitido.");
    }
    chunks.push(value);
  }
  const content = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { content.set(chunk, offset); offset += chunk.byteLength; }
  let input;
  try { input = JSON.parse(new TextDecoder().decode(content)); } catch { throw httpError(400, "O conteúdo enviado é inválido."); }
  if (!input || typeof input !== "object" || Array.isArray(input)) throw httpError(400, "O conteúdo enviado é inválido.");
  return input;
}

async function bootstrap(db, params) {
  const range = ["24h", "7d", "30d"].includes(params.get("range")) ? params.get("range") : "7d";
  const service = safeFilter(params.get("service"));
  const environment = ["production", "staging", "development"].includes(params.get("environment")) ? params.get("environment") : "all";
  const severity = ["info", "warning", "critical"].includes(params.get("severity")) ? params.get("severity") : "all";
  const hours = range === "24h" ? 24 : range === "7d" ? 168 : 720;
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const where = [];
  const bind = [];
  if (service) { where.push("s.id = ?"); bind.push(service); }
  if (environment !== "all") { where.push("s.environment = ?"); bind.push(environment); }
  const serviceWhere = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const servicesResult = await db.prepare(`SELECT s.*, (SELECT m.latency_ms FROM metric_points m WHERE m.service_id=s.id ORDER BY m.recorded_at DESC LIMIT 1) AS current_latency, (SELECT m.error_rate_pct FROM metric_points m WHERE m.service_id=s.id ORDER BY m.recorded_at DESC LIMIT 1) AS current_error, (SELECT m.request_count FROM metric_points m WHERE m.service_id=s.id ORDER BY m.recorded_at DESC LIMIT 1) AS current_requests FROM services s ${serviceWhere} ORDER BY CASE s.criticality WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, s.name`).bind(...bind).all();
  const serviceIds = (servicesResult.results || []).map((row) => row.id);
  if (!serviceIds.length) return { ok: true, range, services: [], metrics: [], events: [], incidents: [], activity: [], thresholds: { alerts: 0 } };
  const placeholders = serviceIds.map(() => "?").join(",");
  const metrics = await db.prepare(`SELECT m.* FROM metric_points m WHERE m.service_id IN (${placeholders}) AND m.recorded_at >= ? ORDER BY m.recorded_at ASC LIMIT 5000`).bind(...serviceIds, since).all();
  const eventWhere = [`e.service_id IN (${placeholders})`];
  const eventBind = [...serviceIds];
  if (severity !== "all") { eventWhere.push("e.severity = ?"); eventBind.push(severity); }
  eventBind.push(since);
  const events = await db.prepare(`SELECT e.*,s.name AS service_name,s.environment FROM events e JOIN services s ON s.id=e.service_id WHERE ${eventWhere.join(" AND ")} AND e.created_at >= ? ORDER BY e.created_at DESC LIMIT 120`).bind(...eventBind).all();
  const incidents = await db.prepare(`SELECT i.*,s.name AS service_name,s.environment,e.severity AS event_severity FROM incidents i JOIN services s ON s.id=i.service_id JOIN events e ON e.id=i.event_id WHERE i.service_id IN (${placeholders}) AND (i.status != 'resolved' OR i.opened_at >= ?) ORDER BY CASE i.status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,i.updated_at DESC LIMIT 80`).bind(...serviceIds, since).all();
  const incidentIds = (incidents.results || []).map((row) => row.id);
  const activity = incidentIds.length ? await db.prepare(`SELECT * FROM incident_activity WHERE incident_id IN (${incidentIds.map(() => "?").join(",")}) ORDER BY created_at DESC LIMIT 240`).bind(...incidentIds).all() : { results: [] };
  return {
    ok: true,
    range,
    since,
    services: servicesResult.results || [],
    metrics: metrics.results || [],
    events: events.results || [],
    incidents: incidents.results || [],
    activity: activity.results || [],
  };
}

async function createService(db, input) {
  const name = text(input.name, 2, 64, "Informe um nome com pelo menos 2 caracteres.");
  const owner = text(input.owner, 2, 64, "Informe a pessoa responsável.");
  const description = text(input.description || "Serviço cadastrado pela equipe.", 4, 180, "Descrição inválida.");
  const environment = enumValue(input.environment, ["production", "staging", "development"], "Ambiente inválido.");
  const criticality = enumValue(input.criticality, ["critical", "high", "medium", "low"], "Criticidade inválida.");
  const slo = numeric(input.slo_target, 90, 100, "A meta deve ficar entre 90% e 100%.");
  const latency = Math.round(numeric(input.latency_threshold_ms, 50, 10000, "O limite de latência deve ficar entre 50 e 10.000 ms."));
  const errors = numeric(input.error_threshold_pct, 0.1, 40, "O limite de erros deve ficar entre 0,1% e 40%.");
  const imageKey = enumValue(input.image_key, ["checkout", "identity", "warehouse", "mobility", "fiber", "analytics", "none"], "Imagem de serviço inválida.");
  const id = `svc-${crypto.randomUUID().slice(0, 8)}`;
  const slug = `${slugify(name)}-${id.slice(-4)}`;
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO services (id,name,slug,description,environment,owner,criticality,slo_target,latency_threshold_ms,error_threshold_pct,status,image_key,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,'healthy',?,?,?)").bind(id,name,slug,description,environment,owner,criticality,slo,latency,errors,imageKey,now,now),
    db.prepare("INSERT INTO metric_points(service_id,recorded_at,window_minutes,latency_ms,error_rate_pct,request_count,availability_pct,status) VALUES (?,?,60,135,0.15,640,100,'healthy')").bind(id,now),
    db.prepare("INSERT INTO events(id,service_id,title,detail,severity,event_type,created_at,scenario) VALUES (?,?,?,?,?,?,?,'normal')").bind(`evt-${crypto.randomUUID().slice(0, 10)}`,id,"Serviço cadastrado",`\"${name}\" foi adicionado ao catálogo de serviços.`,"info","service_registered",now),
  ]);
  return { ok: true, service_id: id };
}

async function updateThresholds(db, id, input) {
  const slo = numeric(input.slo_target, 90, 100, "A meta deve ficar entre 90% e 100%.");
  const latency = Math.round(numeric(input.latency_threshold_ms, 50, 10000, "Limite de latência inválido."));
  const errors = numeric(input.error_threshold_pct, 0.1, 40, "Limite de erros inválido.");
  const service = await db.prepare("SELECT id,name FROM services WHERE id=?").bind(id).first();
  if (!service) throw httpError(404, "Serviço não encontrado.");
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE services SET slo_target=?,latency_threshold_ms=?,error_threshold_pct=?,updated_at=? WHERE id=?").bind(slo,latency,errors,now,id),
    db.prepare("INSERT INTO events(id,service_id,title,detail,severity,event_type,created_at,scenario) VALUES (?,?,?,?,?,?,?,'normal')").bind(`evt-${crypto.randomUUID().slice(0, 10)}`,id,"Limites atualizados",`Novos limites: latência ${latency} ms, erros ${errors.toFixed(1)}% e disponibilidade ${slo.toFixed(2)}%.`,"info","thresholds_updated",now),
  ]);
  return { ok: true };
}

async function simulateScenario(db, input) {
  const mode = enumValue(input.mode, ["normal", "degradation", "failure"], "Escolha um cenário válido.");
  let service = input.service_id ? await db.prepare("SELECT * FROM services WHERE id=?").bind(safeFilter(input.service_id)).first() : null;
  if (input.service_id && !service) throw httpError(404, "Serviço não encontrado.");
  if (!service) {
    service = await db.prepare("SELECT * FROM services ORDER BY random() LIMIT 1").first();
  }
  if (!service) throw httpError(409, "Cadastre um serviço antes de gerar cenários.");
  const now = new Date().toISOString();
  const id = `evt-${crypto.randomUUID().slice(0, 10)}`;
  const values = mode === "normal"
    ? { latency: Math.max(1, Math.round(service.latency_threshold_ms * 0.42)), errors: Math.min(0.3, service.error_threshold_pct * 0.35), requests: 920 + Math.floor(Math.random() * 860), availability: 100, status: "healthy", severity: "info", title: "Janela estável", detail: "As métricas permanecem abaixo dos limites configurados." }
    : mode === "degradation"
      ? { latency: Math.round(service.latency_threshold_ms * 1.55), errors: Math.max(1.5, service.error_threshold_pct * 1.8), requests: 710 + Math.floor(Math.random() * 500), availability: Math.max(96.5, service.slo_target - 0.55), status: "degraded", severity: "warning", title: "Degradação detectada", detail: "A latência e a taxa de erros passaram dos limites configurados." }
      : { latency: Math.round(service.latency_threshold_ms * 4.6), errors: Math.max(11, service.error_threshold_pct * 9), requests: 240 + Math.floor(Math.random() * 350), availability: Math.max(81, service.slo_target - 13), status: "down", severity: "critical", title: "Indisponibilidade crítica", detail: "A disponibilidade caiu abaixo da meta após a elevação da taxa de erros." };
  await db.batch([
    db.prepare("INSERT INTO metric_points(service_id,recorded_at,window_minutes,latency_ms,error_rate_pct,request_count,availability_pct,status) VALUES (?,?,5,?,?,?,?,?)").bind(service.id,now,values.latency,values.errors,values.requests,values.availability,values.status),
    db.prepare("UPDATE services SET status=?,updated_at=? WHERE id=?").bind(values.status,now,service.id),
    db.prepare("INSERT INTO events(id,service_id,title,detail,severity,event_type,created_at,scenario) VALUES (?,?,?,?,?,?,?,?)").bind(id,service.id,values.title,values.detail,values.severity,mode === "normal" ? "healthy_window" : mode === "degradation" ? "threshold_breach" : "availability_drop",now,mode),
  ]);
  return { ok: true, event_id: id, service_id: service.id, mode };
}

async function openIncident(db, eventId, input, sessionUser) {
  const actor = text(sessionUser?.name, 2, 64, "A sessão não contém uma identidade válida.");
  const assignee = text(input.assignee, 2, 64, "Informe quem ficará responsável.");
  const priority = enumValue(input.priority, ["P1", "P2", "P3", "P4"], "Prioridade inválida.");
  const summary = text(input.summary || "Incidente criado a partir do evento associado.", 6, 240, "Inclua um breve resumo.");
  const event = await db.prepare("SELECT e.*,s.name AS service_name FROM events e JOIN services s ON s.id=e.service_id WHERE e.id=?").bind(eventId).first();
  if (!event) throw httpError(404, "Evento não encontrado.");
  const now = new Date().toISOString();
  const incidentId = `INC-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const title = text(input.title || event.title, 4, 100, "Título do incidente inválido.");
  await db.batch([
    db.prepare(`
      INSERT INTO incidents(id,service_id,event_id,title,priority,assignee,status,summary,opened_at,updated_at)
      VALUES (?,?,?,?,?,?,'open',?,?,?) ON CONFLICT(event_id) DO NOTHING
    `).bind(incidentId,event.service_id,eventId,title,priority,assignee,summary,now,now),
    db.prepare(`
      INSERT INTO incident_activity(incident_id,action,actor,note,assignee,status,created_at)
      SELECT ?,'opened',?,?,?,?,? WHERE EXISTS(SELECT 1 FROM incidents WHERE id=? AND event_id=?)
    `).bind(incidentId,actor,`Incidente aberto a partir do evento ${eventId}. ${summary}`,assignee,"open",now,incidentId,eventId),
    db.prepare("UPDATE events SET incident_id=(SELECT id FROM incidents WHERE event_id=?) WHERE id=?").bind(eventId,eventId),
  ]);
  const saved = await db.prepare("SELECT id FROM incidents WHERE event_id=?").bind(eventId).first();
  if (!saved) throw httpError(409, "Não foi possível abrir o incidente. Atualize os dados e tente novamente.");
  return { ok: true, incident_id: saved.id, already_open: saved.id !== incidentId };
}

async function recordIncidentAction(db, id, input, sessionUser) {
  const action = enumValue(input.action, ["acknowledge", "update", "assign", "resolve"], "Ação de incidente inválida.");
  const actor = text(sessionUser?.name, 2, 64, "A sessão não contém uma identidade válida.");
  const incident = await db.prepare("SELECT * FROM incidents WHERE id=?").bind(id).first();
  if (!incident) throw httpError(404, "Incidente não encontrado.");
  if (incident.status === "resolved" && action !== "update") throw httpError(409, "O incidente já foi encerrado.");
  if (action === "acknowledge" && incident.status !== "open") throw httpError(409, "O incidente já foi reconhecido.");
  if (action === "assign" && incident.status === "resolved") throw httpError(409, "O responsável não pode ser alterado após o encerramento.");
  const note = text(input.note || actionLabel(action), 2, 240, "Descreva a atualização.");
  const assignee = action === "assign" ? text(input.assignee, 2, 64, "Informe a nova pessoa responsável.") : incident.assignee;
  const now = new Date().toISOString();
  const status = action === "acknowledge" ? "acknowledged" : action === "resolve" ? "resolved" : incident.status;
  const acknowledgedAt = action === "acknowledge" ? now : incident.acknowledged_at;
  const resolvedAt = action === "resolve" ? now : incident.resolved_at;
  await db.batch([
    db.prepare("UPDATE incidents SET status=?,assignee=?,updated_at=?,acknowledged_at=?,resolved_at=? WHERE id=?").bind(status,assignee,now,acknowledgedAt,resolvedAt,id),
    db.prepare("INSERT INTO incident_activity(incident_id,action,actor,note,assignee,status,created_at) VALUES (?,?,?,?,?,?,?)").bind(id,action,actor,note,assignee,status,now),
  ]);
  return { ok: true, incident_id: id, status, assignee };
}

function reply(data, cors, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...jsonHeaders, ...cors, ...extraHeaders } });
}
function safeFilter(value) { return typeof value === "string" && value !== "all" && /^[a-zA-Z0-9_-]{1,64}$/.test(value) ? value : ""; }
function text(value, min, max, message) { if (typeof value !== "string" || value.trim().length < min || value.trim().length > max) throw httpError(400, message); return value.trim(); }
function numeric(value, min, max, message) { const n = Number(value); if (!Number.isFinite(n) || n < min || n > max) throw httpError(400, message); return n; }
function enumValue(value, allowed, message) { if (!allowed.includes(value)) throw httpError(400, message); return value; }
function slugify(value) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || crypto.randomUUID().slice(0, 8); }
function actionLabel(action) { return ({ acknowledge: "Incidente reconhecido.", update: "Incidente atualizado.", assign: "Responsável atualizado.", resolve: "Incidente encerrado." })[action] || "Ação registrada."; }
function httpError(status, message, headers) { const error = new Error(message); error.status = status; error.headers = headers; return error; }
