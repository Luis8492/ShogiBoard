// 知っている格言と手筋。手を選ぶのではなく、当てはまる手に目を行きやすくする。
//
// 当てはまるかどうかは形だけで決め、成立しているかは問わない。
// 「格言どおりだが成立しない手」に引っ張られ、そのせいでほかの手が見えなくなるのも、ここから起きる。
import {
  BISHOP,
  type Board,
  GOLD,
  KING,
  KNIGHT,
  LANCE,
  type M,
  PAWN,
  PROMOTED,
  ROOK,
  SILVER,
  type Side,
  VALUE,
  distance,
  fileOf,
  fromOf,
  isDrop,
  rankOf,
  toOf,
} from "./board.ts";

const DRAGON = ROOK + PROMOTED;
const HORSE = BISHOP + PROMOTED;
const TOKIN = PAWN + PROMOTED;

/** 手番側から見た局面。段は自分から見て数え、0が相手の一番奥、8が自分の一番手前。 */
export class Scene {
  readonly board: Board;
  readonly ply: number;
  readonly side: Side;
  readonly enemy: Side;
  readonly myKing: number;
  readonly theirKing: number;
  readonly inCheck: boolean;
  /** 取られると損をする自分の駒 */
  readonly hanging: number[] = [];
  /** 自玉の周りに届いている相手の利きの数 */
  readonly danger: number;
  readonly handSize: number;
  readonly last: number;

  constructor(board: Board, ply: number, last: M | null) {
    this.board = board;
    this.ply = ply;
    this.side = board.side;
    this.enemy = -board.side as Side;
    this.myKing = board.king(this.side);
    this.theirKing = board.king(this.enemy);
    this.inCheck = board.inCheck(this.side);
    this.last = last === null ? -1 : toOf(last);
    for (let sq = 0; sq < 81; sq++) {
      const p = this.at(sq);
      if (p > PAWN && p !== KING && board.bestCapture(sq, this.enemy) > 0) this.hanging.push(sq);
    }
    this.danger = around(this.myKing).filter((sq) => board.isAttacked(sq, this.enemy)).length;
    this.handSize = board.hand(this.side).reduce((a, b) => a + b, 0);
  }

  /** そのマスの駒。自分の駒は正、相手の駒は負、なければ0。 */
  at(sq: number): number {
    return sq < 0 ? 0 : this.board.cells[sq] * this.side;
  }

  /** 自分から見た段 */
  rank(sq: number): number {
    return this.side === 1 ? rankOf(sq) : 8 - rankOf(sq);
  }

  /** 自分から見て左右に df、前に ahead 進んだマス。盤の外なら -1 */
  from(sq: number, df: number, ahead: number): number {
    const f = fileOf(sq) + df;
    const r = rankOf(sq) - ahead * this.side;
    return f < 0 || f > 8 || r < 0 || r > 8 ? -1 : f * 9 + r;
  }

  /** 相手が飛車を振っているか（自分から見て右側にいれば振り飛車） */
  get facingRanging(): boolean {
    const rook = this.board.cells.indexOf(this.enemy * ROOK);
    return rook >= 0 && (this.side === 1 ? fileOf(rook) < 5 : fileOf(rook) > 3);
  }
}

/** 1つの手。盤面は指した後のもの。 */
export class Shot {
  readonly s: Scene;
  readonly m: M;
  readonly to: number;
  readonly from: number;
  readonly drop: boolean;
  /** 動かす前の駒の種類と、動かした後の種類 */
  readonly was: number;
  readonly now: number;
  /** 取った駒の種類 */
  readonly took: number;
  readonly checks: boolean;
  /** 動いた先に、自分の利き・相手の利きがあるか */
  readonly backed: boolean;
  readonly exposed: boolean;
  /** 動いた駒が当たりにしている、歩より高い相手の駒（玉を除く） */
  readonly hits: number[] = [];

