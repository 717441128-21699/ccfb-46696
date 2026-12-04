/** 7 个工具的 OpenAI 兼容 function-calling 描述 */
import type { FunctionDefinition } from '../llm/types.js';

export const TOOL_DEFINITIONS: FunctionDefinition[] = [
  {
    name: 'query_plots',
    description:
      '查询地块信息与成熟度。可按村、片名(东头/西坡/南洼/北岗/河畔)、地块 id、成熟日期筛选;返回含水率、倒伏等级、成熟日期、地主催办等级等排产所需信息。',
    parameters: {
      type: 'object',
      properties: {
        village_id: { type: 'string', description: '村 id,如 v-dong;不传则查全部村' },
        region: { type: 'string', description: '片名,如 东头、西坡、南洼、北岗、河畔' },
        plot_ids: { type: 'array', items: { type: 'string' }, description: '指定地块 id 列表' },
        ready_on_or_before: { type: 'string', description: '只返回该日期(含)之前成熟的地块,YYYY-MM-DD' },
        only_unscheduled: { type: 'boolean', description: '为 true 时只返回该日期尚无排班的地块,需配合 date' },
        date: { type: 'string', description: '配合 only_unscheduled 使用,YYYY-MM-DD' },
      },
    },
  },
  {
    name: 'query_weather',
    description: '查询某村(或全部村)某天的天气,返回天气状况、降水量、气温和风力。降水量>=1mm 当天下雨,不能派机器下地。',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: '查询日期 YYYY-MM-DD' },
        village_id: { type: 'string', description: '村 id;不传返回全部村' },
      },
      required: ['date'],
    },
  },
  {
    name: 'query_machines',
    description:
      '查询收割机与机手的实时状态:机器位置(所在村)、是否带扶禾器、维修/空闲/作业状态、机手姓名电话、截至指定日期的连续作业天数与当天排班。',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: '用于判断当天排班与连续作业天数,YYYY-MM-DD' },
        village_id: { type: 'string', description: '只看当前在某村的机器' },
        machine_ids: { type: 'array', items: { type: 'string' }, description: '指定机器 id' },
        needs_reel: { type: 'boolean', description: '为 true 时只返回带扶禾器的收割机' },
      },
      required: ['date'],
    },
  },
  {
    name: 'query_schedule',
    description: '查询排班:可按日期、村、机器、机手、地块查询已有安排(含 planned/done/cancelled)。',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: '排班日期 YYYY-MM-DD' },
        village_id: { type: 'string' },
        machine_id: { type: 'string' },
        operator_id: { type: 'string' },
        plot_id: { type: 'string' },
      },
    },
  },
  {
    name: 'update_schedule',
    description:
      '修改排班。action=create 按给定地块/机器/日期新建排班(传入 plan 可批量创建,引擎已校验四条硬规则与机手偏好);action=cancel 取消排班;action=reassign 把已有排班改派给另一台机器。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'cancel', 'reassign'] },
        plan: {
          type: 'array',
          description: 'action=create 时的批量排班项',
          items: {
            type: 'object',
            properties: {
              plot_id: { type: 'string' },
              machine_id: { type: 'string' },
              date: { type: 'string', description: 'YYYY-MM-DD' },
            },
            required: ['plot_id', 'machine_id', 'date'],
          },
        },
        assignment_id: { type: 'string', description: 'cancel/reassign 时的排班 id' },
        machine_id: { type: 'string', description: 'reassign 的目标机器 id' },
        reason: { type: 'string', description: '修改原因,会记录在结果里' },
      },
      required: ['action'],
    },
  },
  {
    name: 'notify_operator',
    description:
      '给机手发送排班通知(短信/语音模拟通道)。可以按 operator_id 单发,也可以按 assignment_ids 批量通知相关机手。返回每个机手的发送结果,失败时给出原因。',
    parameters: {
      type: 'object',
      properties: {
        operator_ids: { type: 'array', items: { type: 'string' } },
        assignment_ids: { type: 'array', items: { type: 'string' } },
        message: { type: 'string', description: '通知内容,不传则根据排班自动生成' },
      },
    },
  },
  {
    name: 'write_memory',
    description:
      '写入或停用助手记忆。机手偏好(不愿去远地等)、地主催办、跨季注意事项都存在这里,后续排班自动使用。action=deactivate 按 memory_id 停用一条记忆。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'deactivate'] },
        kind: { type: 'string', enum: ['preference', 'urgent', 'note'], description: 'preference=机手偏好,urgent=催办/紧急,note=其他备注' },
        subject_type: { type: 'string', enum: ['operator', 'plot', 'village', 'other'] },
        subject_id: { type: ['string', 'null'], description: '机手/地块/村 id;other 时传 null' },
        content: { type: 'string', description: '记忆内容' },
        source: { type: 'string', description: '来源,如 调度员口述、地主来电' },
        memory_id: { type: 'string', description: 'action=deactivate 时必填' },
      },
      required: ['action'],
    },
  },
];

export const TOOL_NAMES = TOOL_DEFINITIONS.map((t) => t.name);
