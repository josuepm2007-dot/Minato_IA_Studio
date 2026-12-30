// Fase 42 · Persistencia cifrada de proveedores del servidor.
//
// Antes los proveedores (con sus claves ya selladas enc:v3 en memoria)
// vivían solo en memoria: al reiniciar, el servidor dependía de que el
// navegador/Firestore volviera a sincronizarlos. Ahora el estado por
// propietario se guarda en disco cifrado con AES-256-GCM:
// - clave maestra local de 32 bytes en `.providers-master.key` (0600,
//   directorio 0700) o derivada de MINATO_PROVIDER_STORE_KEY si se
//   configura (>= 32 caracteres; útil con FS efímero);
// - derivación HKDF-SHA256 con salt aleatorio por escritura y AAD fijo;
// - archivo `providers.enc.json` (0600) con sobre JSON
//   {version, alg, kdf, salt, iv, tag, data} en base64url;
// - escritura atómica (tmp + rename).
// Las API keys dentro ya van selladas enc:v3 por credentialService
// cuando hay clave de sellado; este cifrado de archivo es la segunda
// capa y protege también metadatos (URLs, modelos, nombres).
//
// Migración segura: si existe un `providers.json` previo en claro se
// importa, se escribe y verifica el cifrado (round-trip) y solo
// entonces se retira el archivo en claro; si algo falla, el original
// queda intacto. Si el archivo cifrado no se puede descifrar (clave
// perdida/corrupción), NO se borra ni se sobrescribe: se reporta el
// error honesto y se bloquean nuevas escrituras para no destruir
// datos recuperables.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BackupKeyEntry, ProviderConfig, ProviderType } from '../types.ts';
import { redactSecrets } from '../credentialService.ts';

export interface PersistedProviderScope {
  providers: Record<string, ProviderConfig>;
  deletedDefaults: string[];
  discoveredModels: Record<string, string[]>;
}

export interface ProviderStoreStatus {
  enabled: boolean;
  encrypted: true;
  algorithm: 'aes-256-gcm';
  keySource: 'local_file' | 'env' | 'unavailable';
  filePresent: boolean;
  /** false si el dataRoot es temporal/efímero (p. ej. /tmp, Cloud Run). */
  durable: boolean;
  scopes: number;
  providers: number;
  migratedFromPlaintextFile: boolean;
  decryptFailed: boolean;
  writesBlocked: boolean;
  lastError?: string;
}

interface StoreFilePlain {
  version: 1;
  savedAt: string;
  scopes: Record<string, PersistedProviderScope>;
}

const STORE_FILE = 'providers.enc.json';
const LEGACY_PLAIN_FILE = 'providers.json';
const KEY_FILE = '.providers-master.key';
const AAD = Buffer.from('minato-providers-store:v1', 'utf8');
const MAX_PROVIDERS_PER_SCOPE = 500;
const MAX_SCOPES = 200;

function emptyScope(): PersistedProviderScope {
  return { providers: {}, deletedDefaults: [], discoveredModels: {} };
}

function sanitizeBackupKeys(raw: unknown): BackupKeyEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: BackupKeyEntry[] = [];
  for (const item of raw.slice(0, 100)) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Record<string, unknown>;
    out.push({
      ...(typeof b.id === 'string' ? { id: b.id.slice(0, 80) } : {}),
      label: String(b.label || `Respaldo ${out.length + 1}`).slice(0, 60),
      key: typeof b.key === 'string' ? b.key.slice(0, 2000) : '',
      ...(typeof b.sealedKey === 'string' && b.sealedKey
        ? { sealedKey: b.sealedKey.slice(0, 2000) }
        : {}),
      exhausted: Boolean(b.exhausted),
      enabled: b.enabled !== false,
      priority: Math.max(1, Math.min(999, Number(b.priority) || out.length + 2)),
      weight: Math.max(1, Math.min(100, Number(b.weight) || 1)),
    });
  }
  return out;
}

