import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import {
  redactSecrets,
  sanitizeForExport,
} from '../server/credentialService.ts';
import { ProviderRegistry } from '../server/providers.ts';
import { EncryptedProviderStore } from '../server/providers/providerStore.ts';
import { applyClientProviderConfigsSafe } from '../server/routes/providers.ts';
import {
  API_TOKEN_SCOPES,
  inspectSessionToken,
  issueSessionToken,
  requireAdminAccess,
  requireApiSession,
  resolveOwnerUid,
  verifyAdminCredential,
  type AuthenticatedRequest,
} from '../server/security.ts';

/**
 * Fase 42 · Seguridad de credenciales:
 * 1) MINATO_API_TOKEN separado del admin (alcance api:workspace).
 * 2) Proveedores del servidor persistidos cifrados en disco
 *    (AES-256-GCM, clave local 0600), sin depender de navegador/Firestore.
 * 3) Sin secretos en logs/respuestas/exports (redacción).
 * 4) Migración segura sin perder claves (claro/Firestore-sync -> cifrado,
 *    fallo de descifrado honesto sin borrar).
 */

const FAKE_KEY = 'sk-test-fase42-clave-falsa-0001';
const FAKE_KEY_2 = 'sk-test-fase42-clave-falsa-0002';
const API_TOKEN = 'token-api-falso-fase42-1234567890';
const ADMIN_SECRET = 'secreto-admin-falso-fase42';

const tempDirs: string[] = [];
const servers: http.Server[] = [];
const savedEnv = new Map<string, string | undefined>();

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase42-'));
  tempDirs.push(dir);
  return dir;
}

function setEnv(name: string, value: string | undefined): void {
  if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) => new Promise<void>((resolve) => s.close(() => resolve()))
    )
  );
  for (const [name, value] of savedEnv.entries()) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnv.clear();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function registryWithPersistence(dir: string): ProviderRegistry {
  return new ProviderRegistry(undefined, dir, undefined, {
    providerPersistence: true,
  });
}

function upsertFake(registry: ProviderRegistry, name: string, key: string, ownerUid?: string) {
  registry.upsert(
    name,
    {
      type: 'openai_compatible',
      url: 'https://api.example.com/v1/chat/completions',
      model: 'modelo-fase42',
      key,
      enabled: true,
      priority: 50,
    },
    ownerUid
  );
}

