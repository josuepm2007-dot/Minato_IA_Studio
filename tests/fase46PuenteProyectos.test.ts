// Fase 46 · Puente preview, re-escaneo y warnings conocidos.
import { describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import {
  formatBackendStartError,
  isKnownWarningLine,
  stripKnownWarnings,
} from '../server/capabilities/backendErrorCause.ts';

describe('Fase 46', () => {
  it('server.ts salta express.json en /live-preview', () => {
    const s = fs.readFileSync('server.ts', 'utf8');
    expect(s).toContain("req.path.startsWith('/live-preview')");
    expect(s).toContain('jsonBodyParser(req, res, next)');
    expect(s).not.toContain("app.use(express.json({ limit: '5mb' }));");
  });

  it('el cuerpo JSON llega intacto al proxy tras el parser global', async () => {
    const app = express();
    const jsonBodyParser = express.json({ limit: '5mb' });
    app.use((req, res, next) => {
      if (req.path.startsWith('/live-preview')) { next(); return; }
      jsonBodyParser(req, res, next);
    });
    app.post('/live-preview/api/tasks', (req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => res.json({ raw }));
    });
    app.post('/api/echo', (req, res) => res.json(req.body));
    const srv = app.listen(0);
    try {
      const port = (srv.address() as { port: number }).port;
      const body = JSON.stringify({ title: 'Prueba', priority: 'high' });
      const r1 = await fetch(`http://127.0.0.1:${port}/live-preview/api/tasks`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body,
      });
      expect((await r1.json()).raw).toBe(body);
      const r2 = await fetch(`http://127.0.0.1:${port}/api/echo`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body,
      });
      expect(await r2.json()).toEqual({ title: 'Prueba', priority: 'high' });
    } finally { srv.close(); }
  });

  it('listProjectRecords re-escanea carpetas al listar', () => {
    const s = fs.readFileSync('server/workspace/managerProjects.ts', 'utf8');
    const idx = s.indexOf('listProjectRecords(');
    expect(s.slice(idx, idx + 600)).toContain('discoverSandboxProjectsForState(state)');
  });

  it('ExperimentalWarning SQLite es aviso, no causa de error', () => {
    const warn = '(node:123) ExperimentalWarning: SQLite is an experimental feature and might change at any time';
    expect(isKnownWarningLine(warn)).toBe(true);
    expect(stripKnownWarnings(warn)).toBe('');
    const cause = formatBackendStartError(`${warn}\nTypeError: Cannot open database because the directory does not exist`);
    expect(cause.cause).toContain('Cannot open database');
    expect(cause.cause).not.toContain('ExperimentalWarning');
  });
});