/** Lista blanca de campos: nada extra entra ni sale del almacén. */
export function sanitizePersistedProviderConfig(raw: unknown): ProviderConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const url = typeof c.url === 'string' ? c.url.slice(0, 1000) : '';
  const model = typeof c.model === 'string' ? c.model.slice(0, 300) : '';
  if (!url || !model) return null;
  return {
    type: (typeof c.type === 'string' ? c.type.slice(0, 60) : 'auto') as ProviderType,
    url,
    model,
    key: typeof c.key === 'string' ? c.key.slice(0, 2000) : '',
    backupKeys: sanitizeBackupKeys(c.backupKeys),
    enabled: c.enabled !== false,
    priority: Math.max(1, Math.min(999, Number(c.priority) || 100)),
    compatible: c.compatible !== false,
  };
}

export function sanitizePersistedScope(raw: unknown): PersistedProviderScope {
  const scope = emptyScope();
  if (!raw || typeof raw !== 'object') return scope;
  const obj = raw as Record<string, unknown>;
  const providers =
    obj.providers && typeof obj.providers === 'object'
      ? (obj.providers as Record<string, unknown>)
      : {};
  for (const [name, cfg] of Object.entries(providers).slice(0, MAX_PROVIDERS_PER_SCOPE)) {
    const cleanName = name.trim().slice(0, 120);
    if (!cleanName) continue;
    const clean = sanitizePersistedProviderConfig(cfg);
    if (clean) scope.providers[cleanName] = clean;
  }
  if (Array.isArray(obj.deletedDefaults)) {
    scope.deletedDefaults = obj.deletedDefaults
      .filter((n): n is string => typeof n === 'string')
      .map((n) => n.trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, MAX_PROVIDERS_PER_SCOPE);
  }
  if (obj.discoveredModels && typeof obj.discoveredModels === 'object') {
    for (const [name, models] of Object.entries(
      obj.discoveredModels as Record<string, unknown>
    ).slice(0, MAX_PROVIDERS_PER_SCOPE)) {
      if (!Array.isArray(models)) continue;
      scope.discoveredModels[name.trim().slice(0, 120)] = models
        .filter((m): m is string => typeof m === 'string')
        .map((m) => m.slice(0, 300))
        .slice(0, 500);
    }
  }
  return scope;
}

function deriveKey(master: Buffer, salt: Buffer): Buffer {
  return Buffer.from(
    crypto.hkdfSync('sha256', master, salt, Buffer.from('minato-providers-store-key', 'utf8'), 32)
  );
}

export class EncryptedProviderStore {
  private readonly dataRoot: string;
  private readonly storePath: string;
  private readonly legacyPlainPath: string;
  private readonly keyPath: string;
  private masterKey: Buffer | null = null;
  private keySource: ProviderStoreStatus['keySource'] = 'unavailable';
  private state: StoreFilePlain = { version: 1, savedAt: '', scopes: {} };
  private loaded = false;
  private migratedFromPlaintextFile = false;
  private decryptFailed = false;
  private lastError: string | undefined;

  constructor(dataRoot: string) {
    this.dataRoot = path.resolve(dataRoot);
    this.storePath = path.join(this.dataRoot, STORE_FILE);
    this.legacyPlainPath = path.join(this.dataRoot, LEGACY_PLAIN_FILE);
    this.keyPath = path.join(this.dataRoot, KEY_FILE);
  }

  private ensureDir(): void {
    fs.mkdirSync(this.dataRoot, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(this.dataRoot, 0o700);
    } catch {
      // Best effort: el archivo y la clave llevan 0600 igualmente.
    }
  }

