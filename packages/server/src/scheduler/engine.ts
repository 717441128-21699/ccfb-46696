/**
 * 排产规则引擎(纯函数,不直接落库)。
 * 硬规则:
 *  R1 下雨的地块不派机器
 *  R2 含水率超标地块往后排
 *  R3 严重倒伏只派带扶禾器的收割机
 *  R4 同一台收割机一天跨村转场不超过一次
 * 另:机手连续作业 6 天必须歇一天;机手偏好(记忆)参与排产。
 */
import { RULES } from '../config.js';
import type {
  Assignment, Memory, Plot, SimState, Village, WeatherDay,
} from '../types.js';
import { addDays } from '../util/date.js';
import { evaluateCandidate, type CandidateVerdict } from './engine-internal.js';

export interface BlockedPlot {
  plotId: string;
  plotName: string;
  reasons: string[];
}

export interface PlannedItem {
  plotId: string;
  plotName: string;
  villageId: string;
  villageName: string;
  date: string;
  machineId: string | null;
  machineName: string | null;
  operatorId: string | null;
  operatorName: string | null;
  needsReel: boolean;
  deferred: boolean;
  deferReasons: string[];
  scoreNotes: string[];
  status: 'assigned' | 'no_machine' | 'blocked';
  reasons: string[];
}

export interface BuildPlanResult {
  date: string;
  items: PlannedItem[];
  blocked: BlockedPlot[];
  /** 计划中引用到的规则与记忆,便于页面与 agent 解释 */
  appliedRules: string[];
  appliedMemories: string[];
}

export function villageDistance(a: Village, b: Village): number {
  return Math.round(Math.hypot(a.x - b.x, a.y - b.y) * 10) / 10;
}

function weatherAt(state: SimState, villageId: string, date: string) {
  const day: WeatherDay | undefined = state.weather.find((w) => w.date === date);
  return day?.villages.find((v) => v.villageId === villageId);
}

