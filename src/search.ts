import { z } from 'zod';
import type { GeneratedTool } from './tools.generated.js';

const STOP = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'in', 'on', 'to', 'by', 'at', 'with', 'from', 'my', 'me', 'is', 'what', 'get', 'show', 'astroway', 'v1', 'post']);
const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !STOP.has(w));
// "dashas" is found by "dasha", "progressed" by "progressions"
const stem = (w: string) => (w.length > 3 ? w.replace(/s$/, '').replace(/(ion|ed|ing|e)$/, '') : w);

export interface Indexed { tool: GeneratedTool; fields: Map<string, number> }

export function buildIndex(tools: readonly GeneratedTool[]): { rows: Indexed[]; idf: (w: string) => number } {
  const df = new Map<string, number>();
  const rows = tools.map((tool) => {
    const fields = new Map<string, number>();
    const add = (text: string, weight: number) => {
      for (const w of words(text)) { const k = stem(w); fields.set(k, Math.max(fields.get(k) ?? 0, weight)); }
    };
    const [first = '', ...rest] = tool.description.split('\n');
    /* A merged tool is found by what it covers ("personal year", "yogini") as well as by its own name. */
    const covers = (tool.pathParams ?? []).map((p) => new RegExp(`^${p}: (.*)$`, 'm').exec(tool.description)?.[1] ?? '');
    add(rest.filter((l) => !/^\[(Required|Cost)/.test(l)).join(' '), 1);
    add(first, 1.5);
    add([tool.prefixedName, tool.title ?? '', ...covers].join(' '), 3);
    for (const k of fields.keys()) df.set(k, (df.get(k) ?? 0) + 1);
    return { tool, fields };
  });
  return { rows, idf: (w) => Math.log(1 + rows.length / (df.get(w) ?? rows.length)) };
}

export function search(index: ReturnType<typeof buildIndex>, query: string): GeneratedTool[] {
  const terms = [...new Set(words(query).map(stem))];
  return index.rows
    .map(({ tool, fields }) => {
      let score = 0;
      let hit = 0;
      for (const t of terms) {
        const w = fields.get(t) ?? 0;
        if (w > 0) { score += w * index.idf(t); hit++; }
      }
      const old = /^DEPRECATED/m.test(tool.description) ? 0.3 : 1;
      return { tool, score: terms.length ? score * (hit / terms.length) * old : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.tool.prefixedName.length - b.tool.prefixedName.length)
    .map((x) => x.tool);
}

type Json = { properties?: Record<string, unknown>; required?: string[]; allOf?: Json[]; anyOf?: Json[]; oneOf?: Json[] };

/** Field names with * on the required ones; an intersection adds up, a union requires what every branch requires. */
function fieldsOf(s: Json): Map<string, boolean> {
  const out = new Map(Object.keys(s.properties ?? {}).map((k) => [k, (s.required ?? []).includes(k)]));
  for (const part of s.allOf ?? []) for (const [k, req] of fieldsOf(part)) out.set(k, req || out.get(k) === true);
  const branches = (s.anyOf ?? s.oneOf ?? []).map(fieldsOf);
  for (const b of branches) for (const k of b.keys()) if (!out.has(k)) out.set(k, branches.every((x) => x.get(k) === true));
  return out;
}

export function inputSchema(shape: Record<string, z.ZodTypeAny>, wrapped: boolean): Json {
  const schema = wrapped ? shape.body! : z.object(shape);
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json & { $schema?: string };
  return json;
}

export const paramList = (json: Json): string =>
  [...fieldsOf(json)].map(([k, req]) => (req ? `${k}*` : k)).join(', ') || '(none)';
