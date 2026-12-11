import { describe, it, expect } from 'vitest';
import { mergeFamilies } from '../scripts/tool-families.ts';
import { GENERATED_TOOLS } from '../src/tools.generated.ts';
import { applyPathParams } from '../src/http-params.ts';

const tool = (endpoint: string, typedRef: string) => ({
  name: endpoint.slice(1).replace(/\//g, '_'), prefixedName: `astroway_${endpoint.slice(1).replace(/\//g, '_')}`,
  description: 'long text\n[Cost: 20 credits (Standard)]', endpoint, group: 'Vedic', cost: 20, typedRef, hasOutput: true,
});
const components = {
  Chart: { type: 'object', properties: { date: {}, latitude: {} }, required: ['date'] },
  DashaInput: { allOf: [{ $ref: '#/components/schemas/Chart' }, { type: 'object', properties: { targetDate: {} } }] },
  ShoolaInput: { allOf: [{ $ref: '#/components/schemas/Chart' }, { type: 'object', properties: { targetDate: {}, houseIndex: {} } }] },
};

describe('tool families (Glimind 01.12)', () => {
  const r = mergeFamilies([
    tool('/vedic/dashas/vimshottari/maha', 'DashaInput'), tool('/vedic/dashas/vimshottari/antar', 'DashaInput'),
    tool('/vedic/dashas/shoola/maha', 'ShoolaInput'), tool('/vedic/chart', 'Chart'),
  ], components as any);
  const merged = r.tools.find((t) => t.prefixedName === 'astroway_vedic_dashas')!;

  it('one tool with the varying segments as enum parameters, the widest body once', () => {
    expect(merged.endpoint).toBe('/vedic/dashas/{system}/{level}');
    expect(merged.pathParams).toEqual(['system', 'level']);
    const schema = r.synthetic['Family_vedic_dashas'] as any;
    expect(schema.allOf[0].properties.system.enum).toEqual(['shoola', 'vimshottari']);
    expect(schema.allOf[0].properties.level.enum).toEqual(['antar', 'maha']);
    expect(schema.allOf.slice(1)).toEqual([{ $ref: '#/components/schemas/ShoolaInput' }]);
  });

  it('members stay as one-line aliases that name their replacement; others are untouched', () => {
    const alias = r.tools.find((t) => t.endpoint === '/vedic/dashas/shoola/maha')!;
    expect(alias.description.split('\n')[0]).toBe('Deprecated, removed in the next release: call astroway_vedic_dashas (vedic_dashas with MCP_FLAT_TOOLS=1) with body.system "shoola" and body.level "maha".');
    expect(alias.description).toContain('[Endpoint: POST /v1/vedic/dashas/shoola/maha]');
    expect(alias.deprecatedFor).toBe('astroway_vedic_dashas');
    // Codex 11.12: the alias keeps its schemas, so an old call is validated and gets structuredContent as before.
    expect([alias.typedRef, alias.hasOutput]).toEqual(['ShoolaInput', true]);
    const merged = r.tools.find((t) => t.name === 'vedic_dashas')!;
    expect(merged.description).toContain('Every argument goes inside body, system and level included');
    expect(r.aliases['astroway_vedic_dashas_vimshottari_antar']).toEqual({ system: 'vimshottari', level: 'antar' });
    expect(r.tools.find((t) => t.endpoint === '/vedic/chart')!.description).toBe('long text\n[Cost: 20 credits (Standard)]');
  });

  it('the generated catalogue routes a call to the right endpoint with the body intact', () => {
    const t = GENERATED_TOOLS.find((x) => x.prefixedName === 'astroway_vedic_dashas')!;
    const p = applyPathParams(t.endpoint, t.pathParams, { system: 'yogini', level: 'antar', date: '1990-05-15', latitude: 50.45 });
    expect(p.endpoint).toBe('/vedic/dashas/yogini/antar');
    expect(p.rest).toEqual({ date: '1990-05-15', latitude: 50.45 });
    expect(GENERATED_TOOLS.filter((x) => x.deprecatedFor === 'astroway_vedic_dashas').length).toBe(60);
  });

  it('flat bodies merge flat, and their aliases keep the schema old calls fill', () => {
    const flat = {
      NameDate: { type: 'object', properties: { name: {}, birthDate: {} }, required: ['name', 'birthDate'] },
      Chart: { type: 'object', properties: { name: {}, birthDate: {}, lang: {} }, required: ['name', 'birthDate'] },
    };
    const n = mergeFamilies([
      tool('/numerology/pythagorean/life-path', 'NameDate'), tool('/numerology/vedic/chart', 'Chart'),
    ], flat as any);
    const schema = n.synthetic['Family_numerology_calculate'] as any;
    expect(Object.keys(schema.properties).sort()).toEqual(['birthDate', 'feature', 'lang', 'name', 'system']);
    expect(schema.required).toEqual(['system', 'feature', 'name', 'birthDate']);
    const alias = n.tools.find((t) => t.endpoint === '/numerology/vedic/chart')!;
    expect([alias.schemaKind, alias.typedRef, alias.hasOutput]).toEqual([undefined, 'Chart', true]);
    expect(alias.description.split('\n')[0]).toContain('with system "vedic" and feature "chart"');
  });
});
