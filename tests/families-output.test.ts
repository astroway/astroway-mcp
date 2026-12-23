import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { GENERATED_TOOLS, OUTPUT_SCHEMAS } from '../src/tools.generated.js';

const FAMILIES = ['vedic_dashas', 'numerology_calculate'];

describe('merged tools keep what their members had', () => {
  it.each(FAMILIES)('%s has an output schema, so structuredContent is returned', (name) => {
    const t = GENERATED_TOOLS.find((x) => x.name === name || x.prefixedName === `astroway_${name}`)!;
    expect(t.hasOutput).toBe(true);
    expect(OUTPUT_SCHEMAS[t.name]!.safeParse({ anything: [1] }).success).toBe(true);
  });
});

describe('discovery finds a merged tool by the words of its members', () => {
  const client = new Client({ name: 'find-test', version: '1' });
  beforeAll(async () => {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
      env: { ...process.env as Record<string, string>, ASTROWAY_API_KEY: 'aw_test_probe', ASTROWAY_DISCOVERY_MODE: '1' }, stderr: 'ignore',
    }));
  }, 30_000);
  afterAll(() => client.close());
  it.each([['personal year', 'numerology_calculate'], ['life path', 'numerology_calculate'], ['kabbalistic expression number', 'numerology_calculate'], ['yogini dasha', 'vedic_dashas']])('%s', async (query, name) => {
    const r = await client.callTool({ name: 'astroway_find_tool', arguments: { query } });
    const found = [...(r.content as { text: string }[])[0]!.text.matchAll(/^• (\S+)/gm)].map((m) => m[1]);
    expect(found.slice(0, 3)).toContain(`astroway_${name}`);
  });
});
