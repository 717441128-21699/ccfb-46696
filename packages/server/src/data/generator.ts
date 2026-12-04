/**
 * 本地模拟数据生成器(固定随机种子,可复现)。
 * 34 台收割机 / 34 名机手 / 5 个村 / 60 块麦收地块 / 11 天逐村天气。
 */
import type {
  Machine, Memory, Operator, Plot, SimState, Village, WeatherDay, Assignment,
} from '../types.js';
import { addDays, toISODate } from '../util/date.js';

/** mulberry32 确定性随机数 */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = rng(20260610);
const pick = <T,>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
const round1 = (n: number) => Math.round(n * 10) / 10;

const VILLAGE_SEED: Array<[string, string, number, number]> = [
  ['v-dong', '东进村', 12, 6],
  ['v-xi', '西洼村', 2, 5],
  ['v-nan', '南坡村', 7, 1],
  ['v-bei', '北岗村', 8, 13],
  ['v-he', '河畔村', 14, 11],
];

const REGIONS = ['东头', '西坡', '南洼', '北岗', '河畔'];
const SURNAMES = ['王', '李', '张', '刘', '陈', '杨', '赵', '黄', '周', '吴', '徐', '孙', '马', '朱', '胡', '郭', '何', '高', '林', '罗'];
const GIVEN = ['建国', '建军', '德海', '铁柱', '满仓', '守义', '春来', '广发', '志远', '安民', '学文', '宝山', '长河', '立新', '永强', '德福', '成林', '兆丰', '怀山', '庆余'];
const MACHINE_MODELS = ['雷沃谷神GE80', '中联重科TB90', '沃得皓龙4LZ-8', '约翰迪尔W80', '久保田EX108'];

