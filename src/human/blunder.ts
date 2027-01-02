// 悪手が、人の悪手らしいか、評価値だけで手を選ぶAIの悪手らしいか。
//
// 人の対局の悪手と、評価値だけでくじを引くAIの悪手を見分ける式（blunder.json。scripts/blunder-fit.py export）で、
// AIらしさ（0〜1）を出す。AIらしい悪手は、何もしていない手（駒を取らない、当てない、当たりに応じない）が多い。
// 特徴は、盤面・直前の手・最善手・評価値だけで決まり、指した後の読みは要らない。
// 特徴の定義は scripts/blunder-look.py（Case.features）と同じで、同じ値になることを scripts/blunder-features.ts で確かめている。
import { BISHOP, type Board, GOLD, KING, KNIGHT, LANCE, type M, PAWN, PROMOTED, ROOK, SILVER, type Side } from "./board.ts";
import { distance, dropType, encode, fileOf, fromOf, isDrop, isPromotion, rankOf, toOf } from "./board.ts";
import { BLUNDER } from "./sight.ts";
import model from "./blunder.json" with { type: "json" };

/** これより AI らしい悪手は、検討しない */
export const MACHINE_LIKE = 0.8;
/** 何手目から外すか。式は41手目からの悪手で作った。序盤の悪手は、まだ調べていない */
export const MACHINE_LIKE_FROM = 41;

/** 駒の値打ち（飛車を10とする）。添字は駒の種類 */
const WORTH = [0, 1, 3, 4, 5, 8, 10, 6, 100, 6, 6, 6, 6, 10, 12];
/** 成る前の駒の種類 */
const plain = (type: number): number => (type > PROMOTED ? type - PROMOTED : type);
/** 取られたときに相手に渡る値打ち */
const handed = (piece: number): number => WORTH[plain(Math.abs(piece))];
/** 動きで分けた駒の種類。と金や成銀は金、馬は角、龍は飛車 */
const KINDS = ["歩", "香", "桂", "銀", "金", "角", "飛", "玉"] as const;
const KIND_OF: string[] = [];
for (const [type, kind] of [[PAWN, "歩"], [LANCE, "香"], [KNIGHT, "桂"], [SILVER, "銀"], [GOLD, "金"], [BISHOP, "角"], [ROOK, "飛"], [KING, "玉"]] as const) KIND_OF[type] = kind;
for (const type of [PAWN, LANCE, KNIGHT, SILVER]) KIND_OF[type + PROMOTED] = "金";
KIND_OF[BISHOP + PROMOTED] = "角";
KIND_OF[ROOK + PROMOTED] = "飛";
const kindOf = (type: number): string => KIND_OF[type];
/** 同じ値打ちの駒が2つ取れるときに、どちらで取るかを決める順（blunder-look.py と同じ順にするための番号） */
const order = (sq: number): number => rankOf(sq) * 9 + 8 - fileOf(sq);
const clamp = (x: number, low: number, high: number): number => Math.max(low, Math.min(high, x));
const top = (values: Iterable<number>): number => Math.max(0, ...values);
/** 数の並びを、前から順に比べて、a のほうが小さいか */
const comesFirst = (a: number[], b: number[]): boolean => {
  const i = a.findIndex((v, k) => v !== b[k]);
  return i >= 0 && a[i] < b[i];
};

/** side から見た段。0〜2 が相手の陣、6〜8 が自陣 */
const depthOf = (sq: number, side: Side): number => (side === 1 ? rankOf(sq) : 8 - rankOf(sq));

/** from の駒で to の駒を取る手。成れるなら成る */
function capture(board: Board, from: number, to: number): M {
  const type = Math.abs(board.cells[from]);
  return encode(from, to, canPromote(board, from, to, type));
}

const canPromote = (board: Board, from: number, to: number, type: number): boolean =>
  type < GOLD && (depthOf(from, board.side) <= 2 || depthOf(to, board.side) <= 2);

/**
 * 手番の側が sq の駒を取り合いで取ったときの得（取らないほうがよければ 0）。
 * 自玉を取られる手は使わない。取り返されたときに相手に渡る駒が安いものから使い、取った駒は、成っていても元の駒として数える。
 */
