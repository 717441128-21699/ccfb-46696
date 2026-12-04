/** 状态存储:首次启动生成模拟数据,之后读写 data/state.json 持久化 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from '../config.js';
import type { SimState } from '../types.js';
import { generateState } from './generator.js';

let state: SimState | null = null;

export function getState(): SimState {
  if (state) return state;
  if (existsSync(config.dataFile)) {
    state = JSON.parse(readFileSync(config.dataFile, 'utf-8')) as SimState;
  } else {
    state = generateState(config.simDate, config.seasonStart, config.seasonEnd);
    persist();
  }
  return state!;
}

export function persist(): void {
  if (!state) return;
  mkdirSync(dirname(config.dataFile), { recursive: true });
  writeFileSync(config.dataFile, JSON.stringify(state, null, 2), 'utf-8');
}

export function resetState(): SimState {
  state = generateState(config.simDate, config.seasonStart, config.seasonEnd);
  persist();
  return state;
}

let counter = 1000;
/** 生成带前缀的递增 id */
export function nextId(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}
