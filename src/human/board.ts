// 人間風の思考が使う、軽い盤。手の生成・利き・駒の取り合いの計算だけを受け持つ。
// 棋譜の管理やルール判定は tsshogi が行うので、ここでは速さと単純さを優先する。

/** 先手 1、後手 -1 */
export type Side = 1 | -1;

export const PAWN = 1;
export const LANCE = 2;
export const KNIGHT = 3;
export const SILVER = 4;
export const BISHOP = 5;
export const ROOK = 6;
export const GOLD = 7;
export const KING = 8;
/** 成り駒は元の駒に 8 を足した値 */
export const PROMOTED = 8;

const LETTERS = " PLNSBRGK";

/** 駒の価値（やねうら王の駒得計算と同じ目盛り）。添字は駒の種類。 */
export const VALUE = [0, 90, 315, 405, 495, 855, 990, 540, 15000, 540, 540, 540, 540, 945, 1395];

const FORWARD: [number, number][] = [[0, -1]];
const DIAGONAL: [number, number][] = [[1, -1], [1, 1], [-1, -1], [-1, 1]];
const STRAIGHT: [number, number][] = [[0, -1], [0, 1], [1, 0], [-1, 0]];
const GOLDEN: [number, number][] = [[0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1]];

/** 1マスだけの利き（先手から見た [筋, 段] の変化） */
const STEPS: [number, number][][] = Array.from({ length: 15 }, () => []);
STEPS[PAWN] = FORWARD;
STEPS[KNIGHT] = [[1, -2], [-1, -2]];
STEPS[SILVER] = [...FORWARD, ...DIAGONAL];
STEPS[GOLD] = GOLDEN;
STEPS[KING] = [...DIAGONAL, ...STRAIGHT];
for (const t of [PAWN, LANCE, KNIGHT, SILVER]) STEPS[t + PROMOTED] = GOLDEN;
STEPS[BISHOP + PROMOTED] = STRAIGHT;
STEPS[ROOK + PROMOTED] = DIAGONAL;

/** どこまでも進める利き */
const SLIDES: [number, number][][] = Array.from({ length: 15 }, () => []);
SLIDES[LANCE] = FORWARD;
SLIDES[BISHOP] = SLIDES[BISHOP + PROMOTED] = DIAGONAL;
SLIDES[ROOK] = SLIDES[ROOK + PROMOTED] = STRAIGHT;

/** REACH[種類][筋の差+8][段の差+8]: 0 届かない / 1 1手で届く / 2 間が空いていれば届く（先手視点） */
const REACH = Array.from({ length: 15 }, (_, type) => {
  const table = new Uint8Array(17 * 17);
  for (const [df, dr] of SLIDES[type]) {
    for (let n = 1; n <= 8; n++) table[(df * n + 8) * 17 + dr * n + 8] = 2;
  }
  for (const [df, dr] of STEPS[type]) table[(df + 8) * 17 + dr + 8] = 1;
  return table;
});

/** 指し手。to | from << 7 | 成り << 14。打つ手の from は 81 + 駒の種類。 */
export type M = number;
const DROP = 81;
export const toOf = (m: M): number => m & 127;
export const fromOf = (m: M): number => (m >> 7) & 127;
export const isPromotion = (m: M): boolean => m >> 14 === 1;
export const isDrop = (m: M): boolean => fromOf(m) > DROP;
export const dropType = (m: M): number => fromOf(m) - DROP;
export const encode = (from: number, to: number, promote: boolean): M => to | (from << 7) | (promote ? 1 << 14 : 0);

export const fileOf = (sq: number): number => (sq / 9) | 0;
export const rankOf = (sq: number): number => sq % 9;
/** 縦横斜めのどれでも1と数える距離 */
export const distance = (a: number, b: number): number =>
  Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)));

const squareName = (sq: number): string => `${fileOf(sq) + 1}${String.fromCharCode(97 + rankOf(sq))}`;
const parseSquare = (s: string): number => (Number(s[0]) - 1) * 9 + s.charCodeAt(1) - 97;

