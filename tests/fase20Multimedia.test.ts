// Fase 20 · Multimedia (módulo 8 de 17): imágenes honestas.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CURATED_CATALOG_MODELS,
  isModelFreeModeAllowed,
} from '../server/providers/catalog';
import { imageDimensionsFromBuffer, mediaCostLabel } from '../server/media';
import { MEDIA_GALLERY_MAX as SERVER_GALLERY_MAX, StudioStore } from '../server/studioStore';
import {
  MEDIA_GALLERY_MAX,
  imageChoicesFromCatalog,
  originLabel,
  referenceSupported,
  seedSupported,
} from '../src/utils/imageModels';
import type { ModelCatalogEntry } from '../src/types';

function entry(partial: Partial<ModelCatalogEntry>): ModelCatalogEntry {
  return {
    id: 'x',
    providerName: 'Pollinations',
    displayName: 'X',
    capabilities: ['image_generation'],
    tier: 'free',
    freeModeAllowed: true,
    source: 'preset',
    ...partial,
  };
}

describe('Fase 20 · Multimedia honesta', () => {
  it('una sola fuente: el catálogo servidor trae los 7 modelos de imagen y la etiqueta coincide con el servidor', () => {
    const imageModels = CURATED_CATALOG_MODELS.filter((m) =>
      m.capabilities.includes('image_generation')
    );
    expect(imageModels.map((m) => m.id).sort()).toEqual([
      'flux',
      'gemini-3-pro-image',
      'gemini-3.1-flash-lite-image',
      'gemini-nano-banana-3',
      'gpt-image-1',
      'kontext',
      'turbo',
    ]);
    // Verdad gratis/pago: solo Pollinations es gratis; Gemini Image y
    // OpenAI son de pago (antes dos Gemini decían «Gratis con key»).
    for (const model of imageModels) {
      const free = isModelFreeModeAllowed(model.providerName, model.id);
      expect(free, `${model.providerName}/${model.id}`).toBe(
        model.providerName === 'Pollinations'
      );
      expect(model.tier === 'paid').toBe(!free);
    }
    const choices = imageChoicesFromCatalog(
      imageModels.map((m) =>
        entry({
          id: m.id,
          providerName: m.providerName,
          displayName: m.displayName,
          tier: m.tier,
          freeModeAllowed: isModelFreeModeAllowed(m.providerName, m.id),
        })
      )
    );
    expect(choices).toHaveLength(7);
    expect(choices.filter((c) => c.free).map((c) => c.modelId).sort()).toEqual([
      'flux',
      'kontext',
      'turbo',
    ]);
    for (const choice of choices) {
      expect(choice.label).toContain(choice.free ? '(Gratis)' : '(De paga)');
      expect(choice.label).not.toContain('Gratis con key');
    }
    // Sin adaptador real o retirado no entra, aunque el catálogo lo liste.
    expect(
      imageChoicesFromCatalog([
        entry({ id: 'img-x', providerName: 'Groq' }),
        entry({ id: 'flux', deprecated: true }),
        entry({ id: 'chat', capabilities: ['chat'] }),
      ])
    ).toHaveLength(0);
  });

  it('semilla solo Pollinations y referencia solo Gemini', () => {
    expect(seedSupported('Pollinations')).toBe(true);
    expect(seedSupported('Gemini')).toBe(false);
    expect(seedSupported('OpenAI')).toBe(false);
    expect(referenceSupported('Gemini')).toBe(true);
    expect(referenceSupported('Pollinations')).toBe(false);
    expect(referenceSupported('OpenAI')).toBe(false);
  });

  it('dimensiones reales desde la cabecera PNG/JPEG/WebP, no las pedidas', () => {
    const png = Buffer.alloc(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    png.writeUInt32BE(640, 16);
    png.writeUInt32BE(480, 20);
    expect(imageDimensionsFromBuffer(png)).toEqual({ width: 640, height: 480 });

    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x00, 0x04, 0x00, 0x03,
      0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    ]);
    expect(imageDimensionsFromBuffer(jpeg)).toEqual({ width: 1024, height: 768 });

    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0, 'ascii');
    webp.write('WEBP', 8, 'ascii');
    webp.write('VP8X', 12, 'ascii');
    webp[24] = 0xff; webp[25] = 0x03; webp[26] = 0x00; // 1023 + 1
    webp[27] = 0xff; webp[28] = 0x01; webp[29] = 0x00; // 511 + 1
    expect(imageDimensionsFromBuffer(webp)).toEqual({ width: 1024, height: 512 });

    expect(imageDimensionsFromBuffer(Buffer.from('no es imagen'))).toBeNull();
  });

  it('coste honesto: gratis, de paga con uso y de paga sin dato', () => {
    expect(mediaCostLabel(true)).toBe('Gratis');
    expect(mediaCostLabel(false, '1200 tokens')).toContain('De paga');
    expect(mediaCostLabel(false, '1200 tokens')).toContain('1200 tokens');
    expect(mediaCostLabel(false)).toBe('De paga · coste sin dato');
  });

  it('galería: tope visible 150, al expulsar se borra el archivo (sin huérfanos)', () => {
    expect(MEDIA_GALLERY_MAX).toBe(150);
    expect(SERVER_GALLERY_MAX).toBe(MEDIA_GALLERY_MAX);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-fase20-'));
    try {
      const store = new StudioStore(dir);
      const base = {
        ownerUid: 'local',
        prompt: 'p',
        providerName: 'Pollinations',
        modelId: 'flux',
        width: 1,
        height: 1,
        aspectRatio: '1:1',
        mimeType: 'image/png',
        projectPath: undefined,
        createdAt: new Date().toISOString(),
      };
      let evictedTotal = 0;
      for (let i = 0; i < MEDIA_GALLERY_MAX + 2; i += 1) {
        const { evicted } = store.saveMediaAsset(
          {
            ...base,
            id: `img-${i}`,
            filename: `img-${i}.png`,
            fileUrl: `/api/media/file/img-${i}`,
          },
          Buffer.from([0x89, 0x50])
        );
        evictedTotal += evicted.length;
      }
      expect(evictedTotal).toBe(2);
      expect(store.listMediaAssets('local')).toHaveLength(MEDIA_GALLERY_MAX);
      const files = fs.readdirSync(path.join(dir, 'minato-studio-3', 'media-assets'));
      expect(files).toHaveLength(MEDIA_GALLERY_MAX);
      expect(files).not.toContain('img-0.png');
      expect(files).not.toContain('img-1.png');
      expect(files).toContain(`img-${MEDIA_GALLERY_MAX + 1}.png`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('origen visible: Imágenes vs Chat Global vs sin registrar', () => {
    expect(originLabel('multimedia')).toBe('Imágenes');
    expect(originLabel('chat_global')).toContain('Chat Global');
    expect(originLabel(undefined)).toBe('Origen sin registrar');
    const toolchains = fs.readFileSync(
      new URL('../server/orchestrator/globalOrchestratorToolchains.ts', import.meta.url),
      'utf8'
    );
    expect(toolchains).toContain("origin: 'chat_global'");
  });

  it('UI: nombre honesto, avisos de pago/semilla/referencia y tope de galería', () => {
    const ui = fs.readFileSync(
      new URL('../src/components/MediaTab.tsx', import.meta.url),
      'utf8'
    );
    expect(ui).toContain('Estudio de generación de imágenes');
    expect(ui).toContain('no genera video, audio ni 3D');
    expect(ui).not.toContain('IMAGE_MODELS');
    expect(ui).not.toContain('Gratis con key');
    expect(ui).toContain('imageChoicesFromCatalog');
    expect(ui).toContain('Permitir modelos de pago');
    expect(ui).toContain('La semilla solo la usa Pollinations');
    expect(ui).toContain('La imagen de referencia solo la usa Gemini');
    expect(ui).toContain('MEDIA_GALLERY_MAX');
    expect(ui).toContain('originLabel(selectedAsset.origin)');
    const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    expect(app).toContain("label: 'Imágenes'");
    expect(app).not.toContain("label: 'Multimedia'");
  });
});