  private resolveMasterKey(): Buffer {
    if (this.masterKey) return this.masterKey;
    const fromEnv = process.env.MINATO_PROVIDER_STORE_KEY?.trim();
    if (fromEnv) {
      if (fromEnv.length < 32) {
        throw new Error(
          'MINATO_PROVIDER_STORE_KEY inválida: debe tener al menos 32 caracteres aleatorios (valor no registrado por seguridad).'
        );
      }
      this.masterKey = Buffer.from(
        crypto.hkdfSync(
          'sha256',
          Buffer.from(fromEnv, 'utf8'),
          Buffer.from('minato-provider-store-env-salt', 'utf8'),
          Buffer.from('minato-providers-store-master', 'utf8'),
          32
        )
      );
      this.keySource = 'env';
      return this.masterKey;
    }
    this.ensureDir();
    if (fs.existsSync(this.keyPath)) {
      const raw = fs.readFileSync(this.keyPath, 'utf8').trim();
      const buf = Buffer.from(raw, 'base64url');
      if (buf.length !== 32) {
        // No sobrescribir: una clave nueva huérfanaría los datos cifrados.
        throw new Error(
          'La clave local del almacén de proveedores (.providers-master.key) está corrupta; no se sobrescribe para no perder los datos cifrados.'
        );
      }
      try {
        fs.chmodSync(this.keyPath, 0o600);
      } catch {
        // best effort
      }
      this.masterKey = buf;
      this.keySource = 'local_file';
      return buf;
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(this.keyPath, generated.toString('base64url'), {
      encoding: 'utf8',
      mode: 0o600,
    });
    this.masterKey = generated;
    this.keySource = 'local_file';
    return generated;
  }

  private encryptState(state: StoreFilePlain): string {
    const master = this.resolveMasterKey();
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(master, salt), iv);
    cipher.setAAD(AAD);
    const data = Buffer.concat([
      cipher.update(JSON.stringify(state), 'utf8'),
      cipher.final(),
    ]);
    return JSON.stringify({
      version: 1,
      alg: 'aes-256-gcm',
      kdf: 'hkdf-sha256',
      salt: salt.toString('base64url'),
      iv: iv.toString('base64url'),
      tag: cipher.getAuthTag().toString('base64url'),
      data: data.toString('base64url'),
    });
  }

  private decryptEnvelope(raw: string): StoreFilePlain {
    const envelope = JSON.parse(raw) as Record<string, unknown>;
    if (
      envelope.version !== 1 ||
      envelope.alg !== 'aes-256-gcm' ||
      typeof envelope.salt !== 'string' ||
      typeof envelope.iv !== 'string' ||
      typeof envelope.tag !== 'string' ||
      typeof envelope.data !== 'string'
    ) {
      throw new Error('Formato del almacén cifrado de proveedores no reconocido.');
    }
    const master = this.resolveMasterKey();
    const salt = Buffer.from(envelope.salt, 'base64url');
    const iv = Buffer.from(envelope.iv, 'base64url');
    const tag = Buffer.from(envelope.tag, 'base64url');
    if (salt.length < 16 || iv.length !== 12 || tag.length !== 16) {
      throw new Error('Parámetros criptográficos del almacén de proveedores inválidos.');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(master, salt), iv);
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(plain) as { scopes?: Record<string, unknown> };
    const scopes: Record<string, PersistedProviderScope> = {};
    for (const [uid, scope] of Object.entries(parsed.scopes || {}).slice(0, MAX_SCOPES)) {
      scopes[uid.slice(0, 128)] = sanitizePersistedScope(scope);
    }
    return { version: 1, savedAt: new Date().toISOString(), scopes };
  }

