/** 日期工具,全部按 YYYY-MM-DD 字符串处理,避免时区问题 */

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseISODate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(date: string, delta: number): string {
  const d = parseISODate(date);
  d.setDate(d.getDate() + delta);
  return toISODate(d);
}

export function diffDays(from: string, to: string): number {
  const ms = parseISODate(to).getTime() - parseISODate(from).getTime();
  return Math.round(ms / 86400000);
}

export function today(): string {
  return (globalThis as Record<string, unknown>).__SIM_TODAY__ as string | undefined
    ?? new Date().toISOString().slice(0, 10);
}

/** "今天/明天/后天/6月12日/06-12" -> 具体日期 */
export function resolveDateText(text: string, base: string): string | null {
  if (/今天|今儿|今日/.test(text)) return base;
  if (/后天/.test(text)) return addDays(base, 2);
  if (/明天|明儿|明日/.test(text)) return addDays(base, 1);
  const cn: Record<string, number> = {
    一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  };
  const rel = text.match(/(\d+|[一二两三四五六七八九十])\s*天[以后]/);
  if (rel) {
    const n = /^\d+$/.test(rel[1]) ? Number(rel[1]) : cn[rel[1]];
    return addDays(base, n);
  }
  const m1 = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[号日]/);
  if (m1) {
    const year = parseISODate(base).getFullYear();
    return `${year}-${String(Number(m1[1])).padStart(2, '0')}-${String(Number(m1[2])).padStart(2, '0')}`;
  }
  const m2 = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m2) return `${m2[1]}-${String(Number(m2[2])).padStart(2, '0')}-${String(Number(m2[3])).padStart(2, '0')}`;
  return null;
}
