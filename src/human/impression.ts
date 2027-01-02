// 第一感。ある手が「ぱっと浮かぶ」度合いを、見れば分かる特徴の足し算で表す。
//
// 読みは入れない。特徴ごとの重みは人の棋譜から求める（scripts/impression-features.ts）。
import {
  BISHOP,
  type Board,
  GOLD,
  KING,
  type M,
  PAWN,
  PROMOTED,
  ROOK,
  SILVER,
  type Side,
  VALUE,
  distance,
  fromOf,
  isDrop,
  isPromotion,
  rankOf,
  toOf,
} from "./board.ts";

/** 特徴ごとの重み。大きいほど真っ先に浮かび、負なら浮かびにくい。 */
export interface Impression {
  /** 得な駒取り */
  winsPiece: number;
  /** 取って得する量（900点あたり。飛車1枚でおよそ1） */
  gain: number;
  /** 得にならない駒取り */
  evenCapture: number;
  /** 取り返し */
  recapture: number;
  /** ただで取られる場所へ動く（損の250点あたり、4まで） */
  hangs: number;
  /** 成る */
  promotes: number;
  /** 歩・角・飛で、成れるのに成らない */
  declinesBig: number;
  /** ほかの駒で、成れるのに成らない */
  declinesSmall: number;
  /** 取られそうな駒を逃げる（駒の価値に応じて 0.5〜2.5） */
  escapes: number;
  /** 直前の手の近く（隣で0.6、離れるほど0へ） */
  nearLast: number;
  /** 前に動かした駒を元の場所へ戻す */
  undoes: number;
  /** 取りも当たりも王手もないのに、最近いた場所へ戻る（1手損） */
  wanders: number;
  /** 前に動かした駒を続けて動かす */
  continues: number;
  /** 王手 */
  checks: number;
  /** 当たりをつけた駒の数（2まで） */
  threatens: number;
  /** 指した後、いちばん損な取られ方をしたときの損（900点あたり、1.5まで） */
  leaves: number;
  /** 指した後、次にいちばん得な取り方ができたときの得（900点あたり、1.5まで） */
  aims: number;
  /** 持ち駒の歩を打つ */
  dropsPawn: number;
  /** 歩以外の持ち駒を打つ */
  drops: number;
  /** 駒を引く */
  retreats: number;
  /** 玉を動かす */
  movesKing: number;
  /** 歩を動かす */
  movesPawn: number;
  /** 銀・金を動かす */
  movesGeneral: number;
  /** 飛・角を動かす */
  movesMajor: number;
  /** 3マスを超えて滑る距離 */
  slides: number;
  /** 相手の玉の近く（隣で0.6） */
  nearEnemyKing: number;
  /** 自分の玉の近く（隣で0.6） */
  nearOwnKing: number;
}

export type Feature = keyof Impression;
/** 形の悪さは局面の評価がいるので、呼び出す側で足す */
export type Features = Record<Feature, number>;

/** 自分の駒が今いるマス → その駒が最近いたマス */
export type Trail = Map<number, number[]>;
/** 自分の手で数えて、これだけ前までを「最近」とする */
const RECENT_MOVES = 8;

/** side の駒が最近どこから来たか。駒を取ったら、そこまでの足取りは忘れる（取って戻るのは手損ではない）。 */
export function trailOf(start: Board, moves: M[], side: Side): Trail {
  const board = start.clone();
  const paths = new Map<number, { sq: number; at: number }[]>();
  moves.forEach((m, at) => {
    if (board.side === side) {
      const path = isDrop(m) ? [] : (paths.get(fromOf(m)) ?? []);
      if (!isDrop(m)) paths.delete(fromOf(m));
      paths.set(toOf(m), board.cells[toOf(m)] || isDrop(m) ? [] : [...path, { sq: fromOf(m), at }]);
    } else {
      paths.delete(toOf(m));
    }
    board.do(m);
  });
  const recent = moves.length - RECENT_MOVES * 2;
  return new Map([...paths].map(([sq, path]) => [sq, path.filter((p) => p.at >= recent).map((p) => p.sq)]));
}

