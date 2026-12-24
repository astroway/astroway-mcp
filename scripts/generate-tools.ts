/**
 * Build-time generator: fetch the live AstroWay OpenAPI spec, classify each
 * POST endpoint by input shape, emit `src/tools.generated.ts` for the MCP
 * server to register.
 *
 * v0.4+ — emits TYPED Zod schemas for endpoints whose openapi.json schema
 * is a `$ref` into `components.schemas`. The referenced JSON Schema is
 * converted to Zod source code via `json-schema-to-zod` and embedded inline.
 * Endpoints without typed schemas fall back to the 7 hand-written shapes
 * (chart, twoChart, chartTarget, etc.) via the heuristic classifier.
 *
 * v0.3+ — also injects credit-cost annotation into each tool description by
 * fetching /v1/public/endpoint-costs (falls back to no annotation if endpoint
 * is unreachable, build still succeeds).
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { jsonSchemaToZod } from 'json-schema-to-zod';
import { dedupeDescriptions } from './dedupe-descriptions.ts';
import { mergeFamilies } from './tool-families.ts';
import { capOutputDepth, OUTPUT_DEPTH } from './output-depth.ts';

const KEEP_KEYLESS = new Set(['/agent/tools']);
const OPENAPI_URL = process.env.ASTROWAY_OPENAPI_URL ?? 'https://api.astroway.info/v1/openapi.json';
const COSTS_URL = process.env.ASTROWAY_COSTS_URL ?? 'https://api.astroway.info/v1/public/endpoint-costs';

type SchemaKind =
  | 'chart' | 'twoChart' | 'chartTarget'
  | 'horoscopeSign' | 'horoscopeCompat'
  | 'year' | 'date' | 'generic'
  | 'typed'  // ← new in v0.4
  | 'none';  // ← v1.2: GET lookups, no request body and no declared query params

interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

interface GeneratedTool {
  name: string;
  /** v1.2 — 'GET' for lookup endpoints; omitted (POST) for everything else. */
  httpMethod?: 'GET';
  /** v1.3 — names substituted into the URL rather than sent as a body. */
  pathParams?: string[];
  /**
   * v0.9+ — namespaced canonical tool name `astroway_<prefix>_<name>`.
   * Server registers this by default; `MCP_FLAT_TOOLS=1` falls back to `name`
   * for users transitioning from pre-v0.9.
   */
  prefixedName: string;
  description: string;
  endpoint: string;
  schemaKind: SchemaKind;
  group: string;
  cost?: number;
  /** Set on a merged tool whose members cost different amounts: the cheapest; cost is the dearest. */
  costMin?: number;
  tier?: string;
  /** Component name for typedSchemaKind — references an entry in TYPED_SCHEMAS map. */
  typedRef?: string;
  /** Human-readable label (from OpenAPI op.summary) — falls back to name at registration. */
  title?: string;
  /** MCP tool annotations — see classifyAnnotations() for group rules. */
  annotations: ToolAnnotations;
  /**
   * v0.6+ — when true, the OUTPUT_SCHEMAS map has a Zod schema for this tool's
   * response data shape. MCP server registers it as the tool's outputSchema.
   */
  hasOutput?: boolean;
}

interface OpenAPIOperation {
  tags?: string[];
  summary?: string;
  description?: string;
  operationId?: string;
  security?: unknown[];
  deprecated?: boolean;
  parameters?: { name?: string; in?: string; required?: boolean; schema?: { type?: string } }[];
  requestBody?: {
    content?: {
      'application/json'?: {
        example?: unknown;
        schema?: { $ref?: string; type?: string };
      };
    };
  };
  responses?: Record<string, {
    content?: {
      'application/json'?: {
        schema?: Record<string, any>;
      };
    };
  }>;
}

interface OpenAPIDoc {
  paths: Record<string, Record<string, OpenAPIOperation>>;
  components?: { schemas?: Record<string, unknown> };
}

interface CostManifest {
  endpoints: Record<string, { tier: string; cost: number }>;
  /** Free paths with their methods, '*' = any. Absent from an older API. */
  free?: Record<string, string[]>;
  /** What a path in neither list costs. */
  default_cost?: number;
}

/** The price of one call; undefined only when the API did not say. */
function priceOf(costs: CostManifest, path: string, method: string): { cost: number; tier?: string } | undefined {
  const free = costs.free?.[path];
  if (free && (free.includes('*') || free.includes(method))) return { cost: 0 };
  const listed = costs.endpoints[path];
  if (listed) return listed;
  return costs.free && costs.default_cost !== undefined ? { cost: costs.default_cost } : undefined;
}

