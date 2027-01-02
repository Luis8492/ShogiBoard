// 検討する手の選び方（足切り）と、その中から指す手の決め方。棋力の差は、ほとんどここから出てくる。
//
// 自分の手は、直感（目の行きやすさ）とざっとした読みで足切りし、残った手だけを検討する（shortlist）。
// 検討する手の数は棋力によらず、強い人ほど、読みで足切りできる。
//
// 残った手からは、目につく手ほど、また損の小さい手ほど高い確率で1手を選ぶ（desires）。
// 損をどれだけ避けるかは、棋力と、検討している手のうち悪手がどれだけあるかで変わる。
// 確率は、人が指した手から求めた（scripts/fit-choice.py）。
import { type Board, type M, fromOf, isDrop, isPromotion, toOf } from "./board.ts";

/** 手の選び方の決め手。棋力ごとに変える。 */
export interface Sight {
  /** 自分の手を、何手まで検討するか */
  breadth: number;
  /** 検討する手を選ぶときに、ざっとした読みをどれだけ当てにするか。勝率1の差を、目の行きやすさいくつ分とみなすか */
  judge: number;
  /** 指す手を決めるときに、目の行きやすさをどれだけ重く見るか */
  eye: number;
  /** 損をどれだけ避けるか。大きいほど、最善手に近い手だけを指す */
  care: number;
  /** 検討している手が悪手ばかりのとき、care がどれだけ減るか（全部が悪手なら、この分だけ減る）。良い手が少ない局面ほど、見つけにくい */
  crowd: number;
  /** 損を、評価値の差でも測って避ける強さ。勝率で測った損は、大きな損どうしの違いが小さいので、大きな損をきっぱり避ける分を足す */
  flat: number;
  /** 損のうち、ひと目で分かる駒の損にあたる割合が高い手を、余分に避ける強さ（全部が駒の損として見えるなら、care がこの分だけ増える） */
  plain: number;
  /** 相手の応手の後に駒を損している手を、嫌う度合い。良い手でも悪い手でも、同じだけ嫌う */
  gives: number;
  /** 相手の直前の手で飛車か角に当たりができたとき、それを放置する手を、嫌う度合い */
  hang: number;
  /** 相手の悪手（BLUNDER 以上の損）の直後に、care が減る分。とがめる手は、見つけにくい */
  slack: number;
  /** 相手が間違えやすい手を、選びたくなる度合い（相手の損の見込み100点あたり）。0なら、相手の応手を読まない */
  press: number;
}

/** 損の見え方。検討している手ごとに決まる（docs/other-fields.md） */
export interface Seen {
  /** いちばん良い手との、評価値の差（0以上） */
  drop: number;
  /** 損のうち、ひと目で分かる駒の損にあたる割合（0〜1） */
  plain: number;
  /** 相手の応手の後に、指す前より駒を損しているか */
  gives: boolean;
  /** 相手の直前の手でできた、飛車か角への当たりを、放置する手か */
  hangs?: boolean;
  /** 相手の損の見込み（100点を1とする）に、形勢の重み（pressWeight）を掛けた値。読んでいなければ、なし */
  hope?: number;
}

/**
 * 盤上で今動いたばかりの駒にかかわる手か（棋譜のコメント用）。
 *   - "retakes": 直前に動いた駒を取る手（同歩、打たれた駒を取る手）
 *   - "follows": 自分が直前に動かした駒で、続けて駒を取る手、成る手
 */
export function glanceOf(board: Board, m: M, last: M | null, beforeLast: M | null): "retakes" | "follows" | null {
  if (isDrop(m)) return null;
  const to = toOf(m);
  if (last !== null && to === toOf(last)) return "retakes";
  return beforeLast !== null && fromOf(m) === toOf(beforeLast) && (board.cells[to] !== 0 || isPromotion(m)) ? "follows" : null;
}

