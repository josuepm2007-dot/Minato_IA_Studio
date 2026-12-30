// Fase 36 · Contrato congelado antes de escribir.
//
// Antes de esta fase, Frontend, Backend, Mobile e Integration arrancaban
// en la misma ola de implementación que API y el Diseñador: cada capa
// inventaba sus endpoints, DTO y props sobre la marcha y los choques se
// descubrían al compilar o en la vista previa. Ahora hay UN artefacto de
// contrato (`contracts/minato-contract.json`) que firma Arquitecto/API en
// una sub-ola previa (con el Diseñador cerrando tokens/estilos en la
// misma sub-ola, antes de Frontend), validado con Zod en código, inyectado
// completo en el prompt de cada consumidor y protegido por la guarda de
// propiedad: cambiarlo es propuesta al firmante + revalidación, nunca
// edición libre de otra capa.
//
// Módulo puro (sin red ni disco): el plan compartido y el flujo de la
// corrida lo conectan. La firma no la declara el modelo dentro del JSON:
// la registra el sistema (quién emitió el bloque válido) en el plan.
import crypto from 'node:crypto';
import { z } from 'zod';

/** Ruta única del artefacto de contrato dentro del proyecto generado. */
export const CONTRACT_ARTIFACT_PATH = 'contracts/minato-contract.json';

/** Bloque de salida con el que el firmante entrega el contrato. */
export const CONTRACT_BLOCK_TAG = 'minato-contract';

const FieldSchema = z.object({
  name: z.string().min(1, 'campo sin nombre'),
  type: z.string().min(1, 'campo sin tipo'),
  optional: z.boolean().optional(),
});

const ContractErrorSchema = z.object({
  status: z
    .number()
    .int('status debe ser entero')
    .min(400, 'status de error debe ser >= 400')
    .max(599, 'status de error debe ser <= 599'),
  code: z.string().min(1, 'error sin código'),
  description: z.string().optional(),
});

const EndpointSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z
    .string()
    .min(1, 'endpoint sin ruta')
    .refine((p) => p.startsWith('/'), {
      message: 'la ruta del endpoint debe empezar con "/"',
    }),
  requestDto: z.string().min(1).optional(),
  responseDto: z.string().min(1, 'endpoint sin DTO de salida'),
  errors: z
    .array(ContractErrorSchema)
    .min(1, 'cada endpoint declara al menos un error (status + código)'),
});

const SharedTypeSchema = z.object({
  name: z
    .string()
    .regex(/^[A-Z][A-Za-z0-9_]*$/, 'tipo compartido en PascalCase'),
  fields: z.array(FieldSchema).min(1, 'tipo compartido sin campos'),
});

const ComponentPropsSchema = z.object({
  component: z
    .string()
    .regex(/^[A-Z][A-Za-z0-9_]*$/, 'componente en PascalCase'),
  props: z.array(FieldSchema),
});

export const FrozenContractSchema = z
  .object({
    version: z.literal(1),
    endpoints: z.array(EndpointSchema).default([]),
    sharedTypes: z.array(SharedTypeSchema).default([]),
    componentProps: z.array(ComponentPropsSchema).default([]),
    notes: z.string().optional(),
  })
  .superRefine((contract, ctx) => {
    if (
      contract.endpoints.length === 0 &&
      contract.sharedTypes.length === 0 &&
      contract.componentProps.length === 0
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'contrato vacío: declara endpoints, tipos compartidos o props de componentes',
      });
    }
    const typeNames = new Set<string>();
    for (const t of contract.sharedTypes) {
      if (typeNames.has(t.name)) {
        ctx.addIssue({
          code: 'custom',
          message: `tipo compartido duplicado: ${t.name}`,
        });
      }
      typeNames.add(t.name);
      const fieldNames = new Set<string>();
      for (const f of t.fields) {
        if (fieldNames.has(f.name)) {
          ctx.addIssue({
            code: 'custom',
            message: `campo duplicado en ${t.name}: ${f.name}`,
          });
        }
        fieldNames.add(f.name);
      }
    }
    const dtoExists = (dto: string) =>
      typeNames.has(dto.replace(/\[\]$/, '').trim());
    const endpointKeys = new Set<string>();
    for (const e of contract.endpoints) {
      const key = `${e.method} ${e.path}`;
      if (endpointKeys.has(key)) {
        ctx.addIssue({ code: 'custom', message: `endpoint duplicado: ${key}` });
      }
      endpointKeys.add(key);
      if (
        (e.method === 'POST' || e.method === 'PUT' || e.method === 'PATCH') &&
        !e.requestDto
      ) {
        ctx.addIssue({
          code: 'custom',
          message: `${key} necesita requestDto (DTO de entrada)`,
        });
      }
      for (const [label, dto] of [
        ['requestDto', e.requestDto],
        ['responseDto', e.responseDto],
      ] as const) {
        if (dto && !dtoExists(dto)) {
          ctx.addIssue({
            code: 'custom',
            message: `${key}: ${label} "${dto}" no está declarado en sharedTypes`,
          });
        }
      }
      const statuses = new Set<number>();
      for (const err of e.errors) {
        if (statuses.has(err.status)) {
          ctx.addIssue({
            code: 'custom',
            message: `${key}: error ${err.status} duplicado`,
          });
        }
        statuses.add(err.status);
      }
    }
    const components = new Set<string>();
    for (const c of contract.componentProps) {
      if (components.has(c.component)) {
        ctx.addIssue({
          code: 'custom',
          message: `componente duplicado en componentProps: ${c.component}`,
        });
      }
      components.add(c.component);
      const propNames = new Set<string>();
      for (const p of c.props) {
        if (propNames.has(p.name)) {
          ctx.addIssue({
            code: 'custom',
            message: `prop duplicada en ${c.component}: ${p.name}`,
          });
        }
        propNames.add(p.name);
      }
    }
  });