function gainAt(board: Board, sq: number): number {
  const side = board.side;
  const target = board.cells[sq];
  if (target * side >= 0) return 0;
  let chosen = -1;
  let best: number[] = [];
  for (const from of board.attackers(sq, side)) {
    const type = Math.abs(board.cells[from]);
    const key = [WORTH[plain(type)], WORTH[type], canPromote(board, from, sq, type) ? 0 : 1, order(from)];
    if (chosen >= 0 && !comesFirst(key, best)) continue;
    const m = capture(board, from, sq);
    const captured = board.do(m);
    const legal = !board.inCheck(side);
    board.undo(m, captured);
    if (legal) [chosen, best] = [from, key];
  }
  if (chosen < 0) return 0;
  const m = capture(board, chosen, sq);
  const captured = board.do(m);
  const back = gainAt(board, sq);
  board.undo(m, captured);
  return Math.max(0, handed(target) - back);
}

/** side の駒のうち、浮いている駒（取り合いで損をする駒）と、その損。board は相手の番であること */
function hanging(board: Board, side: Side): Map<number, number> {
  const out = new Map<number, number>();
  for (let sq = 0; sq < 81; sq++) {
    const piece = board.cells[sq];
    if (piece * side <= 0 || Math.abs(piece) === KING) continue;
    const loss = gainAt(board, sq);
    if (loss > 0) out.set(sq, loss);
  }
  return out;
}

/** 手番だけを入れ替えた盤 */
function flipped(board: Board): Board {
  const out = board.clone();
  out.side = -out.side as Side;
  return out;
}

/** sq の駒が利きを付けている、相手の駒のマス */
function reach(board: Board, sq: number): Set<number> {
  const side = Math.sign(board.cells[sq]);
  const out = new Set<number>();
  for (let s = 0; s < 81; s++) if (board.cells[s] * side < 0 && board.attacks(sq, s)) out.add(s);
  return out;
}

/** side の玉のまわり8マスのうち、by の利きがあるマスの数 */
function around(board: Board, side: Side, by: Side): number {
  const king = board.king(side);
  let n = 0;
  for (let s = 0; s < 81; s++) if (distance(s, king) === 1 && board.isAttacked(s, by)) n++;
  return n;
}

/** マスごとの、side の利きの数と、相手の利きの数 */
function pressure(board: Board, side: Side): { ours: Uint8Array; theirs: Uint8Array } {
  const [ours, theirs] = [new Uint8Array(81), new Uint8Array(81)];
  for (let s = 0; s < 81; s++) {
    if (!board.cells[s]) continue;
    ours[s] = board.attackers(s, side).length;
    theirs[s] = board.attackers(s, -side as Side).length;
  }
  return { ours, theirs };
}

/** 指す前の局面で、手によらず決まること */
export interface Scene {
  board: Board;
  me: Side;
  last: M;
  /** 直前の手が、駒を取る手だったか */
  lastTook: boolean;
  /** 浮いている自分の駒と、その損（王手されていれば空） */
  mine: Map<number, number>;
  /** そのうち、直前の手で浮いた（損が増えた）駒 */
  fresh: Map<number, number>;
  /** 取れる相手の駒と、その得 */
  takable: Map<number, number>;
  before: { ours: Uint8Array; theirs: Uint8Array };
}

/**
 * @param prior 直前の手が指される前の盤
 * @param last 直前の手
 */
export function sceneOf(prior: Board, last: M): Scene | null {
  const me = -prior.side as Side;
  if (prior.king(1) < 0 || prior.king(-1) < 0) return null;
  const earlier = prior.inCheck(prior.side) ? new Map<number, number>() : hanging(prior, me);
  const lastTook = prior.cells[toOf(last)] !== 0;
  const board = prior.clone();
  board.do(last);
  const mine = board.inCheck(me) ? new Map<number, number>() : hanging(flipped(board), me);
  const fresh = new Map([...mine].filter(([s, v]) => (earlier.get(s) ?? 0) < v));
  const takable = new Map<number, number>();
  for (let s = 0; s < 81; s++) {
    const piece = board.cells[s];
    if (piece * me >= 0 || Math.abs(piece) === KING) continue;
    const gain = gainAt(board, s);
    if (gain > 0) takable.set(s, gain);
  }
  return { board, me, last, lastTook, mine, fresh, takable, before: pressure(board, me) };
}

