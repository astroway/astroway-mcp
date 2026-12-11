/* Glimind 01.12 measured the vedic catalogue at ~181k tokens, 60 of its tools being 12 dasha systems x 5 levels with
   the same input (numerology: 5 systems x 11 numbers). Max decided 01.12: one tool with the varying parts as
   parameters; the old names stay one release as deprecated aliases, then go. */

export interface FamilyTool {
  name: string;
  prefixedName: string;
  description: string;
  endpoint: string;
  group: string;
  cost?: number;
  tier?: string;
  typedRef?: string;
  title?: string;
  hasOutput?: boolean;
  pathParams?: string[];
  [k: string]: unknown;
}

export interface Family {
  /** Sanitised name of the merged tool, as sanitizeName would give it. */
  name: string;
  prefixedName: string;
  title: string;
  /** Group label when the members' groups differ (one per system). */
  group?: string;
  match: RegExp;
  /** Endpoint template; the capture groups of `match` fill the braces in order. */
  endpoint: string;
  params: { name: string; description: string }[];
  intro: string;
}

export const FAMILIES: Family[] = [
  {
    name: 'numerology_calculate',
    prefixedName: 'astroway_numerology_calculate',
    title: 'Numerology numbers by system',
    group: 'Numerology',
    match: /^\/numerology\/(pythagorean|chaldean|kabbalistic|kabbalistic-strict|vedic)\/(balance|birthday|challenge|chart|expression|life-path|maturity|personal-year|personality|pinnacles|soul-urge)$/,
    endpoint: '/numerology/{system}/{feature}',
    params: [
      { name: 'system', description: 'Numerology system: pythagorean (the usual western one), chaldean, kabbalistic (phonetic), kabbalistic-strict (Mathers), vedic.' },
      { name: 'feature', description: 'What to compute: chart (all core numbers at once), life-path, expression, soul-urge, personality, birthday, maturity, balance, challenge, pinnacles, personal-year.' },
    ],
    intro: 'Numerology for a name and birth date in any of five systems: one tool for every system and number. chart returns the core numbers together.',
  },
  {
    name: 'vedic_dashas',
    prefixedName: 'astroway_vedic_dashas',
    title: 'Vedic dasha periods',
    match: /^\/vedic\/dashas\/([a-z]+)\/(maha|antar|pratyantar|sookshma|prana)$/,
    endpoint: '/vedic/dashas/{system}/{level}',
    params: [
      { name: 'system', description: 'Dasha system, e.g. vimshottari (the usual one), yogini, ashtottari, chara, kalachakra.' },
      { name: 'level', description: 'maha (whole life), antar (sub-periods of the running maha, at targetDate), pratyantar, sookshma, prana (each one level deeper).' },
    ],
    intro: 'Vedic dasha periods for a birth chart: one tool for every system and level. Levels below maha return the periods running at targetDate (default today).',
  },
];

type Schema = { type?: string; properties?: Record<string, unknown>; required?: string[]; allOf?: unknown[]; [k: string]: unknown };

