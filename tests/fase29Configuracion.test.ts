// Fase 29 · Configuración (módulo 17 de 17): ajustes que mandan y
// persisten desde una sola fuente (shared/studioSettings), guardado
// automático consultado de verdad, límite de llamadas honesto con
// fórmula declarada y UNLIMITED sin límite, concurrencia prudente,
// tema/idioma/notificaciones aplicados, exportar/importar sin secretos,
// restablecer con respaldo previo y confirmaciones visibles al eliminar
// memoria y al sincronizar/recuperar respaldo remoto.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STUDIO_SETTINGS_CORE,
  EXPORTABLE_SETTINGS_KEYS,
  PRUDENT_CONCURRENT_AGENTS,
  RECRUITED_CALL_BONUS,
  buildSettingsExport,
  clampStudioSettings,
  effectiveMaxCalls,
  effectiveMaxCallsLabel,
  parseSettingsImport,
  resetSettingsPatch,
  settingsTexts,
  shouldNotify,
} from '../shared/studioSettings.ts';
import { StudioStore } from '../server/studioStore.ts';
import { PersistenceSyncManager } from '../src/services/persistenceSyncManager.ts';
import { DEFAULT_STUDIO_SETTINGS } from '../src/app/constants.ts';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  vi.useRealTimers();
});
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase29-'));
  tmpDirs.push(dir);
  return dir;
}
function readSrc(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
}

describe('Fase 29 · una sola fuente de ajustes', () => {
  it('servidor y pantalla comparten valores por defecto; concurrencia prudente 4', () => {
    const store = new StudioStore(tmp());
    const serverDefaults = store.getSettings('uid-nuevo');
    expect(serverDefaults.defaultMaxConcurrentAgents).toBe(PRUDENT_CONCURRENT_AGENTS);
    expect(PRUDENT_CONCURRENT_AGENTS).toBe(4);
    expect(DEFAULT_STUDIO_SETTINGS.defaultMaxConcurrentAgents).toBe(4);
    expect(DEFAULT_STUDIO_SETTINGS.defaultAgentTimeoutSec).toBe(
      serverDefaults.defaultAgentTimeoutSec
    );
    expect(DEFAULT_STUDIO_SETTINGS.maxCallsPerRun).toBe(serverDefaults.maxCallsPerRun);
    expect(serverDefaults.theme).toBe('oscuro');
    expect(serverDefaults.language).toBe('es');
    expect(serverDefaults.notificationsEnabled).toBe(false);
    expect(serverDefaults.autoSaveEnabled).toBe(true);
  });

  it('tema/idioma/notificaciones persisten y los valores inválidos caen al defecto', () => {
    const store = new StudioStore(tmp());
    const updated = store.updateSettings(
      { theme: 'neon', language: 'en', notificationsEnabled: true },
      'uid-a'
    );
    expect(updated.theme).toBe('neon');
    expect(updated.language).toBe('en');
    expect(updated.notificationsEnabled).toBe(true);
    // Otro dueño no hereda los ajustes de uid-a.
    expect(store.getSettings('uid-b').theme).toBe('oscuro');
    const clamped = clampStudioSettings({
      ...DEFAULT_STUDIO_SETTINGS_CORE,
      theme: 'rosa' as never,
      language: 'fr' as never,
      defaultMaxConcurrentAgents: 999,
      maxCallsPerRun: 1,
    });
    expect(clamped.theme).toBe('oscuro');
    expect(clamped.language).toBe('es');
    expect(clamped.defaultMaxConcurrentAgents).toBe(32);
    expect(clamped.maxCallsPerRun).toBe(2);
  });
});

