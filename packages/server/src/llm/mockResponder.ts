/**
 * 本地模拟应答程序(模型替身)。
 * 输入/输出完全兼容 OpenAI Chat Completions:收到 messages + tools,
 * 返回 assistant 消息(tool_calls 或最终文本)。
 * 内部用规则化中文意图解析,模拟一个会连续调工具的调度模型。
 */
import { config } from '../config.js';
import type { ChatCompletionResponse, ChatMessage, FunctionDefinition } from './types.js';
import { resolveDateText } from '../util/date.js';

let callSeq = 0;
const tcId = () => `call_mock_${++callSeq}`;

function toolCall(name: string, args: Record<string, unknown>): ChatMessage {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{ id: tcId(), type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  };
}
function text(content: string): ChatMessage {
  return { role: 'assistant', content };
}

function response(message: ChatMessage): ChatCompletionResponse {
  return {
    id: `chatcmpl-mock-${++callSeq}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'local-mock-dispatcher',
    choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

const VILLAGE_KEYWORDS: Array<[string, string]> = [
  ['东进', 'v-dong'], ['东头村', 'v-dong'],
  ['西洼', 'v-xi'], ['西坡村', 'v-xi'],
  ['南坡', 'v-nan'], ['南洼村', 'v-nan'],
  ['北岗', 'v-bei'],
  ['河畔', 'v-he'],
];

interface ParsedIntent {
  date: string | null;
  villageId: string | null;
  region: string | null;
  plotIds: string[];
  isSchedule: boolean;
  isNotify: boolean;
  isMemory: boolean;
  isQueryOnly: boolean;
  isCancel: boolean;
  raw: string;
}

function parseIntent(userText: string): ParsedIntent {
  const date = resolveDateText(userText, config.simDate);
  let villageId: string | null = null;
  for (const [kw, id] of VILLAGE_KEYWORDS) {
    if (userText.includes(kw)) { villageId = id; break; }
  }
  const regionMatch = ['东头', '西坡', '南洼', '北岗', '河畔'].find((r) => userText.includes(r));
  const plotIds = [...userText.matchAll(/p-\d{3}/g)].map((m) => m[0]);  // 排产必须是动作性表达;"收割机/排班表"等名词不算
  const isSchedule = /安排上|安排一下|安排给|安排到|排一下|排产|派机器|派一台|调一台|下地(作业|干活)?|去收割|派给|安排明天|安排今天|安排\s*\d/.test(userText)
    || (/安排/.test(userText) && !/通知|告诉|发短信/.test(userText));
  const isNotify = /通知|告诉|发短信|打电话|说一声|告知/.test(userText);
  const isMemory = /记住|记一下|备忘|偏好|不愿意|不想|催得急|催了/.test(userText);
  const isCancel = /取消|撤掉|不去了/.test(userText);
  const isQueryOnly = /查|看一下|哪些|有没有|状态|天气|成熟|在哪|几号/.test(userText) && !isSchedule;
  return {
    date, villageId, region: regionMatch ?? null, plotIds,
    isSchedule, isNotify, isMemory, isQueryOnly, isCancel, raw: userText,
  };
}

/** 从历史 tool 消息里取最近一次某工具的 JSON 结果 */
function lastToolResult(messages: ChatMessage[], toolName: string): any | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && m.tool_calls?.some((t) => t.function.name === toolName)) {
      const id = m.tool_calls!.find((t) => t.function.name === toolName)!.id;
      const resultMsg = messages.slice(i + 1).find((x) => x.role === 'tool' && x.tool_call_id === id);
      if (resultMsg) return JSON.parse(resultMsg.content ?? '{}');
    }
  }
  return null;
}

function hasToolCall(messages: ChatMessage[], name: string, predicate?: (args: any) => boolean): boolean {
  return messages.some(
    (m) => m.role === 'assistant' &&
      m.tool_calls?.some((t) => t.function.name === name &&
        (!predicate || predicate(JSON.parse(t.function.arguments || '{}')))),
  );
}

/** 某工具最近一次调用是否失败(工具返回 ok=false) */
function toolFailure(messages: ChatMessage[], name: string): { step: string; message: string } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const tc = messages[i].tool_calls?.find((t) => t.function.name === name);
    if (tc) {
      const resultMsg = messages.slice(i + 1).find((x) => x.role === 'tool' && x.tool_call_id === tc.id);
      if (!resultMsg) return null;
      const parsed = JSON.parse(resultMsg.content ?? '{}');
      if (parsed.ok === false) {
        return { step: parsed.error?.step ?? name, message: parsed.error?.message ?? '工具调用失败' };
      }
      return null;
    }
  }
  return null;
}

/** 排产前置工具失败时的统一中止说明 */
function abortOnFailedQueries(messages: ChatMessage[]): string | null {
  const order = ['query_plots', 'query_weather', 'query_machines'];
  const labels: Record<string, string> = {
    query_plots: '查地块成熟度',
    query_weather: '查天气',
    query_machines: '查机器和机手状态',
  };
  for (const name of order) {
    const f = toolFailure(messages, name);
    if (f) {
      const done = order.slice(0, order.indexOf(name)).filter((n) => hasToolCall(messages, n));
      return [
        `排产在【${labels[name]}(${f.step})】这一步失败了:${f.message}`,
        `为避免在缺数据的情况下误排,本次排班已中止,没有生成任何安排。`,
        done.length ? `此前${done.map((n) => labels[n]).join('、')}已成功,数据仍在。` : '还没有成功完成任何查询。',
        '您可以让我稍后重试,或换个日期/范围再安排。',
      ].join('\n');
    }
  }
  return null;
}

/** 构造排产阶段 1 的并发查询调用(地块/天气/机器) */
function planningQueryCalls(intent: ParsedIntent): ChatMessage[] {
  const calls: ChatMessage[] = [];
  const plotArgs: Record<string, unknown> = {};
  if (intent.villageId) plotArgs.village_id = intent.villageId;
  if (intent.region) plotArgs.region = intent.region;
  if (intent.plotIds.length) plotArgs.plot_ids = intent.plotIds;
  if (intent.date) {
    plotArgs.ready_on_or_before = intent.date;
    plotArgs.only_unscheduled = true;
    plotArgs.date = intent.date;
  }
  calls.push(toolCall('query_plots', plotArgs));
  if (intent.date) calls.push(toolCall('query_weather', { date: intent.date, ...(intent.villageId ? { village_id: intent.villageId } : {}) }));
  calls.push(toolCall('query_machines', { date: intent.date ?? config.simDate, ...(intent.villageId ? { village_id: intent.villageId } : {}) }));
  return calls;
}

/** 模拟模型主入口 */
export function mockChatCompletion(messages: ChatMessage[], _tools: FunctionDefinition[]): ChatCompletionResponse {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  const userText = lastUser?.content ?? '';
  const intent = parseIntent(userText);

  /* ---------- 纯通知意图:先查已有排班,再通知机手 ---------- */
  if (intent.isNotify && !intent.isSchedule && !intent.isMemory && !intent.isCancel) {
    const targetDate = intent.date ?? config.simDate;
    if (!hasToolCall(messages, 'query_schedule')) {
      return response(toolCall('query_schedule', {
        date: targetDate,
        ...(intent.villageId ? { village_id: intent.villageId } : {}),
      }));
    }
    const sched = lastToolResult(messages, 'query_schedule');
    const assignments = sched?.data?.assignments ?? [];
    const explicitOps = [...userText.matchAll(/op-\d{2,3}/g)].map((m) => m[0]);
    if (!hasToolCall(messages, 'notify_operator')) {
      if (assignments.length === 0 && explicitOps.length === 0) {
        return response(text(`${targetDate} 还没有任何排班,没有可通知的机手。您可以先让我安排地块,再说"通知机手"。`));
      }
      const notifyArgs: Record<string, unknown> = {};
      if (assignments.length) notifyArgs.assignment_ids = assignments.map((a: any) => a.assignment_id);
      if (explicitOps.length) notifyArgs.operator_ids = explicitOps;
      return response(toolCall('notify_operator', notifyArgs));
    }
    const notify = lastToolResult(messages, 'notify_operator');
    const failed = (notify?.data?.results ?? []).filter((r: any) => r.status === 'failed');
    if (failed.length) {
      return response(text(`通知发了 ${notify.data.sent} 人,但以下 ${failed.length} 人失败:${failed.map((f: any) => `${f.name}(${f.operator_id})原因:${f.error}`).join(';')}。这一步(notify_operator)没完全成功,请人工电话补通知。`));
    }
    return response(text(`已把 ${targetDate} 的排班通知全部 ${notify?.data?.sent ?? 0} 名机手,发送结果可在右侧"通知记录"里查看。`));
  }

  /* ---------- 记忆类意图(句子里出现"记"字时优先于排产) ---------- */
  const explicitMemory = /记住|记一下|备忘/.test(userText);
  if (intent.isMemory && (explicitMemory || !intent.isSchedule)) {
    // 已经写过记忆 -> 收尾,避免重复调用
    if (hasToolCall(messages, 'write_memory')) {
      const wm = lastToolResult(messages, 'write_memory');
      const mem = wm?.data?.memory;
      return response(text(`已记下${mem ? `(记忆 ${mem.id})` : ''},后续排产会自动用上这条${mem?.kind === 'preference' ? '机手偏好' : mem?.kind === 'urgent' ? '紧急事项' : '备注'}。`));
    }
    const opId = (userText.match(/op-\d{2,3}/) || [])[0] ?? null;
    const plotId = (userText.match(/p-\d{3}/) || [])[0] ?? null;
    // 去掉"记住:/记一下"等引导语,只留实质内容
    const cleanContent = userText
      .replace(/^.*?(?:记住|记一下|备忘)[:：,\s]*/, '')
      .replace(/[，,]\s*记一下.*$/, '')
      .trim();
    if (/不愿意|不想|偏好/.test(userText)) {
      return response(toolCall('write_memory', {
        action: 'create',
        kind: 'preference',
        subject_type: opId ? 'operator' : 'other',
        subject_id: opId,
        content: cleanContent || userText,
        source: '调度对话',
      }));
    }
    if (/催/.test(userText)) {
      return response(toolCall('write_memory', {
        action: 'create',
        kind: 'urgent',
        subject_type: plotId ? 'plot' : 'other',
        subject_id: plotId,
        content: cleanContent || userText,
        source: '调度对话',
      }));
    }
    return response(toolCall('write_memory', {
      action: 'create', kind: 'note', subject_type: 'other', subject_id: null,
      content: cleanContent || userText, source: '调度对话',
    }));
  }

  /* ---------- 取消排班 ---------- */
  if (intent.isCancel) {
    // 已经执行过取消 -> 收尾
    if (hasToolCall(messages, 'update_schedule')) {
      const up = lastToolResult(messages, 'update_schedule');
      return response(text(up?.ok ? `已取消排班 ${up.data.cancelled?.[0] ?? ''}。` : `取消失败:${up?.error?.message ?? '未知错误'}`));
    }
    const aid = (userText.match(/a-\d{3,4}/) || [])[0];
    if (aid) return response(toolCall('update_schedule', { action: 'cancel', assignment_id: aid, reason: userText }));
    const sched = lastToolResult(messages, 'query_schedule');
    if (sched?.ok && sched.data?.assignments?.length === 1) {
      return response(toolCall('update_schedule', {
        action: 'cancel', assignment_id: sched.data.assignments[0].assignment_id, reason: userText,
      }));
    }
    if (hasToolCall(messages, 'query_schedule')) {
      const list = sched?.data?.assignments ?? [];
      return response(text(list.length
        ? `查到 ${list.length} 条相关排班,请告诉我要取消哪一条(给出 assignment id,如 ${list[0].assignment_id})。`
        : '没有查到相关排班,无法取消。'));
    }
    return response(toolCall('query_schedule', {
      ...(intent.date ? { date: intent.date } : {}),
      ...(intent.villageId ? { village_id: intent.villageId } : {}),
      ...(intent.plotIds[0] ? { plot_id: intent.plotIds[0] } : {}),
    }));
  }

  /* ---------- 纯查询 ---------- */
  if (intent.isQueryOnly && !intent.isSchedule) {
    if (/天气/.test(userText)) {
      if (hasToolCall(messages, 'query_weather')) {
        const w = lastToolResult(messages, 'query_weather');
        const villages = w?.data?.villages ?? [];
        return response(text(`${w?.data?.date} 天气:${villages.map((v: any) => `${v.village_name} ${v.condition} 降水${v.precip_mm}mm${v.is_rainy ? '(下雨停派)' : ''}`).join(';')}`));
      }
      return response(toolCall('query_weather', { date: intent.date ?? config.simDate, ...(intent.villageId ? { village_id: intent.villageId } : {}) }));
    }
    if (/机器|收割机|机手/.test(userText)) {
      if (hasToolCall(messages, 'query_machines')) {
        const m = lastToolResult(messages, 'query_machines');
        const list = m?.data?.machines ?? [];
        const reelOnly = /扶禾器/.test(userText);
        return response(text(`查到 ${list.length} 台${reelOnly ? '带扶禾器的' : ''}收割机:${list.slice(0, 12).map((x: any) => `${x.name}(${x.current_village_name},${x.status === 'idle' ? '空闲' : x.status === 'working' ? '作业中' : '维修中'}${x.has_reel ? ',扶禾器' : ''})`).join(';')}${list.length > 12 ? ' …' : ''}`));
      }
      return response(toolCall('query_machines', {
        date: intent.date ?? config.simDate,
        ...(intent.villageId ? { village_id: intent.villageId } : {}),
        ...(/扶禾器/.test(userText) ? { needs_reel: true } : {}),
      }));
    }
    if (/排班|安排/.test(userText)) {
      if (hasToolCall(messages, 'query_schedule')) {
        const s = lastToolResult(messages, 'query_schedule');
        const list = s?.data?.assignments ?? [];
        return response(text(list.length
          ? `查到 ${list.length} 条排班:${list.map((a: any) => `${a.date} ${a.plot_name}->${a.machine_name}/${a.operator_name}`).join(';')}`
          : '该条件下没有排班记录。'));
      }
      return response(toolCall('query_schedule', {
        ...(intent.date ? { date: intent.date } : {}),
        ...(intent.villageId ? { village_id: intent.villageId } : {}),
      }));
    }
    if (hasToolCall(messages, 'query_plots')) {
      const p = lastToolResult(messages, 'query_plots');
      const list = p?.data?.plots ?? [];
      return response(text(`查到 ${list.length} 块地:${list.slice(0, 12).map((x: any) => `${x.name}(成熟${x.expected_ready_date},含水${x.moisture_pct}%${x.severe_lodging ? ',严重倒伏需扶禾器' : ''})`).join(';')}${list.length > 12 ? ' …' : ''}`));
    }
    return response(toolCall('query_plots', {
      ...(intent.villageId ? { village_id: intent.villageId } : {}),
      ...(intent.region ? { region: intent.region } : {}),
      ...(intent.plotIds.length ? { plot_ids: intent.plotIds } : {}),
      ...(intent.date ? { ready_on_or_before: intent.date } : {}),
    }));
  }

  /* ---------- 排产意图:状态机 ---------- */
  if (intent.isSchedule) {
    if (!intent.date) {
      return response(text('您想安排在哪天?告诉我日期(比如"明天""6月12号"),我再去查成熟度、天气和机器。'));
    }

    // 任一前置工具失败 -> 立即中止并说明是哪一步
    const abort = abortOnFailedQueries(messages);
    if (abort) return response(text(abort));

    // 阶段 1:依次查地块 -> 天气 -> 机器(每次调用都是标准 tool_call,页面逐步可见)
    if (!hasToolCall(messages, 'query_plots')) {
      return response(planningQueryCalls(intent)[0]);
    }
    if (!hasToolCall(messages, 'query_weather')) {
      return response(toolCall('query_weather', { date: intent.date, ...(intent.villageId ? { village_id: intent.villageId } : {}) }));
    }
    if (!hasToolCall(messages, 'query_machines')) {
      return response(toolCall('query_machines', { date: intent.date, ...(intent.villageId ? { village_id: intent.villageId } : {}) }));
    }

    // 阶段 2:查询齐全后,先查当天现有排班确认无冲突。
    // 服务端 agent 在这一步会用规则引擎生成完整方案并代执行 update_schedule,
    // 对模型而言仍表现为一次普通工具往返(OpenAI 协议不变)。
    if (!hasToolCall(messages, 'query_schedule')) {
      return response(toolCall('query_schedule', { date: intent.date, ...(intent.villageId ? { village_id: intent.villageId } : {}) }));
    }
    if (!hasToolCall(messages, 'update_schedule')) {
      // 正常不会走到这里:agent 已在 query_schedule 后注入计划。
      // 若计划为空,agent 会注入一条提示性 tool 结果,由下面的文本分支解释。
      const hint = lastToolResult(messages, 'query_schedule');
      return response(text(hint?.data?.empty_reason ?? '当前没有可排的地块,换个日期或范围试试。'));
    }

    // 阶段 3:计划已创建,需要通知则通知,否则总结
    const updateResult = lastToolResult(messages, 'update_schedule');
    if (updateResult?.ok) {
      if (intent.isNotify && !hasToolCall(messages, 'notify_operator')) {
        const ids = updateResult.data.assignments.map((a: any) => a.assignment_id);
        return response(toolCall('notify_operator', { assignment_ids: ids }));
      }
      return response(text(summarizePlan(messages, intent)));
    }

    // update_schedule 失败(RULE_VIOLATION / 故障):基于错误给出说明
    if (updateResult && !updateResult.ok) {
      return response(text(explainFailure(messages, intent)));
    }
  }

  return response(text(
    '我是麦收调度助手,可以帮您:① 查地块成熟度、天气、机器机手状态;② 一句话安排某天某片地的收割排班(自动遵守雨天不派、含水率超标后排、倒伏配扶禾器、跨村转场限一次四条规则);③ 记住机手偏好和地主催办;④ 通知机手。您说一句试试,比如"把东头那几块地明天安排上"。',
  ));
}

function summarizePlan(messages: ChatMessage[], intent: ParsedIntent): string {
  const update = lastToolResult(messages, 'update_schedule');
  const notify = lastToolResult(messages, 'notify_operator');
  const created = update?.data?.assignments ?? [];
  const lines = created.map((a: any) =>
    `- ${a.date} ${a.plot_name}:${a.machine_name} / ${a.operator}师傅`,
  );
  let out = `已按${intent.date}的查询结果完成排班,共 ${created.length} 项:\n${lines.join('\n')}`;
  if (notify) {
    const failed = notify.data.results.filter((r: any) => r.status === 'failed');
    out += failed.length
      ? `\n\n通知已发,但 ${failed.map((f: any) => `${f.name}(${f.error})`).join(';')},请人工电话补通知。`
      : `\n\n已通知全部 ${notify.data.sent} 名机手。`;
  }
  out += '\n\n具体每一步查了什么、参数和返回结果,可以在左侧"工具调用"里逐条查看。';
  return out;
}

function explainFailure(messages: ChatMessage[], intent: ParsedIntent): string {
  const update = lastToolResult(messages, 'update_schedule');
  const err = update?.error;
  const violations = update?.data?.violations ?? [];
  let out = `排班在【${err?.step ?? 'update_schedule'}】这一步失败了:${err?.message ?? '未知错误'}`;
  if (violations.length) {
    out += '\n失败明细:';
    for (const v of violations) {
      out += `\n- 地块 ${v.plot_id} 派机器 ${v.machine_id}:${v.reasons.join(';')}`;
    }
  }
  out += `\n\n前面的地块、天气、机器查询都已成功,数据还在。您可以让我换台机器或换个日期再排一次。`;
  return out;
}
