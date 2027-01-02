// 学んだ序盤（think.ts の opening: "learned"）で使う、2つのモデル。どちらも、プロとアマの棋譜から学んだ（docs/opening-likeness.md）。
//   - 手の予想（habit-model.json）: 棋力と玉の行き先を入力に、人がそれぞれの手を指す割合を出す
//   - 行き先の予想（aim-model.json）: 今の盤と棋力から、50手目に玉がいるマスの割合を出す
// 2つで1.7MBほどある。画面が出るのを遅らせないように、アプリの本体とは分けて読む（store.ts が、エンジンの用意ができた後に読んでおく）。
import { type Board, type M, toOf } from "./board.ts";
import { type Intent, type Packed, RARE, SCENES, keyOf, sceneOf, unpack } from "./opening.ts";

/** 帯の下端（lishogi のレート）と幅。scripts/lishogi.ts の BANDS と同じ6つの帯にする */
const [LOWEST, WIDTH, BANDS] = [750, 300, 6];
/** 棋力の帯（0〜5）。範囲の外は、端の帯とみなす */
export const bandOf = (rating: number): number => Math.min(BANDS - 1, Math.max(0, Math.floor((rating - LOWEST) / WIDTH)));

/** 飛車の筋のつもり。0 は振らない人、ほかは振る筋 */
export const ROOKS = [0, 5, 6, 7, 8, 9];
/** 帯ごとの、ROOKS の順の人の割合（scripts/likeness-rooks.ts で数えた） */
const ROOK_SHARES = [
  [0.542, 0.142, 0.153, 0.102, 0.055, 0.006],
  [0.574, 0.121, 0.154, 0.081, 0.061, 0.008],
  [0.583, 0.128, 0.127, 0.097, 0.061, 0.005],
  [0.609, 0.096, 0.103, 0.095, 0.093, 0.004],
  [0.626, 0.09, 0.092, 0.095, 0.093, 0.004],
  [0.589, 0.11, 0.09, 0.096, 0.113, 0.003],
];

/** その対局で、飛車をどうするつもりか。taste は対局ごとに決めた 0〜1 の数で、帯の人の割合のとおりに分かれる */
export function rookOf(band: number, taste: number): number {
  let left = taste;
  return ROOKS.find((_, i) => (left -= ROOK_SHARES[band][i]) < 0) ?? 0;
}

/** 飛車の筋のつもり。初めに決めた後、盤を見て見直すときに持ち越す */
export interface RookPlan {
  /** ROOKS のどれか */
  file: number;
  /** 前の手番の、ROOKS の順の割合 */
  odds: number[];
}

/** つもりの行き先。手番の側から見たマスで書く */
export interface Aim {
  king: number;
  /** 引いたときか、持ち続けると決めたときの、マスごとの割合。次の手番の割合と比べる */
  odds: number[];
}

export interface Habits {
  /** 人がそれぞれの手を指す割合。intent は、玉の行き先（手番の側から見たマス）と、分かっていれば飛車の筋 */
  moves(board: Board, moves: M[], legal: M[], band: number, intent: Intent): Float64Array;
  /** 50手目に玉がいるマスの割合。飛車の筋を決めている人なら、その筋の人の割合 */
  kings(board: Board, moves: M[], band: number, rook?: number): Float64Array;
  /** 飛車を振らない割合と、振る筋ごとの割合。ROOKS の順 */
  rooks(board: Board, moves: M[], band: number): Float64Array;
  /** 手 m を指すと、盤が、飛車を rook の筋にする人の盤に、どれだけ近づくか。その筋の人の割合（対数）の増え方 */
  toward(board: Board, moves: M[], m: M, band: number, rook: number): number;
}

interface Layer {
  hidden: number;
  scenes: number[];
  W: Packed;
  c: Packed;
}
const indexOf = (list: number[]): Map<number, number> => new Map(list.map((v, i) => [v, i]));

/** 盤の様子の番号の並びから、中間の値を出す関数を作る */
function layerOf(json: Layer): (scenes: number[]) => Float64Array {
  const [W, c, at, H] = [unpack(json.W), unpack(json.c), indexOf(json.scenes), json.hidden];
  return (scenes) => {
    const h = Float64Array.from(c);
    for (const s of scenes) {
      const n = at.get(s);
      if (n !== undefined) for (let i = 0; i < H; i++) h[i] += W[n * H + i];
    }
    return h.map((v) => Math.max(0, v));
  };
}