  constructor(s: Scene, m: M, was: number, took: number) {
    const { board, side, enemy } = s;
    this.s = s;
    this.m = m;
    this.to = toOf(m);
    this.drop = isDrop(m);
    this.from = this.drop ? -1 : fromOf(m);
    this.was = was;
    this.now = Math.abs(board.cells[this.to]);
    this.took = took;
    this.checks = board.inCheck(enemy);
    this.backed = board.isAttacked(this.to, side);
    this.exposed = board.isAttacked(this.to, enemy);
    for (let sq = 0; sq < 81; sq++) {
      const p = -s.at(sq);
      if (p > PAWN && p !== KING && p !== TOKIN && board.attacks(this.to, sq)) this.hits.push(sq);
    }
  }

  /** 動いた先から見た、相手の駒の種類（自分の駒や空きは0以下） */
  foe(df: number, ahead: number): number {
    return -this.s.at(this.s.from(this.to, df, ahead));
  }
  ally(df: number, ahead: number): number {
    return this.s.at(this.s.from(this.to, df, ahead));
  }
  get rank(): number {
    return this.s.rank(this.to);
  }
  get pushes(): boolean {
    return this.was === PAWN && !this.drop && !this.took;
  }
  get dropsPawn(): boolean {
    return this.drop && this.was === PAWN;
  }
  /** 当たりにしている駒のうち、銀より高いか、守られていないもの */
  get prizes(): number {
    const { board, enemy } = this.s;
    return this.hits.filter((sq) => VALUE[Math.abs(board.cells[sq])] > VALUE[this.now] || !board.isAttacked(sq, enemy)).length;
  }
}

function around(king: number): number[] {
  if (king < 0) return [];
  const out: number[] = [];
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      const [f, r] = [fileOf(king) + df, rankOf(king) + dr];
      if ((df || dr) && f >= 0 && f <= 8 && r >= 0 && r <= 8) out.push(f * 9 + r);
    }
  }
  return out;
}

/** 相手玉の逃げ道のうち、動いた駒が新しくふさいだマスの数 */
function seals(x: Shot): number {
  const { s } = x;
  return around(s.theirKing).filter((sq) => s.at(sq) >= 0 && x.s.board.attacks(x.to, sq)).length;
}

const between = (r: number, low: number, high: number): boolean => r >= low && r <= high;
const isGold = (p: number): boolean => p === GOLD || (p > PROMOTED && p <= PROMOTED + SILVER);
const closer = (x: Shot, to: number): boolean => !x.drop && to >= 0 && distance(x.to, to) < distance(x.from, to);

export interface Idea {
  name: string;
  kind: "手筋" | "格言";
  test: (x: Shot) => boolean;
}

const tactic = (name: string, test: Idea["test"]): Idea => ({ name, kind: "手筋", test });
const proverb = (name: string, test: Idea["test"]): Idea => ({ name, kind: "格言", test });

