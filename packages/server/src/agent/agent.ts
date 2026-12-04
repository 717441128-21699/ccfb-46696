/**
 * 智能体循环:OpenAI 兼容 function-calling 协议。
 * - LLM 返回 tool_calls -> 分发工具 -> 结果回灌 -> 继续,直到模型给出最终文本。
 * - mock 模式下,排产流程的 query_schedule 之后由本循环代执行规则引擎方案,
 *   并在消息历史里补一条等价的 update_schedule tool_call,协议外观保持不变。
 * - 每一步工具调用的参数、结果、耗时、失败步骤都记入 trace,供页面展示。
 */
import { config } from '../config.js';
import { getState } from '../data/store.js';
import { chatCompletion } from '../llm/index.js';
import type { ChatMessage, ToolCall } from '../llm/types.js';
import { buildPlan } from '../scheduler/engine.js';
import { dispatchTool, TOOL_DEFINITIONS } from '../tools/index.js';
import type { ToolResult, TraceEntry } from '../types.js';

const MAX_ITERATIONS = 12;

export interface AgentTurnResult {
  reply: string;
  trace: TraceEntry[];
  iterations: number;
}

function buildSystemPrompt(): string {
  const s = getState();
  const villageLines = s.villages.map((v) => `${v.id}=${v.name}`).join(', ');
  return [
    '你是麦收合作社的调度助手,服务于调度员的口语化对话。',
    `今天是 ${config.simDate}(模拟日期),麦收季 ${s.meta.seasonStart} 至 ${s.meta.seasonEnd}。`,
    `下辖村:${villageLines}。现有收割机 ${s.machines.length} 台、机手 ${s.operators.length} 名、地块 ${s.plots.length} 块。`,
    '排产四条硬规则,任何安排都必须遵守:',
    'R1 当天下雨(降水量>=1mm)的地块不派机器;',
    'R2 麦子含水率高于20%的地块往后排;',
    'R3 倒伏4级及以上的严重倒伏地块,只派带扶禾器(has_reel=true)的收割机;',
    'R4 同一台收割机一天之内跨村转场不超过1次;另外机手连续作业满6天必须歇一天。',
    '工作方式:用户一句话往往需要连续调用多个工具。排产时先 query_plots 查地块成熟度、query_weather 查雨、query_machines 查机器与机手,再用 update_schedule 落排班,用户要求通知时调 notify_operator。',
    'write_memory 写入的机手偏好和紧急事项会在后续排产中自动生效,排产时优先参考。',
    '工具失败时,必须明确告诉用户是哪一个工具(哪一步)失败、错误原因,以及哪些步骤已经成功;不要假装成功。',
    '回答用简洁中文,先说结论再列安排;地块/机器/机手尽量用名称而不是 id。',
  ].join('\n');
}

/** 会话历史按 sessionId 保存在内存里 */
const sessions = new Map<string, ChatMessage[]>();

function history(sessionId: string): ChatMessage[] {
  let h = sessions.get(sessionId);
  if (!h) {
    h = [{ role: 'system', content: buildSystemPrompt() }];
    sessions.set(sessionId, h);
  }
  return h;
}

/** mock 模式:在排产流程的 query_schedule 之后,用规则引擎生成计划并代执行 update_schedule */
function maybeInterceptAndPlan(
  messages: ChatMessage[],
  call: ToolCall,
  iteration: number,
  trace: TraceEntry[],
): { intercepted: boolean; result?: ToolResult; syntheticCall?: ToolCall } {
  if (config.llmMode !== 'mock' || call.function.name !== 'query_schedule') {
    return { intercepted: false };
  }
  // 必须是排产上下文:本轮已经查过 plots/weather/machines,且三者都成功
  const toolNames = messages
    .flatMap((m) => m.tool_calls ?? [])
    .map((t) => t.function.name);
  if (!['query_plots', 'query_weather', 'query_machines'].every((n) => toolNames.includes(n))) {
    return { intercepted: false };
  }
  // 任一前置查询失败 -> 不生成计划,把 query_schedule 的结果如实返回,由模型负责解释失败
  const failedPrereq = ['query_plots', 'query_weather', 'query_machines'].some((n) => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const tc = messages[i].tool_calls?.find((t) => t.function.name === n);
      if (tc) {
        const rm = messages.slice(i + 1).find((m) => m.role === 'tool' && m.tool_call_id === tc.id);
        return rm ? JSON.parse(rm.content ?? '{}').ok === false : false;
      }
    }
    return false;
  });
  if (failedPrereq) {
    return {
      intercepted: true,
      result: {
        ok: true,
        data: {
          count: 0,
          assignments: [],
          empty_reason: '前置查询存在失败,本次不生成排班,请查看上方失败的工具调用。',
        },
      },
    };
  }

  const schedArgs = JSON.parse(call.function.arguments || '{}') as { date?: string };
  const date = schedArgs.date;
  if (!date) return { intercepted: false };

  // 取最近一次 query_plots 的参数与结果,确定目标地块范围
  let plotIds: string[] = [];
  let plotFilter: Record<string, unknown> = {};
  for (let i = messages.length - 1; i >= 0; i--) {
    const tc = messages[i].tool_calls?.find((t) => t.function.name === 'query_plots');
    if (tc) {
      plotFilter = JSON.parse(tc.function.arguments || '{}');
      const resultMsg = messages.slice(i + 1).find((m) => m.role === 'tool' && m.tool_call_id === tc.id);
      const parsed = JSON.parse(resultMsg?.content ?? '{}');
      plotIds = (parsed?.data?.plots ?? []).map((p: any) => p.plot_id);
      break;
    }
  }
  if (plotIds.length === 0) {
    return {
      intercepted: true,
      result: {
        ok: true,
        data: { count: 0, assignments: [], empty_reason: `没有找到${date}可排的地块:可能都未成熟、已排过班,或不在您指定的范围里。` },
      },
    };
  }

  const state = getState();
  const plan = buildPlan(state, plotIds, date);
  const assignable = plan.items.filter((it) => it.status === 'assigned');

  if (assignable.length === 0) {
    const reasons = [
      ...plan.blocked.map((b) => `${b.plotName}:${b.reasons.join(';')}`),
      ...plan.items.filter((i) => i.status === 'no_machine').map((i) => `${i.plotName}:无可用机器(${i.reasons.join(';')})`),
    ];
    return {
      intercepted: true,
      result: {
        ok: true,
        data: {
          count: 0,
          assignments: [],
          empty_reason: `${date} 没有排得出的地块。${reasons.slice(0, 4).join(' | ')}`,
          plan_preview: plan,
          plot_filter: plotFilter,
        },
      },
    };
  }

  // 代执行 update_schedule(规则引擎已做过同样的约束校验,这里落库)
  const syntheticCall: ToolCall = {
    id: `call_plan_${iteration}`,
    type: 'function',
    function: {
      name: 'update_schedule',
      arguments: JSON.stringify({
        action: 'create',
        reason: '排产流程自动生成',
        plan: assignable.map((it) => ({ plot_id: it.plotId, machine_id: it.machineId, date })),
      }),
    },
  };
  const started = Date.now();
  const result = dispatchTool(getState(), 'update_schedule', JSON.parse(syntheticCall.function.arguments));
  trace.push({
    iteration,
    tool: 'update_schedule',
    args: { action: 'create', plan: assignable.map((it) => ({ plot_id: it.plotId, machine_id: it.machineId, date })), auto_generated: true, plan_detail: plan },
    ok: result.ok,
    result,
    error: result.error?.message ?? null,
    startedAt: new Date(started).toISOString(),
    elapsedMs: Date.now() - started,
  });

  return { intercepted: true, result, syntheticCall };
}

