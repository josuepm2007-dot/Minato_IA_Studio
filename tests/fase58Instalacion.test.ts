// Fase 58 · Documentación de instalación: la guía para que otra
// persona instale MINATO sin Josué existe, está enlazada desde el
// README y el índice de docs, cubre el recorrido completo (requisitos,
// clon, instalación, arranque, primer uso, proveedores gratis/pago/
// local, problemas comunes) y es honesta sobre la beta. Sin código:
// solo documentación, así que las pruebas vigilan la guía misma.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf-8');

const guide = read('docs/INSTALACION.md');
const readme = read('README.md');
const docsIndex = read('docs/README.md');

describe('Fase 58 · guía de instalación', () => {
  it('está enlazada desde el README y el índice de documentación', () => {
    expect(readme).toContain('docs/INSTALACION.md');
    expect(docsIndex).toContain('INSTALACION.md');
  });

  it('cubre requisitos, clon, instalación y arranque con comandos reales', () => {
    expect(guide).toContain('Node.js 20');
    expect(guide).toContain(
      'git clone https://github.com/josuepm2007-dot/Minato_IA_Studio.git',
    );
    expect(guide).toContain('npm ci');
    expect(guide).toContain('npm run dev');
    expect(guide).toContain('http://127.0.0.1:3000');
  });

  it('explica primer uso y las tres vías de modelo: gratis, pago y local', () => {
    expect(guide).toContain('sesión local');
    expect(guide).toContain('Proveedores');
    expect(guide).toContain('Clave gratuita');
    expect(guide).toContain('Clave de pago');
    expect(guide).toContain('Ollama');
    expect(guide).toContain('qwen2.5-coder:3b');
    expect(guide).toContain('Clasificar todos');
  });

  it('es honesta sobre la beta y no promete servicio ni soporte', () => {
    expect(guide).toContain('beta');
    expect(guide).toContain('No hay servicio ni soporte comprometidos');
    expect(guide).not.toContain('100%');
  });

  it('incluye problemas comunes y la advertencia de no exponerlo', () => {
    expect(guide).toContain('Problemas comunes');
    expect(guide).toContain('EADDRINUSE');
    expect(guide).toContain('MINATO_ALLOW_EXTERNAL=true');
    expect(guide).toContain('MINATO_ADMIN_SECRET');
  });

  it('los enlaces internos de la guía apuntan a archivos que existen', () => {
    const links = [...guide.matchAll(/\]\(([^)]+)\)/g)]
      .map((m) => m[1])
      .filter((href) => !href.startsWith('http'));
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) {
      const target = path.resolve(root, 'docs', href.split('#')[0]);
      expect(fs.existsSync(target), href).toBe(true);
    }
  });
});
