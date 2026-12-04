/** 工具分发:统一入口 + 可选的故障注入(TOOL_FAILURES 环境变量) */
import type { SimState, ToolResult } from '../types.js';
import { queryMachines, queryPlots, querySchedule, queryWeather } from './queryTools.js';
import { notifyOperator, updateSchedule, writeMemory } from './writeTools.js';

export { TOOL_DEFINITIONS, TOOL_NAMES } from './schemas.js';

type ToolFn = (state: SimState, args: Record<string, unknown>) => ToolResult;

const TOOL_FNS: Record<string, ToolFn> = {
  query_plots: queryPlots,
  query_weather: queryWeather,
  query_machines: queryMachines,
  query_schedule: querySchedule,
  update_schedule: updateSchedule,
  notify_operator: notifyOperator,
  write_memory: writeMemory,
};

/**
 * 故障注入:TOOL_FAILURES="query_weather:1,notify_operator:2"
 * 表示 query_weather 第 1 次调用、notify_operator 第 2 次调用强制失败,
 * 用于演示"说清是哪一步失败"。
 */
const failurePlan = (() => {
  const raw = process.env.TOOL_FAILURES ?? '';
  const map = new Map<string, number[]>();
  for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [name, n] = part.split(':');
    if (name && n) map.set(name, n.split(';').map(Number));
  }
  return map;
})();
const callCounts = new Map<string, number>();

export function dispatchTool(state: SimState, name: string, rawArgs: unknown): ToolResult {
  const fn = TOOL_FNS[name];
  if (!fn) {
    return { ok: false, error: { step: name, code: 'UNKNOWN_TOOL', message: `助手试图调用不存在的工具 ${name}` } };
  }
  const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;

  const count = (callCounts.get(name) ?? 0) + 1;
  callCounts.set(name, count);
  const injected = failurePlan.get(name);
  if (injected?.includes(count)) {
    return {
      ok: false,
      error: {
        step: name,
        code: 'SIMULATED_FAILURE',
        message: `模拟故障注入:${name} 第 ${count} 次调用失败(网络超时/服务不可用),请换个方式或稍后重试`,
      },
    };
  }

  try {
    return fn(state, args);
  } catch (e) {
    return {
      ok: false,
      error: { step: name, code: 'TOOL_EXCEPTION', message: `工具执行异常:${(e as Error).message}` },
    };
  }
}
