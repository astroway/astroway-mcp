/* Output schemas were 309k of the catalogue's ~880k characters/4 (Glimind 01.12). Below two levels an object or array
   keeps its type and description only: the server reopens every output object anyway (index.ts#deepOpenOutput), so
   the deeper fields added size, not validation. Depth 2 halves them. */
export const OUTPUT_DEPTH = 2;
export function capOutputDepth(s: any, max: number, depth = 0): any {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return s;
  const nested = s.type === 'object' || 'properties' in s || s.type === 'array' || 'items' in s;
  if (depth >= max && nested) {
    const out: Record<string, unknown> = { type: s.type ?? ('items' in s ? 'array' : 'object') };
    if (s.nullable) out.nullable = true;
    if (s.description) out.description = s.description;
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'properties') out[k] = Object.fromEntries(Object.entries(v as object).map(([n, x]) => [n, capOutputDepth(x, max, depth + 1)]));
    else if (k === 'items') out[k] = capOutputDepth(v, max, depth); // an array is a wrapper: planets[] keeps its fields
    else if (k === 'anyOf' || k === 'oneOf' || k === 'allOf') out[k] = (v as unknown[]).map((x) => capOutputDepth(x, max, depth));
    else out[k] = v;
  }
  return out;
}
