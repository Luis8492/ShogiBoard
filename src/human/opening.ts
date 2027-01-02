// 「この形なら、人は次に何を指すか」の予想。棋譜から学んだ小さなモデル（opening-model.json）を使う。
// 盤の様子を番号の一覧に直し（sceneOf）、手にも番号を付ける（keyOf）。どちらも手番の側から見た向きにそろえる。

import { type Board, type M, type Side, dropType, fromOf, isDrop, isPromotion, toOf } from "./board.ts";
import model from "./opening-model.json" with { type: "json" };

const HOME = new Int8Array(81);
{
  const back = [2, 3, 4, 7, 8, 7, 4, 3, 2];
  for (let f = 0; f < 9; f++) {
    HOME[f * 9 + 8] = back[f];
    HOME[f * 9 + 6] = 1;
  }
  HOME[1 * 9 + 7] = 6;
  HOME[7 * 9 + 7] = 5;
}
const turn = (sq: number, side: Side): number => (side === 1 ? sq : 80 - sq);

const FOE = 1300;
const HAND = 2600;
const LAST = 2700;
const MINE = 4100;
const COLOR = 5400;
const INTENT = 5410;
/** 盤の様子を表す番号の、上限 */
export const SCENES = 5510;

/** その人のつもり。飛車を振る筋（居飛車なら 0）と、玉を囲うマス（先手から見た番号） */
export interface Intent {
  rook?: number;
  king?: number;
}

/** 盤の様子。初期位置から動いた駒、持ち駒、直前の手、手番、その人のつもりを番号で並べる。 */
export function sceneOf(board: Board, moves: M[], intent: Intent = {}): number[] {
  const side = board.side;
  const out: number[] = [COLOR + (side === 1 ? 0 : 1)];
  if (board.inCheck(side)) out.push(COLOR + 2);
  for (let sq = 0; sq < 81; sq++) {
    const at = turn(sq, side);
    const mine = board.cells[sq] * side;
    if (mine > 0) {
      if (HOME[at] !== mine) out.push(mine * 81 + at);
    } else if (HOME[at]) out.push(at); // 初期位置から消えた自分の駒
    if (mine < 0) {
      if (HOME[80 - at] !== -mine) out.push(FOE - mine * 81 + at);
    } else if (HOME[80 - at]) out.push(FOE + at);
  }
  for (const [n, s] of [side, -side as Side].entries()) {
    const hand = board.hand(s);
    for (let t = 1; t < 8; t++) for (let c = 1; c <= Math.min(2, hand[t]); c++) out.push(HAND + n * 20 + t * 2 + c - 1);
  }
  const last = moves.at(-1);
  if (last !== undefined) out.push(LAST + Math.abs(board.cells[toOf(last)]) * 81 + turn(toOf(last), side));
  const before = moves.at(-2);
  if (before !== undefined) out.push(MINE + Math.abs(board.cells[toOf(before)]) * 81 + turn(toOf(before), side));
  if (intent.rook !== undefined) out.push(INTENT + intent.rook);
  if (intent.king !== undefined) out.push(INTENT + 10 + intent.king);
  return out;
}

/** 手の番号。駒の種類、元の場所、行き先、駒を取るか、成るか */
export function keyOf(board: Board, m: M): number {
  const side = board.side;
  const from = isDrop(m) ? 81 : turn(fromOf(m), side);
  const type = isDrop(m) ? dropType(m) : board.movingType(m);
  return (((type * 82 + from) * 81 + turn(toOf(m), side)) * 2 + +(board.cells[toOf(m)] !== 0)) * 2 + +isPromotion(m);
}

/** 8ビットに丸めた重み。scale を掛けると元に戻る */
export interface Packed {
  scale: number;
  data: string;
}
export const unpack = ({ scale, data }: Packed): Float32Array => Float32Array.from(atob(data), (c) => ((c.charCodeAt(0) << 24) >> 24) * scale);

const H: number = model.hidden;
const SCENE_AT = new Map<number, number>(model.scenes.map((s: number, i: number) => [s, i]));
const KEY_AT = new Map<number, number>(model.keys.map((k: number, i: number) => [k, i]));
const [W, C, E, B] = [model.W, model.c, model.E, model.b].map(unpack);
/** 棋譜にほとんど出てこない手の、指されやすさ */
export const RARE = 1e-4;

/** 人がそれぞれの手を指す割合の予想。moves は初手から今の局面までの手 */
export function habitOf(board: Board, moves: M[], legal: M[], intent: Intent = {}): Float64Array {
  const h = Float64Array.from(C);
  for (const s of sceneOf(board, moves, intent)) {
    const at = SCENE_AT.get(s);
    if (at !== undefined) for (let i = 0; i < H; i++) h[i] += W[at * H + i];
  }
  for (let i = 0; i < H; i++) if (h[i] < 0) h[i] = 0;
  const z = Float64Array.from(legal, (m) => {
    const k = KEY_AT.get(keyOf(board, m));
    if (k === undefined) return -Infinity;
    let sum = B[k];
    for (let i = 0; i < H; i++) sum += E[k * H + i] * h[i];
    return sum;
  });
  const top = Math.max(...z);
  if (top === -Infinity) return z.fill(RARE);
  let total = 0;
  for (let i = 0; i < z.length; i++) total += z[i] = Math.exp(z[i] - top);
  for (let i = 0; i < z.length; i++) z[i] = Math.max(RARE, z[i] / total);
  return z;
}