describe('Fase 42 · MINATO_API_TOKEN separado del admin', () => {
  it('el token API es rol api con alcance mínimo, nunca admin', () => {
    setEnv('MINATO_API_TOKEN', API_TOKEN);
    setEnv('MINATO_ADMIN_SECRET', ADMIN_SECRET);
    const session = inspectSessionToken(API_TOKEN);
    expect(session?.role).toBe('api');
    expect(session?.authKind).toBe('api_token');
    expect(session?.scopes).toEqual([...API_TOKEN_SCOPES]);
    expect(session?.uid).toBeUndefined();
    // Ya no es credencial admin por ninguna vía.
    expect(verifyAdminCredential(API_TOKEN)).toBe(false);
    expect(verifyAdminCredential(ADMIN_SECRET)).toBe(true);
  });

  it('por HTTP: API general sí, admin no, UID ajeno no', async () => {
    setEnv('MINATO_API_TOKEN', API_TOKEN);
    setEnv('MINATO_ADMIN_SECRET', ADMIN_SECRET);
    const app = express();
    app.use('/api', requireApiSession);
    app.get('/api/echo', (req, res) => {
      const session = (req as AuthenticatedRequest).minatoSession;
      res.json({ role: session?.role, ownerUid: resolveOwnerUid(req) });
    });
    app.post('/api/admin/op', requireAdminAccess, (_req, res) => {
      res.json({ ok: true });
    });
    const server = http.createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    const echo = await fetch(`${base}/api/echo`, {
      headers: { Authorization: `Bearer ${API_TOKEN}` },
    });
    expect(echo.status).toBe(200);
    expect(await echo.json()).toEqual({ role: 'api', ownerUid: 'local' });

    // Ni como sesión ni como cabecera admin otorga privilegio admin.
    const adminWithToken = await fetch(`${base}/api/admin/op`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        'X-Minato-Admin-Secret': API_TOKEN,
      },
    });
    expect(adminWithToken.status).toBe(403);

    const adminWithSecret = await fetch(`${base}/api/admin/op`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        'X-Minato-Admin-Secret': ADMIN_SECRET,
      },
    });
    expect(adminWithSecret.status).toBe(200);

    const claimedUid = await fetch(`${base}/api/echo`, {
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        'X-Minato-Uid': 'otro-usuario',
      },
    });
    expect(claimedUid.status).toBe(403);
  });

  it('sin MINATO_ADMIN_SECRET el token API sigue sin pasar admin', async () => {
    setEnv('MINATO_API_TOKEN', API_TOKEN);
    setEnv('MINATO_ADMIN_SECRET', undefined);
    const app = express();
    app.use('/api', requireApiSession);
    app.post('/api/admin/op', requireAdminAccess, (_req, res) => {
      res.json({ ok: true });
    });
    const server = http.createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    const withToken = await fetch(`http://127.0.0.1:${port}/api/admin/op`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_TOKEN}` },
    });
    expect(withToken.status).toBe(403);

    // La confianza local histórica de una sesión workspace no cambia.
    const workspace = issueSessionToken('workspace');
    const withWorkspace = await fetch(`http://127.0.0.1:${port}/api/admin/op`, {
      method: 'POST',
      headers: {
        'X-Minato-Session': workspace.token,
        'X-Minato-CSRF': workspace.csrfToken,
      },
    });
    expect(withWorkspace.status).toBe(200);
  });
});