export function moveToUsi(m: M): string {
  if (isDrop(m)) return `${LETTERS[dropType(m)]}*${squareName(toOf(m))}`;
  return squareName(fromOf(m)) + squareName(toOf(m)) + (isPromotion(m) ? "+" : "");
}

export function usiToMove(usi: string): M {
  const to = parseSquare(usi.slice(2));
  if (usi[1] === "*") return encode(DROP + LETTERS.indexOf(usi[0]), to, false);
  return encode(parseSquare(usi), to, usi[4] === "+");
}

/** その段で動けなくなる駒か。rank は手番側から見た段（0が一番奥）。 */
const isStuck = (type: number, rank: number): boolean =>
  ((type === PAWN || type === LANCE) && rank === 0) || (type === KNIGHT && rank <= 1);

export class Board {
  /** 駒の種類に、先手なら +、後手なら - を付けた値。空きは 0。 */
  readonly cells = new Int8Array(81);
  /** hands[0] が先手、hands[1] が後手 */
  readonly hands = [new Uint8Array(8), new Uint8Array(8)];
  side: Side = 1;
  /** 先手・後手の玉の位置。いなければ -1（駒落ちや詰将棋の片玉） */
  private kings = [-1, -1];

  static fromSfen(sfen: string): Board {
    const b = new Board();
    const [cells, side, hands] = sfen.split(" ");
    cells.split("/").forEach((row, rank) => {
      let file = 8;
      let promoted = 0;
      for (const c of row) {
        if (c === "+") {
          promoted = PROMOTED;
        } else if (c >= "1" && c <= "9") {
          file -= Number(c);
        } else {
          const color = c === c.toUpperCase() ? 1 : -1;
          b.put(file * 9 + rank, color * (LETTERS.indexOf(c.toUpperCase()) + promoted));
          promoted = 0;
          file--;
        }
      }
    });
    b.side = side === "b" ? 1 : -1;
    let count = "";
    for (const c of hands === "-" ? "" : hands) {
      if (c >= "0" && c <= "9") {
        count += c;
      } else {
        b.hands[c === c.toUpperCase() ? 0 : 1][LETTERS.indexOf(c.toUpperCase())] = Number(count) || 1;
        count = "";
      }
    }
    return b;
  }

  clone(): Board {
    const b = new Board();
    b.cells.set(this.cells);
    b.hands[0].set(this.hands[0]);
    b.hands[1].set(this.hands[1]);
    b.side = this.side;
    b.kings = [...this.kings];
    return b;
  }

  /** 同じ局面かどうかの判定に使う文字列 */
  key(): string {
    return `${this.cells.join()}|${this.hands[0].join()}|${this.hands[1].join()}|${this.side}`;
  }

  private put(sq: number, piece: number): void {
    this.cells[sq] = piece;
    if (piece === KING) this.kings[0] = sq;
    else if (piece === -KING) this.kings[1] = sq;
  }

  hand(side: Side): Uint8Array {
    return this.hands[side === 1 ? 0 : 1];
  }

  king(side: Side): number {
    return this.kings[side === 1 ? 0 : 1];
  }

  /** 動かす（打つ）駒の種類。成る前の種類を返す。 */
  movingType(m: M): number {
    return isDrop(m) ? dropType(m) : Math.abs(this.cells[fromOf(m)]);
  }

  /** 1手進める。取った駒（なければ0）を返すので、戻すときに undo へ渡す。 */
  do(m: M): number {
    const to = toOf(m);
    const captured = this.cells[to];
    const hand = this.hand(this.side);
    if (isDrop(m)) {
      hand[dropType(m)]--;
      this.put(to, this.side * dropType(m));
    } else {
      const from = fromOf(m);
      const piece = this.cells[from] + (isPromotion(m) ? this.side * PROMOTED : 0);
      this.cells[from] = 0;
      if (captured) hand[Math.abs(captured) & 7]++;
      this.put(to, piece);
    }
    this.side = -this.side as Side;
    return captured;
  }