export async function runAgentTurn(sessionId: string, userText: string): Promise<AgentTurnResult> {
  const messages = history(sessionId);
  const trace: TraceEntry[] = [];
  messages.push({ role: 'user', content: userText });

  let iterations = 0;
  let finalReply = '';

  while (iterations < MAX_ITERATIONS) {
    iterations += 1;
    const completion = await chatCompletion(messages, TOOL_DEFINITIONS);
    const choice = completion.choices[0];
    const assistantMsg = choice.message;
    messages.push(assistantMsg);

    if (!assistantMsg.tool_calls?.length) {
      finalReply = assistantMsg.content ?? '(无回复)';
      break;
    }

    for (const call of assistantMsg.tool_calls) {
      const started = Date.now();
      let args: unknown = {};
      try {
        args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
      } catch (e) {
        const err: ToolResult = {
          ok: false,
          error: { step: call.function.name, code: 'BAD_ARGUMENTS', message: `模型给出的工具参数不是合法 JSON:${(e as Error).message}` },
        };
        messages.push({ role: 'tool', tool_call_id: call.id, name: call.function.name, content: JSON.stringify(err) });
        trace.push({
          iteration: iterations, tool: call.function.name, args: call.function.arguments, ok: false,
          result: err, error: err.error!.message, startedAt: new Date(started).toISOString(), elapsedMs: 0,
        });
        continue;
      }

      // mock 排产流程:query_schedule 后自动生成计划
      const interception = maybeInterceptAndPlan(messages, call, iterations, trace);
      if (interception.intercepted) {
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: call.function.name,
          content: JSON.stringify(interception.result),
        });
        trace.push({
          iteration: iterations,
          tool: call.function.name,
          args,
          ok: interception.result!.ok,
          result: interception.result,
          error: interception.result!.error?.message ?? null,
          startedAt: new Date(started).toISOString(),
          elapsedMs: Date.now() - started,
        });
        if (interception.syntheticCall) {
          // 把代执行的 update_schedule 补进历史,保证下一轮模型看得到完整工具往返
          messages.push({ role: 'assistant', content: null, tool_calls: [interception.syntheticCall] });
          messages.push({
            role: 'tool',
            tool_call_id: interception.syntheticCall.id,
            name: 'update_schedule',
            content: JSON.stringify(interception.result),
          });
        }
        continue;
      }

      const result = dispatchTool(getState(), call.function.name, args);
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name: call.function.name,
        content: JSON.stringify(result),
      });
      trace.push({
        iteration: iterations,
        tool: call.function.name,
        args,
        ok: result.ok,
        result,
        error: result.error?.message ?? null,
        startedAt: new Date(started).toISOString(),
        elapsedMs: Date.now() - started,
      });
    }
  }

  if (!finalReply) {
    finalReply = '助手已达到最大工具调用轮数仍未收尾,请换个说法或分步下达指令。已完成的工具调用可以在下方查看。';
  }
  return { reply: finalReply, trace, iterations };
}

/** 重置会话(不动业务数据) */
export function resetSession(sessionId: string): void {
  sessions.delete(sessionId);
}

export function listSessionCount(): number {
  return sessions.size;
}