export const IDEAS: Idea[] = [
  // ---- 歩の手筋 ----
  tactic("叩きの歩", (x) => x.dropsPawn && x.foe(0, 1) > PAWN && x.foe(0, 1) !== TOKIN),
  tactic("垂れ歩", (x) => x.dropsPawn && between(x.rank, 1, 3) && x.foe(0, 1) <= 0 && !x.checks),
  tactic("継ぎ歩・合わせの歩", (x) => x.dropsPawn && x.foe(0, 1) === PAWN),
  tactic("歩を突っかける", (x) => x.pushes && x.foe(0, 1) === PAWN && x.backed),
  tactic("成り捨て", (x) => x.now === TOKIN && x.was === PAWN && x.exposed && !x.backed),
  tactic("と金を作る", (x) => x.now === TOKIN && x.was === PAWN && !(x.exposed && !x.backed)),
  tactic("飛車先の歩を伸ばす", (x) => x.pushes && !x.exposed && behind(x) === ROOK),
  tactic("端を攻める", (x) => x.was === PAWN && edge(x.to) && between(x.rank, 2, 4) && x.foe(0, 1) > 0),
  // ---- 両取りなど ----
  tactic("ふんどしの桂", (x) => x.now === KNIGHT && x.hits.length + +x.checks >= 2),
  tactic("割り打ちの銀", (x) => x.now === SILVER && x.hits.filter((sq) => x.s.rank(sq) < x.rank).length < 2 && x.hits.length >= 2),
  tactic("田楽刺し", (x) => x.was === LANCE && x.now === LANCE && skewers(x)),
  tactic("王手飛車・王手銀取り", (x) => x.checks && x.prizes >= 1),
  tactic("十字飛車・両取り", (x) => !x.checks && x.now !== KNIGHT && x.now !== SILVER && x.prizes >= 2),
  tactic("駒に当てる", (x) => !x.checks && x.prizes === 1),
  // ---- 玉を攻める ----
  tactic("頭金", (x) => isGold(x.now) && x.checks && x.backed && x.foe(0, 1) === KING),
  tactic("空き王手・両王手", (x) => x.checks && !x.s.board.attacks(x.to, x.s.theirKing)),
  tactic("王手で駒を取る", (x) => x.checks && x.took > PAWN),
  tactic("守りの駒をはがす", (x) => x.took >= SILVER && distance(x.to, x.s.theirKing) <= 2),
  tactic("詰めろをかける", (x) => !x.checks && !x.s.inCheck && distance(x.to, x.s.theirKing) <= 2 && threatensMate(x)),
  // ---- 受け ----
  tactic("ひもを付ける", (x) => x.s.hanging.some((sq) => sq !== x.from && x.s.board.bestCapture(sq, x.s.enemy) <= 0) && x.was !== KING),
  tactic("当たりの駒を逃げる", (x) => !x.drop && x.s.hanging.includes(x.from) && !x.took),
  tactic("合駒で受ける", (x) => x.s.inCheck && x.was !== KING && !x.took),
  tactic("中合いの歩", (x) => x.s.inCheck && x.dropsPawn && distance(x.to, x.s.myKing) > 1),
  tactic("歩で受ける", (x) => x.dropsPawn && x.rank >= 5 && (x.foe(0, 1) > PAWN || facesSlider(x)) && !x.s.inCheck),

  // ---- 格言: 駒の使い方 ----
  proverb("戦いは歩の突き捨てから", (x) => x.pushes && x.foe(0, 1) === PAWN && !x.backed),
  proverb("焦点の歩に好手あり", (x) => x.dropsPawn && x.s.board.attackers(x.to, x.s.enemy).length >= 2),
  proverb("金底の歩は岩より固し", (x) => x.dropsPawn && x.rank === 8 && isGold(x.ally(0, 1))),
  proverb("三歩持ったら端に手あり", (x) => x.was === PAWN && edge(x.to) && x.rank <= 4 && x.s.board.hand(x.s.side)[PAWN] + +x.drop >= 3),
  proverb("端玉には端歩", (x) => x.was === PAWN && edge(x.to) && Math.abs(fileOf(x.s.theirKing) - fileOf(x.to)) <= 1 && x.foe(0, 1) > 0),
  proverb("手のない時には端歩を突け", (x) => x.pushes && edge(x.to) && x.rank >= 4 && !x.s.hanging.length && !x.s.inCheck),
  proverb("下段の香に力あり", (x) => x.drop && x.was === LANCE && x.rank >= 7),
  proverb("底歩には香", (x) => x.drop && x.was === LANCE && x.s.at(x.s.from(x.to, 0, x.rank)) === -PAWN),
  proverb("桂は控えて打て", (x) => x.drop && x.was === KNIGHT && x.rank >= 4 && !x.hits.length && nextForks(x)),
  proverb("桂の高跳び歩の餌食", (x) => !x.drop && x.now === KNIGHT && x.rank <= 4 && x.foe(0, 1) <= 0 && !x.took),
  proverb("桂頭の銀", (x) => x.now === SILVER && x.foe(0, 1) === KNIGHT),
  proverb("銀は千鳥に使え", (x) => !x.drop && x.now === SILVER && x.rank > x.s.rank(x.from)),
  proverb("銀桂は成らずに使え", (x) => !x.drop && x.now === x.was && (x.was === SILVER || x.was === KNIGHT) && (x.rank <= 2 || x.s.rank(x.from) <= 2)),
  proverb("歩越し銀には歩で受けよ", (x) => x.was === PAWN && x.foe(0, 1) === SILVER && x.rank >= 4),
  proverb("金は引く手に好手あり", (x) => !x.drop && x.was === GOLD && x.rank > x.s.rank(x.from)),
  proverb("金は斜めに誘え", (x) => x.exposed && !x.took && x.now < GOLD && (x.foe(1, 1) === GOLD || x.foe(-1, 1) === GOLD) && x.drop),
  proverb("飛車は十字に使え", (x) => !x.drop && x.was === ROOK && fileOf(x.to) !== fileOf(x.from)),
  proverb("竜は敵陣に", (x) => x.now === DRAGON && x.rank <= 2),
  proverb("馬は自陣に", (x) => x.now === HORSE && x.was === HORSE && x.rank >= 5 && x.rank > x.s.rank(x.from)),
  proverb("と金は引いて使え", (x) => x.was === TOKIN && x.rank > x.s.rank(x.from)),
  proverb("と金の遅早", (x) => x.was === TOKIN && closer(x, x.s.theirKing)),
  proverb("遊び駒は活用せよ", (x) => !x.drop && x.s.ply > 30 && x.was !== KING && x.was > PAWN && distance(x.from, x.s.theirKing) > 4 && distance(x.from, x.s.myKing) > 3 && closer(x, x.s.theirKing)),
  // ---- 格言: 大駒 ----
  proverb("大駒は離して打て", (x) => x.drop && (x.was === ROOK || x.was === BISHOP) && x.rank <= 2 && distance(x.to, x.s.theirKing) >= 3),
  proverb("自陣飛車に好手あり", (x) => x.drop && x.was === ROOK && x.rank >= 6),
  proverb("遠見の角に好手あり", (x) => x.drop && x.was === BISHOP && x.rank >= 6),
  proverb("筋違いに角を打て", (x) => x.drop && x.was === BISHOP && between(x.rank, 3, 5) && !x.hits.length),
  proverb("5五の角は天王山", (x) => (x.now === BISHOP || x.now === HORSE) && x.to === 40),
  proverb("大駒は近づけて受けよ", (x) => x.drop && x.was < BISHOP && [ROOK, DRAGON, BISHOP, HORSE].some((p) => [[0, 1], [1, 0], [-1, 0], [1, 1], [-1, 1], [0, -1]].some(([f, r]) => x.foe(f, r) === p))),
  proverb("角の頭は丸い", (x) => x.was === PAWN && (x.foe(0, 1) === BISHOP || x.foe(0, 2) === BISHOP)),
  proverb("鬼より怖い二枚飛車", (x) => (x.was === ROOK || x.was === DRAGON) && x.rank <= 2 && count(x, DRAGON) + count(x, ROOK) >= 2 && x.drop),
  proverb("振り飛車には角交換を狙え", (x) => x.s.facingRanging && x.s.ply < 60 && x.was === BISHOP && x.took === BISHOP),
  // ---- 格言: 位と中央 ----
  proverb("5五の位は天王山", (x) => x.pushes && x.to === 40),
  proverb("位を取ったら位の確保", (x) => !x.drop && between(x.was, SILVER, SILVER) && x.ally(0, 1) === PAWN && x.rank === 5),
  proverb("5三のと金に負けなし", (x) => x.now === TOKIN && x.rank === 2 && fileOf(x.to) === 4),
  // ---- 格言: 玉を寄せる ----
  proverb("玉の腹から銀を打て", (x) => x.now === SILVER && x.drop && (x.foe(1, 0) === KING || x.foe(-1, 0) === KING)),
  proverb("玉は下段に落とせ", (x) => x.checks && x.exposed && (x.foe(0, 1) === KING || x.foe(1, 1) === KING || x.foe(-1, 1) === KING)),
  proverb("玉は包むように寄せよ", (x) => !x.checks && x.now !== PAWN && distance(x.to, x.s.theirKing) <= 3 && seals(x) >= 2),
  proverb("要の金を狙え", (x) => x.hits.some((sq) => Math.abs(x.s.board.cells[sq]) === GOLD && distance(sq, x.s.theirKing) <= 1)),
  proverb("王手は追う手", (x) => x.checks && !x.took && !x.exposed && x.now !== GOLD),
  proverb("攻めは銀", (x) => x.was === SILVER && x.rank <= 4 && closerOrDrop(x, x.s.theirKing)),
  // ---- 格言: 玉を守る ----
  proverb("居玉は避けよ", (x) => x.was === KING && x.from === x.s.from(40, 0, -4) && x.s.ply > 4 && !x.s.inCheck),
  proverb("玉の早逃げ八手の得", (x) => x.was === KING && !x.s.inCheck && x.s.danger >= 2 && x.s.ply > 40),
  proverb("受けは金", (x) => x.drop && x.was === GOLD && distance(x.to, x.s.myKing) <= 2),
  proverb("中段玉は寄せにくし", (x) => x.was === KING && x.rank < x.s.rank(x.from) && between(x.rank, 3, 6) && x.s.danger >= 1),
  proverb("入玉に負けなし", (x) => x.was === KING && x.rank <= 3 && x.rank < x.s.rank(x.from)),
  proverb("敵の打ちたいところに打て", (x) => x.drop && x.exposed && x.backed && distance(x.to, x.s.myKing) <= 2 && !x.s.inCheck),
  proverb("迷ったら銀で取れ", (x) => x.was === SILVER && x.took > 0 && x.to === x.s.last && x.rank >= 4),
];

