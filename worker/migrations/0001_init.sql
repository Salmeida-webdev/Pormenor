PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS demo_seed_state (
  seed_key TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  environment TEXT NOT NULL CHECK (environment IN ('production','staging','development')),
  owner TEXT NOT NULL,
  criticality TEXT NOT NULL CHECK (criticality IN ('critical','high','medium','low')),
  slo_target REAL NOT NULL DEFAULT 99.9,
  latency_threshold_ms INTEGER NOT NULL DEFAULT 500,
  error_threshold_pct REAL NOT NULL DEFAULT 1.0,
  status TEXT NOT NULL DEFAULT 'healthy' CHECK (status IN ('healthy','degraded','down')),
  image_key TEXT NOT NULL DEFAULT 'fiber',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS metric_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  recorded_at TEXT NOT NULL,
  window_minutes INTEGER NOT NULL DEFAULT 60,
  latency_ms REAL NOT NULL,
  error_rate_pct REAL NOT NULL,
  request_count INTEGER NOT NULL,
  availability_pct REAL NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('healthy','degraded','down'))
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
  event_type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  scenario TEXT NOT NULL DEFAULT 'normal',
  incident_id TEXT
);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL UNIQUE REFERENCES events(id),
  title TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('P1','P2','P3','P4')),
  assignee TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','acknowledged','resolved')),
  summary TEXT NOT NULL DEFAULT '',
  opened_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  acknowledged_at TEXT,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS incident_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  assignee TEXT,
  status TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_metrics_service_time ON metric_points(service_id, recorded_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_metrics_service_window_unique ON metric_points(service_id, recorded_at, window_minutes);
CREATE INDEX IF NOT EXISTS idx_events_time ON events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_service_time ON events(service_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_status_time ON incidents(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_incident_time ON incident_activity(incident_id, created_at DESC);

INSERT OR IGNORE INTO services
(id,name,slug,description,environment,owner,criticality,slo_target,latency_threshold_ms,error_threshold_pct,status,image_key,created_at,updated_at)
VALUES
('svc-orders','Núcleo de Pedidos','nucleo-de-pedidos','Recebe solicitações, coordena pagamentos e confirma os pedidos.','production','Marina Costa','critical',99.95,450,1.0,'healthy','checkout',strftime('%Y-%m-%dT%H:%M:%fZ','now','-140 days'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('svc-identity','Chave de Acesso','chave-de-acesso','Controla a autenticação de sessão e a validação de permissões.','production','Caio Nunes','high',99.9,350,0.8,'degraded','identity',strftime('%Y-%m-%dT%H:%M:%fZ','now','-112 days'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('svc-catalog','Catálogo Vivo','catalogo-vivo','Disponibiliza busca, catálogo e consulta de itens.','staging','Luiza Tavares','high',99.9,500,1.2,'healthy','warehouse',strftime('%Y-%m-%dT%H:%M:%fZ','now','-96 days'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('svc-mobility','Rota Urbana','rota-urbana','Publica linhas, pontos e horários de transporte urbano.','production','Rafael Moura','medium',99.5,700,2.0,'down','mobility',strftime('%Y-%m-%dT%H:%M:%fZ','now','-72 days'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('svc-stream','Sinal de Eventos','sinal-de-eventos','Transporta eventos entre serviços e consumidores internos.','production','Iara Freitas','medium',99.9,300,0.7,'healthy','fiber',strftime('%Y-%m-%dT%H:%M:%fZ','now','-54 days'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('svc-analytics','Lente Analítica','lente-analitica','Consolida indicadores para relatórios e análises operacionais.','development','Davi Rocha','low',99.0,900,2.5,'degraded','analytics',strftime('%Y-%m-%dT%H:%M:%fZ','now','-35 days'),strftime('%Y-%m-%dT%H:%M:%fZ','now'));

WITH RECURSIVE slots(n) AS (
  SELECT 0 UNION ALL SELECT n + 1 FROM slots WHERE n < 239
)
INSERT OR IGNORE INTO metric_points(service_id,recorded_at,window_minutes,latency_ms,error_rate_pct,request_count,availability_pct,status)
SELECT s.id,
  strftime('%Y-%m-%dT%H:%M:%fZ','now',printf('-%d hours',(239-slots.n)*3)),
  180,
  CASE
    WHEN s.id='svc-identity' AND slots.n>=235 THEN 720 + ((slots.n*17)%110)
    WHEN s.id='svc-mobility' AND slots.n>=238 THEN 2100 + ((slots.n*23)%500)
    WHEN s.id='svc-analytics' AND slots.n>=236 THEN 1050 + ((slots.n*19)%180)
    WHEN s.id='svc-orders' THEN 145 + ((slots.n*13)%95)
    WHEN s.id='svc-identity' THEN 185 + ((slots.n*17)%120)
    WHEN s.id='svc-catalog' THEN 230 + ((slots.n*11)%145)
    WHEN s.id='svc-mobility' THEN 390 + ((slots.n*23)%220)
    WHEN s.id='svc-stream' THEN 78 + ((slots.n*7)%70)
    ELSE 460 + ((slots.n*19)%300)
  END,
  CASE
    WHEN s.id='svc-identity' AND slots.n>=235 THEN 3.2 + ((slots.n*3)%15)/10.0
    WHEN s.id='svc-mobility' AND slots.n>=238 THEN 16.0 + ((slots.n*7)%30)/10.0
    WHEN s.id='svc-analytics' AND slots.n>=236 THEN 3.1 + ((slots.n*5)%12)/10.0
    WHEN s.id='svc-orders' THEN 0.15 + ((slots.n*3)%8)/100.0
    WHEN s.id='svc-identity' THEN 0.25 + ((slots.n*5)%12)/100.0
    WHEN s.id='svc-catalog' THEN 0.3 + ((slots.n*7)%14)/100.0
    WHEN s.id='svc-mobility' THEN 0.45 + ((slots.n*11)%40)/100.0
    WHEN s.id='svc-stream' THEN 0.12 + ((slots.n*13)%9)/100.0
    ELSE 0.7 + ((slots.n*17)%35)/100.0
  END,
  520 + ((slots.n*29 + length(s.id)*17)%1480),
  CASE
    WHEN s.id='svc-mobility' AND slots.n>=238 THEN 78.0
    WHEN s.id='svc-identity' AND slots.n>=235 THEN 98.6
    WHEN s.id='svc-analytics' AND slots.n>=236 THEN 98.9
    WHEN s.id='svc-orders' THEN 99.99
    WHEN s.id='svc-catalog' THEN 99.97
    WHEN s.id='svc-stream' THEN 99.99
    ELSE 99.92
  END,
  CASE
    WHEN s.id='svc-mobility' AND slots.n>=238 THEN 'down'
    WHEN s.id='svc-identity' AND slots.n>=235 THEN 'degraded'
    WHEN s.id='svc-analytics' AND slots.n>=236 THEN 'degraded'
    ELSE 'healthy'
  END
FROM slots CROSS JOIN services s
WHERE NOT EXISTS(SELECT 1 FROM demo_seed_state WHERE seed_key='initial-v1');

INSERT OR IGNORE INTO events(id,service_id,title,detail,severity,event_type,created_at,scenario) VALUES
('evt-2026-041','svc-mobility','Falha no cálculo de horários','A taxa de erro ultrapassou o limite e reduziu a disponibilidade da API.','critical','availability_drop',strftime('%Y-%m-%dT%H:%M:%fZ','now','-31 minutes'),'failure'),
('evt-2026-040','svc-identity','Latência acima do limite','O tempo de resposta do fluxo de sessão ultrapassou o limite configurado em 5 janelas consecutivas.','warning','latency_threshold',strftime('%Y-%m-%dT%H:%M:%fZ','now','-54 minutes'),'degradation'),
('evt-2026-039','svc-analytics','Aumento de erros no agregador','A taxa de erros ficou acima do limite definido para o serviço.','warning','error_threshold',strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 hours'),'degradation'),
('evt-2026-038','svc-orders','Recuperação confirmada','As métricas voltaram à faixa esperada após uma breve oscilação.','info','recovery',strftime('%Y-%m-%dT%H:%M:%fZ','now','-4 hours'),'normal'),
('evt-2026-037','svc-stream','Janela de operação estável','Todas as métricas permanecem abaixo dos limites configurados.','info','healthy_window',strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 hours'),'normal'),
('evt-2026-036','svc-catalog','Pico de consulta encerrado','A fila de consultas do catálogo voltou ao padrão de operação.','info','recovery',strftime('%Y-%m-%dT%H:%M:%fZ','now','-12 hours'),'normal');

INSERT OR IGNORE INTO incidents(id,service_id,event_id,title,priority,assignee,status,summary,opened_at,updated_at,acknowledged_at,resolved_at) VALUES
('INC-2026-041','svc-mobility','evt-2026-041','Horários indisponíveis na Rota Urbana','P1','Rafael Moura','acknowledged','A indisponibilidade reduziu a disponibilidade da API de horários.',strftime('%Y-%m-%dT%H:%M:%fZ','now','-27 minutes'),strftime('%Y-%m-%dT%H:%M:%fZ','now','-18 minutes'),strftime('%Y-%m-%dT%H:%M:%fZ','now','-18 minutes'),NULL),
('INC-2026-040','svc-identity','evt-2026-040','Atraso no fluxo de sessão','P2','Caio Nunes','open','Investigar o aumento de latência observado nas últimas janelas.',strftime('%Y-%m-%dT%H:%M:%fZ','now','-48 minutes'),strftime('%Y-%m-%dT%H:%M:%fZ','now','-48 minutes'),NULL,NULL);

UPDATE events SET incident_id='INC-2026-041' WHERE id='evt-2026-041' AND EXISTS(SELECT 1 FROM incidents WHERE id='INC-2026-041');

INSERT INTO incident_activity(incident_id,action,actor,note,assignee,status,created_at)
SELECT 'INC-2026-041','opened','Sistema','Incidente aberto a partir do evento EVT-2026-041.','Rafael Moura','open',strftime('%Y-%m-%dT%H:%M:%fZ','now','-27 minutes')
WHERE NOT EXISTS(SELECT 1 FROM incident_activity WHERE incident_id='INC-2026-041' AND action='opened');
INSERT INTO incident_activity(incident_id,action,actor,note,assignee,status,created_at)
SELECT 'INC-2026-041','acknowledged','Rafael Moura','Reconheceu o incidente e iniciou a análise do evento.','Rafael Moura','acknowledged',strftime('%Y-%m-%dT%H:%M:%fZ','now','-18 minutes')
WHERE NOT EXISTS(SELECT 1 FROM incident_activity WHERE incident_id='INC-2026-041' AND action='acknowledged');
INSERT INTO incident_activity(incident_id,action,actor,note,assignee,status,created_at)
SELECT 'INC-2026-040','opened','Sistema','Incidente aberto a partir do evento EVT-2026-040.','Caio Nunes','open',strftime('%Y-%m-%dT%H:%M:%fZ','now','-48 minutes')
WHERE NOT EXISTS(SELECT 1 FROM incident_activity WHERE incident_id='INC-2026-040' AND action='opened');

INSERT OR IGNORE INTO demo_seed_state(seed_key) VALUES ('initial-v1');
