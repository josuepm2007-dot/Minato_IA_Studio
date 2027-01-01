# Inventario de rutas HTTP — MINATO Beta

Generado por `node scripts/route-inventory.mjs` (Fase 3, 2026-12-27). No editar a mano: regenerar con el script y verificar con `--check`.

## Resumen

- Rutas declaradas: **414** (DELETE 21, GET 150, PATCH 9, POST 231, PUT 3).
- admin: **2**
- autenticada: **400**
- pública: **9**
- token: **3**
- Middleware con token propio fuera del conteo: `ALL /live-preview/*` (token de vista previa firmado, TTL 2 h, aislamiento por proyecto; `createLivePreviewMiddleware` en `server/routes/liveStudio.ts`).
- Estáticos/SPA en producción: `express.static(dist)` + fallback HTML, públicos por diseño (la API sigue tras `requireApiSession`).

## Excepciones públicas documentadas

| Método | Ruta | Razón |
|---|---|---|
| GET | `*` | Fallback de la SPA en producción; la API sigue tras requireApiSession. |
| GET | `/` | SPA pública; el desafío de arranque se emite en el HTML. |
| GET | `/@vite/client` | Cliente HMR de Vite, solo en desarrollo; no expone datos de la API. |
| POST | `/api/auth/firebase` | Login: verifica el ID token de Firebase antes de emitir sesión. |
| POST | `/api/auth/logout` | Logout idempotente: revoca la sesión presentada, si existe. |
| GET | `/api/auth/session` | Consulta de sesión: responde 401 si no hay sesión válida. |
| POST | `/api/auth/session` | Login local: exige desafío de arranque de un solo uso o credencial admin. |
| GET | `/api/health` | Salud/versión sin datos sensibles; necesaria antes de autenticar. |
| GET | `/index.html` | SPA pública; el desafío de arranque se emite en el HTML. |

## Rutas con token propio (sin sesión de navegador)

| Método | Ruta | Autenticación | Origen |
|---|---|---|---|
| POST | `/api/local-bridge/agent/poll` | token Bearer propio del puente local | server/localBridge.ts:584 |
| POST | `/api/local-bridge/agent/respond` | token Bearer propio del puente local | server/localBridge.ts:596 |
| POST | `/api/local-bridge/agent/stream` | token Bearer propio del puente local | server/localBridge.ts:607 |

## Todas las rutas

