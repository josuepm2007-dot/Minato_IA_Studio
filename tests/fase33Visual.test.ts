// Fase 33 · Visual: tokens únicos, contraste AA, tipografía entera,
// tres radios y rojo solo para error. Sin tocar lógica.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function srcFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? srcFiles(path) : [path];
  }).filter((path) => /\.(tsx|ts|css)$/.test(path));
}

const files = srcFiles('src');
const all = files.map((path) => readFileSync(path, 'utf8')).join('\n');
const css = readFileSync('src/index.css', 'utf8');

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('Fase 33 · tokens y contraste', () => {
  it('grises de texto cumplen AA 4.5:1 sobre la superficie', () => {
    expect(contrast('#8ea0c2', '#131a30')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#98a8ca', '#131a30')).toBeGreaterThanOrEqual(4.5);
    expect(all).not.toContain('#64759B');
    expect(all).not.toContain('text-slate-500');
    expect(all).not.toContain('text-slate-600');
  });

  it('un acento violeta y semánticos declarados', () => {
    expect(css).toContain('--accent-primary: #8b5cf6');
    expect(css).toContain('--semantic-info: #38bdf8');
    expect(css).toContain('--border-focus: #a78bfa');
  });
});

describe('Fase 33 · tipografía y radios', () => {
  it('sin tamaños decimales', () => {
    expect(all).not.toMatch(/text-\[\d+\.\d+px\]/);
    expect(css).not.toMatch(/font-size: \d+\.\d+px/);
  });

  it('tres radios: md, lg y xl', () => {
    expect(all).not.toContain('rounded-2xl');
    expect(all).not.toContain('rounded-[4px]');
  });

  it('progreso en violeta; rojo solo error', () => {
    const card = readFileSync('src/components/global-chat/ProjectLifecycleCard.tsx', 'utf8');
    expect(card).toContain("isError\n                  ? 'bg-rose-500'");
    expect(card).toContain('from-violet-500');
  });
});