/** 机手截至 date 前一天的连续作业天数 */
export function consecutiveWorkDays(state: SimState, operatorId: string, date: string): number {
  const days = new Set(
    state.assignments
      .filter((a) => a.operatorId === operatorId && a.status !== 'cancelled' && a.date < date)
      .map((a) => a.date),
  );
  let streak = 0;
  let cursor = addDays(date, -1);
  while (days.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

/** 机手偏好记忆 */
function operatorPreferences(state: SimState, operatorId: string): Memory[] {
  return state.memories.filter(
    (m) => m.active && m.kind === 'preference' && m.subjectType === 'operator' && m.subjectId === operatorId,
  );
}

function plotUrgentMemories(state: SimState, plotId: string): Memory[] {
  return state.memories.filter(
    (m) => m.active && m.kind === 'urgent' && m.subjectType === 'plot' && m.subjectId === plotId,
  );
}

/** 地块在某日的可派性检查(R1 雨 / 成熟度 / 含水率 R2 / 倒伏 R3) */
export function checkPlot(state: SimState, plot: Plot, date: string) {
  const reasons: string[] = [];
  const deferReasons: string[] = [];
  const w = weatherAt(state, plot.villageId, date);

  // R1 下雨不派
  if (w && w.precipMm >= RULES.RAIN_MM) {
    reasons.push(`R1:${date} ${villageName(state, plot.villageId)}有${w.condition}(降水${w.precipMm}mm),下雨不派机器`);
  } else if (!w) {
    deferReasons.push('该日期暂无天气预报,安排前需人工确认');
  }

  // 成熟度
  if (plot.expectedReadyDate > date) {
    reasons.push(`地块未成熟(预计${plot.expectedReadyDate}可收)`);
  }

  // R2 含水率高往后排(软约束)
  if (plot.moisturePct > RULES.MOISTURE_MAX) {
    deferReasons.push(`R2:含水率${plot.moisturePct}%高于收割标准${RULES.MOISTURE_MAX}%,往后排`);
  }

  const needsReel = plot.lodgingLevel >= RULES.LODGING_SEVERE;

  return {
    eligible: reasons.length === 0,
    reasons,
    deferReasons,
    needsReel,
  };
}

export function villageName(state: SimState, villageId: string): string {
  return state.villages.find((v) => v.id === villageId)?.name ?? villageId;
}

/** 主入口:为一组地块在指定日期排产 */
export function buildPlan(state: SimState, plotIds: string[], date: string): BuildPlanResult {
  const working: Assignment[] = [...state.assignments];
  const items: PlannedItem[] = [];
  const blocked: BlockedPlot[] = [];
  const appliedRules: string[] = [];
  const appliedMemories: string[] = [];

  const ruleSeen = (r: string) => { if (!appliedRules.includes(r)) appliedRules.push(r); };
  const memSeen = (m: string) => { if (!appliedMemories.includes(m)) appliedMemories.push(m); };

  /* --- 第一轮:地块可派性检查 + 优先级排序 --- */
  interface Target { plot: Plot; deferReasons: string[]; needsReel: boolean; priority: number; }
  const targets: Target[] = [];

  for (const plotId of plotIds) {
    const plot = state.plots.find((p) => p.id === plotId);
    if (!plot) {
      blocked.push({ plotId, plotName: plotId, reasons: ['地块不存在'] });
      continue;
    }
    const check = checkPlot(state, plot, date);
    if (!check.eligible) {
      check.reasons.forEach((r) => ruleSeen(r.split(':')[0]));
      blocked.push({ plotId, plotName: plot.name, reasons: check.reasons });
      continue;
    }
    check.deferReasons.forEach((r) => ruleSeen(r.split(':')[0]));
    if (check.needsReel) ruleSeen('R3');

    // 优先级:催得急的记忆 > urgency > 含水率越低越靠前
    let priority = 0;
    const urgentMems = plotUrgentMemories(state, plot.id);
    if (urgentMems.length) {
      priority += 100;
      urgentMems.forEach((m) => memSeen(`${m.id}:${m.content}`));
    }
    priority += plot.urgency === 'pressing' ? 60 : plot.urgency === 'eager' ? 30 : 0;
    priority -= Math.round(plot.moisturePct * 2);
    // R2 含水率超标的地块整体往后排
    if (plot.moisturePct > RULES.MOISTURE_MAX) priority -= 1000;

    targets.push({ plot, deferReasons: check.deferReasons, needsReel: check.needsReel, priority });
  }

  targets.sort((a, b) => b.priority - a.priority);

  /* --- 第二轮:逐地块选机器 --- */
  for (const t of targets) {
    const { plot } = t;
    const candidates: CandidateVerdict[] = state.machines
      .map((m) => evaluateCandidate(state, working, plot, date, m))
      .filter((c) => c.feasible)
      .sort((a, b) => b.score - a.score);

    const base = {
      plotId: plot.id,
      plotName: plot.name,
      villageId: plot.villageId,
      villageName: villageName(state, plot.villageId),
      date,
      needsReel: t.needsReel,
      deferred: plot.moisturePct > RULES.MOISTURE_MAX,
      deferReasons: t.deferReasons,
    };

    if (candidates.length === 0) {
      const all = state.machines.map((m) => evaluateCandidate(state, working, plot, date, m));
      const sampleReasons = all.slice(0, 3).flatMap((c) => c.blockers.map((b) => `${c.machine.name}:${b}`));
      items.push({
        ...base,
        machineId: null, machineName: null, operatorId: null, operatorName: null,
        scoreNotes: [], status: 'no_machine', reasons: sampleReasons,
      });
      continue;
    }

    const best = candidates[0];
    best.notes.forEach((n) => { if (/记忆/.test(n)) memSeen(n); });
    if (best.crossMove) ruleSeen('R4');
    const tentative: Assignment = {
      id: `tentative-${plot.id}-${date}`,
      plotId: plot.id,
      machineId: best.machine.id,
      operatorId: best.operator.id,
      villageId: plot.villageId,
      date,
      status: 'planned',
      source: 'agent',
      createdAt: new Date().toISOString(),
    };
    working.push(tentative);

    items.push({
      ...base,
      machineId: best.machine.id,
      machineName: best.machine.name,
      operatorId: best.operator.id,
      operatorName: best.operator.name,
      scoreNotes: best.notes,
      status: 'assigned',
      reasons: [],
    });
  }

  return { date, items, blocked, appliedRules: [...new Set(appliedRules)], appliedMemories: [...new Set(appliedMemories)] };
}

export { evaluateCandidate };
