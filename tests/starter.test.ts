import { describe, it, expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { GENERATED_TOOLS } from '../src/tools.generated.js';
import { STARTER_TOOLS, CLOSED_GROUPS, toolSelection } from '../src/starter.js';
import { buildIndex, search } from '../src/search.js';

async function serve<T>(env: Record<string, string>, run: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    env: { PATH: process.env.PATH ?? '', ASTROWAY_API_KEY: 'aw_test_x', ASTROWAY_BASE_URL: 'http://127.0.0.1:9', ...env },
    stderr: 'ignore',
  }));
  try { return await run(client); } finally { await client.close(); }
}
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;
const names = (env: Record<string, string>) => serve(env, async (c) => (await c.listTools()).tools.map((t) => t.name));
const BUILT_IN = ['astroway_account_status', 'astroway_cost_estimate'];

describe('starter list', () => {
  it('names real tools that compute, none deprecated or written by a model', () => {
    for (const n of STARTER_TOOLS) {
      const t = GENERATED_TOOLS.find((x) => x.prefixedName === n);
      expect(t, n).toBeDefined();
      expect(t!.annotations.readOnlyHint, n).toBe(true);
      expect(t!.description, n).not.toMatch(/DEPRECATED/);
      expect(n).not.toMatch(/^astroway_(ai|horoscope|reports)_/);
    }
  });
  it('reads the setting: unset, empty, all, groups, both', () => {
    expect(toolSelection(undefined)).toEqual({ starter: true, groups: new Set() });
    expect(toolSelection('')).toEqual({ starter: false, groups: null });
    expect(toolSelection(' All ')).toEqual({ starter: false, groups: null });
    expect(toolSelection('Western, vedic')).toEqual({ starter: false, groups: new Set(['western', 'vedic']) });
    expect(toolSelection('starter,reports')).toEqual({ starter: true, groups: new Set(['reports']) });
  });
});

describe('search', () => {
  const index = buildIndex(GENERATED_TOOLS);
  it.each([
    ['void of course', 'calendar_moon_voc'], ['solar arc', 'prognostics_symbolic_directions'], ['synastry, compatibility', 'relational_synastry'],
    ['natal chart.', 'western_chart'], ['navamsa', 'vedic_varga_d9'], ['what is my human design type', 'hd_human_design'], ['sade sati', 'vedic_doshas_kp_sade_sati'], ['eclipse', 'calendar_eclipses'], ['rune', 'runes_runes'],
  ])('%s', (query, name) => {
    expect(search(index, query).slice(0, 4).map((t) => t.prefixedName)).toContain(`astroway_${name}`);
  });
  it('finds every tool by the words of its own name', () => {
    const lost = GENERATED_TOOLS.filter((t) => !search(index, t.prefixedName.replace(/_/g, ' ')).slice(0, 25).includes(t));
    expect(lost.map((t) => t.prefixedName)).toEqual([]);
  });
});

describe('what a client sees', () => {
  it('by default the starter list and the way to the rest', async () => {
    expect((await names({})).sort()).toEqual([...STARTER_TOOLS, ...BUILT_IN, 'astroway_find_tool', 'astroway_call_tool'].sort());
  }, 30_000);
  it('everything with all, and with the cleared field of the Desktop bundle', async () => {
    for (const v of ['all', '']) {
      const n = await names({ ASTROWAY_TOOL_GROUPS: v });
      expect(n).toHaveLength(GENERATED_TOOLS.length + 2);
      expect(n).not.toContain('astroway_find_tool');
    }
  }, 60_000);
  it('a listed group stays as before, without search', async () => {
    const n = await names({ ASTROWAY_TOOL_GROUPS: 'bazi' });
    expect(n.every((x) => x.startsWith('astroway_bazi_') || BUILT_IN.includes(x))).toBe(true);
    expect(n.length).toBeGreaterThan(5);
  }, 30_000);
  it('starter with a group adds the group', async () => {
    const n = await names({ ASTROWAY_TOOL_GROUPS: 'starter,reports' });
    expect(n).toEqual(expect.arrayContaining(['astroway_western_chart', 'astroway_reports_natal', 'astroway_find_tool']));
  }, 30_000);
  it('the search shows required fields and price, and the argument schema for an exact name', async () => {
    await serve({}, async (c) => {
      const find = async (query: string) => text(await c.callTool({ name: 'astroway_find_tool', arguments: { query } }));
      expect(await find('yogini dasha')).toMatch(/astroway_vedic_dashas\n.*\n  params: .*system\*.*\n  \[Cost: 20/);
      expect(await find('astroway_relational_davison')).toContain('"properties"');
      for (const [q, name] of [['daily horoscope for aries', 'horoscope'], ['natal report', 'reports'], ['astroway_reports_natal', 'reports']] as const) {
        expect(await find(q), q).toMatch(new RegExp(`astroway_${name}_\\w+ is outside the default set.*ASTROWAY_TOOL_GROUPS=starter,${name}`));
      }
      expect(await find('secondary progressions')).not.toContain('not switched on');
    });
  }, 30_000);
  it('no tool that spends on text, reports or changes data is reachable by default', async () => {
    const closed = GENERATED_TOOLS.filter((t) => CLOSED_GROUPS.has(t.prefixedName.split('_')[1]!) || !t.annotations.readOnlyHint || t.annotations.openWorldHint);
    expect(closed.length).toBeGreaterThan(70);
    await serve({}, async (c) => {
      for (const t of closed) {
        const r = await c.callTool({ name: 'astroway_call_tool', arguments: { name: t.prefixedName, arguments: {} } });
        expect(r.isError, t.prefixedName).toBe(true);
        expect(text(r), t.prefixedName).toContain('ASTROWAY_TOOL_GROUPS=starter,');
      }
    });
  }, 60_000);
  it('READONLY turns off the model groups even when listed', async () => {
    const n = await names({ ASTROWAY_READONLY: '1', ASTROWAY_TOOL_GROUPS: 'bazi,ai,mcp,horoscope,reports' });
    expect(n.filter((x) => !x.startsWith('astroway_bazi_')).sort()).toEqual([...BUILT_IN].sort());
  }, 30_000);
});
