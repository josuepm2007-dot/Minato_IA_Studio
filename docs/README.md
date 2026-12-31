# Documentación de MINATO Beta

Índice organizado de la documentación del proyecto. Los informes históricos
se conservan íntegros en [`reports/`](reports/); sus rutas internas pueden
mencionar la raíz del repo, que era su ubicación original.

## Proyecto y mejora

- [README principal](../README.md) — qué es MINATO Beta, cómo correrlo y arquitectura.
- [Guía de instalación](INSTALACION.md) — paso a paso para otra persona: requisitos (Node.js ≥ 20), clon, `npm ci`, arranque en `127.0.0.1:3000`, primer uso en sesión local, proveedores (clave gratis, de pago u Ollama/LM Studio local), actualización y problemas comunes; honesta sobre la beta.
- [Plan de mejoras por fases](PLAN-MEJORAS.md) — fases 0 a 7, reglas de trabajo y estado.
- [Decisión de producto](DECISION-PRODUCTO.md) — Fase 7 sin decidir: opciones personal / beta pública / ambos, recomendación razonada y decisiones concretas de Josué (licencia, nombre, descripción, versión, visibilidad, publicar).
- [Checklist de release](RELEASE-CHECKLIST.md) — estado honesto hecho / pendiente / bloqueado, commits propuestos, workflow de CI y estreno de CI.
- [Borrador de notas de release 5.3.0](RELEASE-5.3.0-DRAFT.md) — propuesta sin publicar (Fase 60): cambios desde 5.2.0, limitaciones y pasos antes de publicar.
- [Borrador de notas de release](RELEASE-DRAFT.md) — propuesta 5.2.0 sin publicar: cambios de las Fases 0–6 en lenguaje de usuario, limitaciones, requisitos y verificación.
- [Borrador de privacidad](PRIVACY-DRAFT.md) — borrador sin publicar basado en lo que el código hace; requiere revisión de Josué.
- [Guía de arquitectura](ARCHITECTURE.md) — mapa de módulos tras las Fases 4–5, flujo de petición/chat, límites de seguridad, cómo añadir módulo/ruta/pestaña, verificación (`npm run verify`), cobertura y salvedades conocidas.
- [CHANGELOG](../CHANGELOG.md) — historial de versiones.
- [Guía de contribución](../CONTRIBUTING.md)
- [Especificación de seguridad](../security_spec.md) — fronteras de confianza y reglas de seguridad.
- [Inventario de rutas HTTP](ROUTE-INVENTORY.md) — 381 rutas clasificadas por autenticación, generado por `scripts/route-inventory.mjs` (`npm run security:routes`); escaneo de secretos con `npm run security:secrets`.
- [Auditoría de activos públicos](PUBLIC-ASSETS-AUDIT.md) — comprobación de referencias de los antiguos `public/assets/aistudio/` y `public/downloads/` y decisión ejecutada el 2026-12-27 (ZIP e imágenes retirados, documentos movidos a `reports/`).

## Informes históricos por serie

### M-001 — Recuperación, aislamiento y desbloqueo

- [Informe final de desbloqueo](reports/M001_FINAL_UNBLOCK_REPORT.md)
- [Verificaciones pendientes](reports/M001_PENDING_VERIFICATIONS_REPORT.md)
- [Verificación alternativa final](reports/M001_ALTERNATIVE_VERIFICATION_FINAL_REPORT.md)
- [Fase 4](reports/M001_PHASE4_FINAL_REPORT.md)
- [Fase 5](reports/M001_PHASE5_FINAL_REPORT.md)
- [Recuperación y multiusuario](reports/M001_RECOVERY_AND_MULTITENANT_REPORT.md)

Documentos del paquete M-001 (antes en `public/downloads/m001/`, movidos el
2026-12-27 con contenido íntegro):

- [Resumen ejecutivo](reports/m001/M001_EXECUTIVE_SUMMARY.md)
- [Auditoría de aislamiento por proyecto](reports/m001/M001_PROJECT_ISOLATION_AUDIT.md)
- [Mapa de contexto de ejecución](reports/m001/M001_EXECUTION_CONTEXT_MAP.md)
- [Diseño de implementación](reports/m001/M001_IMPLEMENTATION_DESIGN.md)
- [Hallazgos de seguridad](reports/m001/M001_SECURITY_FINDINGS.md)
- [Plan de pruebas](reports/m001/M001_TEST_PLAN.md)

### M-002 a M-008

- [M-002 — Verificación de ejecución real](reports/M002_REAL_EXECUTION_VERIFICATION_FINAL_REPORT.md)
- [M-003 — Semántica unificada del pipeline](reports/M003_UNIFIED_PIPELINE_SEMANTICS_FINAL_REPORT.md)
- [M-004 — Presupuestos de agentes](reports/M004_AGENT_BUDGETS_FINAL_REPORT.md)
- [M-005 — Reintentos y recuperación de proveedores](reports/M005_PROVIDER_RETRY_RECOVERY_FINAL_REPORT.md)
- [M-006 — Cierre de verificación externa](reports/M006_EXTERNAL_VERIFICATION_CLOSURE_REPORT.md)
- [M-006 — Certificación de validación integrada](reports/M006_INTEGRATED_VALIDATION_CERTIFICATION_REPORT.md)
- [M-008 — Autonomía operativa](reports/M008_OPERATIONAL_AUTONOMY_FINAL_REPORT.md)

### Informes maestros y sistema autónomo

- [MINATO 4.4.0 — Informe maestro](reports/MINATO_4.4.0_MASTER_REPORT.md)
- [MINATO 4.5.0 — Informe maestro](reports/MINATO_4.5.0_MASTER_REPORT.md)
- [MINATO 4.6.0 — Informe maestro](reports/MINATO_4.6.0_MASTER_REPORT.md)
- [Sistema autónomo de MINATO](reports/MINATO_AUTONOMOUS_SYSTEM.md)
- [Walkthrough de seguridad](reports/walkthrough.md)

### Archivo AI Studio (antes en `public/assets/aistudio/`)

Documentos históricos movidos el 2026-12-27 con contenido íntegro; los ZIP y
las imágenes de esa carpeta se retiraron del repo (preservados en respaldo e
historial Git). Ver la [auditoría de activos públicos](PUBLIC-ASSETS-AUDIT.md).

- [Auditoría maestra de nueve repositorios (HTML)](reports/aistudio-archive/MINATO_NINE_REPOSITORIES_MASTER_AUDIT_77166539.html)
- Textos `Paste_December_*` (5), `hazloquediceenestetext_*.txt` (4) y
  `yin_0373a977.txt` en [`reports/aistudio-archive/`](reports/aistudio-archive/).

## Evidencia y baselines (ubicación conservada a propósito)

- `.minato-audit-baseline/` y `m001-unblock-evidence/` se conservan
  exactamente en la raíz del repo: varios escáneres del código los excluyen
  por ruta exacta como parte de las protecciones M-001 a M-008, así que
  moverlos podría romper esas protecciones. No son documentación de lectura
  habitual; son evidencia e inventarios históricos.
