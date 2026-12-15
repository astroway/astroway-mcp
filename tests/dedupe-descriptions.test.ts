import { describe, it, expect } from 'vitest';
import { dedupeDescriptions } from '../scripts/dedupe-descriptions.ts';

const LONG = 'Hours from UTC at the given moment, not minutes. Fractional zones are hours too: 5.5 for India, 5.75 for Nepal.';
const person = () => ({ type: 'object', description: 'Birth data for a single natal chart, required date, time, latitude and longitude in decimal degrees.',
  properties: { timezoneOffset: { type: 'number', description: LONG, minimum: -14 }, ayanamsaId: { type: 'integer', description: 'Sidereal id.' } } });

describe('dedupeDescriptions', () => {
  it('keeps the first description, points later long ones at it, drops later short ones, keeps validation', () => {
    const out = dedupeDescriptions({ type: 'object', properties: { natal: person(), outer: person() } }) as any;
    expect(out.properties.natal.properties.timezoneOffset.description).toBe(LONG);
    expect(out.properties.outer.properties.timezoneOffset.description).toBe('As in natal.timezoneOffset.');
    expect(out.properties.outer.description).toBe('As in natal.');
    expect(out.properties.outer.properties.ayanamsaId.description).toBeUndefined();
    expect(out.properties.outer.properties.timezoneOffset.minimum).toBe(-14);
  });
  it('works across union branches and arrays', () => {
    const out = dedupeDescriptions({ anyOf: [{ type: 'object', properties: { people: { type: 'array', items: person() } } }, person()] }) as any;
    expect(out.anyOf[1].properties.timezoneOffset.description).toBe('As in people[].timezoneOffset.');
  });
});