describe('Fase 29 · límite de llamadas honesto', () => {
  it('efectivo = máx(configurado, agentes × rondas + 16); reclutado suma +2', () => {
    expect(effectiveMaxCalls({ configured: 120, agents: 4, rounds: 2 })).toBe(120);
    expect(effectiveMaxCalls({ configured: 24, agents: 10, rounds: 5 })).toBe(66);
    expect(RECRUITED_CALL_BONUS).toBe(2);
    const label = effectiveMaxCallsLabel({ configured: 24, agents: 10, rounds: 5 });
    expect(label).toContain('66 llamadas');
    expect(label).toContain('agentes × rondas + 16');
    expect(label).toContain('No es un techo de tokens');
  });

  it('UNLIMITED sin límite de llamadas ni de tokens', () => {
    expect(
      effectiveMaxCalls({ configured: 2, agents: 32, rounds: 5, unlimited: true })
    ).toBe(Number.POSITIVE_INFINITY);
    expect(
      effectiveMaxCallsLabel({ configured: 2, agents: 1, rounds: 1, unlimited: true })
    ).toContain('UNLIMITED: sin límite');
    // El orquestador usa la fórmula única y declara UNLIMITED.
    const orch = readSrc('server/orchestrator/globalOrchestratorRunStream.ts');
    expect(orch).toContain('effectiveMaxCalls({');
    expect(orch).toContain("unlimited: routingPlan.budgetMode === 'UNLIMITED'");
    expect(orch).not.toContain('ctrl.maxCalls += 2;');
  });
});

