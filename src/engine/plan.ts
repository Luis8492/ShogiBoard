import type { PvLine, SearchResult } from "./usi";

/**
 * エンジンに読ませて1手を選ぶときの、読ませ方と選び方。
 *
 * multipv で候補手を並べさせ、「最善との差」が大きい手ほど選ばれにくくなる確率（温度付きsoftmax）で1手を選ぶ。
 */
export interface Plan {
  /** go コマンドの引数 */
  go: string;
  multipv: number;
  /** softmaxの温度（センチポーン）。0なら常に最善手。 */
  temperature: number;
}

/** いつも最善手を指す相手が、毎回同じ進行にならないよう、最初の数手は上位の候補から選ぶ */
export const OPENING_PLIES = 12;
export const OPENING: Plan = { go: "nodes 60000", multipv: 5, temperature: 25 };

export function searchPlan(plan: Plan, ply: number): Plan {
  return plan.temperature === 0 && ply < OPENING_PLIES ? OPENING : plan;
}

/** 候補手から1手選ぶ。@param sideSign 手番側が先手なら 1、後手なら -1 */
export function pickMove(
  result: SearchResult,
  temperature: number,
  sideSign: 1 | -1,
  random: () => number = Math.random,
): string {
  const candidates = result.lines.filter((l) => l.pv.length > 0);
  if (temperature <= 0 || candidates.length <= 1 || !/^[1-9PLNSGBR]/.test(result.bestmove)) {
    return result.bestmove;
  }
  const score = (l: PvLine) => l.cp * sideSign;
  const best = Math.max(...candidates.map(score));
  const weights = candidates.map((l) => Math.exp((score(l) - best) / temperature));
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i];
    if (r < 0) return candidates[i].pv[0];
  }
  return candidates[0].pv[0];
}
