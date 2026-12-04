/** 查询类工具:地块 / 天气 / 机器机手 / 排班 */
import { RULES } from '../config.js';
import type { SimState, ToolResult } from '../types.js';
import { consecutiveWorkDays, villageName } from '../scheduler/engine.js';

function ok(data: unknown): ToolResult {
  return { ok: true, data };
}
function fail(step: string, code: string, message: string): ToolResult {
  return { ok: false, error: { step, code, message } };
}

/* ---------------- query_plots ---------------- */
export function queryPlots(state: SimState, args: Record<string, unknown>): ToolResult {
  const step = 'query_plots';
  try {
    let plots = [...state.plots];
    const villageId = args.village_id as string | undefined;
    const region = args.region as string | undefined;
    const ids = args.plot_ids as string[] | undefined;
    const readyOnOrBefore = args.ready_on_or_before as string | undefined;
    const onlyUnscheduled = args.only_unscheduled === true;
    const date = args.date as string | undefined;

    if (villageId) plots = plots.filter((p) => p.villageId === villageId);
    if (region) plots = plots.filter((p) => p.region.includes(region));
    if (ids?.length) plots = plots.filter((p) => ids.includes(p.id));
    if (readyOnOrBefore) plots = plots.filter((p) => p.expectedReadyDate <= readyOnOrBefore);
    if (onlyUnscheduled && date) {
      const taken = new Set(
        state.assignments.filter((a) => a.date === date && a.status !== 'cancelled').map((a) => a.plotId),
      );
      plots = plots.filter((p) => !taken.has(p.id));
    }

    return ok({
      count: plots.length,
      plots: plots.map((p) => ({
        plot_id: p.id,
        name: p.name,
        village_id: p.villageId,
        village_name: villageName(state, p.villageId),
        region: p.region,
        area_mu: p.areaMu,
        moisture_pct: p.moisturePct,
        moisture_over_standard: p.moisturePct > RULES.MOISTURE_MAX,
        lodging_level: p.lodgingLevel,
        severe_lodging: p.lodgingLevel >= RULES.LODGING_SEVERE,
        needs_reel_machine: p.lodgingLevel >= RULES.LODGING_SEVERE,
        expected_ready_date: p.expectedReadyDate,
        owner: p.ownerName,
        urgency: p.urgency,
      })),
    });
  } catch (e) {
    return fail(step, 'QUERY_PLOTS_ERROR', `查询地块失败:${(e as Error).message}`);
  }
}

/* ---------------- query_weather ---------------- */
export function queryWeather(state: SimState, args: Record<string, unknown>): ToolResult {
  const step = 'query_weather';
  const date = args.date as string | undefined;
  if (!date) return fail(step, 'MISSING_PARAM', 'query_weather 缺少必填参数 date');
  const day = state.weather.find((w) => w.date === date);
  if (!day) return fail(step, 'NO_FORECAST', `查不到 ${date} 的天气预报,无法据此排产`);

  const villageId = args.village_id as string | undefined;
  const villages = day.villages
    .filter((v) => !villageId || v.villageId === villageId)
    .map((v) => ({
      village_id: v.villageId,
      village_name: villageName(state, v.villageId),
      condition: v.condition,
      precip_mm: v.precipMm,
      is_rainy: v.precipMm >= RULES.RAIN_MM,
      temp_high: v.tempHigh,
      temp_low: v.tempLow,
      wind_level: v.windLevel,
    }));
  if (villageId && villages.length === 0) {
    return fail(step, 'UNKNOWN_VILLAGE', `村 ${villageId} 不存在`);
  }
  return ok({ date, villages });
}

/* ---------------- query_machines ---------------- */
export function queryMachines(state: SimState, args: Record<string, unknown>): ToolResult {
  const step = 'query_machines';
  const date = args.date as string | undefined;
  if (!date) return fail(step, 'MISSING_PARAM', 'query_machines 缺少必填参数 date');

  let machines = [...state.machines];
  const villageId = args.village_id as string | undefined;
  const ids = args.machine_ids as string[] | undefined;
  const needsReel = args.needs_reel === true;
  if (villageId) machines = machines.filter((m) => m.currentVillageId === villageId);
  if (ids?.length) machines = machines.filter((m) => ids.includes(m.id));
  if (needsReel) machines = machines.filter((m) => m.hasReel);

  return ok({
    count: machines.length,
    date,
    machines: machines.map((m) => {
      const operator = state.operators.find((o) => o.id === m.operatorId)!;
      const streak = consecutiveWorkDays(state, operator.id, date);
      const dayAssignments = state.assignments
        .filter((a) => a.machineId === m.id && a.date === date && a.status !== 'cancelled')
        .map((a) => ({
          assignment_id: a.id,
          plot_id: a.plotId,
          plot_name: state.plots.find((p) => p.id === a.plotId)?.name ?? a.plotId,
          village_id: a.villageId,
          status: a.status,
        }));
      return {
        machine_id: m.id,
        name: m.name,
        model: m.model,
        has_reel: m.hasReel,
        status: m.status,
        current_village_id: m.currentVillageId,
        current_village_name: villageName(state, m.currentVillageId),
        home_village_name: villageName(state, m.homeVillageId),
        operator: {
          operator_id: operator.id,
          name: operator.name,
          phone: operator.phone,
          consecutive_work_days: streak,
          must_rest_today: streak >= RULES.MAX_CONSECUTIVE_DAYS,
        },
        today_assignments: dayAssignments,
      };
    }),
  });
}

/* ---------------- query_schedule ---------------- */
export function querySchedule(state: SimState, args: Record<string, unknown>): ToolResult {
  const step = 'query_schedule';
  let rows = [...state.assignments];
  const filters: Array<[string, unknown]> = [
    ['date', args.date],
    ['villageId', args.village_id],
    ['machineId', args.machine_id],
    ['operatorId', args.operator_id],
    ['plotId', args.plot_id],
  ];
  for (const [key, val] of filters) {
    if (typeof val === 'string') {
      rows = rows.filter((a) => (a as unknown as Record<string, unknown>)[key] === val);
    }
  }
  rows.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date.localeCompare(b.date)));
  return ok({
    count: rows.length,
    assignments: rows.map((a) => ({
      assignment_id: a.id,
      date: a.date,
      plot_id: a.plotId,
      plot_name: state.plots.find((p) => p.id === a.plotId)?.name ?? a.plotId,
      village_id: a.villageId,
      village_name: villageName(state, a.villageId),
      machine_id: a.machineId,
      machine_name: state.machines.find((m) => m.id === a.machineId)?.name ?? a.machineId,
      operator_id: a.operatorId,
      operator_name: state.operators.find((o) => o.id === a.operatorId)?.name ?? a.operatorId,
      status: a.status,
      source: a.source,
    })),
  });
}
