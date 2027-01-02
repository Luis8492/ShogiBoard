// 目の行きやすさ。見れば分かる特徴に、知っている格言・手筋を足し合わせる。
//
// 重み（weights.json）は、人が実際に選んだ手から求めた値で、手では直さない（scripts/fit-gaze.py）。
// 大きいほど目が行き、負なら目が行きにくい。1増えると、およそ2.7倍目立つ。
// 格言の重みは、見れば分かる特徴だけで説明できる分を引いてある。
// 見れば分かる特徴の重みは、棋力によって少し違う（lean）。弱い人ほど駒取りや王手に、強い人ほど玉の周りに目が行く。
import type { Board, M } from "./board.ts";
import { IDEAS, Scene, ideasFor } from "./ideas.ts";
import { type Feature, type Impression, type Trail, appealOf, featuresOf } from "./impression.ts";
import weights from "./weights.json" with { type: "json" };

/** lean は、レートが750点上がるごとに重みに足す分 */
export const WEIGHTS: { impression: Impression; ideas: Record<string, number>; lean?: { impression: Impression } } = weights;
const PULLS = IDEAS.map((idea) => WEIGHTS.ideas[idea.name] ?? 0);

/** lishogi.org のレートを、重みの傾きに掛ける数に直す。1650 を 0、750 点を 1 とし、棋譜のある範囲（900〜2400）の外には伸ばさない */
export const leanOf = (rating: number): number => Math.max(-1, Math.min(1, (rating - 1650) / 750));

const leaned = new Map<number, Impression>();
/** その棋力での、見れば分かる特徴の重み */
function impressionAt(lean: number): Impression {
  if (!lean || !WEIGHTS.lean) return WEIGHTS.impression;
  if (!leaned.has(lean)) {
    const at = { ...WEIGHTS.impression };
    for (const key in at) at[key as Feature] += lean * WEIGHTS.lean.impression[key as Feature];
    leaned.set(lean, at);
  }
  return leaned.get(lean)!;
}

export interface Gaze {
  score: number;
  /** 当てはまる格言・手筋（IDEAS の添字） */
  ideas: number[];
}

export interface Flow {
  ply: number;
  /** 直前とその前の手 */
  last: M | null;
  beforeLast: M | null;
  /** 自分の駒の足取り。手損の見分けに使う。 */
  trail?: Trail;
  /** 見ている人の棋力（leanOf）。省くと、真ん中の棋力 */
  lean?: number;
}

/** それぞれの手の、目の行きやすさ */
export function gazeAt(board: Board, moves: M[], { ply, last, beforeLast, trail, lean = 0 }: Flow): Gaze[] {
  const scene = new Scene(board, ply, last);
  const impression = impressionAt(lean);
  return moves.map((m) => {
    const ideas = ideasFor(scene, m);
    const features = featuresOf(board, m, last, beforeLast, trail);
    let score = appealOf(features, impression);
    for (const i of ideas) score += PULLS[i];
    return { score, ideas };
  });
}