  undo(m: M, captured: number): void {
    this.side = -this.side as Side;
    const to = toOf(m);
    const hand = this.hand(this.side);
    if (isDrop(m)) {
      hand[dropType(m)]++;
    } else {
      this.put(fromOf(m), this.cells[to] - (isPromotion(m) ? this.side * PROMOTED : 0));
      if (captured) hand[Math.abs(captured) & 7]--;
    }
    this.cells[to] = captured;
  }

  /** from にある駒の利きが to に届いているか */
  attacks(from: number, to: number): boolean {
    const piece = this.cells[from];
    const df = fileOf(to) - fileOf(from);
    const dr = (rankOf(to) - rankOf(from)) * (piece > 0 ? 1 : -1);
    const reach = REACH[Math.abs(piece)][(df + 8) * 17 + dr + 8];
    if (reach !== 2) return reach === 1;
    const step = (to - from) / distance(from, to);
    for (let sq = from + step; sq !== to; sq += step) if (this.cells[sq]) return false;
    return true;
  }

  /** to に利いている side の駒の位置 */
  attackers(to: number, side: Side): number[] {
    const out: number[] = [];
    for (let sq = 0; sq < 81; sq++) {
      if (this.cells[sq] * side > 0 && sq !== to && this.attacks(sq, to)) out.push(sq);
    }
    return out;
  }

  isAttacked(to: number, side: Side): boolean {
    for (let sq = 0; sq < 81; sq++) {
      if (this.cells[sq] * side > 0 && sq !== to && this.attacks(sq, to)) return true;
    }
    return false;
  }

  /** side の玉に王手がかかっているか */
  inCheck(side: Side): boolean {
    const king = this.king(side);
    return king >= 0 && this.isAttacked(king, -side as Side);
  }

  /** 手番側の合法手 */
  legalMoves(): M[] {
    return this.pseudoMoves().filter((m) => this.isSafe(m));
  }

  /** 自玉を取られず、打ち歩詰めでもないか */
  private isSafe(m: M): boolean {
    const side = this.side;
    const captured = this.do(m);
    let ok = !this.inCheck(side);
    if (ok && isDrop(m) && dropType(m) === PAWN && this.inCheck(this.side)) ok = this.hasLegalMove();
    this.undo(m, captured);
    return ok;
  }

  hasLegalMove(): boolean {
    return this.pseudoMoves().some((m) => this.isSafe(m));
  }

  private pseudoMoves(): M[] {
    const { cells, side } = this;
    const out: M[] = [];
    const depth = (sq: number) => (side === 1 ? rankOf(sq) : 8 - rankOf(sq));
    const push = (from: number, to: number, type: number) => {
      if (type < GOLD && (depth(from) <= 2 || depth(to) <= 2)) out.push(encode(from, to, true));
      if (!isStuck(type, depth(to))) out.push(encode(from, to, false));
    };
    for (let from = 0; from < 81; from++) {
      if (cells[from] * side <= 0) continue;
      const type = Math.abs(cells[from]);
      const [f, r] = [fileOf(from), rankOf(from)];
      const walk = (df: number, dr: number, limit: number) => {
        for (let n = 1; n <= limit; n++) {
          const [nf, nr] = [f + df * n, r + dr * side * n];
          if (nf < 0 || nf > 8 || nr < 0 || nr > 8) return;
          const to = nf * 9 + nr;
          if (cells[to] * side > 0) return;
          push(from, to, type);
          if (cells[to]) return;
        }
      };
      for (const [df, dr] of STEPS[type]) walk(df, dr, 1);
      for (const [df, dr] of SLIDES[type]) walk(df, dr, 8);
    }
    const hand = this.hand(side);
    for (let type = PAWN; type <= GOLD; type++) {
      if (!hand[type]) continue;
      for (let file = 0; file < 9; file++) {
        if (type === PAWN && this.hasPawn(file, side)) continue;
        for (let rank = 0; rank < 9; rank++) {
          const to = file * 9 + rank;
          if (!cells[to] && !isStuck(type, depth(to))) out.push(encode(DROP + type, to, false));
        }
      }
    }
    return out;
  }

