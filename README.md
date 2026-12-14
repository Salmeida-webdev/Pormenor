# Pormenor — Central de observabilidade

Aplicação para acompanhar saúde de serviços, indicadores, eventos, metas de disponibilidade e resposta a incidentes. Métricas e cenários são ilustrativos; a observação sobre esse contexto aparece no rodapé das páginas.

## Acesso e perfis

- **Administradora:** consulta e altera dados, configura serviços e acompanha incidentes.
- **Operação:** consulta e altera dados operacionais.
- **Observadora:** consulta os dados sem ações de alteração.

O login é validado pelo Worker. As senhas são armazenadas como hashes PBKDF2 no D1, e o login emite um token aleatório com validade de oito horas. A API confere o token e a permissão em cada solicitação; sair revoga a sessão no servidor.

Os três perfis pertencem ao mesmo espaço demonstrativo compartilhado. O projeto não implementa cadastro de organizações nem isolamento multiempresa; não use dados pessoais ou operacionais reais.

## Recursos

- Indicadores agregados e filtros por período, serviço, ambiente e gravidade.
- Cadastro de serviços e edição de limites de latência, erros e disponibilidade.
- Cenários de operação normal, degradação e falha com novos registros de métricas.
- Incidentes vinculados a eventos, com atribuição, reconhecimento, notas, encerramento e histórico.
- Ações de alteração ocultas para o perfil de consulta e bloqueadas também na API.

## Desenvolvimento local

Use Node.js 24 ou superior.

```bash
npm install
npm run db:local
npm run dev:api
```

Em outro terminal:

```bash
npm run dev:web
```

Abra `http://127.0.0.1:5173`. A API local usa o D1 local do Wrangler; os dados remotos não são alterados durante esses comandos.

Para percorrer a interface contra um banco SQLite isolado, use `npm run dev:api:test` no lugar de `npm run dev:api` e abra a prévia local em `http://127.0.0.1:4173`.

## Verificação

```bash
npm test
```

Os testes criam um banco SQLite isolado e cobrem login válido e inválido, sessão expirada e revogada, limite de tentativas, papéis, filtros, validações, cadastro e edição de serviço, cenários e todo o ciclo de incidentes. Eles não escrevem no D1 remoto.

## Estrutura

- `dist/`: landing, login, painel e assets estáticos.
- `worker/src/index.js`: API de sessão, observabilidade e incidentes.
- `worker/migrations/`: esquema, dados iniciais e contas de acesso.
- `tests/`: testes de integração do Worker usando `node:sqlite`.
- `scripts/serve-static.mjs`: servidor estático local.
- `wrangler.toml`: Worker `pormenor-api` e banco D1 `pormenor-demo`.

O site público é servido pelo Netlify; a API e o banco ficam na Cloudflare. A origem do ChatGPT Sites não está autorizada pela API de produção. As credenciais exibidas na seleção de perfis são fictícias e existem apenas para a demonstração.
