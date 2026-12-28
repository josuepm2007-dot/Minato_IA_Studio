import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['./tests/vitest.setup.ts'],
    exclude: ['node_modules/**', 'dist/**', '.minato-backups/**'],
    // Fase 1 (2026-12-27): el default de Vitest (5 s) es menor que el trabajo
    // real medido de las pruebas con subprocesos: el validador TypeScript
    // admite 30 s por invocación de tsc y hay casos con dos invocaciones;
    // los analizadores sobre el repo real tardan ~11-12 s en frío. 60 s
    // alinea el timeout de prueba con el contrato del producto sin tocar
    // ninguna aserción; un cuelgue real sigue fallando, solo que con el
    // margen que el propio producto declara.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Fase 6 (2026-12-27): los timeouts explícitos por caso menores de
    // 60 s (58 casos de 15–30 s) se alinearon a 60_000 con el mismo
    // criterio medido de contención de la Fase 1; aserciones intactas.
    // Los plazos internos que son parte de la aserción (p. ej.
    // waitForCondition de 6 s en universalAutobackup) se conservan.
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary'],
      reportsDirectory: './coverage',
      include: ['src/**/*.{ts,tsx}', 'server/**/*.ts', 'shared/**/*.ts', 'server.ts'],
      exclude: ['**/*.d.ts'],
      // Umbrales = línea base medida el 2026-12-27 redondeada a la baja
      // (ver docs/ARCHITECTURE.md); solo pueden subir. La cobertura no
      // bloquea en CI: duplica el tiempo de suite sin beneficio diario;
      // se mide con `npm run test:coverage` al cerrar cada fase.
      thresholds: {
        lines: 60,
        functions: 52,
        branches: 51,
        statements: 59,
      },
    },
  },
});
