# @astroway/mcp

> The AstroWay astrology API as MCP tools: natal charts, synastry, transits, Vedic dashas, BaZi, Human Design, Tarot, Numerology and finished PDF reports, for Claude, Cursor and any MCP client. Use the hosted server with no install, or run this package locally.

[![npm version](https://img.shields.io/npm/v/@astroway/mcp.svg?style=flat&color=blue)](https://www.npmjs.com/package/@astroway/mcp)
[![npm downloads](https://img.shields.io/npm/dm/@astroway/mcp.svg?style=flat)](https://www.npmjs.com/package/@astroway/mcp)
[![license: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-1.0-purple.svg)](https://modelcontextprotocol.io)

Tools are generated from the live [OpenAPI spec](https://api.astroway.info/v1/openapi.json), so every endpoint of the API is a tool, with its route and required fields in the description. The package lists the most used ones and finds the rest on request.

---

## Hosted server (no install)

```
https://mcp.astroway.info/mcp
```

Streamable HTTP, authenticated with your API key as a Bearer token or by signing in through OAuth.

**Claude Code**, one line:

```bash
claude mcp add --transport http astroway https://mcp.astroway.info/mcp --header "Authorization: Bearer aw_live_YOUR_KEY"
```

**claude.ai**: Settings, Connectors, Add custom connector, URL `https://mcp.astroway.info/mcp`. When it offers "No sign-in", pick **"Sign in when needed"** instead; you then sign in with your AstroWay account and no key is pasted anywhere.

**Cursor, VS Code, Windsurf** and other clients that take a remote URL:

```json
{
  "mcpServers": {
    "astroway": {
      "url": "https://mcp.astroway.info/mcp",
      "headers": { "Authorization": "Bearer aw_live_YOUR_KEY" }
    }
  }
}
```

**Claude Desktop**: download [astroway.mcpb](https://github.com/astroway/astroway-mcp/releases/latest/download/astroway.mcpb), open it and paste your key. Per-client steps: [agent setup](https://api.astroway.info/en/agent-setup/).

### One subject per server

The whole catalogue is a lot of tools for a model to choose from. Each domain server carries one subject, at `https://mcp.astroway.info/mcp/<domain>`:

| Domain | Covers |
|---|---|
| `core` | Natal charts, planets, houses, aspects, dignities, rendering, the calendar |
| `vedic` | Vargas, dashas, panchang, shadbala, yogas, doshas, Jaimini, KP, Vastu |
| `chinese` | BaZi, Zi Wei Dou Shu, the Chinese calendar, feng shui |
| `hellenistic` | Lots, sect, triplicity rulers, zodiacal releasing, profections, horary |
| `tarot` | Rider-Waite-Smith, Marseille, Lenormand |
| `numerology` | Pythagorean, Chaldean, Kabbalistic |
| `human-design` | Bodygraph, centres, channels, incarnation cross, penta, group overlay |
| `forecast` | Transits, progressions, directions, returns, cosmobiology |
| `relationships` | Synastry, composite, compatibility scores, family and pet charts |
| `psychological` | Archetypes, Jungian typology, shadow work |
| `divination` | Geomancy, I Ching, runes, Mayan calendar, Kabbalah, palmistry |
| `applied` | Business, financial and wellness astrology |
| `reports` | Sixteen finished PDF reports and white-label settings |
| `platform` | Webhooks, streaming, AI interpretations |

`https://mcp.astroway.info/mcp/docs` needs no key: it searches the documentation and tells an agent which endpoint does what and what it costs. The list with descriptions is at [mcp.astroway.info/domains](https://mcp.astroway.info/domains).

---

## Run it locally (npm package)

The same catalogue as a stdio server on your machine, for clients that only start local commands or when you want to pin a version.

### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "astroway": {
      "command": "npx",
      "args": ["-y", "@astroway/mcp"],
      "env": {
        "ASTROWAY_API_KEY": "aw_live_..."
      }
    }
  }
}
```

Restart Claude Desktop. The `astroway` server will appear in the MCP indicator at the bottom of the chat input.

### Cursor

Add to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "astroway": {
      "command": "npx",
      "args": ["-y", "@astroway/mcp"],
      "env": { "ASTROWAY_API_KEY": "aw_live_..." }
    }
  }
}
```

### Cline / Continue / Windsurf / Copilot / VS Code MCP

The same `npx @astroway/mcp` command works in every MCP-compatible client. Drop this block into the client's MCP config file (the path varies by client):

```json
{
  "mcpServers": {
    "astroway": {
      "command": "npx",
      "args": ["-y", "@astroway/mcp"],
      "env": { "ASTROWAY_API_KEY": "aw_live_..." }
    }
  }
}
```

Config locations:

| Client | Config path |
|---|---|
| **Cline** (VS Code) | `.cline/mcp.json` in the workspace root |
| **Continue** | `~/.continue/config.json` (under `mcpServers`) |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json` |
| **GitHub Copilot Chat (VS Code)** | enable preview in settings, then `mcp.json` in workspace |
| **VS Code MCP extension** | `~/.vscode/mcp.json` |

### Other MCP clients

Run as a stdio server:

```bash
ASTROWAY_API_KEY=aw_live_... npx @astroway/mcp
```

### Privacy

This MCP server **does not phone home**. There is no telemetry, no analytics, no usage reporting, and no opt-in / opt-out toggle to maintain. The only network traffic the server originates is the AstroWay API calls you ask it to make, going directly from your machine to `https://api.astroway.info/v1`.

Outgoing requests carry two identifying headers so the AstroWay backend can distinguish MCP traffic from raw HTTP traffic in its own logs:

- `User-Agent: astroway-mcp/<version> (Node/<node-version>)`
- `X-Astroway-Channel: mcp`

Neither header carries a session ID, machine fingerprint, or anything personal. They mirror standard HTTP `User-Agent` semantics: every CLI tool sends similar information already.

### Which tools load

By default the server lists the tools people use most (natal chart, transits, synastry, returns, the calendar, place search, kundli, panchang, BaZi, Human Design, numerology, tarot and a few more) and two that open the rest of the catalogue:

- **`astroway_find_tool(query, limit?)`** searches by English keywords and returns names, parameters (`*` marks required ones) and price. Given an exact tool name, it returns the JSON schema of the arguments.
- **`astroway_call_tool(name, arguments?)`** runs a tool the search returned.

A model picks better from a short list, and several clients refuse to load hundreds of tools. The search covers everything that computes. Tools that write text with a model, build reports, stream, or change webhooks and branding stay out until you list their group.

Change the list with `ASTROWAY_TOOL_GROUPS`:

| Value | What loads |
|---|---|
| not set | the starter list and the search |
| `starter,reports` | the starter list, the search and the groups you add |
| `western,vedic,relational` | only these groups |
| `all` | every tool, as versions before 2.0 did |

Main groups: `western`, `vedic`, `tarot`, `numerology`, `hd` (Human Design), `relational` (synastry, composite, davison), `prognostics` (transits, progressions, returns), `calendar`, `aspects`, `dignities`, `hellenistic`, `horary`, `geo`, `render`, `chinese`, `bazi`, `ziwei`, `mayan`, `iching`, `runes`, `geomancy`. Outside the search by default: `ai`, `horoscope`, `mcp`, `reports`, `stream`, `webhooks`, `whitelabel`. `npx @astroway/mcp --list-tools` prints the full set; the second word of a name is its group.

`ASTROWAY_READONLY=1` turns off the groups that write text with a language model (`ai`, `horoscope`, `mcp`, `reports`), even when they are listed.

`ASTROWAY_DISCOVERY_MODE=1` leaves only the two search tools and the two account tools, and lets them reach the whole catalogue, reports and webhooks included. It overrides both settings above.

A tool run through `astroway_call_tool` answers with JSON text. A tool in the list also returns validated `structuredContent`.

### Stability

- **Catalogue is frozen for the duration of a session.** The whole catalogue (tools, prompts and resources) is baked into the published npm package and do not change at runtime. (The MCP `listChanged` capability is advertised by the SDK, but no `*/list_changed` notification is ever emitted by this build. If your client caches the catalogue after the first `tools/list` it will stay correct for the whole connection.)
- **Tool identifiers are stable inside a major version.** A name shipped under `astroway_<group>_<tool>` won't be renamed or removed within the same major without a deprecation note in `CHANGELOG.md`. Across major bumps (`v1` → `v2`) any breaking change is announced and the legacy escape (`MCP_FLAT_TOOLS=1`) carries you across one minor.
- **Tool input shape is stable inside a minor version.** Tightening (regex, range, enum) ships in patches; adding required fields requires a minor bump.
- **Refresh the catalogue by reinstalling.** `npm i -g @astroway/mcp@latest` (or the `npx -y @astroway/mcp` form already in your client config) pulls the current set on the next start.

### Verify the install

After restarting your MCP client:

1. Open the MCP indicator (bottom of the chat input in Claude Desktop, status bar in Cursor).
2. You should see `astroway` listed as an active server.
3. Hover or click, and the badge shows how many tools, prompts and resources registered; `npx @astroway/mcp --list-tools` prints the full tool list for the installed version.
4. Cold-start takes 2-3 seconds the first time (Node + TLS handshake to api.astroway.info).
5. Sanity check from any terminal: `npx @astroway/mcp --version` prints the package version, `npx @astroway/mcp --list-tools synastry` prints matching tools.

If the server doesn't appear, set `LOG_LEVEL=debug` in the `env` block above and restart: the boot line and any startup errors land in the client's MCP debug panel.

---

## Get an API key

Sign up at <https://api.astroway.info/dashboard/sign-up>: **10 000 credits/month free**, no card required. Each request costs 5–500 credits depending on the endpoint (see [pricing](https://api.astroway.info/pricing/)).

For local testing without a paid plan, use a sandbox key (`aw_test_...`) which returns deterministic responses for free.

---

## What you get

Tool categories, with examples below. Run `npx @astroway/mcp` once and ask the agent *"list astroway tools"* for the full live inventory (the package auto-syncs with the API on every release).

| Category | Examples |
|---|---|
| **Core** | natal chart, planet positions, draconic, harmonics |
| **Comparisons** | synastry, composite, davison, cross-system compatibility |
| **Prognostics** | transits, secondary progressions, solar/lunar return, transit calendar |
| **Specialized Charts** | heliocentric, sidereal, eclipse search |
| **Aspects & Points** | aspects table, antiscia, midpoints, Arabic parts, fixed stars |
| **Calendar & Cycles** | retrograde periods, ingresses, lunar phases, planetary hours |
| **Dignities & Receptions** | essential dignities, almuten, hyleg, dispositors |
| **Horary** | horary chart, moon void-of-course, via combusta |
| **Human Design** | full chart, transits, penta, dream rave, hologenetic profile |
| **Astro-Geography** | astrocartography, local space, relocation chart |
| **Vedic** | 16 Vargas, Panchang, Shadbala, 4 Dasha systems × 5 levels (Vimshottari / Yogini / Ashtottari / Kalachakra), Yogas, Doshas, Compatibility, Muhurat |
| **Tarot** | Rider-Waite-Smith, Marseille, Lenormand decks; spreads + card lookups |
| **Numerology** | Pythagorean, Chaldean, Kabbalistic, Vedic, Destiny Matrix |
| **Esoteric** | I Ching, sabian symbols, fortune dice, color & gemstone correspondences |
| **Reference** | signs, planets, houses, aspects, nakshatras, Hellenistic Lots, natal texts (edited interpretation copy, no AI) |
| **AI Interpretations** | natal, synastry, transits; chart-grounded chat with four personas; 21 languages |
| **Horoscope** | daily, weekly, monthly, compatibility (zodiac sign-based) |

---

## Example prompts

After connecting the server, try these in Claude Desktop:

**Natal chart**
> Calculate a natal chart for me, born 1990-03-15 at 14:30 in Kyiv, Ukraine (50.45N 30.52E, UTC+2). Identify my sun, moon, ascendant, and any tight aspects.

**Synastry**
> Compare two charts: person A born 1988-06-10 09:15 in London (51.51N -0.13E UTC+1), person B born 1991-11-22 22:40 in Berlin (52.52N 13.40E UTC+1). What are the strongest cross-aspects?

**Vedic Vimshottari Dasha**
> Run a Vimshottari Mahadasha for someone born 1985-07-22 06:45 in Mumbai (19.07N 72.87E UTC+5.5). Which planet's period are they in right now (May 2026)?

**Transit forecast**
> What major outer-planet transits hit my natal chart on 2027-01-01? Birth: 1990-03-15 14:30 Kyiv (50.45 30.52 UTC+2).

**Tarot reading**
> Pull a 3-card Past-Present-Future spread from the Rider-Waite deck for the question "should I take the new job?". Use seed 42 for reproducibility.

**Human Design**
> What's the Human Design type, strategy and authority for someone born 1990-03-15 14:30 Kyiv (50.45 30.52 UTC+2)? List their defined centers and incarnation cross.

**Chart-grounded chat** (needs `ASTROWAY_TOOL_GROUPS=starter,mcp`)
> Using astroway_mcp_ai_chat, ask what my Saturn placement means. Born 1990-03-15 14:30 Kyiv (50.45 30.52 UTC+2). The answer should quote the house and the aspect orbs it is based on.

---

## Configuration

| Env var | Default | Description |
|---|---|---|
| `ASTROWAY_API_KEY` | *(required)* | Your API key. Live: `aw_live_...`. Sandbox: `aw_test_...`. |
| `ASTROWAY_BASE_URL` | `https://api.astroway.info/v1` | Override for self-hosted / staging instances. |

---

## How tools are generated

A build-time script reads the canonical endpoint manifest from the production API, classifies each endpoint by input shape (`chart`, `twoChart`, `chartTarget`, `horoscopeSign`, `year`, `date`, `generic`), and emits a typed tool definition. The MCP server then registers every entry against an MCP `Tool` with the appropriate Zod input schema.

When the API ships new endpoints, the next MCP release ships them automatically, with no manual tool definitions to keep in sync.

---

## Troubleshooting

**Claude Desktop doesn't show the server.** Check the bottom of the chat input for the MCP indicator (slider icon). Click it to see registered servers and any startup errors. If `astroway` is missing, run the `npx @astroway/mcp` command manually in a terminal, where startup errors print to stderr.

**Tools return `Error 401`.** API key is missing, invalid, or revoked. Generate a new one at <https://api.astroway.info/dashboard/keys>.

**Tools return `Error 402`.** Out of credits on the free tier. Upgrade at <https://api.astroway.info/pricing/> or wait for the monthly reset.

**Tools return `Error 422` with field validation errors.** The LLM passed a body the API didn't accept. Ask Claude to retry with the example body shown in the tool description, or use the sandbox key (`aw_test_...`) to debug without spending credits.

---

## Repository layout

This repository holds the full source of the npm package: `scripts/` generates the tools from the OpenAPI spec at build time, `src/` is the server, `tests/` the suite. Releases are published to npm from here with provenance.

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

---

## Links

- npm: <https://www.npmjs.com/package/@astroway/mcp>
- Hosted server and domain list: <https://mcp.astroway.info/domains>
- API docs: <https://api.astroway.info/en/docs/>
- Sign up and dashboard: <https://api.astroway.info/dashboard/>
- Pricing: <https://api.astroway.info/en/pricing/>
- Website: <https://api.astroway.info/en/>

---

## License

MIT, see [LICENSE](LICENSE).