export type FrozenContract = z.infer<typeof FrozenContractSchema>;

export interface FrozenContractVerdict {
  ok: boolean;
  contract?: FrozenContract;
  /** JSON canónico (defaults aplicados) que se escribe en el artefacto. */
  canonicalContent?: string;
  /** sha256 del contenido canónico: la huella de lo congelado. */
  hash?: string;
  errors: string[];
}

/** Valida el contrato (texto JSON u objeto) contra el esquema Zod. */
export function parseFrozenContract(
  input: string | unknown
): FrozenContractVerdict {
  let value: unknown = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch (err) {
      return {
        ok: false,
        errors: [
          `contrato no es JSON válido (${err instanceof Error ? err.message : String(err)})`,
        ],
      };
    }
  }
  const result = FrozenContractSchema.safeParse(value);
  if (!result.success) {
    return {
      ok: false,
      errors: result.error.issues
        .slice(0, 8)
        .map((issue) => `${issue.path.join('.') || '(raíz)'} — ${issue.message}`),
    };
  }
  const canonicalContent = `${JSON.stringify(result.data, null, 2)}\n`;
  return {
    ok: true,
    contract: result.data,
    canonicalContent,
    hash: crypto.createHash('sha256').update(canonicalContent, 'utf-8').digest('hex'),
    errors: [],
  };
}

/** Bloques ```minato-contract de una salida de agente (texto JSON crudo). */
export function extractFrozenContractBlocks(output: string): string[] {
  return Array.from(
    String(output || '').matchAll(/```minato-contract\s*([\s\S]*?)\s*```/gi)
  ).map((m) => m[1]);
}

/**
 * Último bloque minato-contract de la salida, validado. Sin bloque no hay
 * firma: `found: false` y el llamador decide si eso es error (firmante
 * con contrato pendiente) o propuesta ausente (consumidor).
 */
export function parseFrozenContractBlock(
  output: string
): FrozenContractVerdict & { found: boolean } {
  const blocks = extractFrozenContractBlocks(output);
  if (blocks.length === 0) return { found: false, ok: false, errors: [] };
  return { found: true, ...parseFrozenContract(blocks[blocks.length - 1]) };
}

// ---------------------------------------------------------------------------
// Roles: quién firma, quién consume, quién diseña antes que Frontend
// ---------------------------------------------------------------------------

export interface ContractRoleLike {
  role?: string;
  specializedRole?: string;
}

function specOf(agent: ContractRoleLike): string {
  return String(agent.specializedRole || '').toLowerCase();
}

/**
 * Prioridad de firma: API primero (dueño de contratos/rutas desde la
 * Fase 35), luego Arquitecto. `null` = este agente no firma el contrato.
 */
export function contractSignerRank(agent: ContractRoleLike): number | null {
  const spec = specOf(agent);
  if (spec === 'api_developer') return 0;
  if (spec === 'software_architect') return 1;
  if (spec === 'system_architect') return 2;
  if (spec === 'principal_engineer') return 3;
  if (String(agent.role || '').toLowerCase() === 'architect') return 4;
  return null;
}

export function isContractSigner(agent: ContractRoleLike): boolean {
  return contractSignerRank(agent) !== null;
}

/** El Diseñador: rol designer (su specializedRole es frontend_developer). */
export function isDesignerAgent(agent: ContractRoleLike): boolean {
  const spec = specOf(agent);
  return (
    String(agent.role || '').toLowerCase() === 'designer' ||
    spec === 'ui_ux_designer' ||
    spec === 'ui_designer' ||
    spec === 'ux_designer'
  );
}

/**
 * Capas que implementan CONTRA el contrato congelado y por eso dependen
 * del firmante: Frontend, Backend, Mobile e Integration (y Programador
 * full-stack, que implementa ambas capas). El Diseñador no es consumidor:
 * va en la sub-ola previa cerrando tokens/estilos.
 */
export function isContractConsumer(agent: ContractRoleLike): boolean {
  if (isDesignerAgent(agent)) return false;
  return [
    'frontend_developer',
    'backend_developer',
    'mobile_developer',
    'integration_specialist',
    'fullstack_developer',
  ].includes(specOf(agent));
}

/** Frontend que espera tokens/estilos cerrados del Diseñador. */
export function isFrontendConsumer(agent: ContractRoleLike): boolean {
  if (isDesignerAgent(agent)) return false;
  return ['frontend_developer', 'fullstack_developer'].includes(specOf(agent));
}

/** Ejemplo mínimo del bloque para el prompt del firmante. */
export const CONTRACT_BLOCK_EXAMPLE = [
  '```minato-contract',
  '{',
  '  "version": 1,',
  '  "endpoints": [',
  '    { "method": "GET", "path": "/api/tasks", "responseDto": "TaskList",',
  '      "errors": [{ "status": 401, "code": "unauthorized" }] },',
  '    { "method": "POST", "path": "/api/tasks", "requestDto": "CreateTask", "responseDto": "Task",',
  '      "errors": [{ "status": 400, "code": "validation_error" }] }',
  '  ],',
  '  "sharedTypes": [',
  '    { "name": "Task", "fields": [{ "name": "id", "type": "string" }, { "name": "title", "type": "string" }] },',
  '    { "name": "TaskList", "fields": [{ "name": "items", "type": "Task[]" }] },',
  '    { "name": "CreateTask", "fields": [{ "name": "title", "type": "string" }] }',
  '  ],',
  '  "componentProps": [',
  '    { "component": "TaskForm", "props": [{ "name": "onSubmit", "type": "(input: CreateTask) => void" }] }',
  '  ]',
  '}',
  '```',
].join('\n');