/** 詰みの評価値。これから手数を引いた値が返ってくる。 */
export const MATE = 30000;
/** 詰みではない評価値の上限。これを超えていれば詰み */
export const DECIDED = MATE - 1000;

/**
 * 詰みを何手先まで読み切れるか。棋力ごとに、自分の詰み（profile.mate）と相手の詰み（profile.threat）を別に決める。
 * 読み切れる詰みは、足切りにも、手を選ぶ確率にもよらず、必ず指す（相手の詰みなら、必ず避ける）。読み切れない詰みは、初手が見えていても詰みだと分からない。
 * 見つけやすい詰みと見つけにくい詰みの違いは、まだ入れていない。
 */
export interface Reading {
  /** この手数の詰みを、半分の確率で読み切る */
  reach: number;
  /** 読み切れる確率が、手数とともに下がるなだらかさ（手数）。小さいほど急に下がる */
  spread: number;
}

/** n 手の詰みを読み切れる確率 */
export const readsMate = (n: number, { reach, spread }: Reading): number => 1 / (1 + Math.exp((n - reach) / spread));

/**
 * この一手で、何手の詰みまで読み切れるか。luck は 0〜1 の乱数。
 * 一手を考える間は変えないので、7手詰が読める手番では、5手詰も必ず読める。
 */
export function reachOf({ reach, spread }: Reading, luck: number): number {
  const u = Math.min(1 - 1e-9, Math.max(1e-9, luck));
  return reach + spread * Math.log((1 - u) / u);
}

export const winRate = (cp: number): number => 1 / (1 + Math.exp(-cp / 600));

/** 大差がついても残る、評価値の差の感じ方。0なら勝率だけで選ぶ */
export const MARGIN = 0.05;

/**
 * 手の値打ち。勝率だけだと、大差がついた局面ではどの手も同じに見える。
 * 人は勝っていてもより良い手を選ぶので、評価値の差を、離れるほど小さくしながら残す。
 */
export function worthOf(cp: number, margin = MARGIN): number {
  const size = Math.abs(cp);
  const mate = size > DECIDED;
  // 詰みは、どんな大差よりも値打ちがある。早い詰みほど良い
  const extra = mate ? margin * Math.log1p(20) + 0.2 - 0.002 * (MATE - size) : margin * Math.log1p(Math.min(size, 8000) / 600);
  return winRate(cp) + Math.sign(cp) * extra;
}

/**
 * 検討する手の番号。目の行きやすさと、読みの値打ちを足した順に、上から breadth 手。
 * 強い人ほど judge が大きく、見た目に引かれずに、良い手を残せる。
 * @param gaze 目の行きやすさ
 * @param worth 手番側から見た値打ち
 */
export function shortlist(gaze: ArrayLike<number>, worth: ArrayLike<number>, { breadth, judge }: Pick<Sight, "breadth" | "judge">): number[] {
  const appeal = Array.from(gaze, (g, i) => g + judge * worth[i]);
  return [...appeal.keys()].sort((a, b) => appeal[b] - appeal[a]).slice(0, breadth);
}

/** これより大きく損をする手を、悪手と数える（評価値） */
export const BLUNDER = 300;
/** 損の感じ方の目盛り（値打ちの差）。これより小さい差はほとんど同じに見え、大きな差は、広がるほど違いを感じにくくなる */
const LOSS_SCALE = 0.12;

/** 評価値の差で測る損の目盛り。互角の近くで、LOSS_SCALE と同じ大きさの損にあたる */
const FLAT_SCALE = 240;
/** 駒の損とみなす大きさ（board.ts の VALUE の目盛り。桂1枚を取られると 810） */
export const PIECE = 500;

/** 相手の損の見込みを数える上限（評価値） */
const HOPE_CAP = 1000;

/**
 * 相手の損の見込みを、どれだけ当てにするか（0〜1）。優勢なほど当てにし、劣勢では当てにしない。
 * @param best 検討している手の中でいちばん良い手の評価値
 */