const edge = (sq: number): boolean => fileOf(sq) === 0 || fileOf(sq) === 8;

/** 動いた駒の後ろで、最初に当たる自分の駒 */
function behind(x: Shot): number {
  for (let n = 1; n <= 8; n++) {
    const p = x.ally(0, -n);
    if (p) return p;
  }
  return 0;
}

/** 前方に相手の駒が2枚続けて並び、手前が歩より高いか */
function skewers(x: Shot): boolean {
  const found: number[] = [];
  for (let n = 1; n <= x.rank && found.length < 2; n++) {
    const p = x.foe(0, n);
    if (p < 0) return false;
    if (p > 0) found.push(p);
  }
  return found.length === 2 && found.every((p) => p > PAWN && p !== TOKIN);
}

/** 打った歩が、相手の飛・香の利きを止めているか */
function facesSlider(x: Shot): boolean {
  for (let n = 1; n <= x.rank; n++) {
    const p = x.foe(0, n);
    if (p) return p === ROOK || p === DRAGON || p === LANCE;
  }
  return false;
}

/** 次に桂が跳ねれば、両取りか王手になるか */
function nextForks(x: Shot): boolean {
  const { s } = x;
  return [-1, 1].some((df) => {
    const next = s.from(x.to, df, 2);
    if (next < 0 || s.at(next) > 0) return false;
    const targets = [-1, 1].map((d) => -s.at(s.from(next, d, 2)));
    return targets.includes(KING) || targets.every((p) => p >= SILVER);
  });
}

const count = (x: Shot, type: number): number => x.s.board.cells.reduce((n, p) => n + +(p * x.s.side === type), 0);
const closerOrDrop = (x: Shot, sq: number): boolean => x.drop || closer(x, sq);

/** 相手が受けなければ、次に1手で詰むか */
function threatensMate(x: Shot): boolean {
  const { board, side, enemy } = x.s;
  board.side = side;
  const mate = board.findMate(1);
  board.side = enemy;
  return mate !== null;
}

/** 手に当てはまる、格言と手筋の番号（IDEAS の添字） */
export function ideasFor(scene: Scene, m: M): number[] {
  const { board } = scene;
  const was = board.movingType(m);
  const captured = board.do(m);
  const shot = new Shot(scene, m, was, Math.abs(captured));
  const out: number[] = [];
  IDEAS.forEach((idea, i) => {
    if (idea.test(shot)) out.push(i);
  });
  board.undo(m, captured);
  return out;
}
