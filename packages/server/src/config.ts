/** 全局配置与排产规则常量 */

import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/** 服务端包根目录(packages/server);config.ts 位于 src/ 下,退一级即可 */
const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const dataFile = resolve(serverRoot, 'data/state.json');

export const config = {
  port: Number(process.env.PORT ?? 8787),
  /** mock = 本地模拟应答程序;openai = 真实 OpenAI 兼容函数调用接口 */
  llmMode: (process.env.LLM_MODE ?? 'mock') as 'mock' | 'openai',
  llmBaseUrl: process.env.LLM_BASE_URL ?? 'https://api.openai.com/v1',
  llmModel: process.env.LLM_MODEL ?? 'gpt-4o-mini',
  llmApiKey: process.env.LLM_API_KEY ?? '',
  /** 模拟世界的"今天",麦收季日期都相对它计算 */
  simDate: process.env.SIM_DATE ?? '2026-06-10',
  seasonStart: process.env.SEASON_START ?? '2026-06-08',
  seasonEnd: process.env.SEASON_END ?? '2026-06-16',
  dataFile,
};

/** 四条硬性排产规则 + 排班约束的阈值 */
export const RULES = {
  /** 规则1:日降水量 >= 该值(毫米)的地块不派机器 */
  RAIN_MM: 1.0,
  /** 规则2:麦子含水率(%)高于该值的地块往后排 */
  MOISTURE_MAX: 20.0,
  /** 规则3:倒伏等级(0-5)>= 该值视为严重倒伏,只派带扶禾器的收割机 */
  LODGING_SEVERE: 4,
  /** 规则4:同一台收割机一天之内跨村转场上限(次) */
  MAX_CROSS_VILLAGE_MOVES: 1,
  /** 机手连续作业天数上限,达到后必须歇一天 */
  MAX_CONSECUTIVE_DAYS: 6,
  /** 里程 >= 该值(公里)视为远地 */
  FAR_KM: 10,
} as const;
