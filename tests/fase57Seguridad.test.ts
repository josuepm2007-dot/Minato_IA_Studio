// Fase 57 · Auditoría de seguridad: claves/secretos en el repo,
// rutas sin permiso que deberían tenerla, dependencias y arreglos
// seguros mínimos en el archivo dueño.
//
// Hallazgos reales arreglados:
// 1) `POST /api/auth/logout` público limpiaba, sin sesión válida, los
//    tokens Firebase de TODOS los usuarios y los proveedores locales
//    en memoria (DoS sin credenciales). Ahora la limpieza se limita
//    a la sesión válida presentada (`resolveLogoutCleanup`).
// 2) Los archivos de credenciales/sesión en tiempo de ejecución no
//    estaban en .gitignore ni los detectaba el escaneo de secretos:
//    si el directorio de datos apuntara dentro del repo, podían
//    commitearse. Ahora están ignorados y el escaneo marca su
//    presencia en el repo.
// 3) Los POST de login solo tenían el límite general de /api
//    (240/min): ahora tienen límite propio de 30/min (solo POST).
//
// Clasificados sin arreglo (ver CHANGELOG/PLAN-MEJORAS): la apiKey de
// firebase-applet-config.json es configuración pública de cliente
// Firebase (la protección son las reglas de Firestore) y .env.example
// no contiene valores.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  resolveLogoutCleanup,
  type SessionRecord,
} from '../server/security.ts';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf-8');

function session(over: Partial<SessionRecord> = {}): SessionRecord {
  return {
    sid: 'sid-fase57',
    role: 'workspace',
    csrfToken: 'csrf-fase57',
    exp: Date.now() + 60_000,
    createdAt: Date.now(),
    ...over,
  };
}

describe('Fase 57 · Auditoría de seguridad', () => {
  it('logout sin sesión válida no limpia credenciales de nadie', () => {
    expect(resolveLogoutCleanup(null)).toEqual({ scope: 'none' });
    expect(resolveLogoutCleanup(undefined)).toEqual({ scope: 'none' });
  });

  it('logout con token API estático no limpia credenciales', () => {
    expect(
      resolveLogoutCleanup(session({ role: 'api', authKind: 'api_token' }))
    ).toEqual({ scope: 'none' });
  });

  it('logout Firebase limpia solo a ese usuario; local solo el alcance local', () => {
    expect(resolveLogoutCleanup(session({ uid: 'uid-fase57' }))).toEqual({
      scope: 'user',
      uid: 'uid-fase57',
    });
    expect(resolveLogoutCleanup(session())).toEqual({ scope: 'local' });
    expect(resolveLogoutCleanup(session({ role: 'admin' }))).toEqual({
      scope: 'local',
    });
  });

  it('server.ts usa el alcance de logout y ya no limpia todos los tokens', () => {
    const server = read('server.ts');
    expect(server).toContain('resolveLogoutCleanup(existingSession)');
    expect(server).toContain('clearActiveFirebaseIdToken(cleanup.uid)');
    // La llamada sin argumentos limpiaba los tokens de todos.
    expect(server).not.toMatch(/clearActiveFirebaseIdToken\(\s*\)/);
  });

  it('los POST de login tienen límite propio sin afectar la consulta de sesión', () => {
    const server = read('server.ts');
    expect(server).toContain('authLoginLimiter');
    expect(server).toContain(
      "app.use(['/api/auth/session', '/api/auth/firebase'], authLoginLimiter)"
    );
    expect(server).toContain("skip: (req) => req.method !== 'POST'");
  });

  it('.gitignore cubre los archivos de credenciales/sesión en tiempo de ejecución', () => {
    const gitignore = read('.gitignore');
    for (const name of [
      '.providers-master.key',
      'providers.enc.json',
      'providers.json',
      '.minato-signing-key',
      'revoked-sessions.json',
    ]) {
      expect(gitignore).toContain(name);
    }
  });

  it('el escaneo de secretos marca un archivo de credenciales plantado en el repo', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase57-scan-'));
    try {
      fs.mkdirSync(path.join(tmp, 'scripts'));
      fs.copyFileSync(
        path.join(root, 'scripts/secret-scan.mjs'),
        path.join(tmp, 'scripts/secret-scan.mjs')
      );
      const clean = spawnSync(
        process.execPath,
        [path.join(tmp, 'scripts/secret-scan.mjs')],
        { encoding: 'utf-8' }
      );
      expect(clean.status).toBe(0);

      fs.writeFileSync(path.join(tmp, 'providers.json'), '{"falso":true}\n');
      const planted = spawnSync(
        process.execPath,
        [path.join(tmp, 'scripts/secret-scan.mjs')],
        { encoding: 'utf-8' }
      );
      expect(planted.status).toBe(1);
      expect(planted.stderr).toContain('archivo-de-credenciales-en-repo');
      expect(planted.stderr).not.toContain('falso');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('inventario: 414 rutas (Fase 61 sumó 2 autenticadas) y las únicas mutantes públicas son las de auth documentadas', () => {
    const inventory = read('docs/ROUTE-INVENTORY.md');
    expect(inventory).toContain('Rutas declaradas: **414**');
    const publicMutating = inventory
      .split('\n')
      .filter((line) => /^\| (POST|PUT|PATCH|DELETE) \|/.test(line))
      .filter((line) => line.includes('| pública |'))
      .map((line) => line.split('|')[2].trim());
    expect(publicMutating.sort()).toEqual([
      '`/api/auth/firebase`',
      '`/api/auth/logout`',
      '`/api/auth/session`',
    ]);
  });

  it('.env.example no contiene valores y firebase-applet-config es config pública clasificada', () => {
    for (const line of read('.env.example').split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      expect(trimmed.endsWith('=')).toBe(true);
    }
    const firebase = JSON.parse(read('firebase-applet-config.json')) as Record<
      string,
      string
    >;
    // Configuración pública de cliente Firebase: la protección real
    // son las reglas de Firestore (default deny + dueño verificado).
    expect(firebase.projectId).toBeTruthy();
    expect(read('scripts/secret-scan.mjs')).toContain(
      'firebase-applet-config.json: configuración pública de cliente Firebase'
    );
    expect(read('firestore.rules')).toContain('allow read, write: if false;');
  });
});