/** 盤上の駒どうしの関係を、何も変えない手か */
function isQuiet({ board, me, before }: Scene, m: M, then: Board): boolean {
  const [from, to, drop] = [fromOf(m), toOf(m), isDrop(m)];
  if (board.cells[to] || isPromotion(m) || board.inCheck(me) || then.inCheck(-me as Side)) return false;
  if (!drop && before.theirs[from]) return false;
  const after = pressure(then, me);
  // 相手の駒への利きが増えるか、指した駒が、相手の駒に新しく利きを付ける
  for (let s = 0; s < 81; s++) if (board.cells[s] * me < 0 && after.ours[s] > before.ours[s]) return false;
  const old = drop ? new Set<number>() : reach(board, from);
  for (const s of reach(then, to)) if (!old.has(s)) return false;
  // 自分の駒にかかる相手の利きが減るか、利かされている駒の紐が増える
  for (let s = 0; s < 81; s++) {
    if (board.cells[s] * me <= 0 || s === from) continue;
    const n = before.theirs[s];
    if (after.theirs[s] < n || (n && after.ours[s] > before.ours[s])) return false;
  }
  return true;
}

/**
 * 見分けるための特徴。真偽は 0/1、駒の値打ちは飛車を 1、距離は盤の端から端を 1 とする。
 * @param best エンジンの最善手
 * @param loss 最善手との評価値の差（BLUNDER 以上）
 * @param cp 指す前の形勢（手番側から見た評価値）
 * @param played それまでに指された手数
 */
