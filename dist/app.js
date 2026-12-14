(() => {
  "use strict";
  let currentSession = window.PormenorAuth && window.PormenorAuth.getSession();
  if (!currentSession) {
    window.location.replace("/login.html");
    return;
  }
  const API = window.PORMENOR_API_BASE || "";
  const IMAGE_OPTIONS = [
    { key: "checkout", label: "Pagamentos", file: "checkout.webp" },
    { key: "identity", label: "Acessos", file: "identity.webp" },
    { key: "warehouse", label: "Catálogo", file: "warehouse.webp" },
    { key: "mobility", label: "Mobilidade", file: "mobility.webp" },
    { key: "fiber", label: "Conectividade", file: "fiber.webp" },
    { key: "analytics", label: "Análise", file: "analytics.webp" },
    { key: "none", label: "Sem fotografia", file: "" },
  ];
  const VIEW_TITLES = { overview: "Visão geral", services: "Serviços", incidents: "Incidentes", events: "Eventos", slo: "Metas de SLO" };
  const state = { view: "overview", data: null, loading: false, search: "", busy: false, requestSequence: 0, controller: null };
  let canMutate = false;
  const main = document.querySelector("#main-content");
  const modalRoot = document.querySelector("#modal-root");
  document.querySelector("#profile-name").textContent = currentSession.name;
  document.querySelector("#profile-role").textContent = currentSession.roleLabel;
  document.querySelector("#profile-avatar").textContent = currentSession.initials;
  document.body.dataset.access = currentSession.role;
  document.querySelector("#scenario-open").hidden = true;

  const esc = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const uiIcon = (name, className) => '<img class="ui-icon' + (className ? " " + className : "") + '" src="/assets/icons/' + name + '.png" alt="" aria-hidden="true">';
  const severityIcon = (severity) => severity === "critical" ? "critical" : severity === "warning" ? "warning" : "info";
  const fmtNum = (value, digits) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: digits == null ? 0 : digits, minimumFractionDigits: digits == null ? 0 : digits }).format(Number(value) || 0);
  const fmtPct = (value, digits) => fmtNum(value, digits == null ? 2 : digits) + "%";
  const fmtTime = (value) => new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const fmtDateTime = (value) => new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  const timeAgo = (value) => {
    const mins = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
    if (mins < 1) return "agora";
    if (mins < 60) return mins + " min atrás";
    if (mins < 1440) return Math.floor(mins / 60) + " h atrás";
    return Math.floor(mins / 1440) + " d atrás";
  };
  const statusLabel = (status) => ({ healthy: "Operando", degraded: "Atenção", down: "Indisponível" })[status] || status;
  const environmentLabel = (env) => ({ production: "Produção", staging: "Staging", development: "Desenvolvimento" })[env] || env;
  const criticalityLabel = (value) => ({ critical: "Crítica", high: "Alta", medium: "Média", low: "Baixa" })[value] || value;
  const severityLabel = (value) => ({ critical: "Crítica", warning: "Atenção", info: "Informativa" })[value] || value;
  const incidentStatusLabel = (value) => ({ open: "Aberto", acknowledged: "Reconhecido", resolved: "Encerrado" })[value] || value;
  const scenarioLabel = (value) => ({ normal: "Operação normal", degradation: "Degradação", failure: "Falha" })[value] || "Evento";

  async function request(path, options) {
    const config = options || {};
    const activeSession = window.PormenorAuth.getSession();
    if (!activeSession) {
      window.location.replace("/login.html");
      throw new Error("Sua sessão expirou. Entre novamente.");
    }
    if (activeSession.role === "observer" && (config.method || "GET").toUpperCase() !== "GET") {
      throw new Error("Este perfil pode consultar os dados, mas não alterá-los.");
    }
    const response = await fetch(API + path, {
      ...config,
      headers: { "content-type": "application/json", authorization: "Bearer " + activeSession.accessToken, ...(config.headers || {}) },
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.PormenorAuth.endSession();
      window.location.replace("/login.html");
      throw new Error(payload.error || "Sua sessão expirou. Entre novamente.");
    }
    if (!response.ok || payload.ok === false) throw new Error(payload.error || ("Erro " + response.status));
    return payload;
  }

  async function initializePanel() {
    try {
      const accessToken = window.PormenorAuth.getAccessToken();
      const authenticated = await request("/api/sessions/current");
      currentSession = window.PormenorAuth.startSession({
        access_token: accessToken,
        expires_at: authenticated.expires_at,
        user: authenticated.user,
      });
      canMutate = ["admin", "operator"].includes(currentSession.role);
      document.querySelector("#profile-name").textContent = currentSession.name;
      document.querySelector("#profile-role").textContent = currentSession.roleLabel;
      document.querySelector("#profile-avatar").textContent = currentSession.initials;
      document.body.dataset.access = currentSession.role;
      document.querySelector("#scenario-open").hidden = !canMutate;
      await loadData();
    } catch (error) {
      if (error.name === "AbortError") return;
      if (!window.PormenorAuth.getSession()) return;
      main.innerHTML = '<div class="error-state"><span class="error-symbol">' + uiIcon("alert") + '</span><b>Não foi possível confirmar o acesso</b><p>' + esc(error.message) + '</p><button class="subtle-button" id="retry-button">Tentar novamente</button></div>';
      document.querySelector("#retry-button").addEventListener("click", initializePanel);
    }
  }

  function queryString() {
    return new URLSearchParams({
      range: document.querySelector("#filter-range").value,
      service: document.querySelector("#filter-service").value,
      environment: document.querySelector("#filter-environment").value,
      severity: document.querySelector("#filter-severity").value,
    }).toString();
  }

  async function loadData(options) {
    const settings = options || {};
    const requestSequence = ++state.requestSequence;
    if (state.controller) state.controller.abort();
    const controller = new AbortController();
    state.controller = controller;
    state.loading = true;
    if (settings.showLoading !== false && !state.data) main.innerHTML = '<div class="loading-state"><div class="loader"></div><span>Carregando indicadores…</span></div>';
    try {
      const data = await request("/api/bootstrap?" + queryString(), { signal: controller.signal });
      if (requestSequence !== state.requestSequence) return;
      state.data = data;
      const selectedService = document.querySelector("#filter-service").value;
      if (selectedService !== "all" && !(state.data.services || []).some((service) => service.id === selectedService)) {
        document.querySelector("#filter-service").value = "all";
        state.data = await request("/api/bootstrap?" + queryString(), { signal: controller.signal });
        if (requestSequence !== state.requestSequence) return;
      }
      document.querySelector("#last-updated").textContent = "Atualizado às " + fmtTime(new Date());
      fillServiceFilter();
      render();
    } catch (error) {
      if (error.name === "AbortError" || requestSequence !== state.requestSequence) return;
      if (!state.data) {
        main.innerHTML = '<div class="error-state"><span class="error-symbol">' + uiIcon("alert") + '</span><b>Não foi possível carregar os indicadores</b><p>' + esc(error.message) + '. Verifique se a API do Pormenor está ativa e tente novamente.</p><button class="subtle-button" id="retry-button">Tentar novamente</button></div>';
        document.querySelector("#retry-button").addEventListener("click", () => loadData());
      } else toast(error.message, true);
    } finally {
      if (requestSequence === state.requestSequence) {
        state.loading = false;
        state.controller = null;
      }
    }
  }

  function fillServiceFilter() {
    const select = document.querySelector("#filter-service");
    const current = select.value || "all";
    const services = state.data ? state.data.services : [];
    select.innerHTML = '<option value="all">Todos os serviços</option>' + services.map((service) => '<option value="' + esc(service.id) + '">' + esc(service.name) + "</option>").join("");
    select.value = services.some((item) => item.id === current) || current === "all" ? current : "all";
  }

  function render() {
    if (!state.data) return;
    const title = VIEW_TITLES[state.view] || VIEW_TITLES.overview;
    document.querySelector("#page-title").textContent = title;
    document.querySelector("#crumb-page").textContent = title;
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === state.view));
    document.querySelector("#severity-filter-wrap").hidden = !["events", "overview"].includes(state.view);
    document.querySelector("#nav-alert-count").textContent = String((state.data.events || []).filter((event) => event.severity !== "info").length);
    document.querySelector("#nav-incident-dot").hidden = !(state.data.incidents || []).some((incident) => incident.status === "open");
    const renderers = { overview: renderOverview, services: renderServices, incidents: renderIncidents, events: renderEvents, slo: renderSlo };
    main.innerHTML = (renderers[state.view] || renderOverview)();
    if (state.view === "services") bindSearch();
  }

  function serviceImage(service) {
    if (!service.image_key || service.image_key === "none") return '<div class="service-image placeholder-image"><div class="placeholder-orbit"></div><span>' + uiIcon("services") + '</span><div class="service-image-top"><span class="status-pill status-' + esc(service.status) + '">' + esc(statusLabel(service.status)) + '</span><span class="env-pill">' + esc(environmentLabel(service.environment)) + "</span></div></div>";
    const entry = IMAGE_OPTIONS.find((option) => option.key === service.image_key);
    const file = entry && entry.file ? entry.file : "fiber.webp";
    return '<div class="service-image"><img src="/assets/' + esc(file) + '" alt="" loading="lazy" /><div class="service-image-top"><span class="status-pill status-' + esc(service.status) + '">' + esc(statusLabel(service.status)) + '</span><span class="env-pill">' + esc(environmentLabel(service.environment)) + "</span></div></div>";
  }

  function serviceCard(service) {
    const latency = Number(service.current_latency) || 0;
    const errors = Number(service.current_error) || 0;
    const requests = Number(service.current_requests) || 0;
    const avatar = (service.owner || "LM").split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
    return '<article class="service-card">' + serviceImage(service) +
      '<div class="service-body"><div class="service-title-row"><h4>' + esc(service.name) + '</h4><span class="criticality-pill criticality-' + esc(service.criticality) + '">' + esc(criticalityLabel(service.criticality)) + '</span></div>' +
      '<p>' + esc(service.description) + '</p><div class="service-stats">' +
      '<div class="service-stat"><span>Latência</span><b>' + fmtNum(latency) + ' ms</b></div><div class="service-stat"><span>Erros</span><b>' + fmtPct(errors, 1) + '</b></div><div class="service-stat"><span>Requisições</span><b>' + fmtNum(requests) + '</b></div></div>' +
      '<div class="service-footer"><span class="service-owner"><i class="owner-dot">' + esc(avatar) + '</i>' + esc(service.owner) + '</span>' + (canMutate ? '<button class="service-open" data-service-details="' + esc(service.id) + '">Editar limites</button>' : '') + '</div></div></article>';
  }

  function visibleServices() {
    const search = state.search.trim().toLocaleLowerCase("pt-BR");
    return (state.data.services || []).filter((service) => !search || (service.name + " " + service.owner + " " + service.environment + " " + service.criticality).toLocaleLowerCase("pt-BR").includes(search));
  }

  function periodsLabel() {
    return ({ "24h": "Últimas 24 horas", "7d": "Últimos 7 dias", "30d": "Últimos 30 dias" })[document.querySelector("#filter-range").value] || "Últimos 7 dias";
  }

  function summarizeMetrics() {
    const metrics = state.data.metrics || [];
    const latest = new Map();
    for (const point of metrics) {
      const current = latest.get(point.service_id);
      if (!current || current.recorded_at < point.recorded_at) latest.set(point.service_id, point);
    }
    const latestPoints = Array.from(latest.values());
    const weightedAvailability = metrics.reduce((sum, point) => sum + Number(point.availability_pct) * Number(point.window_minutes || 60), 0);
    const minutes = metrics.reduce((sum, point) => sum + Number(point.window_minutes || 60), 0);
    return {
      availability: minutes ? weightedAvailability / minutes : 100,
      latency: latestPoints.length ? latestPoints.reduce((sum, point) => sum + Number(point.latency_ms), 0) / latestPoints.length : 0,
      errors: latestPoints.length ? latestPoints.reduce((sum, point) => sum + Number(point.error_rate_pct), 0) / latestPoints.length : 0,
      requests: metrics.reduce((sum, point) => sum + Number(point.request_count), 0),
      active: (state.data.services || []).filter((item) => item.status !== "healthy").length,
    };
  }

  function metricCard(label, value, icon, trend, trendClass) {
    return '<article class="metric-card"><div class="metric-top"><span>' + label + '</span><span class="metric-icon metric-icon--' + icon + '">' + uiIcon(icon) + '</span></div><div class="metric-value">' + value + '</div><div class="metric-meta"><span class="metric-trend ' + (trendClass || "") + '">' + trend[0] + '</span><span>' + trend[1] + "</span></div></article>";
  }

  function infoMetricCard(label, icon, copy) {
    return '<article class="metric-card metric-card--detail"><div class="metric-top"><span>' + label + '</span><span class="metric-icon metric-icon--' + icon + '">' + uiIcon(icon) + '</span></div><div class="metric-meta">' + copy + '</div></article>';
  }

  function renderOverview() {
    const data = state.data;
    const summary = summarizeMetrics();
    const services = visibleServices();
    const events = data.events.slice(0, 5);
    const incidents = data.incidents.filter((item) => item.status !== "resolved").slice(0, 3);
    const target = data.services.length ? data.services.reduce((sum, item) => sum + Number(item.slo_target), 0) / data.services.length : 99.9;
    const alertCount = data.events.filter((event) => event.severity !== "info").length;
    const availabilityClass = summary.availability < target ? "warn" : "";
    const availabilityDelta = summary.availability < target ? "−" + fmtPct(target - summary.availability, 2) : "+0,02%";
    return '<section class="metrics-grid" aria-label="Indicadores da operação">' +
      metricCard("Disponibilidade média", fmtPct(summary.availability), "availability", [availabilityDelta, "meta média " + fmtPct(target, 2)], availabilityClass) +
      metricCard("Latência média", fmtNum(summary.latency) + ' <small>ms</small>', "latency", [summary.latency > 500 ? "Atenção" : "Estável", "no período · " + periodsLabel().toLowerCase()], summary.latency > 500 ? "warn" : "") +
      metricCard("Taxa de erros", fmtPct(summary.errors, 2), "errors", [summary.errors > 1 ? "Atenção" : "Estável", "média da janela atual"], summary.errors > 1 ? "warn" : "") +
      metricCard("Requisições", fmtNum(summary.requests), "requests", [String(data.services.length), "serviços · no período"]) +
      '</section><section class="primary-grid"><article class="panel chart-panel"><div class="panel-head"><div><h3>Saúde da operação</h3><p>Disponibilidade e latência ao longo do período selecionado</p></div><span class="tiny-pill">' + esc(periodsLabel()) + '</span></div><div class="chart-wrap">' + chartSvg(data.metrics) + '<div class="chart-legend"><span class="legend-item"><i class="legend-dot"></i>Disponibilidade média</span><span class="legend-item"><i class="legend-dot blue"></i>Latência média · eixo direito</span></div></div></article>' +
      '<article class="panel slo-panel"><div class="panel-head"><div><h3>Meta de disponibilidade</h3><p>Consolidação do período</p></div><span class="tiny-pill">SLO</span></div>' +
      sloSummary(summary.availability, target) + '<div class="slo-stat-grid">' +
      '<div class="slo-stat-tile"><span><img src="/assets/icons/slo-light.png" alt="" aria-hidden="true" />Meta média</span><b>' + fmtPct(target, 2) + '</b></div>' +
      '<div class="slo-stat-tile attention"><span><img src="/assets/icons/warning-light.png" alt="" aria-hidden="true" />Serviços em atenção</span><b>' + fmtNum(summary.active) + '</b></div>' +
      '<div class="slo-stat-tile alerts"><span><img src="/assets/icons/events-light.png" alt="" aria-hidden="true" />Eventos de atenção</span><b>' + fmtNum(alertCount) + '</b></div>' +
      '</div><div class="attention-banner"><span class="alert-mark">' + uiIcon("scenario-light") + '</span><span>Limites por serviço destacam desvios na janela selecionada.</span></div></article></section>' +
      '<div class="section-header"><div><h3>Serviços</h3><p>' + services.length + ' serviço(s) visível(is) · organizados por criticidade</p></div><button class="section-link" data-go-view="services">Ver todos</button></div>' +
      '<section class="service-grid">' + (services.slice(0, 6).map(serviceCard).join("") || emptyInline("Nenhum serviço corresponde aos filtros.")) + '</section><section class="lower-grid">' +
      '<article class="panel timeline-panel"><div class="panel-head"><div><h3>Eventos recentes</h3><p>Sinais técnicos e mudanças de estado</p></div><button class="text-button" data-go-view="events">Abrir linha do tempo</button></div><div class="timeline-list">' + (events.map(timelineItem).join("") || emptyInline("Nenhum evento neste período.")) + '</div></article>' +
      '<article class="panel incident-panel"><div class="panel-head"><div><h3>Incidentes em andamento</h3><p>Acompanhamento e próximos passos</p></div><button class="text-button" data-go-view="incidents">Ver painel</button></div><div class="incident-mini-list">' + (incidents.map(incidentMini).join("") || emptyInline("Nenhum incidente aberto.")) + "</div></article></section>";
  }

  function chartSvg(metrics) {
    const buckets = new Map();
    for (const item of metrics) {
      const key = item.recorded_at;
      const bucket = buckets.get(key) || { availability: 0, latency: 0, count: 0 };
      bucket.availability += Number(item.availability_pct);
      bucket.latency += Number(item.latency_ms);
      bucket.count += 1;
      buckets.set(key, bucket);
    }
    let points = Array.from(buckets.entries()).sort((a, b) => a[0].localeCompare(b[0])).map((entry) => ({ time: entry[0], availability: entry[1].availability / entry[1].count, latency: entry[1].latency / entry[1].count }));
    if (points.length > 54) {
      const step = points.length / 54;
      points = Array.from({ length: 54 }, (_, index) => points[Math.min(points.length - 1, Math.floor(index * step))]);
    }
    if (points.length < 2) points = [{ time: new Date(Date.now() - 3600000).toISOString(), availability: 99.8, latency: 260 }, { time: new Date().toISOString(), availability: 99.8, latency: 260 }];
    const width = 760, height = 185, left = 38, right = 43, top = 15, bottom = 25;
    const plotW = width - left - right, plotH = height - top - bottom;
    const x = (index) => left + index * plotW / (points.length - 1);
    const yAvail = (value) => top + (100 - Math.max(75, Math.min(100, value))) / 25 * plotH;
    const maxLatency = Math.max(1200, ...points.map((item) => item.latency)) * 1.12;
    const yLatency = (value) => top + (1 - Math.max(0, Math.min(maxLatency, value)) / maxLatency) * plotH;
    const buildPath = (key, mapY) => points.map((point, index) => (index ? "L" : "M") + x(index).toFixed(1) + "," + mapY(point[key]).toFixed(1)).join(" ");
    const availPath = buildPath("availability", yAvail);
    const latencyPath = buildPath("latency", yLatency);
    const area = availPath + " L" + x(points.length - 1).toFixed(1) + "," + (top + plotH).toFixed(1) + " L" + left + "," + (top + plotH).toFixed(1) + " Z";
    const grid = [0, 1, 2, 3].map((n) => {
      const gy = top + n * plotH / 3;
      const leftLabel = (100 - n * 8) + "%";
      const rightLabel = fmtNum(maxLatency * n / 3);
      return '<line class="chart-grid-line" x1="' + left + '" y1="' + gy + '" x2="' + (width-right) + '" y2="' + gy + '"></line><text class="chart-label" x="1" y="' + (gy+3) + '">' + leftLabel + '</text><text class="chart-label" x="' + (width-right+5) + '" y="' + (gy+3) + '">' + rightLabel + "</text>";
    }).join("");
    const labels = [0, Math.floor((points.length - 1) / 2), points.length - 1].map((index) => {
      const anchor = index === 0 ? "start" : index === points.length - 1 ? "end" : "middle";
      return '<text class="chart-label" text-anchor="' + anchor + '" x="' + x(index) + '" y="' + (height-3) + '">' + esc(fmtDateTime(points[index].time).replace(",", "")) + "</text>";
    }).join("");
    return '<svg class="chart-svg" viewBox="0 0 ' + width + " " + height + '" role="img" aria-label="Tendência de disponibilidade e latência"><defs><linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#6b4fd8" stop-opacity=".2"></stop><stop offset="100%" stop-color="#6b4fd8" stop-opacity="0"></stop></linearGradient></defs>' + grid + '<path class="chart-area" d="' + area + '"></path><path class="chart-line" d="' + availPath + '"></path><path class="chart-line-secondary" d="' + latencyPath + '"></path>' + labels + "</svg>";
  }

  function sloSummary(availability, target) {
    const score = Math.max(0, Math.min(100, availability));
    const dash = 176;
    const offset = dash * (1 - score / 100);
    const label = score >= target ? "Meta dentro do esperado" : "Meta abaixo do alvo";
    return '<div class="slo-score"><div class="slo-ring"><svg viewBox="0 0 70 70" aria-hidden="true"><circle class="track" cx="35" cy="35" r="28"></circle><circle class="progress" cx="35" cy="35" r="28" stroke-dasharray="' + dash + '" stroke-dashoffset="' + offset + '"></circle></svg><strong>' + fmtNum(score, 1) + '%</strong></div><div class="slo-copy"><b>' + label + '</b><span>alvo consolidado: ' + fmtPct(target, 2) + "</span></div></div>";
  }

  function timelineItem(event) {
    return '<div class="timeline-item"><span class="timeline-symbol ' + esc(event.severity) + '">' + uiIcon(severityIcon(event.severity)) + '</span><div class="timeline-copy"><strong>' + esc(event.title) + '</strong><span>' + esc(event.service_name) + " · " + esc(event.detail) + '</span></div><span class="timeline-time">' + esc(timeAgo(event.created_at)) + "</span></div>";
  }

  function incidentMini(incident) {
    return '<div class="incident-mini"><span class="priority-flag ' + incident.priority.toLowerCase() + '">' + esc(incident.priority) + '</span><div class="incident-mini-copy"><b>' + esc(incident.title) + '</b><span>' + esc(incident.service_name) + " · " + esc(incident.assignee) + " · " + esc(timeAgo(incident.updated_at)) + '</span></div><span class="mini-status ' + esc(incident.status) + '">' + esc(incidentStatusLabel(incident.status)) + "</span></div>";
  }

  function renderServices() {
    const count = state.data.services.length;
    return '<div class="page-heading"><div><div class="eyebrow">SERVIÇOS</div><h2>Serviços e saúde atual</h2><p>Organize aplicações por ambiente, criticidade e responsável.</p></div>' + (canMutate ? '<button class="primary-button" id="add-service">' + uiIcon("plus-light", "button-icon") + 'Cadastrar serviço</button>' : '') + '</div>' +
      '<div class="list-toolbar"><label class="search-box"><span class="search-icon">' + uiIcon("search") + '</span><input id="service-search" type="search" placeholder="Buscar serviço ou responsável…" value="' + esc(state.search) + '" /></label><span class="tiny-pill">' + count + ' serviço(s)</span></div>' +
      '<section class="service-grid page-service-grid" id="service-results">' + (visibleServices().map(serviceCard).join("") || emptyInline("Nenhum serviço encontrado.")) + '</section><div class="section-header"><div><h3>Como ler os limites</h3><p>Alertas aparecem quando os valores ultrapassam os limites configurados.</p></div></div>' +
      '<section class="metrics-grid">' +
      infoMetricCard("Latência máxima", "latency", "Tempo de resposta em milissegundos, configurável por serviço.") +
      infoMetricCard("Taxa de erros", "errors", "Percentual de requisições com erro na janela analisada.") +
      infoMetricCard("Meta de SLO", "slo", "Meta de disponibilidade definida para o período.") +
      infoMetricCard("Estado do serviço", "status", "Operando, atenção ou indisponível conforme a última janela.") + '</section>';
  }

  function bindSearch() {
    const search = document.querySelector("#service-search");
    if (!search) return;
    search.addEventListener("input", (event) => {
      state.search = event.target.value;
      document.querySelector("#service-results").innerHTML = visibleServices().map(serviceCard).join("") || emptyInline("Nenhum serviço encontrado.");
    });
  }

  function renderEvents() {
    const events = state.data.events || [];
    return '<div class="page-heading"><div><div class="eyebrow">Linha do tempo</div><h2>Sinais da operação</h2><p>Eventos técnicos, limiares ultrapassados e mudanças de estado.</p></div>' + (canMutate ? '<button class="subtle-button" id="scenario-open-inline">' + uiIcon("scenario", "button-icon") + 'Gerar cenário</button>' : '') + '</div>' +
      '<div class="section-header"><div><h3>' + events.length + ' eventos no período</h3><p>' + esc(periodsLabel()) + " · filtro de gravidade aplicado</p></div><span class=\"tiny-pill\">Mais recentes primeiro</span></div>" +
      '<section class="event-grid">' + (events.map(eventCard).join("") || emptyInline("Nenhum evento corresponde aos filtros.")) + "</section>";
  }

  function eventCard(event) {
    const incidentExists = Boolean(event.incident_id);
    const action = incidentExists ? '<span class="tiny-pill">Incidente ' + esc(event.incident_id) + "</span>" : canMutate ? '<button class="subtle-button" data-open-incident="' + esc(event.id) + '">Abrir incidente</button>' : '';
    return '<article class="event-card ' + esc(event.severity) + '"><span class="event-card-icon ' + esc(event.severity) + '">' + uiIcon(severityIcon(event.severity)) + '</span><div class="event-card-main"><div class="event-topline"><b>' + esc(event.title) + '</b><span class="severity-label ' + esc(event.severity) + '">' + esc(severityLabel(event.severity)) + '</span></div>' +
      '<div class="event-meta"><span>' + esc(event.service_name) + "</span><span>·</span><span>" + esc(environmentLabel(event.environment)) + "</span><span>·</span><span>" + esc(fmtDateTime(event.created_at)) + '</span></div><p>' + esc(event.detail) + '</p><div class="event-actions">' + action + '<span class="tiny-pill">Cenário ' + esc(scenarioLabel(event.scenario)) + "</span></div></div></article>";
  }

  function renderIncidents() {
    const incidents = state.data.incidents || [];
    const active = incidents.filter((item) => item.status !== "resolved");
    const resolved = incidents.filter((item) => item.status === "resolved");
    return '<div class="page-heading"><div><div class="eyebrow">Resposta a falhas</div><h2>Acompanhamento de incidentes</h2><p>Reconheça, atribua, atualize e encerre cada registro com histórico auditável.</p></div><button class="subtle-button" data-go-view="events">Abrir pela linha do tempo</button></div>' +
      '<section class="metrics-grid">' +
      metricCard("Em aberto", fmtNum(incidents.filter((i)=>i.status==="open").length), "alert", ["Pendente", "reconhecimento"], "bad") +
      metricCard("Reconhecidos", fmtNum(incidents.filter((i)=>i.status==="acknowledged").length), "info", ["Em análise", "responsável já acionado"]) +
      metricCard("Encerrados", fmtNum(resolved.length), "status", ["Histórico", "preservado no período"]) +
      metricCard("Prioridade crítica", fmtNum(incidents.filter((i)=>i.priority==="P1"&&i.status!=="resolved").length), "critical", ["P1", "em acompanhamento"], "warn") +
      '</section><div class="section-header"><div><h3>Ativos agora</h3><p>' + active.length + ' incidente(s) exigem acompanhamento</p></div><span class="tiny-pill">' + esc(periodsLabel()) + '</span></div><section class="incident-grid">' +
      (active.map(incidentCard).join("") || emptyInline("Nenhum incidente ativo.")) + '</section>' +
      (resolved.length ? '<div class="section-header"><div><h3>Encerrados no histórico</h3><p>Registros mantidos para consulta e aprendizado.</p></div></div><section class="incident-grid">' + resolved.map(incidentCard).join("") + "</section>" : "");
  }

  function incidentCard(incident) {
    const history = (state.data.activity || []).filter((item) => item.incident_id === incident.id).slice(0, 3);
    let actions = "";
    if (canMutate) {
      if (incident.status === "resolved") actions = '<button class="outline-button" data-incident-action="update" data-incident-id="' + esc(incident.id) + '">Adicionar nota</button>';
      else {
        if (incident.status === "open") actions += '<button class="outline-button" data-incident-action="acknowledge" data-incident-id="' + esc(incident.id) + '">Reconhecer</button>';
        actions += '<button class="outline-button" data-incident-action="assign" data-incident-id="' + esc(incident.id) + '">Atribuir</button><button class="outline-button" data-incident-action="update" data-incident-id="' + esc(incident.id) + '">Atualizar</button><button class="subtle-button" data-incident-action="resolve" data-incident-id="' + esc(incident.id) + '">Encerrar</button>';
      }
    }
    const avatar = (incident.assignee || "LM").split(/\s+/).map((p)=>p[0]).slice(0,2).join("").toUpperCase();
    const historyHtml = history.map((item) => '<div class="history-line"><i class="history-bullet"></i><span>' + esc(item.actor) + " · " + esc(activityLabel(item.action)) + ": " + esc(item.note) + '</span><time class="history-time">' + esc(fmtTime(item.created_at)) + "</time></div>").join("");
    return '<article class="incident-card"><div class="incident-accent ' + incident.priority.toLowerCase() + '"></div><div class="incident-card-body"><div class="incident-card-head"><div><span class="incident-id">' + esc(incident.id) + " · " + esc(fmtDateTime(incident.opened_at)) + '</span><h3>' + esc(incident.title) + '</h3></div><span class="priority-flag ' + incident.priority.toLowerCase() + '">' + esc(incident.priority) + '</span></div>' +
      '<div class="incident-labels"><span class="mini-status ' + esc(incident.status) + '">' + esc(incidentStatusLabel(incident.status)) + '</span><span class="tiny-pill">' + esc(incident.service_name) + '</span><span class="tiny-pill">' + esc(severityLabel(incident.event_severity)) + '</span></div><p>' + esc(incident.summary) + '</p>' +
      '<div class="incident-owner-row"><i class="owner-dot">' + esc(avatar) + '</i>Responsável: <b>' + esc(incident.assignee) + '</b><span style="margin-left:auto">' + esc(timeAgo(incident.updated_at)) + '</span></div><div class="incident-actions">' + actions + '</div>' +
      '<div class="incident-history"><strong>Histórico recente</strong>' + (historyHtml || '<span class="form-hint">Nenhuma ação registrada ainda.</span>') + "</div></div></article>";
  }

  function activityLabel(action) {
    return ({ opened: "abriu", acknowledge: "reconheceu", update: "atualizou", assign: "atribuiu", resolve: "encerrou" })[action] || action;
  }

  function renderSlo() {
    const services = state.data.services || [];
    const cards = services.map((service) => {
      const points = state.data.metrics.filter((item) => item.service_id === service.id);
      const minutes = points.reduce((sum,item)=>sum+Number(item.window_minutes||60),0);
      const availability = minutes ? points.reduce((sum,item)=>sum+Number(item.availability_pct)*Number(item.window_minutes||60),0)/minutes : 100;
      const target = Number(service.slo_target);
      const score = Math.max(0,Math.min(100,availability));
      const status = availability >= target ? "Dentro da meta" : "Abaixo da meta";
      const progress = Math.max(0,Math.min(100,(availability/target)*100));
      const bar = progress < 96 ? "bad" : progress < 99.5 ? "breach" : "";
      const image = IMAGE_OPTIONS.find((option)=>option.key===service.image_key);
      const file = image && image.file ? image.file : "fiber.webp";
      return '<article class="slo-service-card"><div class="slo-service-top"><img src="/assets/' + esc(file) + '" alt="" loading="lazy"><div><h3>' + esc(service.name) + '</h3><span>' + esc(environmentLabel(service.environment)) + " · " + esc(criticalityLabel(service.criticality)) + '</span></div>' + (canMutate ? '<button class="icon-button" aria-label="Editar limites de ' + esc(service.name) + '" data-service-details="' + esc(service.id) + '">' + uiIcon("more") + '</button>' : '') + '</div>' +
        '<div class="slo-service-score"><div><small>Disponibilidade no período</small><b>' + fmtPct(score,2) + '</b></div><span class="mini-status ' + (availability>=target?"resolved":"acknowledged") + '">' + status + '</span></div><div class="slo-gauge"><span class="' + bar + '" style="width:' + progress + '%"></span></div>' +
        '<div class="slo-service-bottom"><span>Meta configurada: ' + fmtPct(target,2) + '</span>' + (canMutate ? '<button class="text-button" data-service-details="' + esc(service.id) + '">Editar limite</button>' : '') + '</div></article>';
    }).join("");
    return '<div class="page-heading"><div><div class="eyebrow">SLO · DISPONIBILIDADE</div><h2>Metas de disponibilidade</h2><p>Compare o SLO configurado com a disponibilidade calculada para ' + esc(periodsLabel().toLowerCase()) + '.</p></div><span class="tiny-pill">Atualizado às ' + esc(fmtTime(new Date())) + '</span></div>' +
      '<section class="slo-grid">' + (cards || emptyInline("Nenhum serviço encontrado para estes filtros.")) + '</section><div class="section-header"><div><h3>Como o cálculo funciona</h3><p>A disponibilidade é ponderada pela duração de cada janela registrada.</p></div></div>' +
      '<article class="panel slo-method">A disponibilidade de cada janela varia de 0% a 100%. O indicador do período é a média ponderada pelo tempo representado em cada janela. Um cenário de falha reduz o resultado e pode deixar o serviço abaixo da meta.</article>';
  }

  function emptyInline(message) { return '<div class="empty-inline">' + esc(message) + "</div>"; }

  let modalReturnFocus = null;
  function openModal(settings) {
    modalReturnFocus = document.activeElement;
    const width = settings.width ? ' style="max-width:' + settings.width + '"' : "";
    const description = settings.description ? "<p>" + esc(settings.description) + "</p>" : "";
    modalRoot.innerHTML = '<div class="modal-backdrop" role="presentation"><section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title"' + width + '><div class="modal-head"><div><div class="eyebrow">' + esc(settings.eyebrow || "Ação operacional") + '</div><h2 id="modal-title">' + esc(settings.title) + '</h2>' + description + '</div><button class="modal-close" aria-label="Fechar">' + uiIcon("close") + '</button></div><form class="modal-form"><div class="form-grid">' + settings.body + '</div><div class="form-actions"><button type="button" class="outline-button modal-close">Cancelar</button><button type="submit" class="primary-button">' + esc(settings.submitLabel || "Salvar") + "</button></div></form></section></div>";
    const form = modalRoot.querySelector("form");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (state.busy) return;
      state.busy = true;
      const submit = form.querySelector('[type="submit"]');
      const label = submit.textContent;
      submit.disabled = true;
      submit.textContent = "Salvando…";
      try {
        await settings.onSubmit(new FormData(form));
        closeModal();
      } catch (error) {
        toast(error.message, true);
      } finally {
        state.busy = false;
        if (submit.isConnected) { submit.disabled = false; submit.textContent = label; }
      }
    });
    modalRoot.querySelectorAll(".modal-close").forEach((button) => button.addEventListener("click", closeModal));
    modalRoot.querySelector(".modal-backdrop").addEventListener("click", (event) => { if (event.target.classList.contains("modal-backdrop")) closeModal(); });
    const focusTarget = modalRoot.querySelector("input:not([disabled]),select,textarea,button");
    if (focusTarget) focusTarget.focus();
  }

  function closeModal() {
    if (!modalRoot.firstElementChild) return;
    modalRoot.innerHTML = "";
    const returnFocus = modalReturnFocus;
    modalReturnFocus = null;
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  }

  function field(label, name, type, value, placeholder, options) {
    if (type === "select") return '<div class="form-field"><label for="' + esc(name) + '">' + esc(label) + '</label><select name="' + esc(name) + '" id="' + esc(name) + '" required>' + (options || []).map((option) => '<option value="' + esc(option.value) + '"' + (String(option.value)===String(value)?" selected":"") + ">" + esc(option.label) + "</option>").join("") + "</select></div>";
    const maxLengths = { name: 64, owner: 64, description: 180, title: 100, assignee: 64, actor: 64, note: 240, summary: 240 };
    const minLength = name === "summary" ? 6 : name === "title" || name === "description" ? 4 : 2;
    if (type === "textarea") return '<div class="form-field full"><label for="' + esc(name) + '">' + esc(label) + '</label><textarea name="' + esc(name) + '" id="' + esc(name) + '" minlength="' + minLength + '" maxlength="' + (maxLengths[name] || 240) + '" placeholder="' + esc(placeholder || "") + '" required>' + esc(value || "") + "</textarea></div>";
    const constraints = {
      latency_threshold_ms: ' min="50" max="10000" step="1"',
      error_threshold_pct: ' min="0.1" max="40" step="0.1"',
      slo_target: ' min="90" max="100" step="0.01"',
    };
    const validity = type === "number" ? constraints[name] || ' min="0" step="any"' : ' minlength="' + minLength + '" maxlength="' + (maxLengths[name] || 120) + '"';
    return '<div class="form-field"><label for="' + esc(name) + '">' + esc(label) + '</label><input name="' + esc(name) + '" id="' + esc(name) + '" type="' + esc(type) + '" value="' + esc(value == null ? "" : value) + '" placeholder="' + esc(placeholder || "") + '"' + validity + ' required /></div>';
  }

  const serviceOptions = () => (state.data.services || []).map((item) => ({ value: item.id, label: item.name + " · " + environmentLabel(item.environment) }));

  function showServiceForm(service) {
    if (service) {
      openModal({
        eyebrow: "Configuração do serviço",
        title: service.name,
        description: "Ajuste os limites que definem os sinais de atenção para este serviço.",
        submitLabel: "Salvar limites",
        body: '<label class="form-field"><span>Responsável</span><input value="' + esc(service.owner) + '" disabled /></label><label class="form-field"><span>Ambiente e criticidade</span><input value="' + esc(environmentLabel(service.environment) + " · " + criticalityLabel(service.criticality)) + '" disabled /></label>' +
          field("Latência máxima (ms)", "latency_threshold_ms", "number", service.latency_threshold_ms) +
          field("Taxa máxima de erros (%)", "error_threshold_pct", "number", service.error_threshold_pct) +
          field("Meta de disponibilidade (%)", "slo_target", "number", service.slo_target) +
          '<div class="form-field full"><span class="form-hint">Quando uma nova janela de métricas ultrapassar esses limites, a linha do tempo exibirá o sinal correspondente.</span></div>',
        onSubmit: async (form) => {
          await request("/api/services/" + encodeURIComponent(service.id) + "/thresholds", { method: "POST", body: JSON.stringify({ latency_threshold_ms: form.get("latency_threshold_ms"), error_threshold_pct: form.get("error_threshold_pct"), slo_target: form.get("slo_target") }) });
          toast("Limites do serviço atualizados.");
          await loadData({ showLoading: false });
        },
      });
      return;
    }
    const used = new Set(state.data.services.map((item)=>item.image_key));
    const available = IMAGE_OPTIONS.filter((option)=>option.key==="none" || !used.has(option.key));
    openModal({
      eyebrow: "SERVIÇO",
      title: "Cadastrar serviço",
      description: "Cadastre um serviço com ambiente, responsável e limites próprios.",
      submitLabel: "Adicionar serviço",
      body: field("Nome do serviço", "name", "text", "", "Ex.: Central de Mensagens") +
        field("Responsável", "owner", "text", "", "Nome da pessoa") +
        field("Ambiente", "environment", "select", "production", "", [{value:"production",label:"Produção"},{value:"staging",label:"Staging"},{value:"development",label:"Desenvolvimento"}]) +
        field("Criticidade", "criticality", "select", "medium", "", [{value:"critical",label:"Crítica"},{value:"high",label:"Alta"},{value:"medium",label:"Média"},{value:"low",label:"Baixa"}]) +
        field("Limite de latência (ms)", "latency_threshold_ms", "number", "500") +
        field("Limite de erros (%)", "error_threshold_pct", "number", "1.0") +
        field("Meta de disponibilidade (%)", "slo_target", "number", "99.9") +
        field("Imagem exclusiva", "image_key", "select", available[0] ? available[0].key : "none", "", available.map((option)=>({value:option.key,label:option.label}))) +
        field("Descrição", "description", "textarea", "", "Descreva o que este serviço atende.") +
        '<div class="form-field full"><span class="form-hint">As imagens já usadas são removidas das opções para evitar repetição.</span></div>',
      onSubmit: async (form) => {
        await request("/api/services", { method: "POST", body: JSON.stringify(Object.fromEntries(form.entries())) });
        toast("Serviço cadastrado com sucesso.");
        state.search = "";
        await loadData({ showLoading: false });
      },
    });
  }

  function showScenarioModal() {
    openModal({
      eyebrow: "CENÁRIOS OPERACIONAIS",
      title: "Gerar cenário operacional",
      description: "O cenário registra uma nova janela de métricas e atualiza a linha do tempo.",
      submitLabel: "Executar cenário",
      body: field("Tipo de cenário", "mode", "select", "degradation", "", [{value:"normal",label:"Operação normal"},{value:"degradation",label:"Degradação"},{value:"failure",label:"Falha"}]) +
        field("Aplicar ao serviço", "service_id", "select", "all", "", [{value:"all",label:"Escolher automaticamente"}, ...serviceOptions()]) +
        '<div class="form-field full"><span class="form-hint">Operação normal mantém os limites; degradação excede latência e erros; falha reduz a disponibilidade.</span></div>',
      onSubmit: async (form) => {
        const payload = Object.fromEntries(form.entries());
        if (payload.service_id === "all") delete payload.service_id;
        const result = await request("/api/scenarios", { method: "POST", body: JSON.stringify(payload) });
        const labels = { normal: "Operação normal", degradation: "Degradação", failure: "Falha" };
        const service = state.data.services.find((item)=>item.id===result.service_id);
        toast((labels[payload.mode] || "Cenário") + " criado para " + (service ? service.name : "um serviço") + ".");
        await loadData({ showLoading: false });
      },
    });
  }

  function showOpenIncident(eventId) {
    const event = state.data.events.find((item)=>item.id===eventId);
    if (!event) return;
    const service = state.data.services.find((item)=>item.id===event.service_id);
    const priority = event.severity==="critical" ? "P1" : event.severity==="warning" ? "P2" : "P3";
    openModal({
      eyebrow: "Resposta a falha",
      title: "Abrir incidente",
      description: "O registro será vinculado ao evento “" + event.title + "” de " + event.service_name + ".",
      submitLabel: "Abrir incidente",
      body: field("Título", "title", "text", event.title) +
        field("Prioridade", "priority", "select", priority, "", [{value:"P1",label:"P1 · Crítica"},{value:"P2",label:"P2 · Alta"},{value:"P3",label:"P3 · Moderada"},{value:"P4",label:"P4 · Baixa"}]) +
        field("Responsável", "assignee", "text", service ? service.owner : "Equipe de plantão") +
        field("Resumo inicial", "summary", "textarea", "Investigar o sinal: " + event.detail),
      onSubmit: async (form) => {
        await request("/api/events/" + encodeURIComponent(eventId) + "/incidents", { method: "POST", body: JSON.stringify(Object.fromEntries(form.entries())) });
        toast("Incidente aberto com histórico vinculado ao evento.");
        state.view = "incidents";
        await loadData({ showLoading: false });
      },
    });
  }

  function showIncidentAction(incidentId, action) {
    const incident = state.data.incidents.find((item)=>item.id===incidentId);
    if (!incident) return;
    const labels = { acknowledge: "Reconhecer incidente", assign: "Atribuir responsável", update: "Atualizar incidente", resolve: "Encerrar incidente" };
    const noteLabel = action === "resolve" ? "Resumo do encerramento" : action === "acknowledge" ? "Nota de reconhecimento" : "Atualização";
    const noteDefault = action === "acknowledge" ? "Responsável acionado e análise iniciada." : action === "resolve" ? "Cenário estabilizado e incidente encerrado." : "";
    const body = (action==="assign" ? field("Novo responsável", "assignee", "text", incident.assignee) : "") +
      field(noteLabel, "note", "textarea", noteDefault, action==="update" ? "Descreva a mudança ou próxima ação…" : "");
    openModal({
      eyebrow: incident.id + " · " + incident.service_name,
      title: labels[action] || "Atualizar incidente",
      description: incident.title,
      submitLabel: labels[action],
      body,
      onSubmit: async (form) => {
        await request("/api/incidents/" + encodeURIComponent(incidentId) + "/actions", { method: "POST", body: JSON.stringify({ ...Object.fromEntries(form.entries()), action }) });
        toast(action==="resolve" ? "Incidente encerrado e registrado." : action==="acknowledge" ? "Incidente reconhecido." : "Histórico atualizado.");
        await loadData({ showLoading: false });
      },
    });
  }

  function toast(message, error) {
    const region = document.querySelector("#toast-region");
    const item = document.createElement("div");
    item.className = "toast" + (error ? " error" : "");
    item.textContent = message;
    region.append(item);
    setTimeout(() => item.remove(), 3600);
  }

  main.addEventListener("click", (event) => {
    const target = event.target.closest("button");
    if (!target) return;
    if (target.id === "add-service") return showServiceForm();
    if (target.id === "scenario-open-inline") return showScenarioModal();
    if (target.dataset.goView) { state.view = target.dataset.goView; render(); return; }
    if (target.dataset.serviceDetails) {
      const service = state.data.services.find((item)=>item.id===target.dataset.serviceDetails);
      if (service) showServiceForm(service);
      return;
    }
    if (target.dataset.openIncident) return showOpenIncident(target.dataset.openIncident);
    if (target.dataset.incidentAction) return showIncidentAction(target.dataset.incidentId, target.dataset.incidentAction);
  });

  document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => {
    state.view = button.dataset.view;
    state.search = "";
    render();
    closeMobileNav();
    main.focus({ preventScroll: true });
  }));
  ["#filter-service", "#filter-environment", "#filter-severity", "#filter-range"].forEach((selector) => document.querySelector(selector).addEventListener("change", () => loadData({ showLoading: false })));
  document.querySelector("#refresh-button").addEventListener("click", () => loadData({ showLoading: false }));
  document.querySelector("#logout-button").addEventListener("click", async () => {
    const accessToken = window.PormenorAuth.getAccessToken();
    try {
      if (accessToken) await fetch(API + "/api/sessions/logout", { method: "POST", headers: { authorization: "Bearer " + accessToken } });
    } catch { /* A sessão local é encerrada mesmo quando a API está indisponível. */ }
    window.PormenorAuth.endSession();
    window.location.assign("/login.html");
  });
  document.querySelector("#scenario-open").addEventListener("click", showScenarioModal);
  document.querySelector("#mobile-menu").addEventListener("click", () => {
    const isOpen = document.querySelector("#sidebar").classList.contains("open");
    if (isOpen) closeMobileNav();
    else {
      document.querySelector("#sidebar").classList.add("open");
      document.querySelector("#mobile-scrim").classList.add("show");
      document.querySelector("#mobile-menu").setAttribute("aria-expanded", "true");
    }
  });
  document.querySelector("#mobile-scrim").addEventListener("click", closeMobileNav);
  function closeMobileNav() {
    document.querySelector("#sidebar").classList.remove("open");
    document.querySelector("#mobile-scrim").classList.remove("show");
    document.querySelector("#mobile-menu").setAttribute("aria-expanded", "false");
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeModal();
      closeMobileNav();
      return;
    }
    if (event.key !== "Tab") return;
    const dialog = modalRoot.querySelector('[role="dialog"]');
    if (!dialog) return;
    const focusable = [...dialog.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')];
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  initializePanel();
})();