export const pressWeight = (best: number): number => 1 / (1 + Math.exp(-best / 300));

/** Seen の hope。slip は相手の損の見込み（slipOf）、best は検討している手の中でいちばん良い手の評価値 */
export const hopeOf = (slip: number, best: number): number => (Math.min(HOPE_CAP, Math.max(0, slip)) / 100) * pressWeight(best);

/**
 * 検討している手それぞれを、どれだけ指したいか。指す確率は、この値の exp に比例する。
 *   目の重み × 目の行きやすさ − （損を避ける強さ − 悪手の割合 × crowd） × log(1 + 損 / LOSS_SCALE)
 * 損の見え方（seen）を渡すと、次の5つを足す。渡さなければ、上の式のまま。
 *   − plain × 駒の損として見える割合 × log(1 + 損 / LOSS_SCALE) − flat × log(1 + 評価値の差 / FLAT_SCALE) − gives（相手の応手の後に駒を損している手）
 *   − hang（飛車か角への当たりを放置する手） + press × 相手の損の見込み（hope）
 * @param gaze 目の行きやすさ
 * @param loss いちばん良い手との、値打ちの差（0以上）
 * @param blunders 検討している手のうち、悪手の割合（0〜1）
 */
export function desires(gaze: number[], loss: number[], blunders: number, sight: Pick<Sight, "eye" | "care" | "crowd"> & Partial<Pick<Sight, "flat" | "plain" | "gives" | "hang" | "press">>, seen?: Seen[]): number[] {
  const { eye, care, crowd, flat = 0, plain = 0, gives = 0, hang = 0, press = 0 } = sight;
  return gaze.map((g, i) => {
    const felt = Math.log1p(Math.max(0, loss[i]) / LOSS_SCALE);
    const more = seen ? plain * seen[i].plain * felt + flat * Math.log1p(Math.max(0, seen[i].drop) / FLAT_SCALE) + (seen[i].gives ? gives : 0) + (seen[i].hangs ? hang : 0) - press * (seen[i].hope ?? 0) : 0;
    return eye * g - (care - crowd * blunders) * felt - more;
  });
}

/** 相手の応手1つの損を数える上限（評価値）。詰みを逃す手の、大きすぎる値を数えないため */
const SLIP_CAP = 3000;

/**
 * 相手の損の見込み（評価値）。相手も同じ棋力の目で、足切りして1手を選ぶとみたときの、応手の損の平均。
 * 正しい応手が目につきにくく、目につく応手の損が大きいほど、大きい。
 * @param gaze 相手の合法手それぞれの、目の行きやすさ
 * @param worth 相手から見た値打ち
 * @param cp 相手から見た評価値
 */
export function slipOf(gaze: number[], worth: number[], cp: number[], sight: Sight): number {
  if (!cp.length) return 0;
  const list = shortlist(gaze, worth, sight);
  const best = Math.max(...cp);
  const [high, peak] = [Math.max(...list.map((j) => worth[j])), Math.max(...list.map((j) => cp[j]))];
  const blunders = list.filter((j) => peak - cp[j] >= BLUNDER).length / list.length;
  const seen = list.map((j) => ({ drop: Math.min(SLIP_CAP, peak - cp[j]), plain: 0, gives: false }));
  const odds = oddsOf(desires(list.map((j) => gaze[j]), list.map((j) => high - worth[j]), blunders, sight, seen));
  return list.reduce((sum, j, a) => sum + odds[a] * Math.min(SLIP_CAP, best - cp[j]), 0);
}

/** exp(値) に比例する確率 */
export function oddsOf(desire: number[]): number[] {
  const top = Math.max(...desire);
  const pull = desire.map((d) => Math.exp(d - top));
  const sum = pull.reduce((a, b) => a + b, 0);
  return pull.map((x) => x / sum);
}