  private hasPawn(file: number, side: Side): boolean {
    for (let rank = 0; rank < 9; rank++) if (this.cells[file * 9 + rank] === side * PAWN) return true;
    return false;
  }

  /**
   * 取る手の損得。そのマスで安い駒から取り合い、どちらも損になる前にやめたときの駒の得。
   * 取らない手に使うと、動いた先で駒を取られる損（0以下）になる。
   */
  exchange(m: M): number {
    const side = this.side;
    const to = toOf(m);
    const captured = this.do(m);
    const gain = captured ? this.swing(captured) : 0;
    const promotion = isPromotion(m) ? VALUE[Math.abs(this.cells[to])] - VALUE[Math.abs(this.cells[to]) - PROMOTED] : 0;
    const loss = this.bestCapture(to, -side as Side);
    this.undo(m, captured);
    return gain + promotion - loss;
  }

  /** 取られる側が失う分と、取る側が持ち駒にする分の合計 */
  private swing(piece: number): number {
    const type = Math.abs(piece);
    return VALUE[type] + VALUE[type > PROMOTED ? type - PROMOTED : type];
  }

  /** side が to にある相手の駒を取って得られる最大の得。取らない方がよければ0。 */
  bestCapture(to: number, side: Side): number {
    const target = this.cells[to];
    if (!target) return 0;
    let from = -1;
    for (const sq of this.attackers(to, side)) {
      if (from < 0 || VALUE[Math.abs(this.cells[sq])] < VALUE[Math.abs(this.cells[from])]) from = sq;
    }
    if (from < 0) return 0;
    const piece = this.cells[from];
    this.cells[from] = 0;
    this.cells[to] = piece;
    // 玉で取り返せるのは、そのマスに相手の利きがないときだけ
    const illegal = Math.abs(piece) === KING && this.isAttacked(to, -side as Side);
    const gain = illegal ? 0 : this.swing(target) - this.bestCapture(to, -side as Side);
    this.cells[from] = piece;
    this.cells[to] = target;
    return Math.max(0, gain);
  }

  /** side の駒のうち、相手にいちばん得な取り方をされたときの、相手の得。取られる駒がなければ0。玉は数えない */
  worstCapture(side: Side): number {
    let loss = 0;
    for (let sq = 0; sq < 81; sq++) {
      const piece = this.cells[sq] * side;
      if (piece > 0 && piece !== KING) loss = Math.max(loss, this.bestCapture(sq, -side as Side));
    }
    return loss;
  }

  /** 先手から見た駒の損得 */
  material(): number {
    let sum = 0;
    for (const p of this.cells) if (Math.abs(p) !== KING) sum += Math.sign(p) * VALUE[Math.abs(p)];
    for (let type = PAWN; type <= GOLD; type++) sum += (this.hands[0][type] - this.hands[1][type]) * VALUE[type];
    return sum;
  }

  /** 手番側が王手の連続で詰ませられるなら、その初手。plies は 1 か 3。 */
  findMate(plies: 1 | 3): M | null {
    for (const m of this.pseudoMoves()) {
      const enemy = -this.side as Side;
      const captured = this.do(m);
      const mates = this.inCheck(enemy) && !this.inCheck(-enemy as Side) && this.isMated(plies);
      this.undo(m, captured);
      // 打ち歩詰めは isMated では分からないので、合法手かどうかを最後に確かめる
      if (mates && this.isSafe(m)) return m;
    }
    return null;
  }

  private isMated(plies: 1 | 3): boolean {
    if (plies === 1) return !this.hasLegalMove();
    for (const m of this.legalMoves()) {
      const captured = this.do(m);
      const mate = this.findMate(1);
      this.undo(m, captured);
      if (mate === null) return false;
    }
    return true;
  }
}