  private writeStateAtomically(): void {
    this.ensureDir();
    const payload = this.encryptState(this.state);
    const tmp = `${this.storePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
    fs.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.storePath);
    try {
      fs.chmodSync(this.storePath, 0o600);
    } catch {
      // best effort
    }
  }

  /**
   * Carga (y migra si hace falta). Nunca borra datos ante un fallo:
   * archivo indescifrable => decryptFailed + escrituras bloqueadas.
   */
  load(): { scopes: Map<string, PersistedProviderScope>; status: ProviderStoreStatus } {
    if (!this.loaded) {
      this.loaded = true;
      try {
        if (fs.existsSync(this.storePath)) {
          const raw = fs.readFileSync(this.storePath, 'utf8');
          this.state = this.decryptEnvelope(raw);
        } else if (fs.existsSync(this.legacyPlainPath)) {
          this.migrateLegacyPlaintextFile();
        }
      } catch (err: unknown) {
        this.decryptFailed = true;
        this.state = { version: 1, savedAt: '', scopes: {} };
        this.lastError = redactSecrets(
          `Almacén cifrado de proveedores no descifrable (clave distinta, corrupto o manipulado); datos conservados sin sobrescribir. Detalle: ${err instanceof Error ? err.message : String(err)}`
        ).slice(0, 300);
      }
    }
    const scopes = new Map<string, PersistedProviderScope>();
    for (const [uid, scope] of Object.entries(this.state.scopes)) {
      scopes.set(uid, structuredClone(scope));
    }
    return { scopes, status: this.getStatus() };
  }

  private migrateLegacyPlaintextFile(): void {
    const raw = fs.readFileSync(this.legacyPlainPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    // Formatos aceptados: {scopes:{uid:scope}}, {uid:scope} o lista de
    // proveedores del alcance local [{name, ...config}].
    const scopes: Record<string, PersistedProviderScope> = {};
    if (Array.isArray(parsed)) {
      const local = emptyScope();
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const name = String((item as { name?: unknown }).name || '').trim();
        const cfg = sanitizePersistedProviderConfig(item);
        if (name && cfg) local.providers[name.slice(0, 120)] = cfg;
      }
      scopes.local = local;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const rawScopes =
        obj.scopes && typeof obj.scopes === 'object'
          ? (obj.scopes as Record<string, unknown>)
          : obj;
      for (const [uid, scope] of Object.entries(rawScopes).slice(0, MAX_SCOPES)) {
        scopes[uid.slice(0, 128)] = sanitizePersistedScope(scope);
      }
    }
    this.state = { version: 1, savedAt: new Date().toISOString(), scopes };
    // Respaldo previo verificado: escribir cifrado y comprobar el
    // round-trip ANTES de retirar el archivo en claro. Si la
    // verificación falla, el original queda intacto (excepción).
    this.writeStateAtomically();
    const verified = this.decryptEnvelope(fs.readFileSync(this.storePath, 'utf8'));
    const expected = Object.values(scopes).reduce(
      (n, s) => n + Object.keys(s.providers).length,
      0
    );
    const actual = Object.values(verified.scopes).reduce(
      (n, s) => n + Object.keys(s.providers).length,
      0
    );
    if (actual !== expected) {
      throw new Error(
        'La migración del almacén de proveedores no verificó; se conserva el archivo original en claro.'
      );
    }
    this.state = verified;
    this.migratedFromPlaintextFile = true;
    // Solo tras verificar: retirar el claro para que ningún secreto
    // quede en disco sin cifrar. El respaldo es el archivo cifrado.
    fs.rmSync(this.legacyPlainPath, { force: true });
  }

  /**
   * Guarda un alcance fusionándolo con el resto del estado cargado
   * (otros propietarios no se tocan). Devuelve false sin escribir si
   * el almacén está bloqueado por un fallo de descifrado previo.
   */
  saveScope(uid: string, scope: PersistedProviderScope): boolean {
    if (!this.loaded) this.load();
    if (this.decryptFailed) return false;
    const cleanUid = (uid || 'local').slice(0, 128);
    this.state.scopes[cleanUid] = sanitizePersistedScope(scope);
    this.state.savedAt = new Date().toISOString();
    try {
      this.writeStateAtomically();
      this.lastError = undefined;
      return true;
    } catch (err: unknown) {
      this.lastError = redactSecrets(
        err instanceof Error ? err.message : String(err)
      ).slice(0, 300);
      return false;
    }
  }

  getScope(uid: string): PersistedProviderScope | undefined {
    if (!this.loaded) this.load();
    const scope = this.state.scopes[(uid || 'local').slice(0, 128)];
    return scope ? structuredClone(scope) : undefined;
  }

  getStatus(): ProviderStoreStatus {
    const providers = Object.values(this.state.scopes).reduce(
      (n, s) => n + Object.keys(s.providers).length,
      0
    );
    return {
      enabled: true,
      encrypted: true,
      algorithm: 'aes-256-gcm',
      keySource: this.keySource,
      filePresent: fs.existsSync(this.storePath),
      durable: !this.dataRoot.startsWith(os.tmpdir()),
      scopes: Object.keys(this.state.scopes).length,
      providers,
      migratedFromPlaintextFile: this.migratedFromPlaintextFile,
      decryptFailed: this.decryptFailed,
      writesBlocked: this.decryptFailed,
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }
}
