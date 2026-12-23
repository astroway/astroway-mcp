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

  it('members leave the catalogue, the merged tool says where its arguments go; others are untouched', () => {
    expect(r.tools.map((t) => t.endpoint).sort()).toEqual(['/vedic/chart', '/vedic/dashas/{system}/{level}']);
    expect(r.replaced).toHaveLength(3);
    expect(r.replaced).toContain('astroway_vedic_dashas_shoola_maha');
    expect(merged.description).toContain('Every argument goes inside body, system and level included');
    expect(r.tools.find((t) => t.endpoint === '/vedic/chart')!.description).toBe('long text\n[Cost: 20 credits (Standard)]');
  });

  it('the generated catalogue routes a call to the right endpoint with the body intact', () => {
    const t = GENERATED_TOOLS.find((x) => x.prefixedName === 'astroway_vedic_dashas')!;
    const p = applyPathParams(t.endpoint, t.pathParams, { system: 'yogini', level: 'antar', date: '1990-05-15', latitude: 50.45 });
    expect(p.endpoint).toBe('/vedic/dashas/yogini/antar');
    expect(p.rest).toEqual({ date: '1990-05-15', latitude: 50.45 });
    // every system and level of the removed 60 tools is still reachable through the enum
    expect(GENERATED_TOOLS.filter((x) => /^\/vedic\/dashas\/[a-z]+\/(maha|antar|pratyantar|sookshma|prana)$/.test(x.endpoint))).toEqual([]);
    expect(t.description).toContain('system: ashtottari, chara, dwadashottari, kalachakra, panchottari, shatabdika, shodashottari, shoola, sthira, tribhagi, vimshottari, yogini.');
    expect(t.description).toContain('level: antar, maha, prana, pratyantar, sookshma.');
  });

  it('flat bodies merge flat', () => {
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
    expect(n.tools.map((t) => t.endpoint)).toEqual(['/numerology/{system}/{feature}']);
  });
});
