UPDATE services
SET description = CASE id
  WHEN 'svc-orders' THEN 'Recebe solicitações, coordena pagamentos e confirma os pedidos.'
  WHEN 'svc-identity' THEN 'Controla a autenticação de sessão e a validação de permissões.'
  WHEN 'svc-catalog' THEN 'Disponibiliza busca, catálogo e consulta de itens.'
  WHEN 'svc-mobility' THEN 'Publica linhas, pontos e horários de transporte urbano.'
  WHEN 'svc-stream' THEN 'Transporta eventos entre serviços e consumidores internos.'
  WHEN 'svc-analytics' THEN 'Consolida indicadores para relatórios e análises operacionais.'
  ELSE description
END
WHERE id IN ('svc-orders','svc-identity','svc-catalog','svc-mobility','svc-stream','svc-analytics');

UPDATE services
SET description = 'Serviço registrado pela equipe para acompanhamento operacional.'
WHERE lower(description) LIKE '%demo%'
   OR lower(description) LIKE '%demonstr%'
   OR lower(description) LIKE '%simul%'
   OR lower(description) LIKE '%fict%';

UPDATE events
SET title = CASE scenario
    WHEN 'normal' THEN 'Janela estável'
    WHEN 'degradation' THEN 'Limites ultrapassados'
    WHEN 'failure' THEN 'Indisponibilidade crítica'
    ELSE 'Evento registrado'
  END,
  detail = CASE scenario
    WHEN 'normal' THEN 'As métricas permaneceram abaixo dos limites configurados.'
    WHEN 'degradation' THEN 'A latência e a taxa de erros ultrapassaram os limites configurados.'
    WHEN 'failure' THEN 'A disponibilidade caiu abaixo da meta após a elevação da taxa de erros.'
    ELSE 'O evento foi registrado na linha do tempo.'
  END
WHERE lower(title || ' ' || detail) LIKE '%demo%'
   OR lower(title || ' ' || detail) LIKE '%demonstr%'
   OR lower(title || ' ' || detail) LIKE '%simul%'
   OR lower(title || ' ' || detail) LIKE '%fict%';

UPDATE incidents
SET summary = CASE event_id
    WHEN 'evt-2026-041' THEN 'A indisponibilidade reduziu a disponibilidade da API de horários.'
    WHEN 'evt-2026-040' THEN 'Investigar o aumento de latência observado nas últimas janelas.'
    ELSE 'Incidente associado ao evento de origem.'
  END
WHERE lower(summary) LIKE '%demo%'
   OR lower(summary) LIKE '%demonstr%'
   OR lower(summary) LIKE '%simul%'
   OR lower(summary) LIKE '%fict%';

UPDATE incident_activity
SET actor = 'Sistema'
WHERE lower(actor) LIKE '%demo%'
   OR lower(actor) LIKE '%demonstr%'
   OR lower(actor) LIKE '%simul%'
   OR lower(actor) LIKE '%fict%';

UPDATE incident_activity
SET note = CASE action
    WHEN 'opened' THEN 'Incidente aberto a partir do evento associado.'
    WHEN 'acknowledge' THEN 'Responsável acionado e análise iniciada.'
    ELSE 'Registro atualizado pela equipe.'
  END
WHERE lower(note) LIKE '%demo%'
   OR lower(note) LIKE '%demonstr%'
   OR lower(note) LIKE '%simul%'
   OR lower(note) LIKE '%fict%';