export function generateState(simDate: string, seasonStart: string, seasonEnd: string): SimState {
  const villages: Village[] = VILLAGE_SEED.map(([id, name, x, y]) => ({ id, name, x, y }));

  /* ---------- 地块:60 块 ---------- */
  const plots: Plot[] = [];
  for (let i = 1; i <= 60; i++) {
    const village = villages[(i - 1) % villages.length];
    const id = `p-${String(i).padStart(3, '0')}`;
    const region = REGIONS[(i - 1) % REGIONS.length];
    // 成熟期在 6/08 ~ 6/16 之间铺开
    const readyOffset = int(0, 8);
    const moisture = round1(16 + rand() * 9); // 16.0% ~ 25.0%
    // 约 15% 的地块严重倒伏
    const lodgingRoll = rand();
    const lodgingLevel = lodgingRoll < 0.15 ? int(4, 5) : lodgingRoll < 0.4 ? int(2, 3) : int(0, 1);
    const urgencyRoll = rand();
    const urgency: Plot['urgency'] = urgencyRoll < 0.12 ? 'pressing' : urgencyRoll < 0.3 ? 'eager' : 'normal';
    plots.push({
      id,
      name: `${village.name}${region}${i}号地`,
      villageId: village.id,
      region,
      areaMu: int(40, 220),
      moisturePct: moisture,
      lodgingLevel,
      expectedReadyDate: addDays(seasonStart, readyOffset),
      ownerName: pick(SURNAMES) + pick(GIVEN),
      urgency,
    });
  }

  /* ---------- 机器与机手:各 34 ---------- */
  const machines: Machine[] = [];
  const operators: Operator[] = [];
  const usedNames = new Set<string>();
  for (let i = 1; i <= 34; i++) {
    const mid = `m-${String(i).padStart(2, '0')}`;
    const oid = `op-${String(i).padStart(2, '0')}`;
    const home = villages[i % villages.length].id;
    // 约三分之一带扶禾器
    const hasReel = i % 3 === 0 || i === 7 || i === 19;
    let status: Machine['status'] = 'idle';
    if (i === 11) status = 'maintenance';
    else if (i % 9 === 0) status = 'working';
    // 部分机器已转场到外村
    const currentVillageId = i % 6 === 0 ? villages[(i + 2) % villages.length].id : home;
    machines.push({
      id: mid,
      name: `${i}号收割机`,
      model: MACHINE_MODELS[i % MACHINE_MODELS.length],
      hasReel,
      homeVillageId: home,
      currentVillageId,
      status,
      operatorId: oid,
    });

    let name = pick(SURNAMES) + pick(GIVEN);
    while (usedNames.has(name)) name = pick(SURNAMES) + pick(GIVEN);
    usedNames.add(name);
    operators.push({
      id: oid,
      name,
      phone: `138${String(10000000 + i * 13791).slice(0, 8)}`,
      machineId: mid,
      homeVillageId: home,
    });
  }

  /* ---------- 天气:季前 1 天到季后 2 天,逐村 ---------- */
  const weather: WeatherDay[] = [];
  const totalDays = (() => {
    const [y1, m1, d1] = seasonStart.split('-').map(Number);
    const [y2, m2, d2] = seasonEnd.split('-').map(Number);
    return Math.round((new Date(y2, m2 - 1, d2).getTime() - new Date(y1, m1 - 1, d1).getTime()) / 86400000) + 4;
  })();
  // 固定安排两个雨日:季中第 5 天中雨、第 8 天局部雷阵雨
  for (let off = -1; off < totalDays - 1; off++) {
    const date = addDays(seasonStart, off);
    weather.push({
      date,
      villages: villages.map((v) => {
        let condition = pick(['晴', '晴', '多云', '多云', '阴']);
        let precipMm = 0;
        if (off === 5) {
          condition = '中雨';
          precipMm = int(8, 16);
        } else if (off === 8) {
          // 局部雷阵雨:东进、河畔下雨,其余村阴天
          if (v.id === 'v-dong' || v.id === 'v-he') {
            condition = '雷阵雨';
            precipMm = int(3, 9);
          } else {
            condition = '阴';
            precipMm = 0;
          }
        } else if (rand() < 0.08) {
          condition = '小雨';
          precipMm = round1(0.5 + rand() * 1.5);
        }
        return {
          villageId: v.id,
          condition,
          precipMm: round1(precipMm),
          tempHigh: int(28, 36),
          tempLow: int(19, 24),
          windLevel: int(1, 4),
        };
      }),
    });
  }

  /* ---------- 初始排班:前两天各排几块,让总览页有数据 ---------- */
  const assignments: Assignment[] = [];
  let seq = 1;
  const mkAssignment = (plotIdx: number, machineIdx: number, date: string, status: Assignment['status']) => {
    const plot = plots[plotIdx];
    const machine = machines[machineIdx];
    const op = operators.find((o) => o.id === machine.operatorId)!;
    assignments.push({
      id: `a-${String(seq++).padStart(4, '0')}`,
      plotId: plot.id,
      machineId: machine.id,
      operatorId: op.id,
      villageId: plot.villageId,
      date,
      status,
      source: 'manual',
      createdAt: new Date().toISOString(),
    });
  };
  mkAssignment(0, 0, addDays(seasonStart, 0), 'done');
  mkAssignment(5, 1, addDays(seasonStart, 0), 'done');
  mkAssignment(10, 2, addDays(seasonStart, 1), 'done');
  mkAssignment(15, 3, addDays(seasonStart, 2), 'planned');
  mkAssignment(20, 4, addDays(seasonStart, 2), 'planned');

  /* ---------- 助手初始记忆 ---------- */
  const now = new Date().toISOString();
  const memories: Memory[] = [
    {
      id: 'mem-seed-001',
      kind: 'preference',
      subjectType: 'operator',
      subjectId: 'op-04',
      content: '机手马德福不愿意去 10 公里以外的远地,排班时优先安排本村及邻村地块。',
      source: '调度员口述(2026-06-08)',
      createdAt: now,
      active: true,
    },
    {
      id: 'mem-seed-002',
      kind: 'preference',
      subjectType: 'operator',
      subjectId: 'op-12',
      content: '机手林长河家里晚上要照顾病人,只能上白班,不安排跨村转场太晚回来的活。',
      source: '调度员口述(2026-06-09)',
      createdAt: now,
      active: true,
    },
    {
      id: 'mem-seed-003',
      kind: 'urgent',
      subjectType: 'plot',
      subjectId: 'p-018',
      content: 'p-018 地块地主催得急,麦子已经开始掉粒,成熟后要优先安排收割。',
      source: '地主来电(2026-06-09)',
      createdAt: now,
      active: true,
    },
  ];

  return {
    meta: { simDate, seasonStart, seasonEnd },
    villages,
    plots,
    machines,
    operators,
    weather,
    assignments,
    memories,
    notifications: [],
  };
}

export function todayStamp(): string {
  return toISODate(new Date());
}