describe('Fase 42 · proveedores persistidos cifrados en disco', () => {
  it('sobrevive al reinicio sin navegador ni Firestore, cifrado y 0600', () => {
    const dir = tempDir();
    const first = registryWithPersistence(dir);
    upsertFake(first, 'Proveedor Fase42', FAKE_KEY);

    const storeFile = path.join(dir, 'providers.enc.json');
    const keyFile = path.join(dir, '.providers-master.key');
    expect(fs.existsSync(storeFile)).toBe(true);
    const raw = fs.readFileSync(storeFile, 'utf8');
    expect(raw).not.toContain(FAKE_KEY);
    expect(raw).not.toContain('Proveedor Fase42');
    expect(JSON.parse(raw).alg).toBe('aes-256-gcm');
    expect(fs.statSync(storeFile).mode & 0o777).toBe(0o600);
    expect(fs.statSync(keyFile).mode & 0o777).toBe(0o600);

    // "Reinicio": registro nuevo sobre el mismo disco, sin sync alguno.
    const second = registryWithPersistence(dir);
    expect(second.get('Proveedor Fase42')?.key).toBe(FAKE_KEY);
    const pub = second
      .listPublic()
      .find((p) => p.name === 'Proveedor Fase42');
    expect(pub?.hasKey).toBe(true);
    expect(pub?.keyPreview).not.toContain(FAKE_KEY);
    const status = second.getProviderPersistenceStatus();
    expect(status.enabled).toBe(true);
    expect(status.decryptFailed).toBe(false);
    expect(JSON.stringify(status)).not.toContain(FAKE_KEY);
  });

  it('aisla por propietario y recuerda presets borrados tras reiniciar', () => {
    const dir = tempDir();
    const first = registryWithPersistence(dir);
    upsertFake(first, 'Solo Usuario', FAKE_KEY, 'user-42');
    expect(first.delete('Groq')).toBe(true);

    const second = registryWithPersistence(dir);
    expect(second.get('Solo Usuario', 'user-42')?.key).toBe(FAKE_KEY);
    expect(second.get('Solo Usuario')).toBeUndefined();
    expect(second.get('Groq')).toBeUndefined();
    expect(second.listPublic().some((p) => p.name === 'Groq')).toBe(false);
  });

  it('la sincronización navegador/Firestore migra a disco cifrado', () => {
    const dir = tempDir();
    const first = registryWithPersistence(dir);
    const warnings = applyClientProviderConfigsSafe(
      first,
      [
        {
          name: 'Desde Firestore',
          type: 'openai_compatible',
          url: 'https://api.example.com/v1/chat/completions',
          model: 'modelo-fase42',
          key: FAKE_KEY_2,
          enabled: true,
          priority: 40,
        },
      ],
      'user-sync'
    );
    expect(warnings).toEqual([]);

    const second = registryWithPersistence(dir);
    expect(second.get('Desde Firestore', 'user-sync')?.key).toBe(FAKE_KEY_2);
    expect(
      fs.readFileSync(path.join(dir, 'providers.enc.json'), 'utf8')
    ).not.toContain(FAKE_KEY_2);
  });

  it('logout limpia memoria sin perder el disco ni pisarlo al guardar', () => {
    const dir = tempDir();
    const first = registryWithPersistence(dir);
    upsertFake(first, 'Antes Logout', FAKE_KEY);
    first.clearUserSessionCredentials();
    expect(first.get('Antes Logout')).toBeUndefined();
    upsertFake(first, 'Despues Logout', FAKE_KEY_2);

    const second = registryWithPersistence(dir);
    expect(second.get('Antes Logout')?.key).toBe(FAKE_KEY);
    expect(second.get('Despues Logout')?.key).toBe(FAKE_KEY_2);
  });

  it('la clave de entorno no se copia a disco y se resiembra al reiniciar', () => {
    const dir = tempDir();
    setEnv('GROQ_API_KEY', FAKE_KEY);
    const first = registryWithPersistence(dir);
    const groq = first.get('Groq');
    expect(groq?.key).toBe(FAKE_KEY);
    first.upsert('Groq', {
      oldName: 'Groq',
      type: groq!.type,
      url: groq!.url,
      model: 'modelo-cambiado-fase42',
      keepExistingKey: true,
      enabled: true,
      priority: groq!.priority,
    });
    expect(
      fs.readFileSync(path.join(dir, 'providers.enc.json'), 'utf8')
    ).not.toContain(FAKE_KEY);

    const second = registryWithPersistence(dir);
    expect(second.get('Groq')?.model).toBe('modelo-cambiado-fase42');
    expect(second.get('Groq')?.key).toBe(FAKE_KEY);
  });
});

