// Fase 60 · Preparar release nueva: el borrador 5.3.0 existe, es
// honesto (beta, sin publicar, limitaciones) y la versión real sigue
// en 5.2.0 hasta que Josué apruebe publicar. Solo documentación.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf-8');

const draft = read('docs/RELEASE-5.3.0-DRAFT.md');
const checklist = read('docs/RELEASE-CHECKLIST.md');
const docsIndex = read('docs/README.md');
const pkg = JSON.parse(read('package.json')) as { version: string };

describe('Fase 60 · preparación de release', () => {
  it('propone 5.3.0 sin publicarla y la versión real sigue 5.2.0', () => {
    expect(draft).toContain('5.3.0');
    expect(draft).toContain('Sin publicar, sin tag');
    expect(pkg.version).toBe('5.2.0');
  });

  it('resume lo nuevo desde 5.2.0 sin exagerar', () => {
    expect(draft).toContain('17 módulos');
    expect(draft).toContain('Ollama');
    expect(draft).toContain('Doctor');
    expect(draft).toContain('beta auto-hospedada');
  });

  it('declara limitaciones y enlaza la guía de instalación', () => {
    expect(draft).toContain('Limitaciones conocidas');
    expect(draft).toContain('INSTALACION.md');
    expect(draft).toContain('npm run verify');
  });

  it('el checklist 5.3.0 deja la publicación pendiente de aprobación', () => {
    expect(checklist).toContain('5.3.0');
    expect(checklist).toContain('aprobación explícita de Josué');
    expect(docsIndex).toContain('RELEASE-5.3.0-DRAFT.md');
  });
});