function sanitizeName(path: string): string {
  return path
    .replace(/^\//, '')
    .replace(/[/-]/g, '_')
    .replace(/[^a-zA-Z0-9_]/g, '');
}

const TWO_CHART_PREFIXES = [
  '/synastry', '/composite', '/davison',
  '/interpret/synastry', '/horoscope/compatibility-personalised',
  '/vedic/compatibility/', '/cross/synastry',
  '/reports/synastry', '/reports/ai/synastry',
];

const CHART_TARGET_HINTS = [
  '/transits', '/progressions', '/solar-return', '/lunar-return',
  '/secondary-progressions', '/saturn-return', '/transit-calendar',
  '/dashas/', '/lunar-phase-day', '/at-date',
];

function classifyFallback(endpointPath: string, body: string | null): SchemaKind {
  // Robust check first — body containing both `chart1` and `chart2` keys is unambiguously two-chart.
  if (body && /"chart1"\s*:/.test(body) && /"chart2"\s*:/.test(body)) {
    return 'twoChart';
  }
  for (const p of TWO_CHART_PREFIXES) {
    if (endpointPath.startsWith(p) || endpointPath === p) return 'twoChart';
  }
  for (const h of CHART_TARGET_HINTS) {
    if (endpointPath.includes(h)) return 'chartTarget';
  }
  if (endpointPath.startsWith('/horoscope/compatibility')) return 'horoscopeCompat';
  if (endpointPath.startsWith('/horoscope/')) return 'horoscopeSign';
  if (body && /"year"\s*:/.test(body) && !/"date"/.test(body)) return 'year';
  if (body && /"date"/.test(body) && !/"latitude"/.test(body) && !/"chart1_date"/.test(body)) return 'date';
  if (body && /"date"/.test(body) && /"time"/.test(body) && /"latitude"/.test(body)) return 'chart';
  return 'generic';
}

function trimDesc(desc: string, max = 600): string {
  const clean = desc.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  // End on a whole sentence when one fits: a clause cut mid-word reads as a different instruction.
  const cut = clean.slice(0, max);
  const stop = cut.lastIndexOf('. ');
  return stop > max / 2 ? cut.slice(0, stop + 1) : cut.slice(0, max - 1) + '…';
}

const TIER_NAMES: Record<string, string> = {
  TIER_HALF: 'Tier ½', TIER_1: 'Tier 1', TIER_2: 'Tier 2', TIER_3: 'Tier 3',
  TIER_4: 'Tier 4', TIER_4_5: 'Tier 4.5', TIER_5: 'Tier 5', TIER_6: 'Tier 6',
  TIER_7: 'Tier 7', TIER_8: 'Tier 8',
};

/**
 * v1.5+: MCP-only guardrail lines, appended after trimDesc() so they never
 * fall inside the 380-char cut. The OpenAPI description is written for a
 * human reading API docs; this is written for the model holding the tool
 * result, for the handful of endpoints where an empty field is exactly what
 * an LLM tends to paper over on its own. Keyed by request path.
 * Facts about the answer only: the Claude directory rejects a description
 * that tells the model how to behave.
 */
const AGENT_GUARDRAILS: Record<string, string> = {
  '/natal-texts': 'Keys with no text in the requested `lang` come back listed in `missing`, not in `texts`. No substitute text exists for those keys.',
};

function buildDescription(rawDesc: string, body: string | null, group: string, cost?: number, tier?: string, deprecated?: boolean, kind?: SchemaKind, endpointPath?: string, httpMethod?: string, required?: string[]): string {
  let out = trimDesc(rawDesc);
  out += `\n\n[Group: ${group}]`;
  // The REST route lets an agent match a tool to docs, find_endpoint results and SDK code.
  if (endpointPath) out += `\n[Endpoint: ${httpMethod ?? 'POST'} /v1${endpointPath}]`;
  if (required && required.length) out += `\n[Required: ${required.join(', ')}]`;
  if (cost === 0) {
    out += `\n[Cost: free]`;
  } else if (cost !== undefined) {
    const tierLabel = tier && TIER_NAMES[tier] ? ` (${TIER_NAMES[tier]})` : '';
    const formatted = cost >= 1000 ? cost.toLocaleString('en-US') : String(cost);
    let costLine = `[Cost: ${formatted} credit${cost === 1 ? '' : 's'}${tierLabel}]`;
    if (cost >= 1000) {
      const pct = Math.round((cost / 10000) * 100);
      costLine += ` ⚠️ Premium — ~${pct}% of the free monthly budget per call.`;
    } else if (cost >= 250) {
      costLine += ` ⚠️ Heavy: ~${Math.round((cost / 10000) * 100)}% of the free monthly budget per call.`;
    }
    out += `\n${costLine}`;
  } else {
    // v0.10+ — F14: every tool gets an explicit cost line, also when the
    // price table could not be read.
    out += `\n[Cost: see your plan — endpoint not in the public credit manifest]`;
  }
  if (deprecated) {
    out += `\n[⚠️ DEPRECATED — will be removed in a future API version.]`;
  }
  // v0.9.2+ — only include the example body for tools with the opaque
  // `body: z.record(unknown)` fallback. Typed and hand-written shapes already
  // expose field-level descriptions and constraints (regex, enum, range), so
  // the example string would be redundant — dropping it cuts ~50-60% of the
  // tokens in those tool descriptions.
  if (kind === 'generic' && body && body.trim() && body !== 'null' && body.length < 320) {
    out += `\n\nExample request body: ${body.trim()}`;
  }
  const guardrail = endpointPath ? AGENT_GUARDRAILS[endpointPath] : undefined;
  if (guardrail) {
    out += `\n\n${guardrail}`;
  }
  return out;
}

async function fetchCostManifest(): Promise<CostManifest> {
  try {
    console.log(`[generate-tools] fetching cost manifest from ${COSTS_URL}`);
    const res = await fetch(COSTS_URL);
    if (!res.ok) {
      // a release without prices looks finished: the publishing job stops here and tries again the next day
      if (process.env.CI) throw new Error(`cost manifest answered ${res.status}`);
      console.warn(`[generate-tools] cost manifest fetch failed: ${res.status}. Annotations will be skipped.`);
      return { endpoints: {} };
    }
    const json = await res.json() as { ok: boolean; data?: CostManifest };
    const count = Object.keys(json.data?.endpoints ?? {}).length;
    if (json.ok && json.data && count > 0) {
      console.log(`[generate-tools] loaded cost manifest: ${count} endpoints`);
      return json.data;
    }
    if (process.env.CI) throw new Error('cost manifest answered without prices');
    console.warn(`[generate-tools] cost manifest invalid response. Annotations will be skipped.`);
    return { endpoints: {} };
  } catch (e: any) {
    if (process.env.CI) throw e;
    console.warn(`[generate-tools] cost manifest unavailable: ${e?.message}. Annotations will be skipped.`);
    return { endpoints: {} };
  }
}

/** Resolve a $ref like "#/components/schemas/ChartInput" to the component name. */
function refToComponentName(ref: string): string | null {
  const m = ref.match(/^#\/components\/schemas\/(.+)$/);
  return m ? m[1] : null;
}

/**
 * v0.9+ — group → namespace prefix used in `astroway_<prefix>_<tool>` naming.
 * Manual overrides for ambiguous or multi-word groups; everything else falls
 * back to the auto-derived first-word lowercase.
 */
const GROUP_PREFIX_OVERRIDES: Record<string, string> = {
  'Core': 'western',
  'Comparisons': 'relational',
  'Prognostics': 'prognostics',
  'Specialized Charts': 'specialized',
  'Aspects & Points': 'aspects',
  'Calendar & Cycles': 'calendar',
  'Dignities & Receptions': 'dignities',
  'Astro-Geography': 'geo',
  'Modern Psychological': 'psychological',
  'Evolutionary Astrology': 'evolutionary',
  'Family Astrology': 'family',
  'Pet Astrology': 'pet',
  'Business Astrology': 'business',
  'Financial Astrology': 'financial',
  'Cosmobiology / Hamburg School': 'cosmobiology',
  'Visualization': 'render',
  'Real-time Streaming': 'stream',
  'White-label': 'whitelabel',
  'AI Reports': 'reports',
  'AI Interpretations': 'ai',
  'AI & MCP': 'mcp',
  'MCP Advanced': 'mcp',
  'Human Design': 'hd',
  'BaZi (Four Pillars)': 'bazi',
  'Mayan Calendars': 'mayan',
  'Chinese — Zodiac & Feng Shui': 'chinese',
  'Zi Wei Dou Shu (Purple Star) — MVP': 'ziwei',
  /* api-calc dropped the "MVP" qualifier from this tag once the feature left
     MVP status; the group now ships under the bare title. Kept alongside the
     old key rather than replacing it, so a cached description or an older
     openapi.json snapshot carrying "MVP" still resolves to the same prefix. */
  'Zi Wei Dou Shu (Purple Star)': 'ziwei',
  'Destiny Matrix': 'destiny_matrix',
  'I Ching (Standalone)': 'iching',
  'Geomancy (Agrippa)': 'geomancy',
  'Elder Futhark Runes': 'runes',
  'Palmistry (Cheiro)': 'palmistry',
  /* Without this the prefix is `agent_platform`, and the group filter reads
     only the first word after `astroway_`, so ASTROWAY_TOOL_GROUPS=agent would
     be the way to select a tool named astroway_agent_platform_agent_tools.
     Named before its first release, so nothing is renamed by it. */
  'Agent Platform': 'agent',
};

/**
 * Group titles carry a qualifier after a separator, and the separator changed:
 * the em-dash in `Chinese <em-dash> Zodiac & Feng Shui` became a colon when the
 * prose sweep went through api-calc on 2026-08-17. Both the override lookup and
 * the head split were written against the old character alone, so 118 tools
 * were renamed by a punctuation change: the whole title became the prefix, and
 * `astroway_chinese_feng_shui_kua` came out as
 * `astroway_chinese_zodiac_feng_shui_chinese_feng_shui_kua`.
 *
 * Matching is on the letters now, so neither separator, nor a future one, moves
 * a tool name. A tool name is an API: an agent that learned it should keep
 * finding it.
 */
const GROUP_SEPARATOR = /[—:]/;

/** `Chinese — Zodiac & Feng Shui` and `Chinese: Zodiac & Feng Shui` both → `chinese zodiac feng shui`. */
function normaliseGroupKey(group: string): string {
  return group.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const OVERRIDES_BY_NORMALISED_KEY = new Map(
  Object.entries(GROUP_PREFIX_OVERRIDES).map(([k, v]) => [normaliseGroupKey(k), v]),
);

export function derivePrefix(group: string): string {
  const override = OVERRIDES_BY_NORMALISED_KEY.get(normaliseGroupKey(group));
  if (override) return override;
  // 'Numerology: Pythagorean' → 'numerology'
  // 'Hellenistic: Brennan tradition' → 'hellenistic'
  // 'Tarot: Rider-Waite-Smith' → 'tarot'
  const head = group.split(GROUP_SEPARATOR)[0]!.trim();
  return head.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** Build the v0.9+ canonical name `astroway_<prefix>_<tool>` with duplicate-prefix collapse. */
export function prefixToolName(originalName: string, group: string): string {
  const prefix = derivePrefix(group);
  // Avoid `astroway_vedic_vedic_dashas_…` when toolName already begins with the prefix.
  const stripped = originalName.startsWith(prefix + '_') ? originalName.slice(prefix.length + 1) : originalName;
  return `astroway_${prefix}_${stripped}`
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_');
}

/**
 * MCP tool annotation classifier (v0.5+).
 *
 * Rules:
 *   - Webhooks → registers external callback → not read-only, not idempotent
 *   - Reports / AI Reports → creates persistent server-side record → not read-only, not idempotent
 *   - Real-time Streaming → opens connection → not read-only, not idempotent
 *   - AI Interpretations / interpret_* / *_ai_* / AI & MCP → LLM nondeterminism → read-only, not idempotent
 *   - Everything else → deterministic compute → read-only, idempotent
 *
 * destructiveHint stays false everywhere — no API endpoint deletes user data via this surface.
 * openWorldHint is true for anything reaching LLM/streaming/external state.
 */
export function classifyAnnotations(group: string, toolName: string): ToolAnnotations {
  const g = group.toLowerCase();
  const n = toolName.toLowerCase();

  if (g === 'webhooks') {
    return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  }
  if (g === 'reports' || g === 'ai reports') {
    return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  }
  if (g === 'real-time streaming') {
    return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  }
  if (
    g === 'ai interpretations' ||
    g === 'ai & mcp' ||
    n.startsWith('interpret_') ||
    n.includes('_ai_')
  ) {
    return { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  }
  return { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
}

async function main(): Promise<void> {
  console.log(`[generate-tools] fetching OpenAPI from ${OPENAPI_URL}`);
  const res = await fetch(OPENAPI_URL);
  if (!res.ok) {
    throw new Error(`Fetch failed: ${res.status} ${res.statusText}`);
  }
  const doc = (await res.json()) as OpenAPIDoc;
  const costs = await fetchCostManifest();

  const components = doc.components?.schemas ?? {};
  const componentNames = Object.keys(components).sort();
  console.log(`[generate-tools] openapi has ${componentNames.length} components.schemas`);

  const tools: GeneratedTool[] = [];
  /* Synthetic components built from path parameters. Merged into `components`
     below so the normal typed-schema emitter picks them up unchanged. */
  const syntheticComponents: Record<string, unknown> = {};
  const skippedReason: Record<string, number> = {};
  let costAnnotated = 0;
  let typedCount = 0;
  let queryCount = 0;

  for (const [path, methods] of Object.entries(doc.paths)) {
    /* v1.2 — GET lookups become tools too. Before this, every generator
       filtered on `methods.post` and 93 GET-only paths reached no consumer at
       all: the tarot, zodiac and esoteric dictionaries, /acg/categories,
       /muhurta/types. The keyless /reference/* tables were the only ones
       mitigated, and only as MCP resources. */
    const op = methods.post ?? methods.get;
    const httpMethod: 'GET' | 'POST' = methods.post ? 'POST' : 'GET';
    if (!op) {
      skippedReason['no-get-or-post'] = (skippedReason['no-get-or-post'] ?? 0) + 1;
      continue;
    }
    /* v1.3 — templated paths are supported. api-calc declares their `{brace}`
       parameters since 2026-08-04; before that the spec was invalid there and
       there was nothing to generate a schema from. A path whose braces are
       still undeclared is skipped rather than guessed at. */
    const braceNames = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    const declaredPath = (op.parameters ?? []).filter((prm: any) => prm?.in === 'path');
    if (braceNames.length > 0) {
      const declaredNames = declaredPath.map((prm: any) => String(prm.name));
      const undeclared = braceNames.filter((b) => !declaredNames.includes(b));
      if (undeclared.length > 0) {
        console.warn(`[generate-tools] skipping ${path}: undeclared path param(s) ${undeclared.join(', ')}`);
        skippedReason['path-param-undeclared'] = (skippedReason['path-param-undeclared'] ?? 0) + 1;
        continue;
      }
    }
    const tags = op.tags ?? [];
    const group = tags[0] ?? 'Uncategorized';
    if (group === 'System') {
      skippedReason['system-group'] = (skippedReason['system-group'] ?? 0) + 1;
      continue;
    }
    /* Keyless public routes mostly duplicate a keyed one, but /agent/tools went keyless in C3.4 (api 2.36x) and has
       no keyed twin, so the rule dropped it from the catalogue. */
    if ((!op.security || op.security.length === 0) && !KEEP_KEYLESS.has(path)) {
      skippedReason['public-no-auth'] = (skippedReason['public-no-auth'] ?? 0) + 1;
      continue;
    }
    if (op.deprecated && process.env.SKIP_DEPRECATED === '1') {
      skippedReason['deprecated'] = (skippedReason['deprecated'] ?? 0) + 1;
      continue;
    }
    const example = op.requestBody?.content?.['application/json']?.example;
    const body = example != null ? JSON.stringify(example) : null;
    const desc = op.description ?? op.summary ?? '';

    /* GET lookups take no request body. Most declare no query parameters
       either, and those register an empty inputSchema through schemaKind
       'none'. A GET that does declare them gets a schema built from
       op.parameters, the same way a templated path does: /agent/tools takes
       format, select, q and limit, and registering it without them would hand
       an agent 715 tool definitions with no way to ask for fewer. */
    const queryParams = (op.parameters ?? []).filter((prm: any) => prm?.in === 'query');

    // v0.4 — prefer typed schema if openapi.json provides $ref
    const schemaSpec = op.requestBody?.content?.['application/json']?.schema;
    let kind: SchemaKind;
    let typedRef: string | undefined;
    if (braceNames.length > 0) {
      /* Templated path: the input is the path parameters, not a body. Build a
         synthetic component from the declared params and route it through the
         existing typed-schema machinery rather than inventing a second one. */
      const synthetic = {
        type: 'object',
        properties: Object.fromEntries(declaredPath.map((prm: any) => [
          String(prm.name),
          { ...(prm.schema ?? { type: 'string' }), description: prm.description },
        ])),
        required: declaredPath.filter((prm: any) => prm.required !== false).map((prm: any) => String(prm.name)),
      };
      const compName = `PathParams_${sanitizeName(path)}`;
      syntheticComponents[compName] = synthetic;
      kind = 'typed';
      typedRef = compName;
      typedCount++;
    } else if (httpMethod === 'GET' && queryParams.length > 0) {
      const synthetic = {
        type: 'object',
        properties: Object.fromEntries(queryParams.map((prm: any) => [
          String(prm.name),
          { ...(prm.schema ?? { type: 'string' }), description: prm.description },
        ])),
        required: queryParams.filter((prm: any) => prm.required === true).map((prm: any) => String(prm.name)),
      };
      const compName = `QueryParams_${sanitizeName(path)}`;
      syntheticComponents[compName] = synthetic;
      kind = 'typed';
      typedRef = compName;
      typedCount++;
      queryCount++;
    } else if (httpMethod === 'GET') {
      kind = 'none';
    } else if (schemaSpec?.$ref) {
      const compName = refToComponentName(schemaSpec.$ref);
      if (compName && components[compName]) {
        kind = 'typed';
        typedRef = compName;
        typedCount++;
      } else {
        kind = classifyFallback(path, body);
      }
    } else {
      kind = classifyFallback(path, body);
    }

    const costInfo = priceOf(costs, path, httpMethod);
    if (costInfo) costAnnotated++;
    const requiredFields = (ref?: string): string[] =>
      ref ? ((syntheticComponents[ref] ?? components[ref])?.required ?? []) : [];

    const toolName = sanitizeName(path);
    const annotations = classifyAnnotations(group, toolName);
    const title = op.summary?.trim() || undefined;
    const prefixedName = prefixToolName(toolName, group);

    // v0.6 — detect inferred response data shape (api-calc Stage C, openapi v2.16+).
    // Only object-with-properties shapes are useful for MCP outputSchema (which
    // requires a ZodRawShape, i.e. an object's field map). Skip arrays/scalars/opaque.
    const dataSchema = op.responses?.['200']?.content?.['application/json']?.schema?.properties?.data;
    const hasOutput =
      !!dataSchema &&
      dataSchema.type === 'object' &&
      dataSchema.properties &&
      Object.keys(dataSchema.properties).length > 0;

    tools.push({
      name: toolName,
      ...(httpMethod === 'GET' ? { httpMethod: 'GET' as const } : {}),
      ...(braceNames.length > 0 ? { pathParams: braceNames } : {}),
      prefixedName,
      description: buildDescription(desc, body, group, costInfo?.cost, costInfo?.tier, op.deprecated, kind, path, httpMethod, requiredFields(typedRef)),
      endpoint: path,
      schemaKind: kind,
      group,
      cost: costInfo?.cost,
      tier: costInfo?.tier,
      typedRef,
      title,
      annotations,
      hasOutput,
    });
  }

  // v0.6 — collect inferred output Zod sources keyed by tool name.
  const outputZodByTool: Record<string, string> = {};
  for (const t of tools) {
    if (!t.hasOutput) continue;
    /* Resolve by the tool's own method. Reading `.post` unconditionally left
       GET tools flagged hasOutput with no OUTPUT_SCHEMAS entry to back it. */
    const op = t.httpMethod === 'GET' ? doc.paths[t.endpoint]?.get : doc.paths[t.endpoint]?.post;
    const dataSchema = op?.responses?.['200']?.content?.['application/json']?.schema?.properties?.data;
    if (!dataSchema) {
      // Same reasoning as the convert-failure branch below: never advertise a
      // schema that was not emitted.
      t.hasOutput = false;
      continue;
    }
    try {
      // dataSchema is fully inlined already (api-calc emits inferred JSON Schema, no $refs).
      // Emitted objects stay closed here (Zod v4 → additionalProperties:false); the inferred
      // schema only lists a subset of real response fields, so index.ts#deepOpenOutput reopens
      // every object at registration time. Don't add .catchall here — reopening is centralised.
      const src = jsonSchemaToZod(capOutputDepth(dataSchema, OUTPUT_DEPTH) as any);
      outputZodByTool[t.name] = src;
    } catch (e: any) {
      console.warn(`[generate-tools] output-schema convert failed for ${t.name}: ${e?.message}`);
      // Strip flag so MCP doesn't try to register a non-existent OUTPUT_SCHEMAS entry.
      t.hasOutput = false;
    }
  }

  // Families of near-duplicates become one tool with the varying path segments as parameters (tool-families.ts).
  const fam = mergeFamilies(tools as any, { ...components, ...syntheticComponents } as any);
  Object.assign(syntheticComponents, fam.synthetic);
  const familyTools = fam.tools as unknown as GeneratedTool[];
  // A merged member's output schema goes with it, or the package ships 115 schemas nobody can call.
  const withOutput = new Set(familyTools.filter((t) => t.hasOutput).map((t) => t.name));
  for (const k of Object.keys(outputZodByTool)) if (!withOutput.has(k)) delete outputZodByTool[k];
  // The answers differ by system and level: an open object keeps structuredContent, which every member returned.
  for (const k of withOutput) outputZodByTool[k] ??= 'z.object({})';
  console.log(`[generate-tools] families: ${fam.replaced.length} tools merged into ${Object.keys(fam.synthetic).length}`);

  // Dedupe by tool name (sanitized path).
  const seen = new Map<string, GeneratedTool>();
  for (const t of familyTools) {
    if (!seen.has(t.name)) seen.set(t.name, t);
  }
  const unique = Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));

  // Find which components are referenced by at least one typed tool (so we only emit needed ones).
  const usedComponents = new Set<string>();
  for (const t of unique) {
    if (t.typedRef) usedComponents.add(t.typedRef);
  }

  // Emit Zod source for each used component via json-schema-to-zod.
  // The library returns a string like 'z.object({...})'.
  const allComponents: Record<string, unknown> = { ...components, ...syntheticComponents };
  const componentZod: Record<string, string> = {};
  for (const compName of usedComponents) {
    const comp = allComponents[compName];
    if (!comp) continue;
    try {
      // Resolve $refs in nested schemas: json-schema-to-zod doesn't follow $refs by default.
      // We pass the full doc so it can resolve them via the resolveAllRefs/inline option.
      // Strategy: replace any nested $ref pointing to components.schemas/X with the inlined component.
      const inlined = dedupeDescriptions(relaxTimePatterns(inlineRefs(comp, allComponents as any)));
      const zodSrc = jsonSchemaToZod(inlined as any);
      componentZod[compName] = zodSrc;
    } catch (e: any) {
      console.warn(`[generate-tools] failed to convert ${compName}: ${e?.message}. Will fall back to z.unknown().`);
    }
  }

  const kindCounts = unique.reduce<Record<string, number>>((acc, t) => {
    acc[t.schemaKind] = (acc[t.schemaKind] ?? 0) + 1;
    return acc;
  }, {});

  const here = dirname(fileURLToPath(import.meta.url));
  const outDir = join(here, '..', 'src');
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, 'tools.generated.ts');
  const banner = `/* AUTO-GENERATED — do not edit. Regenerate via 'npm run build' (runs scripts/generate-tools.ts). */`;

  // Emit TYPED_SCHEMAS as a const map: componentName -> Zod schema instance.
  // Each value is the raw Zod source returned by json-schema-to-zod, which we wrap
  // as the right-hand side of an assignment.
  const typedSchemaEntries = Array.from(usedComponents).sort().map((name) => {
    const src = componentZod[name];
    if (!src) return `  ${JSON.stringify(name)}: z.unknown(),`;
    return `  ${JSON.stringify(name)}: ${src},`;
  });

  // Emit OUTPUT_SCHEMAS map keyed by tool name → Zod schema for response data.
  const outputSchemaEntries = Object.entries(outputZodByTool)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, src]) => `  ${JSON.stringify(name)}: ${src},`);

  const fileBody = `${banner}

import { z } from 'zod';

export type SchemaKind =
  | 'chart' | 'twoChart' | 'chartTarget'
  | 'horoscopeSign' | 'horoscopeCompat'
  | 'year' | 'date' | 'generic'
  | 'typed'
  | 'none';

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface GeneratedTool {
  name: string;
  /** 'GET' for lookup endpoints; omitted (POST) for everything else. */
  httpMethod?: 'GET';
  /** Names substituted into the URL rather than sent as a body. */
  pathParams?: string[];
  prefixedName: string;
  description: string;
  endpoint: string;
  schemaKind: SchemaKind;
  group: string;
  cost?: number;
  /** Set on a merged tool whose members cost different amounts: the cheapest; cost is the dearest. */
  costMin?: number;
  tier?: string;
  typedRef?: string;
  title?: string;
  annotations: ToolAnnotations;
  hasOutput?: boolean;
}

/**
 * Typed schemas extracted from /v1/openapi.json's components.schemas at build time.
 * Used by tools whose schemaKind === 'typed' (looked up via tool.typedRef).
 */
export const TYPED_SCHEMAS: Record<string, z.ZodTypeAny> = {
${typedSchemaEntries.join('\n')}
};

/**
 * Output schemas inferred from /v1/openapi.json's responses[200].schema.properties.data
 * (api-calc Stage C, openapi v2.16+). Keyed by tool name. Used as MCP outputSchema for
 * tools with hasOutput:true — gives LLMs typed access to response field shapes and
 * enables structuredContent in tool responses.
 */
export const OUTPUT_SCHEMAS: Record<string, z.ZodTypeAny> = {
${outputSchemaEntries.join('\n')}
};

export const GENERATED_TOOLS: readonly GeneratedTool[] = ${JSON.stringify(unique, null, 2)} as const;
`;

  writeFileSync(outPath, fileBody, 'utf8');

  // Annotation distribution for visibility
  const annotationStats = unique.reduce<Record<string, number>>((acc, t) => {
    const key = `ro=${t.annotations.readOnlyHint?'1':'0'} idem=${t.annotations.idempotentHint?'1':'0'} ow=${t.annotations.openWorldHint?'1':'0'}`;
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
  const titledCount = unique.filter((t) => t.title).length;

  const outputCount = unique.filter((t) => t.hasOutput).length;

  console.log(`[generate-tools] wrote ${unique.length} tools → src/tools.generated.ts`);
  console.log(`[generate-tools] cost annotated: ${costAnnotated}/${unique.length}`);
  console.log(`[generate-tools] titles from op.summary: ${titledCount}/${unique.length}`);
  console.log(`[generate-tools] typed input schemas: ${typedCount} tools, ${usedComponents.size} components`);
  console.log(`[generate-tools] GET tools carrying query parameters: ${queryCount}`);
  console.log(`[generate-tools] typed output schemas: ${outputCount}/${unique.length}`);
  console.log(`[generate-tools] schema kinds: ${JSON.stringify(kindCounts)}`);
  console.log(`[generate-tools] annotations: ${JSON.stringify(annotationStats)}`);
  console.log(`[generate-tools] skipped: ${JSON.stringify(skippedReason)}`);
}

/**
 * Recursively inline `$ref`s pointing to `#/components/schemas/X` so that
 * json-schema-to-zod can convert without a registry. We deep-clone to avoid
 * mutating the original spec.
 */
function inlineRefs(schema: unknown, components: Record<string, unknown>, seen = new Set<string>()): unknown {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map((s) => inlineRefs(s, components, seen));
  const obj = schema as Record<string, unknown>;
  if (typeof obj.$ref === 'string') {
    const m = obj.$ref.match(/^#\/components\/schemas\/(.+)$/);
    if (m && components[m[1]] && !seen.has(m[1])) {
      const newSeen = new Set(seen);
      newSeen.add(m[1]);
      return inlineRefs(components[m[1]], components, newSeen);
    }
    // Circular or unresolvable — drop the $ref to avoid infinite recursion
    return { type: 'object' };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = inlineRefs(v, components, seen);
  }
  return out;
}

/**
 * Loosen the server's strict HH:mm:ss time pattern to also accept HH:mm in the
 * generated input schemas. The model often drops the seconds; src/normalize.ts
 * pads them back before the request leaves, so the boundary shouldn't reject it.
 */
const STRICT_TIME_PATTERN = '^\\d{2}:\\d{2}:\\d{2}$';
const LENIENT_TIME_PATTERN = '^\\d{2}:\\d{2}(:\\d{2})?$';
function relaxTimePatterns(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(relaxTimePatterns);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    out[k] = k === 'pattern' && v === STRICT_TIME_PATTERN ? LENIENT_TIME_PATTERN : relaxTimePatterns(v);
  }
  return out;
}

// Only when run, not when a test imports derivePrefix: the import fetched the live spec and wrote files (Codex 11.12).
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error('[generate-tools] FAILED:', err);
    process.exit(1);
  });
}
