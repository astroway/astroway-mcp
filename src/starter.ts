/* 700 tools in one list is more than a client can choose from, and several refuse to load it. Without
   ASTROWAY_TOOL_GROUPS the server lists these, and astroway_find_tool plus astroway_call_tool reach the rest that computes. */
export const STARTER_TOOLS: ReadonlySet<string> = new Set([
  'astroway_western_chart',
  'astroway_reference_natal_texts',
  'astroway_relational_synastry',
  'astroway_relational_composite',
  'astroway_prognostics_transits',
  'astroway_prognostics_transit_calendar',
  'astroway_prognostics_progressions',
  'astroway_prognostics_solar_return',
  'astroway_calendar_moon_phase',
  'astroway_calendar_eclipses',
  'astroway_calendar_retrograde_periods',
  'astroway_calendar_planetary_hours',
  'astroway_geo_search',
  'astroway_geo_timezone',
  'astroway_geo_acg_best_places',
  'astroway_vedic_kundli',
  'astroway_vedic_panchang_full',
  'astroway_vedic_compatibility_ashtakoot',
  'astroway_bazi_chart',
  'astroway_hd_human_design',
  'astroway_numerology_calculate',
  'astroway_tarot_rider_waite_draw_three_card',
  'astroway_iching_throw_coins',
  'astroway_render_wheel_western',
]);

/** Groups the search leaves out by default: they spend on generated text, build reports or change account data. */
export const CLOSED_GROUPS: ReadonlySet<string> = new Set(['ai', 'horoscope', 'mcp', 'reports', 'stream', 'webhooks', 'whitelabel']);

export interface ToolSelection { starter: boolean; groups: ReadonlySet<string> | null }

/** Unset means the starter list. Empty means everything: the Claude Desktop bundle promises that for a cleared field. */
export function toolSelection(raw: string | undefined): ToolSelection {
  if (raw === undefined) return { starter: true, groups: new Set() };
  const groups = new Set(raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  if (groups.size === 0 || groups.has('all')) return { starter: false, groups: null };
  const starter = groups.delete('starter');
  return { starter, groups };
}