export function featuresOf(board: Board, m: M, last: M | null, beforeLast: M | null, trail?: Trail): Features {
  const side = board.side;
  const enemy = -side as Side;
  const to = toOf(m);
  const target = Math.abs(board.cells[to]);
  const type = board.movingType(m);
  const plain = type > PROMOTED ? type - PROMOTED : type;
  const gain = board.exchange(m);
  const drop = isDrop(m);
  const declines = !isPromotion(m) && canPromote(board, m);
  const big = type === PAWN || type === BISHOP || type === ROOK;
  const danger = drop ? 0 : board.bestCapture(fromOf(m), enemy);
  const again = beforeLast !== null && !drop && fromOf(m) === toOf(beforeLast);
  const undoes = again && !isDrop(beforeLast) && to === fromOf(beforeLast);
  const wanders = !drop && !target && danger <= 0 && !!trail?.get(fromOf(m))?.includes(to) && !board.inCheck(side);
  const near = (sq: number) => Math.exp(-distance(to, sq) / 2);

  const captured = board.do(m);
  const checks = board.inCheck(enemy);
  let threats = 0;
  let loss = 0;
  let aim = 0;
  for (let sq = 0; sq < 81; sq++) {
    const piece = board.cells[sq] * enemy;
    if (piece < 0 && piece !== -KING) loss = Math.max(loss, board.bestCapture(sq, enemy));
    if (piece > 0 && piece !== KING) aim = Math.max(aim, board.bestCapture(sq, side));
    if (piece > PAWN && piece !== KING && piece !== PROMOTED && board.attacks(to, sq)) {
      if (VALUE[piece] > VALUE[Math.abs(board.cells[to])] || !board.isAttacked(sq, enemy)) threats++;
    }
  }
  board.undo(m, captured);

  return {
    winsPiece: +(target > 0 && gain > 0),
    gain: target && gain > 0 ? gain / 900 : 0,
    evenCapture: +(target > 0 && gain <= 0),
    recapture: +(last !== null && to === toOf(last) && target > 0),
    hangs: gain < 0 ? Math.min(4, -gain / 250) : 0,
    promotes: +isPromotion(m),
    declinesBig: +(declines && big),
    declinesSmall: +(declines && !big),
    escapes: danger > 0 ? Math.min(2.5, 0.5 + danger / 600) : 0,
    nearLast: last === null ? 0 : near(toOf(last)),
    undoes: +undoes,
    wanders: +wanders,
    continues: +(again && !undoes && type !== KING),
    checks: +checks,
    threatens: Math.min(2, threats),
    leaves: Math.min(1.5, loss / 900),
    aims: Math.min(1.5, aim / 900),
    dropsPawn: +(drop && type === PAWN),
    drops: +(drop && type !== PAWN),
    retreats: +(!drop && type !== KING && (rankOf(to) - rankOf(fromOf(m))) * side > 0),
    movesKing: +(type === KING),
    movesPawn: +(!drop && type === PAWN),
    movesGeneral: +(!drop && (type === SILVER || type === GOLD)),
    movesMajor: +(!drop && (plain === BISHOP || plain === ROOK)),
    slides: drop ? 0 : Math.max(0, distance(fromOf(m), to) - 3),
    nearEnemyKing: near(board.cells.indexOf(enemy * KING)),
    nearOwnKing: type === KING ? 0 : near(board.cells.indexOf(side * KING)),
  };
}

export function appealOf(features: Features, weights: Impression): number {
  let score = 0;
  for (const key in features) score += features[key as Feature] * weights[key as Feature];
  return score;
}

/** 成れるのに成らない手か */
function canPromote(board: Board, m: M): boolean {
  if (isDrop(m)) return false;
  const type = board.movingType(m);
  const depth = (sq: number) => (board.side === 1 ? rankOf(sq) : 8 - rankOf(sq));
  return type < GOLD && (depth(toOf(m)) <= 2 || depth(fromOf(m)) <= 2);
}