export function mergeFamilies(
  tools: FamilyTool[],
  components: Record<string, Schema>,
  families: Family[] = FAMILIES,
): { tools: FamilyTool[]; synthetic: Record<string, Schema>; aliases: Record<string, Record<string, string>> } {
  const synthetic: Record<string, Schema> = {};
  const aliases: Record<string, Record<string, string>> = {};
  let out = [...tools];
  for (const f of families) {
    const members = out.filter((t) => f.match.test(t.endpoint));
    if (members.length < 2) continue;
    const values = f.params.map(() => new Set<string>());
    for (const m of members) f.match.exec(m.endpoint)!.slice(1).forEach((v, i) => values[i]!.add(v));

    // The members' bodies (DashaInput, ShoolaInput: allOf over ChartInput) intersected with the varying path parts.
    const all = [...new Set(members.map((m) => m.typedRef).filter((r): r is string => !!r && !!components[r]))];
    // A body whose fields another member's body already has adds nothing but a second copy (DashaInput in ShoolaInput).
    const refs = all.filter((r, i) => !all.some((o, j) => {
      if (o === r) return false;
      const a = fieldsOf(r, components), b = fieldsOf(o, components);
      return isSubset(a, b) && (a.size < b.size || j < i); // equal sets: the first one stays
    }));
    const params: Schema = { type: 'object', required: f.params.map((p) => p.name), properties: {} };
    f.params.forEach((p, i) => { params.properties![p.name] = { type: 'string', enum: [...values[i]!].sort(), description: p.description }; });
    const compName = `Family_${f.name}`;
    const flat = all.every((r) => isFlat(components[r]!));
    if (flat) {
      // Flat bodies merge into one flat object, so the tool keeps plain arguments instead of a body wrapper.
      const req = all.map((r) => components[r]!.required ?? []);
      if (req.length === 0) throw new Error(`tool family ${f.name}: no member has a resolved input schema`);
      synthetic[compName] = {
        type: 'object',
        properties: Object.assign({}, ...all.map((r) => components[r]!.properties), params.properties),
        required: [...params.required!, ...req[0]!.filter((x) => req.every((q) => q.includes(x)))],
      };
    } else {
      synthetic[compName] = { allOf: [params, ...refs.map((r) => ({ $ref: `#/components/schemas/${r}` }))] };
    }

    const costs = members.map((m) => m.cost).filter((c): c is number => typeof c === 'number');
    const cost = costs.length ? `${Math.min(...costs)}${Math.max(...costs) > Math.min(...costs) ? `-${Math.max(...costs)}` : ''} credits` : '';
    const first = members[0]!;
    /* The CLI and clients show one price and tier: the dearest member's, with the cheapest alongside (Codex 11.12: chart
       is 20 credits on TIER_2, the family showed 10 on TIER_1). */
    const dearest = members.reduce((a, m) => ((m.cost ?? -1) > (a.cost ?? -1) ? m : a), first);
    const inBody = !flat;
    const merged: FamilyTool = {
      ...first,
      name: f.name,
      prefixedName: f.prefixedName,
      title: f.title,
      group: f.group ?? first.group,
      endpoint: f.endpoint,
      pathParams: f.params.map((p) => p.name),
      typedRef: compName,
      schemaKind: 'typed',
      cost: costs.length ? Math.max(...costs) : undefined,
      costMin: costs.length && Math.min(...costs) < Math.max(...costs) ? Math.min(...costs) : undefined,
      tier: dearest.tier,
      hasOutput: false,
      description: [
        f.intro,
        ...(inBody ? [`Every argument goes inside body, ${f.params.map((p) => p.name).join(' and ')} included: {"body": {${f.params.map((p) => `"${p.name}": ...`).join(', ')}, ...}}.`] : []),
        ...f.params.map((p, i) => `${p.name}: ${[...values[i]!].sort().join(', ')}.`),
        `\n[Group: ${f.group ?? first.group}]`,
        `[Endpoint: POST /v1${f.endpoint}]`,
        costs.length ? `[Cost: ${cost}]` : '[Cost: see your plan — endpoint not in the public credit manifest]',
      ].join('\n'),
    };

    for (const m of members) {
      const fixed = Object.fromEntries(f.match.exec(m.endpoint)!.slice(1).map((v, i) => [f.params[i]!.name, v]));
      aliases[m.prefixedName] = fixed;
      const costLine = m.description.match(/\[Cost: [^\]]*\]/)?.[0] ?? '[Cost: see your plan — endpoint not in the public credit manifest]';
      const args = Object.entries(fixed).map(([k, v]) => `${inBody ? 'body.' : ''}${k} "${v}"`).join(' and ');
      m.description = `Deprecated, removed in the next release: call ${f.prefixedName} (${f.name} with MCP_FLAT_TOOLS=1) with ${args}.\n[Endpoint: POST /v1${m.endpoint}]\n${costLine}`;
      // The alias keeps its own input and output schemas: an old call is validated and answered exactly as before (Codex 11.12).
      m.deprecatedFor = f.prefixedName;
    }
    out = [...out, merged];
  }
  return { tools: out, synthetic, aliases };
}

function fieldsOf(name: string, components: Record<string, Schema>, seen = new Set<string>()): Set<string> {
  const out = new Set<string>();
  const c = components[name];
  if (!c || seen.has(name)) return out;
  seen.add(name);
  const walk = (x: any) => {
    if (!x || typeof x !== 'object') return;
    if (typeof x.$ref === 'string') { for (const f of fieldsOf(x.$ref.split('/').pop()!, components, seen)) out.add(f); return; }
    for (const k of Object.keys(x.properties ?? {})) out.add(k);
    for (const y of x.allOf ?? []) walk(y);
  };
  walk(c);
  return out;
}

function isSubset(a: Set<string>, b: Set<string>): boolean {
  return [...a].every((x) => b.has(x));
}

function isFlat(c: Schema): boolean {
  return c.type === 'object' && !!c.properties && !c.allOf;
}
