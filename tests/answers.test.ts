/* What a client sees when the API answers with an error or with text: until 1.8.0 the SDK's own validation message. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const chart = { date: '1990-05-15', time: '15:30', timezoneOffset: 4, latitude: 50.45, longitude: 30.52 };
const api = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (body.includes('"markdown"')) { res.setHeader('Content-Type', 'text/markdown; charset=utf-8'); res.end('# Natal'); return; }
    if (body.includes('"enrich"')) { res.statusCode = 404; res.setHeader('Content-Type', 'text/html'); res.end('<html>nginx</html>'); return; }
    res.statusCode = 402;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, error: { code: 'PLAN_UPGRADE_REQUIRED', message: 'Needs Indie' } }));
  });
});

for (const discovery of ['0', '1']) {
  describe(`answers, discovery mode ${discovery}`, () => {
    const client = new Client({ name: 'answers-test', version: '1' });
    beforeAll(async () => {
      if (!api.listening) await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
      await client.connect(new StdioClientTransport({
        command: process.execPath,
        args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
        env: {
          ...process.env as Record<string, string>,
          ASTROWAY_API_KEY: 'aw_test_probe',
          ASTROWAY_BASE_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}/v1`,
          ASTROWAY_DISCOVERY_MODE: discovery,
          ASTROWAY_TOOL_GROUPS: 'reports',
        },
        stderr: 'ignore',
      }));
    }, 30_000);
    afterAll(async () => { await client.close(); if (discovery === '1') api.close(); });

    const call = async (extra: object) => {
      const args = { chart, ...extra };
      const r = await client.callTool(discovery === '1'
        ? { name: 'astroway_call_tool', arguments: { name: 'astroway_reports_natal', arguments: args } }
        : { name: 'astroway_reports_natal', arguments: args });
      return { text: (r.content as { text: string }[])[0]!.text, isError: r.isError === true };
    };

    it('an API error keeps its code and message', async () => {
      const r = await call({});
      expect(r.text).toContain('Error 402 (PLAN_UPGRADE_REQUIRED): Needs Indie');
      expect(r.isError).toBe(true);
    });
    it('a Markdown report is the answer', async () => {
      expect(await call({ format: 'markdown' })).toEqual({ text: '# Natal', isError: false });
    });
    it('an error page of a proxy is an error with its status', async () => {
      const r = await call({ enrich: true });
      expect(r.text).toContain('HTTP_404');
      expect(r.isError).toBe(true);
    });
  });
}