| Método | Ruta | Autenticación | Origen |
|---|---|---|---|
| GET | `*` | pública | server.ts:1045 |
| GET | `/` | pública | server.ts:1004 |
| GET | `/@vite/client` | pública | server.ts:956 |
| POST | `/api/agent/analyze` | autenticada | server/routes/agent.ts:100 |
| POST | `/api/agent/analyze-syntax` | autenticada | server/routes/agent.ts:641 |
| POST | `/api/agent/apply` | autenticada | server/routes/agent.ts:475 |
| POST | `/api/agent/apply-all` | autenticada | server/routes/agent.ts:511 |
| GET | `/api/agent/audit` | autenticada | server/routes/agent.ts:658 |
| POST | `/api/agent/autonomous` | autenticada | server/routes/agent.ts:332 |
| POST | `/api/agent/command` | autenticada | server/routes/agent.ts:552 |
| POST | `/api/agent/diagnose` | autenticada | server/routes/agent.ts:249 |
| POST | `/api/agent/preview` | autenticada | server/routes/agent.ts:441 |
| POST | `/api/agent/propose` | autenticada | server/routes/agent.ts:170 |
| POST | `/api/agent/tests` | autenticada | server/routes/agent.ts:614 |
| GET | `/api/agents` | autenticada | server/routes/globalChat.ts:280 |
| POST | `/api/agents` | autenticada | server/routes/globalChat.ts:285 |
| DELETE | `/api/agents/:id` | autenticada | server/routes/globalChat.ts:317 |
| POST | `/api/approvals/confirm` | autenticada | server.ts:621 |
| POST | `/api/auth/firebase` | pública | server.ts:466 |
| POST | `/api/auth/logout` | pública | server.ts:578 |
| GET | `/api/auth/session` | pública | server.ts:434 |
| POST | `/api/auth/session` | pública | server.ts:511 |
| POST | `/api/autonomous/acp/cancel` | autenticada | server/routes/autonomous.ts:1135 |
| GET | `/api/autonomous/acp/compatibility` | autenticada | server/routes/autonomous.ts:1131 |
| GET | `/api/autonomous/activity` | autenticada | server/routes/autonomous.ts:1239 |
| GET | `/api/autonomous/approvals` | autenticada | server/routes/autonomous.ts:465 |
| GET | `/api/autonomous/approvals/:id` | autenticada | server/routes/autonomous.ts:483 |
| POST | `/api/autonomous/approvals/:id/resolve` | autenticada | server/routes/autonomous.ts:497 |
| GET | `/api/autonomous/audit-events` | autenticada | server/routes/autonomous.ts:1233 |
| GET | `/api/autonomous/audit/repos` | autenticada | server/routes/autonomous.ts:440 |
| POST | `/api/autonomous/browser/action` | autenticada | server/routes/autonomous.ts:654 |
| POST | `/api/autonomous/browser/endpoints` | autenticada | server/routes/autonomous.ts:668 |
| POST | `/api/autonomous/browser/open` | autenticada | server/routes/autonomous.ts:638 |
| GET | `/api/autonomous/browser/policy` | autenticada | server/routes/autonomous.ts:701 |
| POST | `/api/autonomous/browser/policy` | autenticada | server/routes/autonomous.ts:705 |
| DELETE | `/api/autonomous/browser/policy/:domain` | autenticada | server/routes/autonomous.ts:715 |
| POST | `/api/autonomous/browser/research` | autenticada | server/routes/autonomous.ts:686 |
| GET | `/api/autonomous/browser/status` | autenticada | server/routes/autonomous.ts:627 |
| DELETE | `/api/autonomous/browser/tabs/:tabId` | autenticada | server/routes/autonomous.ts:680 |
| GET | `/api/autonomous/budgets` | autenticada | server/routes/autonomous.ts:1282 |
| PUT | `/api/autonomous/budgets/config` | autenticada | server/routes/autonomous.ts:1300 |
| POST | `/api/autonomous/budgets/reset-stop` | autenticada | server/routes/autonomous.ts:1312 |
| POST | `/api/autonomous/computer-use/action` | autenticada | server/routes/autonomous.ts:598 |
| GET | `/api/autonomous/computer-use/probe` | autenticada | server/routes/autonomous.ts:592 |
| POST | `/api/autonomous/computer-use/worker-connect` | autenticada | server/routes/autonomous.ts:614 |
| GET | `/api/autonomous/computer-use/worker-status` | autenticada | server/routes/autonomous.ts:609 |
| GET | `/api/autonomous/dashboard` | autenticada | server/routes/autonomous.ts:219 |
| GET | `/api/autonomous/events` | autenticada | server/routes/autonomous.ts:382 |
| POST | `/api/autonomous/execute` | autenticada | server/routes/autonomous.ts:241 |
| GET | `/api/autonomous/governor` | autenticada | server/routes/autonomous.ts:300 |
| POST | `/api/autonomous/governor/panic` | autenticada | server/routes/autonomous.ts:335 |
| POST | `/api/autonomous/governor/pause` | autenticada | server/routes/autonomous.ts:323 |
| POST | `/api/autonomous/governor/queue` | autenticada | server/routes/autonomous.ts:341 |
| DELETE | `/api/autonomous/governor/queue/:id` | autenticada | server/routes/autonomous.ts:365 |
| POST | `/api/autonomous/governor/resume` | autenticada | server/routes/autonomous.ts:329 |
| POST | `/api/autonomous/governor/seen` | autenticada | server/routes/autonomous.ts:375 |
| PUT | `/api/autonomous/governor/settings` | autenticada | server/routes/autonomous.ts:309 |
| POST | `/api/autonomous/intent-preview` | autenticada | server/routes/autonomous.ts:235 |
| GET | `/api/autonomous/memory` | autenticada | server/routes/autonomous.ts:1166 |
| POST | `/api/autonomous/memory` | autenticada | server/routes/autonomous.ts:1195 |
| DELETE | `/api/autonomous/memory/:id` | autenticada | server/routes/autonomous.ts:1206 |
| GET | `/api/autonomous/multiagent/runs` | autenticada | server/routes/autonomous.ts:1125 |
| POST | `/api/autonomous/profile` | autenticada | server/routes/autonomous.ts:224 |
| GET | `/api/autonomous/providers/availability` | autenticada | server/routes/autonomous.ts:1396 |
| POST | `/api/autonomous/providers/availability/probe` | autenticada | server/routes/autonomous.ts:1409 |
| GET | `/api/autonomous/providers/recovery` | autenticada | server/routes/autonomous.ts:1343 |
| POST | `/api/autonomous/providers/recovery/circuit-reset` | autenticada | server/routes/autonomous.ts:1378 |
| PUT | `/api/autonomous/providers/recovery/policy` | autenticada | server/routes/autonomous.ts:1366 |
| GET | `/api/autonomous/recovery-context` | autenticada | server/routes/autonomous.ts:776 |
| GET | `/api/autonomous/skills/lifecycle` | autenticada | server/routes/autonomous.ts:1119 |
| POST | `/api/autonomous/stop` | autenticada | server/routes/autonomous.ts:266 |
| GET | `/api/autonomous/tasks` | autenticada | server/routes/autonomous.ts:1217 |
| GET | `/api/autonomous/tasks/:taskId/receipt` | autenticada | server/routes/autonomous.ts:1223 |
| GET | `/api/autonomous/tools` | autenticada | server/routes/autonomous.ts:998 |
| POST | `/api/autonomous/tools/custom` | autenticada | server/routes/autonomous.ts:1145 |
| POST | `/api/autonomous/tools/dispatch` | autenticada | server/routes/autonomous.ts:1071 |
| GET | `/api/autonomous/tools/executions` | autenticada | server/routes/autonomous.ts:1113 |
| GET | `/api/autonomous/tools/readiness` | autenticada | server/routes/autonomous.ts:1018 |
| POST | `/api/autonomous/tools/select` | autenticada | server/routes/autonomous.ts:1029 |
| GET | `/api/autonomous/tools/universal` | autenticada | server/routes/autonomous.ts:1012 |
| GET | `/api/autonomous/workflows` | autenticada | server/routes/autonomous.ts:721 |
| POST | `/api/autonomous/workflows` | autenticada | server/routes/autonomous.ts:731 |
| DELETE | `/api/autonomous/workflows/:id` | autenticada | server/routes/autonomous.ts:746 |
| POST | `/api/autonomous/workflows/:id/run` | autenticada | server/routes/autonomous.ts:790 |
| POST | `/api/autonomous/workflows/organize/execute` | autenticada | server/routes/autonomous.ts:953 |
| POST | `/api/autonomous/workflows/organize/propose` | autenticada | server/routes/autonomous.ts:913 |
| POST | `/api/autonomous/workflows/record/start` | autenticada | server/routes/autonomous.ts:886 |
| POST | `/api/autonomous/workflows/record/step` | autenticada | server/routes/autonomous.ts:892 |
| POST | `/api/autonomous/workflows/record/stop` | autenticada | server/routes/autonomous.ts:903 |
| POST | `/api/autonomous/workflows/recover-overdue` | autenticada | server/routes/autonomous.ts:761 |
| POST | `/api/autonomous/workflows/runs/:runId/resume` | autenticada | server/routes/autonomous.ts:836 |
| GET | `/api/autonomous/workflows/scheduler` | autenticada | server/routes/autonomous.ts:756 |
| GET | `/api/backups` | autenticada | server/routes/workspace.ts:2168 |
| POST | `/api/backups/restore` | autenticada | server/routes/workspace.ts:2201 |
| POST | `/api/backups/restore-bulk` | autenticada | server/routes/workspace.ts:2243 |
| POST | `/api/chat/stream` | autenticada | server/routes/chat.ts:402 |
| GET | `/api/conversations` | autenticada | server/routes/chat.ts:116 |
| POST | `/api/conversations` | autenticada | server/routes/chat.ts:136 |
| DELETE | `/api/conversations/:id` | autenticada | server/routes/chat.ts:233 |
| PATCH | `/api/conversations/:id` | autenticada | server/routes/chat.ts:160 |
| GET | `/api/conversations/:id/messages` | autenticada | server/routes/chat.ts:249 |
| POST | `/api/conversations/:id/restore` | autenticada | server/routes/chat.ts:217 |
| POST | `/api/conversations/:id/trash` | autenticada | server/routes/chat.ts:201 |
| GET | `/api/credentials/audit` | autenticada | server/routes/providers.ts:70 |
| POST | `/api/credentials/seal` | autenticada | server/routes/providers.ts:84 |
| GET | `/api/credentials/status` | autenticada | server/routes/providers.ts:47 |
| GET | `/api/documents` | autenticada | server/routes/studio.ts:158 |
| POST | `/api/documents` | autenticada | server/routes/studio.ts:167 |
| DELETE | `/api/documents/:id` | autenticada | server/routes/studio.ts:382 |
| PATCH | `/api/documents/:id` | autenticada | server/routes/studio.ts:215 |
| GET | `/api/documents/:id/download` | autenticada | server/routes/studio.ts:323 |
| POST | `/api/documents/:id/restore` | autenticada | server/routes/studio.ts:280 |
| GET | `/api/documents/:id/versions` | autenticada | server/routes/studio.ts:264 |
| GET | `/api/engineering/bus` | autenticada | server/routes/engineering.ts:994 |
| GET | `/api/engineering/capabilities` | autenticada | server/routes/engineering.ts:1012 |
| POST | `/api/engineering/capabilities/:id/self-test` | autenticada | server/routes/engineering.ts:1037 |
| POST | `/api/engineering/capabilities/resolve` | autenticada | server/routes/engineering.ts:1016 |
| GET | `/api/engineering/evaluations` | autenticada | server/routes/engineering.ts:695 |
| POST | `/api/engineering/evaluations/run-suite` | autenticada | server/routes/engineering.ts:703 |
| GET | `/api/engineering/extensions` | autenticada | server/routes/engineering.ts:1079 |
| POST | `/api/engineering/extensions` | autenticada | server/routes/engineering.ts:1085 |
| DELETE | `/api/engineering/extensions/:id` | autenticada | server/routes/engineering.ts:1122 |
| POST | `/api/engineering/extensions/:id/toggle` | autenticada | server/routes/engineering.ts:1102 |
| GET | `/api/engineering/learnings` | autenticada | server/routes/engineering.ts:508 |
| PATCH | `/api/engineering/learnings/:id` | autenticada | server/routes/engineering.ts:559 |
| POST | `/api/engineering/learnings/:id/approve` | autenticada | server/routes/engineering.ts:616 |
| POST | `/api/engineering/learnings/:id/evaluate` | autenticada | server/routes/engineering.ts:592 |
| POST | `/api/engineering/learnings/:id/reject` | autenticada | server/routes/engineering.ts:645 |
| POST | `/api/engineering/learnings/:id/revert` | autenticada | server/routes/engineering.ts:670 |
| POST | `/api/engineering/learnings/record` | autenticada | server/routes/engineering.ts:526 |
| GET | `/api/engineering/overview` | autenticada | server/routes/engineering.ts:168 |
| POST | `/api/engineering/persistence/backup` | autenticada | server/routes/engineering.ts:945 |
| GET | `/api/engineering/persistence/health` | autenticada | server/routes/engineering.ts:931 |
| POST | `/api/engineering/persistence/rollback` | autenticada | server/routes/engineering.ts:963 |
| POST | `/api/engineering/preflight` | autenticada | server/routes/engineering.ts:1053 |
| GET | `/api/engineering/quality-gates` | autenticada | server/routes/engineering.ts:714 |
| POST | `/api/engineering/quality-gates` | autenticada | server/routes/engineering.ts:723 |
| POST | `/api/engineering/security-audit` | autenticada | server/routes/engineering.ts:751 |
| GET | `/api/engineering/skills` | autenticada | server/routes/engineering.ts:361 |
| POST | `/api/engineering/skills` | autenticada | server/routes/engineering.ts:368 |
| POST | `/api/engineering/skills/:id/approve-proposal` | autenticada | server/routes/engineering.ts:412 |
| POST | `/api/engineering/skills/:id/reject-proposal` | autenticada | server/routes/engineering.ts:421 |
| POST | `/api/engineering/skills/:id/status` | autenticada | server/routes/engineering.ts:430 |
| POST | `/api/engineering/skills/:id/test` | autenticada | server/routes/engineering.ts:449 |
| GET | `/api/engineering/skills/export` | autenticada | server/routes/engineering.ts:458 |
| POST | `/api/engineering/skills/import` | autenticada | server/routes/engineering.ts:462 |
| POST | `/api/engineering/skills/proposals` | autenticada | server/routes/engineering.ts:396 |
| GET | `/api/engineering/workflows` | autenticada | server/routes/engineering.ts:194 |
| POST | `/api/engineering/workflows/run` | autenticada | server/routes/engineering.ts:201 |
| POST | `/api/engineering/workflows/runs/:runId/cancel` | autenticada | server/routes/engineering.ts:351 |
| POST | `/api/engineering/workflows/runs/:runId/pause` | autenticada | server/routes/engineering.ts:333 |
| POST | `/api/engineering/workflows/runs/:runId/resume` | autenticada | server/routes/engineering.ts:342 |
| GET | `/api/engineering/worktrees` | autenticada | server/routes/engineering.ts:776 |
| POST | `/api/engineering/worktrees/cleanup` | autenticada | server/routes/engineering.ts:903 |
| POST | `/api/engineering/worktrees/create` | autenticada | server/routes/engineering.ts:803 |
| POST | `/api/engineering/worktrees/diff` | autenticada | server/routes/engineering.ts:829 |
| POST | `/api/engineering/worktrees/merge` | autenticada | server/routes/engineering.ts:856 |
| GET | `/api/files/:id` | autenticada | server/routes/chat.ts:387 |
| POST | `/api/files/analyze` | autenticada | server/routes/chat.ts:267 |
| GET | `/api/formats` | autenticada | server/routes/chat.ts:263 |
| GET | `/api/global-chat/active-runs` | autenticada | server/routes/globalChat.ts:796 |
| POST | `/api/global-chat/apply-run` | autenticada | server/routes/globalChat.ts:1261 |
| POST | `/api/global-chat/apply-run/preview` | autenticada | server/routes/globalChat.ts:1242 |
| GET | `/api/global-chat/audit-isolation` | autenticada | server/routes/globalChat.ts:357 |
| POST | `/api/global-chat/autonomous-execute` | autenticada | server/routes/globalChat.ts:1369 |
| POST | `/api/global-chat/autonomous-plan` | autenticada | server/routes/globalChat.ts:1300 |
| POST | `/api/global-chat/cancel` | autenticada | server/routes/globalChat.ts:982 |
| GET | `/api/global-chat/continuity-memory` | autenticada | server/routes/globalChat.ts:1621 |
| POST | `/api/global-chat/continuity-memory/note` | autenticada | server/routes/globalChat.ts:1714 |
| POST | `/api/global-chat/continuity-memory/verify` | autenticada | server/routes/globalChat.ts:1671 |
| POST | `/api/global-chat/live-note` | autenticada | server/routes/globalChat.ts:1222 |
| POST | `/api/global-chat/new-project` | autenticada | server/routes/globalChat.ts:380 |
| GET | `/api/global-chat/operational-memory` | autenticada | server/routes/globalChat.ts:1434 |
| POST | `/api/global-chat/operational-memory` | autenticada | server/routes/globalChat.ts:1510 |
| POST | `/api/global-chat/pause` | autenticada | server/routes/globalChat.ts:1001 |
| POST | `/api/global-chat/projects/:projectId/backup-retry` | autenticada | server/routes/globalChat.ts:466 |
| GET | `/api/global-chat/repairs/incremental` | autenticada | server/routes/globalChat.ts:1559 |
| POST | `/api/global-chat/reset` | autenticada | server/routes/globalChat.ts:616 |
| POST | `/api/global-chat/resume` | autenticada | server/routes/globalChat.ts:1144 |
| POST | `/api/global-chat/resume-live` | autenticada | server/routes/globalChat.ts:1014 |
| POST | `/api/global-chat/routing-preview` | autenticada | server/routes/globalChat.ts:869 |
| GET | `/api/global-chat/runs/:runId/bus` | autenticada | server/routes/globalChat.ts:1027 |
| GET | `/api/global-chat/runs/:runId/certification` | autenticada | server/routes/globalChat.ts:1059 |
| POST | `/api/global-chat/runs/:runId/decision` | autenticada | server/routes/globalChat.ts:1111 |
| GET | `/api/global-chat/runs/:runId/events` | autenticada | server/routes/globalChat.ts:816 |
| GET | `/api/global-chat/runs/:runId/progressive-repair` | autenticada | server/routes/globalChat.ts:1574 |
| GET | `/api/global-chat/runs/:runId/report` | autenticada | server/routes/globalChat.ts:1043 |
| GET | `/api/global-chat/runs/:runId/telemetry` | autenticada | server/routes/globalChat.ts:1070 |
| POST | `/api/global-chat/select-project` | autenticada | server/routes/globalChat.ts:488 |
| POST | `/api/global-chat/stream` | autenticada | server/routes/globalChat.ts:707 |
| GET | `/api/global-chat/sync-context` | autenticada | server/routes/globalChat.ts:1585 |
| GET | `/api/global-chat/telemetry/compare` | autenticada | server/routes/globalChat.ts:1091 |
| GET | `/api/global-chat/telemetry/history` | autenticada | server/routes/globalChat.ts:1081 |
| GET | `/api/global-sessions` | autenticada | server/routes/globalChat.ts:328 |
| POST | `/api/global-sessions` | autenticada | server/routes/globalChat.ts:333 |
| DELETE | `/api/global-sessions/:id` | autenticada | server/routes/globalChat.ts:346 |
| GET | `/api/health` | pública | server.ts:425 |
| GET | `/api/intelligence/checkpoints` | autenticada | server/routes/intelligence.ts:1232 |
| POST | `/api/intelligence/client-error` | autenticada | server/routes/intelligence.ts:696 |
| POST | `/api/intelligence/db/design` | autenticada | server/routes/intelligence.ts:1279 |
| GET | `/api/intelligence/doctor` | autenticada | server/routes/intelligence.ts:110 |
| GET | `/api/intelligence/doctor/real-probe-plan` | autenticada | server/routes/intelligence.ts:220 |
| GET | `/api/intelligence/error-vault` | autenticada | server/routes/intelligence.ts:821 |
| POST | `/api/intelligence/error-vault` | autenticada | server/routes/intelligence.ts:975 |
| GET | `/api/intelligence/error-vault/:id` | autenticada | server/routes/intelligence.ts:902 |
| PATCH | `/api/intelligence/error-vault/:id` | autenticada | server/routes/intelligence.ts:920 |
| GET | `/api/intelligence/error-vault/export` | autenticada | server/routes/intelligence.ts:866 |
| GET | `/api/intelligence/executions` | autenticada | server/routes/intelligence.ts:355 |
| POST | `/api/intelligence/executions/clear` | autenticada | server/routes/intelligence.ts:455 |
| GET | `/api/intelligence/executions/clear-preview` | autenticada | server/routes/intelligence.ts:449 |
| POST | `/api/intelligence/executions/event` | autenticada | server/routes/intelligence.ts:542 |
| GET | `/api/intelligence/executions/export` | autenticada | server/routes/intelligence.ts:470 |
| GET | `/api/intelligence/executions/stream` | autenticada | server/routes/intelligence.ts:604 |
| GET | `/api/intelligence/export` | autenticada | server/routes/intelligence.ts:1123 |
| GET | `/api/intelligence/gemini-package` | autenticada | server/routes/intelligence.ts:1175 |
| POST | `/api/intelligence/languages/audit` | autenticada | server/routes/intelligence.ts:1247 |
| GET | `/api/intelligence/logs` | autenticada | server/routes/intelligence.ts:285 |
| GET | `/api/intelligence/logs/:id` | autenticada | server/routes/intelligence.ts:682 |
| POST | `/api/intelligence/logs/clear-old` | autenticada | server/routes/intelligence.ts:344 |
| GET | `/api/intelligence/logs/clear-preview` | autenticada | server/routes/intelligence.ts:338 |
| GET | `/api/intelligence/logs/stream` | autenticada | server/routes/intelligence.ts:647 |
| GET | `/api/intelligence/native-engine` | autenticada | server/routes/intelligence.ts:1384 |
| POST | `/api/intelligence/native-engine/batch-hash` | autenticada | server/routes/intelligence.ts:1407 |
| POST | `/api/intelligence/native-engine/json-diff` | autenticada | server/routes/intelligence.ts:1449 |
| POST | `/api/intelligence/native-engine/probe` | autenticada | server/routes/intelligence.ts:1392 |
| POST | `/api/intelligence/repair` | autenticada | server/routes/intelligence.ts:1053 |
| POST | `/api/intelligence/repair/preview` | autenticada | server/routes/intelligence.ts:1028 |
| POST | `/api/intelligence/update/apply` | admin | server/routes/intelligence.ts:264 |
| GET | `/api/intelligence/update/status` | admin | server/routes/intelligence.ts:249 |
| POST | `/api/knowledge/index` | autenticada | server/routes/knowledge.ts:42 |
| POST | `/api/knowledge/search` | autenticada | server/routes/knowledge.ts:69 |
| GET | `/api/knowledge/sources` | autenticada | server/routes/knowledge.ts:33 |
| DELETE | `/api/knowledge/sources/:sourceId` | autenticada | server/routes/knowledge.ts:87 |
| GET | `/api/live-studio/architecture` | autenticada | server/routes/liveStudio.ts:2474 |
| GET | `/api/live-studio/backend/logs` | autenticada | server/routes/liveStudio.ts:2508 |
| POST | `/api/live-studio/backend/restart` | autenticada | server/routes/liveStudio.ts:2567 |
| POST | `/api/live-studio/backend/start` | autenticada | server/routes/liveStudio.ts:2525 |
| GET | `/api/live-studio/backend/status` | autenticada | server/routes/liveStudio.ts:2492 |
| POST | `/api/live-studio/backend/stop` | autenticada | server/routes/liveStudio.ts:2547 |
| POST | `/api/live-studio/delete` | autenticada | server/routes/liveStudio.ts:2064 |
| GET | `/api/live-studio/diff` | autenticada | server/routes/liveStudio.ts:1907 |
| GET | `/api/live-studio/events` | autenticada | server/routes/liveStudio.ts:1752 |
| POST | `/api/live-studio/exec` | autenticada | server/routes/liveStudio.ts:2116 |
| POST | `/api/live-studio/folder/create` | autenticada | server/routes/liveStudio.ts:1950 |
| GET | `/api/live-studio/incidents` | autenticada | server.ts:785 |
| GET | `/api/live-studio/journal` | autenticada | server.ts:769 |
| POST | `/api/live-studio/journal` | autenticada | server.ts:793 |
| POST | `/api/live-studio/package-json/repair` | autenticada | server/routes/liveStudio.ts:2662 |
| POST | `/api/live-studio/preview-token` | autenticada | server/routes/liveStudio.ts:2418 |
| POST | `/api/live-studio/rename` | autenticada | server/routes/liveStudio.ts:2002 |
| GET | `/api/live-studio/search` | autenticada | server/routes/liveStudio.ts:1888 |
| GET | `/api/live-studio/state` | autenticada | server/routes/liveStudio.ts:1696 |
| POST | `/api/live-studio/sync/clear-errors` | autenticada | server/routes/liveStudio.ts:2650 |
| POST | `/api/live-studio/sync/flush` | autenticada | server/routes/liveStudio.ts:2796 |
| POST | `/api/live-studio/sync/repair` | autenticada | server/routes/liveStudio.ts:2879 |
| POST | `/api/live-studio/sync/resolve-conflict` | autenticada | server/routes/liveStudio.ts:2821 |
| POST | `/api/live-studio/sync/runtime-error` | autenticada | server/routes/liveStudio.ts:2755 |
| GET | `/api/live-studio/sync/state` | autenticada | server/routes/liveStudio.ts:2726 |
| POST | `/api/live-studio/template/web` | autenticada | server/routes/liveStudio.ts:2214 |
| POST | `/api/live-studio/validate` | autenticada | server/routes/liveStudio.ts:2589 |
| POST | `/api/local-bridge/agent/poll` | token | server/localBridge.ts:584 |
| POST | `/api/local-bridge/agent/respond` | token | server/localBridge.ts:596 |
| POST | `/api/local-bridge/agent/stream` | token | server/localBridge.ts:607 |
| GET | `/api/mcp/activity` | autenticada | server/routes/mcp.ts:176 |
| GET | `/api/mcp/servers` | autenticada | server/routes/mcp.ts:29 |
| POST | `/api/mcp/servers` | autenticada | server/routes/mcp.ts:36 |
| DELETE | `/api/mcp/servers/:id` | autenticada | server/routes/mcp.ts:56 |
| POST | `/api/mcp/servers/:id/connect` | autenticada | server/routes/mcp.ts:66 |
| POST | `/api/mcp/servers/:id/disconnect` | autenticada | server/routes/mcp.ts:78 |
| GET | `/api/mcp/servers/:id/resources` | autenticada | server/routes/mcp.ts:102 |
| POST | `/api/mcp/servers/:id/resources/read` | autenticada | server/routes/mcp.ts:114 |
| GET | `/api/mcp/servers/:id/tools` | autenticada | server/routes/mcp.ts:90 |
| POST | `/api/mcp/servers/:id/tools/call` | autenticada | server/routes/mcp.ts:131 |
| GET | `/api/media` | autenticada | server/routes/media.ts:23 |
| DELETE | `/api/media/:id` | autenticada | server/routes/media.ts:176 |
| GET | `/api/media/file/:id` | autenticada | server/routes/media.ts:28 |
| POST | `/api/media/generate` | autenticada | server/routes/media.ts:45 |
| POST | `/api/media/save-to-project` | autenticada | server/routes/media.ts:84 |
| GET | `/api/memory` | autenticada | server/routes/studio.ts:406 |
| POST | `/api/memory` | autenticada | server/routes/studio.ts:445 |
| DELETE | `/api/memory/:id` | autenticada | server/routes/studio.ts:485 |
| PATCH | `/api/memory/:id` | autenticada | server/routes/studio.ts:468 |
| GET | `/api/memory/search` | autenticada | server/routes/studio.ts:422 |
| GET | `/api/providers` | autenticada | server/routes/providers.ts:371 |
| POST | `/api/providers` | autenticada | server/routes/providers.ts:595 |
| DELETE | `/api/providers/:name` | autenticada | server/routes/providers.ts:807 |
| POST | `/api/providers/:name/keys` | autenticada | server/routes/providers.ts:708 |
| DELETE | `/api/providers/:name/keys/:keyId` | autenticada | server/routes/providers.ts:760 |
| PATCH | `/api/providers/:name/keys/:keyId` | autenticada | server/routes/providers.ts:736 |
| POST | `/api/providers/:name/keys/:keyId/test` | autenticada | server/routes/providers.ts:782 |
| POST | `/api/providers/:name/reset-health` | autenticada | server/routes/providers.ts:401 |
| GET | `/api/providers/catalog` | autenticada | server/routes/providers.ts:485 |
| POST | `/api/providers/discover` | autenticada | server/routes/providers.ts:573 |
| POST | `/api/providers/health-check` | autenticada | server/routes/providers.ts:419 |
| GET | `/api/providers/live-catalog` | autenticada | server/routes/providers.ts:507 |
| POST | `/api/providers/live-catalog/approve` | autenticada | server/routes/providers.ts:522 |
| POST | `/api/providers/live-catalog/dismiss` | autenticada | server/routes/providers.ts:561 |
| DELETE | `/api/providers/local-bridge/session` | autenticada | server/localBridge.ts:558 |
| POST | `/api/providers/local-bridge/session` | autenticada | server/localBridge.ts:542 |
| GET | `/api/providers/local-bridge/status` | autenticada | server/localBridge.ts:537 |
| GET | `/api/providers/local-status` | autenticada | server/routes/providers.ts:387 |
| POST | `/api/providers/models` | autenticada | server/routes/providers.ts:873 |
| GET | `/api/providers/resilience` | autenticada | server/routes/providers.ts:396 |
| PATCH | `/api/providers/resilience/budget` | autenticada | server/routes/providers.ts:468 |
| POST | `/api/providers/rotate-key` | autenticada | server/routes/providers.ts:678 |
| POST | `/api/providers/sync` | autenticada | server/routes/providers.ts:635 |
| POST | `/api/providers/test` | autenticada | server/routes/providers.ts:820 |
| GET | `/api/repos` | autenticada | server/routes/repos.ts:40 |
| DELETE | `/api/repos/:id` | autenticada | server/routes/repos.ts:418 |
| POST | `/api/repos/activate` | autenticada | server/routes/repos.ts:374 |
| POST | `/api/repos/compare` | autenticada | server/routes/repos.ts:307 |
| POST | `/api/repos/diagnose` | autenticada | server/routes/repos.ts:391 |
| POST | `/api/repos/evaluate` | autenticada | server/routes/repos.ts:236 |
| POST | `/api/repos/fetch-file` | autenticada | server/routes/repos.ts:323 |
| POST | `/api/repos/file` | autenticada | server/routes/repos.ts:193 |
| POST | `/api/repos/import` | autenticada | server/routes/repos.ts:265 |
| POST | `/api/repos/inspect` | autenticada | server/routes/repos.ts:130 |
| POST | `/api/repos/search` | autenticada | server/routes/repos.ts:73 |
| POST | `/api/research/cache/clear` | autenticada | server/routes/research.ts:316 |
| POST | `/api/research/deep` | autenticada | server/routes/research.ts:141 |
| GET | `/api/research/engines` | autenticada | server/routes/research.ts:49 |
| POST | `/api/research/fetch` | autenticada | server/routes/research.ts:126 |
| GET | `/api/research/projects/:projectId/research` | autenticada | server/routes/research.ts:212 |
| POST | `/api/research/projects/:projectId/research` | autenticada | server/routes/research.ts:224 |
| DELETE | `/api/research/projects/:projectId/research/:researchId` | autenticada | server/routes/research.ts:297 |
| POST | `/api/research/search` | autenticada | server/routes/research.ts:56 |
| GET | `/api/settings` | autenticada | server/routes/studio.ts:139 |
| PATCH | `/api/settings` | autenticada | server/routes/studio.ts:144 |
| GET | `/api/status` | autenticada | server.ts:640 |
| GET | `/api/studio/community-quota` | autenticada | server/routes/studio.ts:797 |
| POST | `/api/studio/favorites` | autenticada | server/routes/studio.ts:738 |
| POST | `/api/studio/invalid-models` | autenticada | server/routes/studio.ts:749 |
| GET | `/api/studio/operational-stats` | autenticada | server/routes/studio.ts:732 |
| GET | `/api/studio/scorecards` | autenticada | server/routes/studio.ts:766 |
| GET | `/api/studio/usage` | autenticada | server/routes/studio.ts:725 |
| GET | `/api/tasks` | autenticada | server/routes/studio.ts:501 |
| POST | `/api/tasks/:id/cancel` | autenticada | server/routes/studio.ts:510 |
| POST | `/api/tasks/:id/pause` | autenticada | server/routes/studio.ts:547 |
| POST | `/api/tasks/:id/reassign` | autenticada | server/routes/studio.ts:685 |
| POST | `/api/tasks/:id/resume` | autenticada | server/routes/studio.ts:578 |
| POST | `/api/tasks/:id/retry` | autenticada | server/routes/studio.ts:614 |
| GET | `/api/vault/audit` | autenticada | server/routes/providers.ts:70 |
| POST | `/api/vault/seal` | autenticada | server/routes/providers.ts:84 |
| GET | `/api/vault/status` | autenticada | server/routes/providers.ts:47 |
| POST | `/api/vault/zk/cancel` | autenticada | server/routes/zkVault.ts:221 |
| POST | `/api/vault/zk/change-passphrase` | autenticada | server/routes/zkVault.ts:313 |
| POST | `/api/vault/zk/confirm` | autenticada | server/routes/zkVault.ts:181 |
| POST | `/api/vault/zk/create` | autenticada | server/routes/zkVault.ts:140 |
| POST | `/api/vault/zk/lock` | autenticada | server/routes/zkVault.ts:351 |
| POST | `/api/vault/zk/migrate` | autenticada | server/routes/zkVault.ts:409 |
| POST | `/api/vault/zk/recover` | autenticada | server/routes/zkVault.ts:271 |
| POST | `/api/vault/zk/rotate` | autenticada | server/routes/zkVault.ts:368 |
| GET | `/api/vault/zk/status` | autenticada | server/routes/zkVault.ts:126 |
| POST | `/api/vault/zk/unlock` | autenticada | server/routes/zkVault.ts:233 |
| GET | `/api/workspace` | autenticada | server/routes/workspace.ts:397 |
| GET | `/api/workspace/events` | autenticada | server/routes/workspace.ts:1708 |
| GET | `/api/workspace/file` | autenticada | server/routes/workspace.ts:439 |
| POST | `/api/workspace/file/create` | autenticada | server/routes/workspace.ts:1910 |
| POST | `/api/workspace/file/save` | autenticada | server/routes/workspace.ts:1990 |
| POST | `/api/workspace/file/upload` | autenticada | server/routes/workspace.ts:2105 |
| GET | `/api/workspace/files` | autenticada | server/routes/workspace.ts:420 |
| POST | `/api/workspace/persistence/flush` | autenticada | server/routes/workspace.ts:2347 |
| GET | `/api/workspace/persistence/gateway/config` | autenticada | server/routes/workspace.ts:2295 |
| POST | `/api/workspace/persistence/gateway/diagnostic` | autenticada | server/routes/workspace.ts:2316 |
| POST | `/api/workspace/persistence/gateway/e2e-test` | autenticada | server/routes/workspace.ts:2793 |
| POST | `/api/workspace/persistence/isolation-self-check` | autenticada | server/routes/workspace.ts:2655 |
| POST | `/api/workspace/persistence/locate-projects` | autenticada | server/routes/workspace.ts:2407 |
| GET | `/api/workspace/persistence/remote-projects` | autenticada | server/routes/workspace.ts:2561 |
| GET | `/api/workspace/persistence/remote-projects/:projectId/versions` | autenticada | server/routes/workspace.ts:2590 |
| POST | `/api/workspace/persistence/remote-projects/:projectId/versions/:versionId/dry-run-verify` | autenticada | server/routes/workspace.ts:2617 |
| GET | `/api/workspace/persistence/status` | autenticada | server/routes/workspace.ts:2285 |
| POST | `/api/workspace/persistence/sync-existing` | autenticada | server/routes/workspace.ts:2379 |
| GET | `/api/workspace/projects` | autenticada | server/routes/workspace.ts:473 |
| DELETE | `/api/workspace/projects/:projectId` | autenticada | server/routes/workspace.ts:999 |
| PATCH | `/api/workspace/projects/:projectId` | autenticada | server/routes/workspace.ts:729 |
| GET | `/api/workspace/projects/:projectId/activity` | autenticada | server/routes/workspace.ts:1655 |
| POST | `/api/workspace/projects/:projectId/archive` | autenticada | server/routes/workspace.ts:785 |
| POST | `/api/workspace/projects/:projectId/backup` | autenticada | server/routes/workspace.ts:2833 |
| POST | `/api/workspace/projects/:projectId/duplicate` | autenticada | server/routes/workspace.ts:755 |
| GET | `/api/workspace/projects/:projectId/export` | autenticada | server/routes/workspace.ts:1056 |
| GET | `/api/workspace/projects/:projectId/persistence` | autenticada | server/routes/workspace.ts:2823 |
| POST | `/api/workspace/projects/:projectId/recover-from-zip` | autenticada | server/routes/workspace.ts:1480 |
| POST | `/api/workspace/projects/:projectId/restore` | autenticada | server/routes/workspace.ts:891 |
| POST | `/api/workspace/projects/:projectId/rollback` | autenticada | server/routes/workspace.ts:1628 |
| GET | `/api/workspace/projects/:projectId/tech-inventory` | autenticada | server/routes/workspace.ts:1666 |
| POST | `/api/workspace/projects/:projectId/trash` | autenticada | server/routes/workspace.ts:867 |
| GET | `/api/workspace/projects/:projectId/trash-files` | autenticada | server/routes/workspace.ts:915 |
| POST | `/api/workspace/projects/:projectId/trash-files/restore` | autenticada | server/routes/workspace.ts:950 |
| POST | `/api/workspace/projects/:projectId/unarchive` | autenticada | server/routes/workspace.ts:809 |
| POST | `/api/workspace/projects/:projectId/verify` | autenticada | server/routes/workspace.ts:2850 |
| GET | `/api/workspace/projects/:projectId/versions` | autenticada | server/routes/workspace.ts:1569 |
| POST | `/api/workspace/projects/:projectId/versions` | autenticada | server/routes/workspace.ts:1582 |
| GET | `/api/workspace/projects/:projectId/versions/:versionId/export` | autenticada | server/routes/workspace.ts:2886 |
| GET | `/api/workspace/projects/:projectId/versions/:versionId/file` | autenticada | server/routes/workspace.ts:2861 |
| GET | `/api/workspace/projects/:projectId/versions/diff` | autenticada | server/routes/workspace.ts:1607 |
| POST | `/api/workspace/projects/active` | autenticada | server/routes/workspace.ts:668 |
| POST | `/api/workspace/projects/authorize` | autenticada | server/routes/workspace.ts:1832 |
| POST | `/api/workspace/projects/create` | autenticada | server/routes/workspace.ts:552 |
| POST | `/api/workspace/projects/delete-permanent-bulk` | autenticada | server/routes/workspace.ts:833 |
| GET | `/api/workspace/projects/deleted-backups` | autenticada | server/routes/workspace.ts:514 |
| POST | `/api/workspace/projects/deleted-backups/:backupId/restore` | autenticada | server/routes/workspace.ts:526 |
| POST | `/api/workspace/projects/import-zip` | autenticada | server/routes/workspace.ts:1416 |
| DELETE | `/api/workspace/projects/import-zip/:uploadId` | autenticada | server/routes/workspace.ts:1387 |
| POST | `/api/workspace/projects/import-zip/:uploadId/chunk` | autenticada | server/routes/workspace.ts:1158 |
| POST | `/api/workspace/projects/import-zip/:uploadId/complete` | autenticada | server/routes/workspace.ts:1256 |
| GET | `/api/workspace/projects/import-zip/:uploadId/status` | autenticada | server/routes/workspace.ts:1237 |
| POST | `/api/workspace/projects/import-zip/init` | autenticada | server/routes/workspace.ts:1080 |
| GET | `/api/workspace/projects/import-zip/limits` | autenticada | server/routes/workspace.ts:1076 |
| POST | `/api/workspace/projects/recover` | autenticada | server/routes/workspace.ts:610 |
| POST | `/api/workspace/projects/recovery-sources` | autenticada | server/routes/workspace.ts:583 |
| POST | `/api/workspace/projects/remove` | autenticada | server/routes/workspace.ts:1889 |
| POST | `/api/workspace/projects/restore-bulk` | autenticada | server/routes/workspace.ts:643 |
| POST | `/api/workspace/projects/tech-inventories` | autenticada | server/routes/workspace.ts:1681 |
| GET | `/index.html` | pública | server.ts:1004 |

## Cómo se clasifica

- **autenticada**: registrada después de `app.use('/api', requireApiSession)` en `server.ts` (sesión firmada + CSRF en mutantes con cookie + rechazo de `ownerUid`/cabeceras falsificadas). El aislamiento por usuario dentro de cada handler lo cubre la matriz de pruebas de aislamiento.
- **admin**: además exige `requireAdminAccess` en la declaración. Hoy ninguna ruta montada lo usa; el middleware existe y está probado, y el rol admin se emite solo con credencial configurada.
- **token**: autenticación propia anterior al middleware global (puente local LM Studio con Bearer de sesión revocable).
- **pública**: anterior al middleware global y listada arriba con su razón. El script hace fallar `--check` si aparece una pública nueva sin documentar.

## Limitaciones

- Análisis estático de literales: rutas construidas dinámicamente no aparecerían. Hoy toda declaración usa literal (verificado por el script contra el conteo de declaraciones).
- No sustituye las pruebas de aislamiento: clasifica la puerta de entrada, no la lógica de propiedad de cada handler.
