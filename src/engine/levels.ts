import type { PvLine, SearchResult } from "./usi";

/**
 * 対局相手の強さ。
 *
 * 探索量だけ絞っても評価関数が強いので初級者には歯が立たない。そこで全候補手を浅く評価し、
 * 「最善との差」が大きい手ほど選ばれにくくなる確率（温度付きsoftmax）で指し手を選ぶ。
 */
export interface Level {
  id: number;
  /** go コマンドの引数 */
  go: string;
  multipv: number;
  /** softmaxの温度（センチポーン）。0なら常に最善手。 */
  temperature: number;
}

const ALL_MOVES = 600;

export const LEVELS: Level[] = [
  { id: 1, go: "depth 1", multipv: ALL_MOVES, temperature: 450 },
  { id: 2, go: "depth 1", multipv: ALL_MOVES, temperature: 220 },
  { id: 3, go: "depth 2", multipv: ALL_MOVES, temperature: 140 },
  { id: 4, go: "depth 3", multipv: ALL_MOVES, temperature: 90 },
  { id: 5, go: "depth 4", multipv: 40, temperature: 60 },
  { id: 6, go: "depth 6", multipv: 12, temperature: 40 },
  { id: 7, go: "depth 8", multipv: 6, temperature: 25 },
  { id: 8, go: "nodes 60000", multipv: 1, temperature: 0 },
  { id: 9, go: "nodes 400000", multipv: 1, temperature: 0 },
  { id: 10, go: "nodes 2500000", multipv: 1, temperature: 0 },
];

export const getLevel = (id: number): Level => LEVELS.find((l) => l.id === id) ?? LEVELS[4];

/** 序盤が毎回同じ進行にならないよう、最初の数手は上位の候補から選ぶ */
export const OPENING_PLIES = 12;
const OPENING: Omit<Level, "id"> = { go: "nodes 60000", multipv: 5, temperature: 25 };

export function searchPlan(level: Level, ply: number): Omit<Level, "id"> {
  return level.temperature === 0 && ply < OPENING_PLIES ? OPENING : level;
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