describe('Fase 42 · migración segura y fallo honesto', () => {
  it('migra providers.json en claro a cifrado sin perder la clave', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'providers.json'),
      JSON.stringify({
        scopes: {
          local: {
            providers: {
              Legado: {
                type: 'openai_compatible',
                url: 'https://api.example.com/v1/chat/completions',
                model: 'modelo-legado',
                key: FAKE_KEY,
                backupKeys: [
                  { label: 'Respaldo', key: FAKE_KEY_2, enabled: true },
                ],
                enabled: true,
                priority: 30,
              },
            },
            deletedDefaults: [],
            discoveredModels: {},
          },
        },
      }),
      { mode: 0o600 }
    );

    const registry = registryWithPersistence(dir);
    expect(registry.get('Legado')?.key).toBe(FAKE_KEY);
    expect(registry.get('Legado')?.backupKeys?.[0]?.key).toBe(FAKE_KEY_2);
    const status = registry.getProviderPersistenceStatus();
    expect(status.migratedFromPlaintextFile).toBe(true);
    expect(status.migratedPlaintextKeys).toBeGreaterThanOrEqual(2);
    // El claro se retira solo tras verificar el cifrado.
    expect(fs.existsSync(path.join(dir, 'providers.json'))).toBe(false);
    const raw = fs.readFileSync(path.join(dir, 'providers.enc.json'), 'utf8');
    expect(raw).not.toContain(FAKE_KEY);
    expect(raw).not.toContain(FAKE_KEY_2);

    const second = registryWithPersistence(dir);
    expect(second.get('Legado')?.key).toBe(FAKE_KEY);
  });

  it('si no puede descifrar, conserva el archivo y bloquea escrituras', () => {
    const dir = tempDir();
    const first = registryWithPersistence(dir);
    upsertFake(first, 'Intocable', FAKE_KEY);
    const storeFile = path.join(dir, 'providers.enc.json');
    const before = fs.readFileSync(storeFile, 'utf8');

    // Clave maestra distinta (válida en formato): descifrado imposible.
    fs.writeFileSync(
      path.join(dir, '.providers-master.key'),
      crypto.randomBytes(32).toString('base64url'),
      { mode: 0o600 }
    );
    const second = registryWithPersistence(dir);
    const status = second.getProviderPersistenceStatus();
    expect(status.decryptFailed).toBe(true);
    expect(status.writesBlocked).toBe(true);
    expect(status.lastError).toBeTruthy();
    expect(JSON.stringify(status)).not.toContain(FAKE_KEY);

    // Guardar algo nuevo no destruye el archivo recuperable.
    upsertFake(second, 'Nuevo En Memoria', FAKE_KEY_2);
    expect(fs.readFileSync(storeFile, 'utf8')).toBe(before);
  });

  it('el almacén detecta manipulación (GCM) sin borrar el archivo', () => {
    const dir = tempDir();
    const store = new EncryptedProviderStore(dir);
    expect(
      store.saveScope('local', {
        providers: {
          Directo: {
            type: 'openai_compatible',
            url: 'https://api.example.com/v1/chat/completions',
            model: 'm',
            key: FAKE_KEY,
            enabled: true,
            priority: 10,
          },
        },
        deletedDefaults: [],
        discoveredModels: {},
      })
    ).toBe(true);
    const storeFile = path.join(dir, 'providers.enc.json');
    const envelope = JSON.parse(fs.readFileSync(storeFile, 'utf8')) as {
      data: string;
    };
    envelope.data =
      (envelope.data[0] === 'A' ? 'B' : 'A') + envelope.data.slice(1);
    fs.writeFileSync(storeFile, JSON.stringify(envelope), { mode: 0o600 });
    const tampered = fs.readFileSync(storeFile, 'utf8');

    const reopened = new EncryptedProviderStore(dir);
    const { scopes, status } = reopened.load();
    expect(status.decryptFailed).toBe(true);
    expect(scopes.size).toBe(0);
    expect(fs.readFileSync(storeFile, 'utf8')).toBe(tampered);
  });
});

describe('Fase 42 · redacción de secretos', () => {
  it('redacta token/admin/claves en texto y en exports', () => {
    const text = redactSecrets(
      `MINATO_API_TOKEN=${API_TOKEN} x-minato-admin-secret: ${ADMIN_SECRET} ` +
        `apiKey=${FAKE_KEY} Authorization: Bearer ${API_TOKEN}`
    );
    expect(text).not.toContain(API_TOKEN);
    expect(text).not.toContain(ADMIN_SECRET);
    expect(text).not.toContain(FAKE_KEY);

    const exported = sanitizeForExport({
      adminSecret: ADMIN_SECRET,
      apiToken: API_TOKEN,
      nested: { apiKey: FAKE_KEY, note: `clave ${FAKE_KEY}` },
    });
    const serialized = JSON.stringify(exported);
    expect(serialized).not.toContain(API_TOKEN);
    expect(serialized).not.toContain(ADMIN_SECRET);
    expect(serialized).not.toContain(FAKE_KEY);
  });
});
