/* The birth-data block repeats in every person of an input schema (natal and outer, chart1 and chart2, a list of
   people), each with the same long descriptions: render_bi_wheel carried them twice (Glimind 01.12). A description
   already given earlier in the same schema is replaced by a pointer to the first place, or dropped when it is short;
   validation is untouched. */
const POINTER_OVER = 80;

export function dedupeDescriptions(schema: unknown): unknown {
  const seen = new Map<string, string>();
  const walk = (s: unknown, path: string): unknown => {
    if (Array.isArray(s)) return s.map((x) => walk(x, path));
    if (!s || typeof s !== 'object') return s;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
      if (k === 'description' && typeof v === 'string') {
        const first = seen.get(v);
        if (first === undefined) { seen.set(v, path || 'the first field'); out[k] = v; }
        else if (v.length > POINTER_OVER) out[k] = `As in ${first}.`;
        continue;
      }
      if (k === 'properties' && v && typeof v === 'object') {
        out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([n, x]) => [n, walk(x, path ? `${path}.${n}` : n)]));
      } else if (k === 'items') out[k] = walk(v, `${path}[]`);
      else out[k] = walk(v, path);
    }
    return out;
  };
  return walk(schema, '');
}