/** 出口の n 番目の点数 */
function scoreOf(E: Float32Array, b: Float32Array, n: number, h: Float64Array): number {
  let sum = b[n];
  for (let i = 0; i < h.length; i++) sum += E[n * h.length + i] * h[i];
  return sum;
}

/** exp(点数) に比例する割合。どれも -Infinity なら、同じ割合 */
function sharesOf(z: Float64Array): Float64Array {
  const top = Math.max(...z);
  const pull = z.map((v) => (top === -Infinity ? 1 : Math.exp(v - top)));
  const total = pull.reduce((a, b) => a + b, 0);
  return pull.map((v) => v / total);
}

async function read(): Promise<Habits> {
  const { hand, aim } = await import("./habit-models.ts");
  const [seeHand, seeAim, keys] = [layerOf(hand), layerOf(aim), indexOf(hand.keys)];
  const [E, b, K, k, R, r] = [hand.E, hand.b, aim.K, aim.k, aim.R, aim.r].map(unpack);
  const rooks = (board: Board, moves: M[], band: number): Float64Array => {
    const h = seeAim([...sceneOf(board, moves), SCENES + band]);
    return sharesOf(Float64Array.from(r, (_, n) => scoreOf(R, r, n, h)));
  };
  return {
    moves(board, moves, legal, band, intent) {
      const h = seeHand([...sceneOf(board, moves, intent), SCENES + band]);
      const z = Float64Array.from(legal, (m) => {
        const n = keys.get(keyOf(board, m));
        return n === undefined ? -Infinity : scoreOf(E, b, n, h);
      });
      return sharesOf(z).map((v) => Math.max(RARE, v));
    },
    kings(board, moves, band, rook) {
      const h = seeAim([...sceneOf(board, moves, { rook }), SCENES + band]);
      return sharesOf(Float64Array.from(k, (_, n) => scoreOf(K, k, n, h)));
    },
    rooks,
    toward(board, moves, m, band, rook) {
      const at = ROOKS.indexOf(rook);
      const after = board.clone();
      after.do(m);
      // モデルは、自分の手番の盤しか知らない。指した後も自分の手番だとみなし、直前の2手は、今の手と、その前の相手の手の順に見せる
      after.side = board.side;
      const last = moves.at(-1);
      const recent = last !== undefined && toOf(last) !== toOf(m) ? [m, last] : [];
      const share = (p: Float64Array) => Math.log(Math.max(RARE, p[at]));
      return share(rooks(after, recent, band)) - share(rooks(board, moves, band));
    },
  };
}

let reading: Promise<Habits> | undefined;
/** 2つのモデルを読み込む。2回目からは、読んだものを返す。失敗したら、次に呼ばれたときに読み直す */
export const readHabits = (): Promise<Habits> =>
  (reading ??= read().catch((e) => {
    reading = undefined;
    throw e;
  }));

/** 割合に従って、マスを1つ引く。luck は 0〜1 の乱数 */
function draw(weights: ArrayLike<number>, luck: number): number {
  let left = luck * Array.from(weights).reduce((a, b) => a + b, 0);
  let last = 0;
  for (let i = 0; i < weights.length; i++) {
    if (weights[i] <= 0) continue;
    last = i;
    if ((left -= weights[i]) < 0) break;
  }
  return last;
}

/**
 * 持っているつもり at を、今の手番の割合 now で見直す。割合が下がっていなければ持ち続ける。
 * 下がっていれば、下がった分の確率で手放し、割合が増えたものから引き直す。
 * どの手番でもつもりの割合は now のとおりになり、変える回数はいちばん少ない。
 */
function renew(at: number, before: number[], now: number[], random: () => number): number {
  if (random() < now[at] / before[at]) return at;
  return draw(now.map((p, i) => Math.max(0, p - before[i])), random());
}

/** 今の手番の、玉の行き先。初めてなら引き、前の手番のものがあれば見直す */
export function nextAim(held: Aim | undefined, odds: ArrayLike<number>, random: () => number): Aim {
  const now = Array.from(odds);
  return { king: held ? renew(held.king, held.odds, now, random) : draw(now, random()), odds: now };
}

/** 今の手番の、飛車の筋のつもり。盤を見て、その筋に振る人（か、振らない人）が減る局面になっていれば、減った分だけあきらめる */
export function nextRook(held: RookPlan, odds: ArrayLike<number>, random: () => number): RookPlan {
  const now = Array.from(odds);
  return { file: ROOKS[renew(ROOKS.indexOf(held.file), held.odds, now, random)], odds: now };
}