export function featuresOfBlunder(scene: Scene, m: M, best: M, loss: number, cp: number, played: number): Record<string, number> {
  const { board, me, last, lastTook, mine, fresh, takable } = scene;
  const you = -me as Side;
  const [from, to, drop] = [fromOf(m), toOf(m), isDrop(m)];
  const [bestFrom, bestTo] = [fromOf(best), toOf(best)];
  const typeOf = (move: M) => (isDrop(move) ? dropType(move) : Math.abs(board.cells[fromOf(move)]));
  const then = board.clone();
  then.do(m);
  const better = board.clone();
  better.do(best);
  const checks = then.inCheck(you);
  const after = hanging(then, me);
  // 式は 41〜110手目、形勢 ±1500 以内の悪手から作ったので、その外へは伸ばさない
  const shape = clamp(cp, -1500, 1500) / 1000;
  const x: Record<string, number> = {
    損: Math.log(Math.max(loss, BLUNDER) / BLUNDER),
    形勢: shape,
    形勢の大きさ: Math.abs(shape),
    手数: clamp((played - 40) / 70, 0, 1),
  };

  // 手の種類
  x["打つ"] = +drop;
  x["取る"] = +(board.cells[to] !== 0);
  x["取った駒"] = (board.cells[to] ? handed(board.cells[to]) : 0) / 10;
  x["成る"] = +isPromotion(m);
  x["王手"] = +checks;
  x["王手を受ける"] = +board.inCheck(me);
  for (const kind of KINDS) x[`駒:${kind}`] = +(kindOf(typeOf(m)) === kind);
  x["下がる"] = +(!drop && depthOf(to, me) > depthOf(from, me));
  x["動いた距離"] = drop ? 0 : distance(from, to) / 8;
  x["自陣へ"] = +(depthOf(to, me) >= 6);
  x["敵陣へ"] = +(depthOf(to, me) <= 2);
  x["自玉との距離"] = distance(to, then.king(me)) / 8;
  x["相手玉との距離"] = distance(to, then.king(you)) / 8;

  // 狙い
  let hit = 0;
  if (!checks) {
    const again = flipped(then);
    for (let s = 0; s < 81; s++) {
      const piece = again.cells[s];
      if (piece * me < 0 && Math.abs(piece) !== KING) hit = Math.max(hit, gainAt(again, s) - (takable.get(s) ?? 0));
    }
  }
  const old = drop ? new Set<number>() : reach(board, from);
  const touched = [...reach(then, to)].filter((s) => !old.has(s));
  const eased = top([...mine].filter(([s]) => s !== from).map(([s, v]) => v - (after.get(s) ?? 0)));
  const quiet = isQuiet(scene, m, then);
  const aimless =
    !board.cells[to] && !isPromotion(m) && !board.inCheck(me) && !checks && !mine.has(from) &&
    !(mine.size && top(mine.values()) > top([...after].filter(([s]) => mine.has(s)).map(([, v]) => v))) && hit <= 0;
  x["当てる"] = clamp(hit, 0, 10) / 10;
  x["利きを付けた駒"] = top(touched.filter((s) => Math.abs(then.cells[s]) !== KING).map((s) => handed(then.cells[s]))) / 10;
  x["利きを付けた数"] = Math.min(touched.length, 3) / 3;
  x["当たりの駒を動かす"] = (mine.get(from) ?? 0) / 10;
  x["当たりを受ける"] = eased / 10;
  x["静かな手"] = +quiet;
  x["狙いなし"] = +aimless;
  x["相手玉に迫る"] = clamp(around(then, you, me) - around(board, you, me), -2, 2) / 2;
  x["自玉が安全になる"] = clamp(around(board, me, you) - around(then, me, you), -2, 2) / 2;

  // 駒の浮き
  const left = top([...after].filter(([s]) => mine.has(s) && s !== to).map(([, v]) => v));
  x["浮いている駒"] = top(mine.values()) / 10;
  x["浮いている駒の数"] = Math.min(mine.size, 3) / 3;
  x["直前の手でできた当たり"] = top(fresh.values()) / 10;
  x["残った当たり"] = left / 10;
  x["大駒の当たりが残る"] = +(left >= 8);
  x["新しく浮いた駒"] = top([...after].filter(([s]) => !mine.has(s) && s !== to).map(([, v]) => v)) / 10;
  x["指した駒が浮く"] = (after.get(to) ?? 0) / 10;
  x["取れた駒"] = top(takable.values()) / 10;
  x["取れた駒を取らない"] = Math.max(0, top(takable.values()) - (takable.get(to) ?? 0)) / 10;

  // 直前の手との関係
  const lastTo = toOf(last);
  const answered = fresh.size > 0 && (fresh.has(from) || to === lastTo || [...fresh].some(([s, v]) => (after.get(s) ?? 0) < v));
  x["直前の手との距離"] = distance(to, lastTo) / 8;
  x["動いた駒を取る"] = +(to === lastTo);
  x["直前の手が取る手"] = +lastTook;
  x["直前の手が打つ手"] = +isDrop(last);
  x["取り返す"] = +(lastTook && to === lastTo);
  x["取り返せるのに取り返さない"] = +(lastTook && to !== lastTo && (takable.get(lastTo) ?? 0) > 0);
  x["できた当たりに応じる"] = +answered;
  x["できた当たりに応じない"] = +(fresh.size > 0 && !answered);

  // 最善手との近さ
  const aimed = reach(better, bestTo);
  x["最善と同じ駒"] = +(drop ? isDrop(best) && dropType(m) === dropType(best) : from === bestFrom);
  x["最善と同じマス"] = +(to === bestTo);
  x["最善手との距離"] = distance(to, bestTo) / 8;
  x["最善と同じ種類の駒"] = +(kindOf(typeOf(m)) === kindOf(typeOf(best)));
  x["最善と同じ駒を狙う"] = +[...reach(then, to)].some((s) => aimed.has(s));
  x["最善が取る手"] = (board.cells[bestTo] ? handed(board.cells[bestTo]) : 0) / 10;
  x["最善が打つ手"] = +isDrop(best);
  x["最善が王手"] = +better.inCheck(you);
  x["最善が当たりの駒を動かす"] = +mine.has(bestFrom);
  x["最善が静かな手"] = +isQuiet(scene, best, better);
  return x;
}

const WEIGHTS: { names: string[]; mean: number[]; scale: number[]; coef: number[]; intercept: number } = model;

/** AI らしさ（0〜1）。0.5 で、人の悪手と AI の悪手が同じだけありそう */
export function machineLikeness(features: Record<string, number>): number {
  const { names, mean, scale, coef, intercept } = WEIGHTS;
  const z = names.reduce((sum, name, i) => sum + (coef[i] * (features[name] - mean[i])) / scale[i], intercept);
  return 1 / (1 + Math.exp(-z));
}
