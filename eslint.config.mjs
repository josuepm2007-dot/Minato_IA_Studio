import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// Fase 6 (2026-12-27): ESLint real para TypeScript/React, además del lint
// de reglas de Firestore que ya existía. Conjunto sensato orientado a
// errores reales (no formateo): recommended de typescript-eslint sin
// reglas que exijan información de tipos (rápido y sin falsos positivos
// por proyecto), rules-of-hooks como error y exhaustive-deps como aviso
// (avisos históricos de dependencias de efectos: se revisan al tocar
// cada efecto, no se silencian ni se fuerzan en esta fase).
// Las reglas del React Compiler de eslint-plugin-react-hooks v7
// (set-state-in-effect, refs, immutability, preserve-manual-memoization)
// quedan fuera por ahora: señalan patrones históricos extendidos y
// activarlas exige una pasada de diseño por componente, no un arreglo
// mecánico. Queda documentado en docs/ARCHITECTURE.md.
export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      '.minato-backups/**',
      '.vitest/**',
      // Informes históricos íntegros; no son código del proyecto.
      'docs/reports/**',
    ],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
  {
    files: [
      'src/**/*.{ts,tsx}',
      'server/**/*.ts',
      'shared/**/*.ts',
      'tests/**/*.ts',
      'server.ts',
      'vite.config.ts',
      'vitest.config.ts',
    ],
    extends: [...tseslint.configs.recommended],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // El prefijo _ marca intencionalmente «no usado» (destructuring
      // para omitir campos, parámetros de firma obligada, catch).
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
    },
  }
);
