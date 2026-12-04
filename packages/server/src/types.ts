/** 合作社麦收调度领域模型 */

export type MachineStatus = 'idle' | 'working' | 'maintenance';
export type AssignmentStatus = 'planned' | 'done' | 'cancelled';
export type MemoryKind = 'preference' | 'urgent' | 'note';
export type SubjectType = 'operator' | 'plot' | 'village' | 'other';
export type NotifyStatus = 'sent' | 'failed';

export interface Village {
  id: string;
  name: string;
  /** 公里网格坐标,用于算村与村之间的距离 */
  x: number;
  y: number;
}

export interface Plot {
  id: string;
  name: string;
  villageId: string;
  /** 片名:东头/西坡/南洼/北岗/河畔 */
  region: string;
  /** 面积(亩) */
  areaMu: number;
  /** 麦子含水率 % */
  moisturePct: number;
  /** 倒伏等级 0(无)-5(严重) */
  lodgingLevel: number;
  /** 预计成熟可收日期 YYYY-MM-DD */
  expectedReadyDate: string;
  ownerName: string;
  /** normal 一般 / eager 催得急 / pressing 天天催 */
  urgency: 'normal' | 'eager' | 'pressing';
}

export interface Machine {
  id: string;
  name: string;
  model: string;
  /** 是否带扶禾器 */
  hasReel: boolean;
  homeVillageId: string;
  /** 当前所在村 */
  currentVillageId: string;
  status: MachineStatus;
  operatorId: string;
}

export interface Operator {
  id: string;
  name: string;
  phone: string;
  machineId: string;
  homeVillageId: string;
}

export interface VillageWeather {
  villageId: string;
  /** 晴/多云/阴/小雨/中雨/雷阵雨... */
  condition: string;
  /** 日降水量毫米 */
  precipMm: number;
  tempHigh: number;
  tempLow: number;
  windLevel: number;
}

export interface WeatherDay {
  date: string;
  villages: VillageWeather[];
}

export interface Assignment {
  id: string;
  plotId: string;
  machineId: string;
  operatorId: string;
  villageId: string;
  date: string;
  status: AssignmentStatus;
  /** agent 自动生成 / 人工 */
  source: 'agent' | 'manual';
  createdAt: string;
}

export interface Memory {
  id: string;
  kind: MemoryKind;
  subjectType: SubjectType;
  /** 机手/地块/村的 id,other 时为空 */
  subjectId: string | null;
  content: string;
  source: string;
  createdAt: string;
  active: boolean;
}

export interface Notification {
  id: string;
  operatorId: string;
  assignmentIds: string[];
  content: string;
  status: NotifyStatus;
  error: string | null;
  createdAt: string;
}

export interface SimMeta {
  simDate: string;
  seasonStart: string;
  seasonEnd: string;
}

export interface SimState {
  meta: SimMeta;
  villages: Village[];
  plots: Plot[];
  machines: Machine[];
  operators: Operator[];
  weather: WeatherDay[];
  assignments: Assignment[];
  memories: Memory[];
  notifications: Notification[];
}

/** 工具统一返回格式 */
export interface ToolResult {
  ok: boolean;
  data?: unknown;
  error?: {
    code: string;
    message: string;
    /** 失败的是哪一步(工具名) */
    step: string;
  };
}

/** 一次工具调用的可视化追踪记录 */
export interface TraceEntry {
  iteration: number;
  tool: string;
  args: unknown;
  ok: boolean;
  result: unknown;
  error: string | null;
  startedAt: string;
  elapsedMs: number;
}
