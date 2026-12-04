/** 规则引擎对外适配器:暴露单地块/单机器的校验能力,供工具层原子校验复用 */
import type { Assignment, Machine, Plot, SimState } from '../types.js';
import { checkPlot } from './engine.js';

export interface CandidateVerdict {
  feasible: boolean;
  blockers: string[];
  score: number;
  notes: string[];
}

/**
 * 评估指定机器承接某地块某日排班是否可行。
 * 与 buildPlan 内部使用同一套约束(R3 扶禾器 / R4 转场 / 连续作业 / 机手偏好 / 同日唯一)。
 */
export function evaluateCandidateAdapter(
  state: SimState,
  working: Assignment[],
  plot: Plot,
  date: string,
  machine: Machine,
): CandidateVerdict {
  // 复用引擎内部实现(通过 internal 入口,保证规则只有一份)
  const internal = evaluateInternal(state, working, plot, date, machine);
  return {
    feasible: internal.feasible,
    blockers: internal.blockers,
    score: internal.score,
    notes: internal.notes,
  };
}

// 引擎内部函数在 engine.internal.ts,避免循环依赖
import { evaluateCandidate as evaluateInternal } from './engine-internal.js';

export { checkPlot };
