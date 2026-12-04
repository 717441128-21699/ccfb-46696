/** 规则引擎内部实现:单机器评估,供 buildPlan 与工具适配器共用,保证规则只有一份 */
import { RULES } from '../config.js';
import type {
  Assignment, Machine, Operator, Plot, SimState, Village, Memory,
} from '../types.js';
import { consecutiveWorkDays, villageDistance, villageName } from './engine.js';

function operatorPreferences(state: SimState, operatorId: string): Memory[] {
  return state.memories.filter(
    (m) => m.active && m.kind === 'preference' && m.subjectType === 'operator' && m.subjectId === operatorId,
  );
}

export interface CandidateVerdict {
  machine: Machine;
  operator: Operator;
  feasible: boolean;
  blockers: string[];
  score: number;
  notes: string[];
  distanceKm: number;
  crossMove: boolean;
}

export function evaluateCandidate(
  state: SimState,
  working: Assignment[],
  plot: Plot,
  date: string,
  machine: Machine,
): CandidateVerdict {
  const operator = state.operators.find((o) => o.id === machine.operatorId)!;
  const blockers: string[] = [];
  const notes: string[] = [];
  let score = 50;
  const plotVillage: Village = state.villages.find((v) => v.id === plot.villageId)!;
  const machineVillage: Village = state.villages.find((v) => v.id === machine.currentVillageId)!;
  const distanceKm = villageDistance(machineVillage, plotVillage);
  const isFar = distanceKm >= RULES.FAR_KM;

  if (machine.status === 'maintenance') {
    blockers.push(`机器${machine.name}处于维修状态`);
  }

  // R3 严重倒伏只派扶禾器
  if (plot.lodgingLevel >= RULES.LODGING_SEVERE && !machine.hasReel) {
    blockers.push(`R3:地块倒伏${plot.lodgingLevel}级属严重倒伏,该机器无扶禾器`);
  }

  // 一台机器一天最多两块地(同村可连收);是否违反转场上限由 R4 判定
  const dayJobs = working.filter((a) => a.machineId === machine.id && a.date === date);
  if (dayJobs.length >= 2) {
    const names = dayJobs.map((j) => state.plots.find((p) => p.id === j.plotId)?.name ?? j.plotId).join('、');
    blockers.push(`当天作业量已满(2 块地:${names})`);
  }

  // 连续作业上限
  const streak = consecutiveWorkDays({ ...state, assignments: working }, operator.id, date);
  if (streak >= RULES.MAX_CONSECUTIVE_DAYS) {
    blockers.push(`机手已连续作业${streak}天,达到${RULES.MAX_CONSECUTIVE_DAYS}天上限,当天必须歇班`);
  } else if (streak >= RULES.MAX_CONSECUTIVE_DAYS - 1) {
    score -= 8;
    notes.push(`已连续作业${streak}天,临近歇班上限`);
  }

  // R4 跨村转场:起点村 -> 当天已排村 -> 目标村
  const seq = [machine.currentVillageId];
  for (const job of dayJobs) seq.push(job.villageId);
  seq.push(plot.villageId);
  let moves = 0;
  for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) moves += 1;
  const crossMove = plot.villageId !== seq[seq.length - 2];
  if (moves > RULES.MAX_CROSS_VILLAGE_MOVES) {
    blockers.push(
      `R4:当天已跨村转场${moves - 1}次,再派往${villageName(state, plotVillage.id)}将达${moves}次,超过上限${RULES.MAX_CROSS_VILLAGE_MOVES}次`,
    );
  }

  // 机手偏好(记忆)
  const prefs = operatorPreferences(state, operator.id);
  for (const mem of prefs) {
    if (/远/.test(mem.content) && isFar) {
      blockers.push(`机手偏好(记忆${mem.id}):不愿去远地,而该地距机器当前位置${distanceKm}km`);
    } else if (/白班|不.*转场|晚/.test(mem.content) && crossMove) {
      score -= 15;
      notes.push(`受偏好影响(${mem.id}):不适合跨村转场,评分-15`);
    }
  }

  if (machine.status === 'idle') {
    score += 12;
    notes.push('机器空闲 +12');
  }
  if (!crossMove) {
    score += 20;
    notes.push('同村作业无需转场 +20');
  } else {
    const penalty = Math.round(distanceKm * 1.5);
    score -= penalty;
    notes.push(`需跨村转场${distanceKm}km -${penalty}`);
  }
  if (machine.hasReel) score += 2;

  return { machine, operator, feasible: blockers.length === 0, blockers, score, notes, distanceKm, crossMove };
}
