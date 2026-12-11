import { describe, it, expect } from 'vitest';
import { capOutputDepth } from '../scripts/output-depth.ts';

describe('output schema depth cap (Glimind 01.12)', () => {
  const s = {
    type: 'object',
    properties: {
      sun: { type: 'object', description: 'Sun', properties: { sign: { type: 'string' }, aspects: { type: 'array', items: { type: 'object', properties: { orb: { type: 'number' } } } } } },
      list: { type: 'array', items: { type: 'object', properties: { a: { type: 'object', nullable: true, properties: { b: {} } } } } },
      maybe: { anyOf: [{ type: 'object', properties: { x: { type: 'object', properties: { y: {} } } } }, { type: 'null' }] },
    },
  };
  const c = capOutputDepth(s, 2) as any;
  it('keeps two levels and turns the third into a bare typed node', () => {
    expect(c.properties.sun.properties.sign).toEqual({ type: 'string' });
    expect(c.properties.sun.properties.aspects).toEqual({ type: 'array' });
    // an array does not use up a level: list[] keeps the fields of its items
    expect(c.properties.list.items.properties.a).toEqual({ type: 'object', nullable: true });
    expect(c.properties.maybe.anyOf[0].properties.x).toEqual({ type: 'object' });
    expect(c.properties.sun.description).toBe('Sun');
  });
  it('does not touch the input', () => {
    expect(s.properties.sun.properties.aspects.items.properties.orb).toEqual({ type: 'number' });
  });
});