describe('Fase 29 · guardado automático manda de verdad', () => {
  it('apagado: no programa temporizador y queda pendiente visible; manual sí guarda', async () => {
    vi.useFakeTimers();
    const manager = new PersistenceSyncManager();
    manager.setAutoSaveEnabled(false);
    const task = vi.fn(async () => {});
    manager.scheduleSave('k1', task, 1000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(task).not.toHaveBeenCalled();
    const snap = manager.getSnapshot();
    expect(snap.status).toBe('pending');
    expect(snap.pendingCount).toBe(1);
    expect(snap.lastError).toContain('Guardado automático apagado');
    // Sincronizar a mano ejecuta lo pendiente.
    await manager.flushOfflineQueue();
    expect(task).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().pendingCount).toBe(0);
  });

  it('encendido: programa y guarda tras la espera configurada', async () => {
    vi.useFakeTimers();
    const manager = new PersistenceSyncManager();
    manager.setAutoSaveEnabled(true);
    const task = vi.fn(async () => {});
    manager.scheduleSave('k2', task, 1200);
    await vi.advanceTimersByTimeAsync(1199);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('la app conecta el ajuste con el gestor de sincronización', () => {
    const app = readSrc('src/App.tsx');
    expect(app).toContain('persistenceSyncManager.setAutoSaveEnabled');
    expect(app).toContain('dataset.minatoTheme');
    expect(app).toContain('document.documentElement.lang');
  });
});

describe('Fase 29 · exportar/importar sin secretos y restablecer', () => {
  it('la exportación es lista blanca: sin claves, tokens ni rutas', () => {
    const exported = buildSettingsExport({
      ...DEFAULT_STUDIO_SETTINGS_CORE,
      theme: 'contraste',
      lastActiveProjectPath: '/home/josue/secreto',
      // Campo ajeno con secreto: jamás debe salir.
      apiKey: 'sk-no-debe-salir',
    } as never);
    const json = JSON.stringify(exported);
    expect(json).not.toContain('sk-no-debe-salir');
    expect(json).not.toContain('/home/josue');
    expect(Object.keys(exported.settings).sort()).toEqual(
      [...EXPORTABLE_SETTINGS_KEYS].sort()
    );
    expect(exported.settings.theme).toBe('contraste');
  });

  it('importar valida, declara aplicado/omitido y nunca importa secretos', () => {
    const result = parseSettingsImport({
      kind: 'studio-settings',
      settings: {
        theme: 'neon',
        language: 'en',
        defaultMaxConcurrentAgents: 999,
        maxCallsPerRun: 'muchas',
        apiKey: 'sk-xxx',
        token: 'abc',
        inventado: true,
        freeModeOnly: 'sí',
      },
    });
    expect(result.ok).toBe(true);
    expect(result.patch.theme).toBe('neon');
    expect(result.patch.language).toBe('en');
    expect(result.patch.defaultMaxConcurrentAgents).toBe(32);
    expect(result.applied.join(' ')).toContain('defaultMaxConcurrentAgents (ajustado a 32)');
    const omitted = result.omitted.join(' ');
    expect(omitted).toContain('apiKey (secreto, nunca se importa)');
    expect(omitted).toContain('token (secreto, nunca se importa)');
    expect(omitted).toContain('inventado (campo desconocido)');
    expect(omitted).toContain('maxCallsPerRun (debe ser un número)');
    expect(omitted).toContain('freeModeOnly (debe ser sí/no)');
    expect(JSON.stringify(result.patch)).not.toContain('sk-xxx');
  });

  it('importar basura o archivo ajeno se rechaza sin aplicar nada', () => {
    expect(parseSettingsImport(null).ok).toBe(false);
    expect(parseSettingsImport('hola').ok).toBe(false);
    expect(parseSettingsImport({ kind: 'otra-cosa', settings: { theme: 'neon' } }).ok).toBe(
      false
    );
    expect(parseSettingsImport({ settings: { apiKey: 'sk-x' } }).ok).toBe(false);
  });

  it('restablecer vuelve a los defectos sin tocar favoritos ni proyecto activo', () => {
    const patch = resetSettingsPatch();
    expect(patch.defaultMaxConcurrentAgents).toBe(PRUDENT_CONCURRENT_AGENTS);
    expect(patch.theme).toBe('oscuro');
    expect(patch).not.toHaveProperty('favoriteModels');
    expect(patch).not.toHaveProperty('lastActiveProjectId');
    expect(patch).not.toHaveProperty('lastActiveProjectPath');
    // La pantalla confirma y descarga respaldo previo antes de restablecer.
    const tab = readSrc('src/components/SettingsTab.tsx');
    expect(tab).toContain('respaldo-antes-de-restablecer');
    expect(tab).toContain('¿Restablecer los ajustes');
    expect(tab).toContain('Exportar ajustes (sin secretos)');
  });
});

describe('Fase 29 · tema, idioma y notificaciones aplicados', () => {
  it('el CSS define neón y contraste; el idioma cambia textos clave', () => {
    const css = readSrc('src/index.css');
    expect(css).toContain("html[data-minato-theme='neon']");
    expect(css).toContain("html[data-minato-theme='contraste']");
    expect(settingsTexts('en').title).toBe('MINATO Beta Settings');
    expect(settingsTexts('es').save).toBe('Guardar ajustes');
    expect(settingsTexts(undefined).title).toContain('Configuración');
  });

  it('notificar solo activado + permiso + pestaña oculta', () => {
    expect(shouldNotify({ enabled: true, permission: 'granted', documentHidden: true })).toBe(
      true
    );
    expect(shouldNotify({ enabled: false, permission: 'granted', documentHidden: true })).toBe(
      false
    );
    expect(shouldNotify({ enabled: true, permission: 'denied', documentHidden: true })).toBe(
      false
    );
    expect(shouldNotify({ enabled: true, permission: 'granted', documentHidden: false })).toBe(
      false
    );
    const attempt = readSrc('src/app/useChatAttempt.ts');
    expect(attempt).toContain('notifyIfEnabled(');
    expect(attempt).toContain('studioSettings.notificationsEnabled');
  });
});

describe('Fase 29 · confirmaciones y estado honesto', () => {
  it('eliminar memoria pide confirmación visible con el título', () => {
    const modal = readSrc('src/components/MemoryManagerModal.tsx');
    expect(modal).toContain('confirmDeleteId');
    expect(modal).toContain('¿Eliminar «{item.title}»? No se puede deshacer.');
    expect(modal).not.toContain('onClick={() => handleDelete(item.id)}');
  });

  it('sincronizar/recuperar respaldo remoto confirma antes', () => {
    const remote = readSrc('src/components/RemoteBackupGatewaySection.tsx');
    expect(remote).toContain('¿Sincronizar ahora los pendientes');
    expect(remote).toContain('¿Sincronizar los proyectos existentes');
    expect(remote).toContain('¿Recuperar «${item.name}»');
  });

  it('sin duplicados contradictorios: fuente única declarada en pantalla', () => {
    const tab = readSrc('src/components/SettingsTab.tsx');
    expect(tab).toContain('Es el mismo interruptor de Dashboard y Proveedores');
    expect(tab).toContain('Los presupuestos de Autonomous Control mandan en su módulo');
    expect(tab).toContain('se cambia');
    const providers = readSrc('src/components/ProvidersTab.tsx');
    expect(providers).toContain('mismo ajuste que en Dashboard y Configuración');
    // Estados honestos: nada de «Listo»/«Inicializando» fingidos.
    expect(tab).toContain('Sin datos de sincronización todavía');
    expect(tab).toContain('Sin proveedores disponibles todavía');
    expect(tab).not.toContain('Inicializando infraestructura central');
  });
});
