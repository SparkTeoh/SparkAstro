import { LANGS, type Lang, type Part, type Question } from "./data";

/** 每题的作答：0 = 选了 A，1 = 选了 B，null = 还没答 */
export type Answer = 0 | 1 | null;
export type Scores = Record<Lang, number>;

const zero = (): Scores => ({ W: 0, T: 0, G: 0, S: 0, P: 0 });

/** 统计每种语言被选中的次数；parts 用来只算某几个部分。 */
export function tally(questions: Question[], answers: Answer[], parts?: Part[]): { scores: Scores; total: number } {
  const scores = zero();
  let total = 0;
  questions.forEach((item, i) => {
    if (parts && !parts.includes(item.part)) return;
    const ans = answers[i];
    if (ans === null || ans === undefined) return;
    scores[ans === 0 ? item.a : item.b] += 1;
    total += 1;
  });
  return { scores, total };
}

/** x 和 y 正面对决时，x 赢的次数减去 y 赢的次数。 */
function headToHead(questions: Question[], answers: Answer[], parts: Part[] | undefined, x: Lang, y: Lang): number {
  let diff = 0;
  questions.forEach((item, i) => {
    if (parts && !parts.includes(item.part)) return;
    const ans = answers[i];
    if (ans === null || ans === undefined) return;
    const pair = [item.a, item.b];
    if (!pair.includes(x) || !pair.includes(y)) return;
    diff += (ans === 0 ? item.a : item.b) === x ? 1 : -1;
  });
  return diff;
}

/** 由高到低排序。同分时看两者正面对决谁赢得多，再不行才按固定顺序。 */
export function rank(questions: Question[], answers: Answer[], parts?: Part[]): Lang[] {
  const { scores } = tally(questions, answers, parts);
  return [...LANGS].sort((x, y) => {
    if (scores[y] !== scores[x]) return scores[y] - scores[x];
    const h2h = headToHead(questions, answers, parts, x, y);
    if (h2h !== 0) return -h2h;
    return LANGS.indexOf(x) - LANGS.indexOf(y);
  });
}

/** 换算成百分比，用最大余数法保证五项加起来刚好 100。 */
export function toPercent(scores: Scores, total: number): Scores {
  const out = zero();
  if (total <= 0) return out;
  const raw = LANGS.map((k) => ({ k, exact: (scores[k] / total) * 100 }));
  let used = 0;
  raw.forEach(({ k, exact }) => {
    out[k] = Math.floor(exact);
    used += out[k];
  });
  raw
    .sort((x, y) => (y.exact % 1) - (x.exact % 1) || scores[y.k] - scores[x.k])
    .slice(0, 100 - used)
    .forEach(({ k }) => {
      out[k] += 1;
    });
  return out;
}

export interface Profile {
  scores: Scores;
  total: number;
  percent: Scores;
  order: Lang[];
}

export function profile(questions: Question[], answers: Answer[], parts?: Part[]): Profile {
  const { scores, total } = tally(questions, answers, parts);
  return { scores, total, percent: toPercent(scores, total), order: rank(questions, answers, parts) };
}

export type Shape = "clear" | "dual" | "balanced";

/** 轮廓类型：主语言明确 / 前两种并重 / 比较平均。 */
export function shapeOf(p: Profile): Shape {
  const [first, second, third] = p.order.map((k) => p.percent[k]);
  if (first - second >= 10) return "clear";
  if (second - third >= 7) return "dual";
  return "balanced";
}
