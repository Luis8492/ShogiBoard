// 駒組みの進め方。どの戦法と囲い（setups.ts）を目指すかを決め、次に動かす駒を思い浮かべる。
//
// 対局の初手からたどって決めるので、一度決めた目標は、相手の飛車が動いて前提が崩れるまで変わらない。
// 囲いは、組み上がったら次の形へ発展させる。戦法を替えるときも、組んだ囲いは崩さない。
// 順番は人によって違う。先に飛車を振る人も、相手を見てから振る人も、玉を先に囲う人もいる。
// 40手目までは、その目標に「この形なら人はこう指す」（opening.ts）を掛け合わせ、不自然な順番を避ける。
import { BISHOP, Board, GOLD, KING, KNIGHT, LANCE, type M, PAWN, ROOK, SILVER, type Side, dropType, fileOf, fromOf, isDrop, rankOf, toOf, usiToMove } from "./board.ts";
import { type Intent, habitOf } from "./opening.ts";
import { CASTLES, type Castle, LINES, SPARE, STRATEGIES, type Strategy, type Style } from "./setups.ts";

const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const TYPES: Record<string, number> = { P: PAWN, L: LANCE, N: KNIGHT, S: SILVER, G: GOLD, B: BISHOP, R: ROOK, K: KING };
/** 駒組みの手を勧めるのはこの手数まで。70手目まで続けると、41〜70手目で、人より歩と玉を動かしすぎた（docs/midgame.md の「駒組みの手を勧めるのは、40手目まで」） */
export const BUILDING_PLIES = 40;
/** 戦法と囲いを見直すのはこの手数まで。駒組みの手を勧めなくなった後も、組んだ囲いを崩す手を避けるのに使う */
const TRACKING_PLIES = 70;
/** 合わない場所にいる駒1枚が、その戦法や囲いの選ばれやすさを下げる度合い */
const MISFIT = 1.6;
/** 相手の出方を見ている間の戦法 */
const WAITING = "居飛車（様子見）";
/** この手数までは、ほかの戦法が選べるようになれば考え直す */
const EARLY = 7;
/** この手数を過ぎたら、飛車が動いても戦いの中のこととみなし、戦法は替えない */
const MANEUVER = 40;
/** この手数までは、棋譜から学んだ指しやすさを使う */
const HABIT_PLIES = 40;
/** 目標になくても思い浮かぶ、よく指される手の割合 */
export const COMMON = 0.03;
/** 目標の手と、譲らない手が、どれだけ選ばれやすくなるか（指しやすさの対数に足す） */
const PLANNED = 1;
const FIRM = 3;
const STANDARD = Board.fromSfen("lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1").key();
/** 好きな方（居飛車か振り飛車か）の戦法の選ばれやすさ */
const FAVORITE = 3;
/** 同じ流れの中で、1つ先の手を先に指してしまう割合 */
const SKIP_AHEAD = 0.05;

const squareOf = (text: string): number => (Number(text[0]) - 1) * 9 + text.charCodeAt(1) - 97;
/** 先手から見た向きと、盤の座標を行き来する */
const turn = (sq: number, side: Side): number => (side === 1 ? sq : 80 - sq);
const HOME = Board.fromSfen(START).cells;

// ---- 戦法と囲いの読み込み ----

interface Step {
  type: number;
  sq: number;
  /** この場所にいる駒だけを動かす */
  from?: number;
  /** 条件がそろうまで流れを止める / そろっているときだけ指す / そろったら急ぐ */
  wait?: string;
  only?: string;
  urgent?: string;
}
interface Lane {
  name: string;
  gate?: string;
  /** 同じ流れの、人による順番の違い */
  orders: Step[][];
}
/** 駒の種類とマスをまとめた番号 */
const spot = (type: number, sq: number): number => type * 81 + sq;

function stepOf(text: string): Step {
  const [, piece, from, to, mark, cond] = /^([A-Z])?(\d[a-i])?(\d[a-i])(?:([>@!])(.+))?$/.exec(text) ?? [];
  const type = piece ? TYPES[piece] : from ? HOME[squareOf(from)] : 0;
  if (!to || !type) throw new Error(`駒組みの手が読めません: ${text}`);
  return { type, sq: squareOf(to), from: from ? squareOf(from) : undefined, wait: mark === ">" ? cond : undefined, only: mark === "@" ? cond : undefined, urgent: mark === "!" ? cond : undefined };
}
const ordersOf = (text: string): Step[][] => text.split(" / ").map((order) => order.split(" ").map(stepOf));
function laneOf(text: string): Lane {
  const [head, ...rest] = text.split(" ");
  const [name, gate] = head.split(">");
  return { name, gate, orders: ordersOf(rest.join(" ")) };
}
const placesOf = (lanes: Lane[]): Set<number> => new Set(lanes.flatMap((l) => l.orders.flat().map((p) => spot(p.type, p.sq))));

interface Fort extends Castle {
  lane: Lane;
  places: Set<number>;
  /** この先に発展する囲い */
  next: Fort[];
}
const FORTS: Fort[] = CASTLES.map((c) => {
  const lane: Lane = { name: "玉", orders: ordersOf(c.steps) };
  return { ...c, lane, places: placesOf([lane]), next: [] };
});
for (const f of FORTS) f.next = FORTS.filter((g) => g.after.includes(f.name));
const beyond = (f: Fort): Fort[] => [f, ...f.next.flatMap(beyond)];

interface Form extends Strategy {
  parsed: Lane[];
  /** この戦法で駒が行く場所 */
  places: Set<number>;
  /** 組んでよい囲い */
  forts: Set<Fort>;
}
const FORMS: Form[] = STRATEGIES.map((s) => {
  const parsed = s.lanes.map(laneOf);
  const forts = s.castles.flatMap((name) => {
    const f = FORTS.find((x) => x.name === name.replace("*", ""));
    if (!f) throw new Error(`囲いが見つかりません: ${name}`);
    return name.endsWith("*") ? beyond(f) : [f];
  });
  return { ...s, parsed, places: placesOf(parsed), forts: new Set(forts) };
});

/** 定跡の局面 → 続きの手 */
const BOOK = new Map<string, { move: M; name: string; uses: string[] }[]>();
for (const { name, moves, uses } of LINES) {
  const board = Board.fromSfen(START);
  for (const usi of moves.split(" ")) {
    const m = usiToMove(usi);
    if (!board.legalMoves().includes(m)) throw new Error(`定跡「${name}」に指せない手があります: ${usi}`);
    BOOK.set(board.key(), [...(BOOK.get(board.key()) ?? []), { move: m, name, uses: uses.split(" ") }]);
    board.do(m);
  }
}

// ---- 指す人 ----

/** 文字列と好みから決まる、0〜1の数。1局の間は変わらない。 */
export function fancy(taste: number, name: string): number {
  let h = Math.floor(taste * 1e9) ^ 0x9e3779b9;
  for (const c of name) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
}
const gumbel = (u: number): number => -Math.log(-Math.log(u * 0.999 + 5e-4));

/** 駒組みの性格。対局ごとに決まる。 */
interface Person {
  favorite: Style | null;
  /** 戦法や囲いへの好み */
  likes: (name: string) => number;
  /** 相手が居飛車か振り飛車か分かるまで、飛車を振らずに待つ */
  watches: boolean;
  /** 一度決めた戦法にこだわる度合い */
  stubborn: number;
  /** それぞれの流れを先に進めたい度合い */
  pace: Record<string, number>;
  /** その人の順番。決まっていなければ全部の順番を考える */
  orders: (lane: Lane) => Step[][];
}

function personOf(taste: number | null): Person {
  const u = (name: string) => (taste === null ? 0.5 : fancy(taste, name));
  const between = (a: number, b: number, t: number) => Math.exp(a + (b - a) * t);
  const kingFirst = u("玉を先に囲う");
  return {
    favorite: taste === null ? null : u("振り飛車党") < 0.45 ? "振" : "居",
    likes: (name) => (taste === null ? 0 : gumbel(u(name))),
    watches: u("相手を見てから振る") < 0.35,
    stubborn: 1 + 1.5 * u("型へのこだわり"),
    pace: {
      始: 6,
      飛: between(-0.5, 2.5, u("飛車を先に振る")),
      玉: between(-0.8, 1.2, kingFirst),
      攻: between(0.8, -1, kingFirst),
      左: between(0, -1, kingFirst),
      守: 1.8,
      角: 0.5,
      固: between(-1.2, 0.8, kingFirst),
      伸: 0.5,
      端: between(-3.5, -1, u("端歩を突く")),
    },
    // 先に書いてある順番ほど、そうする人が多い
    orders: ({ orders }) => {
      if (taste === null || orders.length < 2) return orders;
      const x = u(orders[0].concat(orders[1]).map((p) => spot(p.type, p.sq)).join());
      return [orders[x < 0.5 ? 0 : 1 + Math.floor((x - 0.5) * 2 * (orders.length - 1))]];
    },
  };
}

// ---- 盤の様子 ----

interface Scene {
  board: Board;
  side: Side;
  /** これまでに自分の駒が行ったことのある場所 */
  visited: Set<number>;
  /** 相手が居飛車か振り飛車か。飛車か飛車先の歩が動くまでは null */
  foe: Style | null;
  /** 相手が飛車を振りそうか */
  leaning: boolean;
  bishopsOff: boolean;
}

/** 飛車のいる筋。盤になければ、または前線へ出ていれば 0 */
function rookFile(board: Board, side: Side): number {
  for (let sq = 0; sq < 81; sq++) {
    if (board.cells[sq] !== ROOK * side) continue;
    const at = turn(sq, side);
    // 飛車先を突いた飛車が中段で横へ動いても、振り飛車になったわけではない
    // （玉が右へ囲ってあれば、石田流のような振り飛車）
    const right = [0, 1, 2, 3].some((f) => [6, 7, 8].some((r) => board.cells[turn(f * 9 + r, side)] === KING * side));
    const roaming = rankOf(at) < 6 && !right && board.cells[turn(squareOf("2g"), side)] !== PAWN * side;
    if (roaming) return 2;
    // 戦いで飛び出した飛車の筋は、戦法とは関係がない
    return rankOf(at) < 5 ? 0 : fileOf(at) + 1;
  }
  return 0;
}

/** side が居飛車か振り飛車か。実際に動くまでは決めつけない */
function styleOf(board: Board, side: Side): { style: Style | null; leaning: boolean } {
  const has = (piece: string) => board.cells[turn(squareOf(piece.slice(1)), side)] === TYPES[piece[0]] * side;
  const file = rookFile(board, side);
  if (file >= 5) return { style: "振", leaning: true };
  if (file && (file !== 2 || !has("P2g"))) return { style: "居", leaning: false };
  if (has("S7g") || has("K6h") || has("K7h")) return { style: "居", leaning: false };
  // 角道を止めたまま飛車先を突かないのは、飛車を振る前触れ。6八へ銀が上がれば、矢倉や雁木かもしれない
  return { style: null, leaning: has("P6f") && !has("S6h") && !has("G7h") };
}

function holds(condition: string | undefined, scene: Scene, rook?: string): boolean {
  return !condition || condition.split(",").every((word) => (word[0] === "-" ? !meets(word.slice(1), scene, rook) : meets(word, scene, rook)));
}
const kingMoved = ({ board, side }: Pick<Scene, "board" | "side">): boolean => board.cells[turn(squareOf("5i"), side)] !== KING * side;

function meets(word: string, { board, side, visited, foe, bishopsOff }: Scene, rook?: string): boolean {
  if (word === "居" || word === "振") return foe === word;
  if (word === "xB") return bishopsOff;
  if (word === "玉") return kingMoved({ board, side });
  if (word === "飛") return rook !== undefined && visited.has(spot(ROOK, squareOf(rook.slice(1))));
  const type = TYPES[word[0].toUpperCase()];
  if (word[0] !== word[0].toLowerCase()) return visited.has(spot(type, squareOf(word.slice(1))));
  const theirs = (sq: number) => board.cells[turn(sq, side)] === -type * side;
  const file = Number(word[1]) - 1;
  if (word.length === 2) return Array.from({ length: 9 }, (_, r) => file * 9 + r).some(theirs);
  const sq = squareOf(word.slice(1));
  if (type !== PAWN) return theirs(sq);
  // 歩は、そこを通り過ぎていてもよい
  for (let s = sq; s < file * 9 + 9; s++) if (theirs(s)) return true;
  return false;
}

/** 戦法に合わない場所にいる、自分の駒の数。囲いに使う金銀と玉は数えない */
function misfits(form: Form, { board, side }: Scene): number {
  let n = 0;
  const forts = [...form.forts].flatMap((f) => [...f.places]);
  for (let sq = 0; sq < 81; sq++) {
    const type = board.cells[sq] * side;
    if (type <= 0 || type > KING || type === ROOK) continue;
    const at = turn(sq, side);
    if (HOME[at] === type || form.places.has(spot(type, at)) || forts.includes(spot(type, at))) continue;
    // 端の歩と、交換して進んだ歩は、どの戦法でもある
    if (type === PAWN) n += fileOf(at) === 0 || fileOf(at) === 8 || rankOf(at) < 4 ? 0 : 1;
    else n += type === KNIGHT || type === LANCE ? 0.5 : 1;
  }
  return n;
}

/** 飛車がもう動いたか、飛車先を突いたかで、選べる戦法は決まる */
function possible(form: Form, { board, side }: Scene): boolean {
  const file = rookFile(board, side);
  const target = form.rook ? fileOf(squareOf(form.rook.slice(1))) + 1 : 2;
  if (!file) return true;
  if (file !== 2) return file >= 5 ? file === target : form.style === "居";
  if (form.style === "居") return true;
  if (board.cells[turn(squareOf("2g"), side)] !== PAWN * side) return false;
  // 飛車を振る道を自分の駒でふさいだら、もう振れない
  for (let f = 3; f <= target; f++) {
    const p = board.cells[turn((f - 1) * 9 + 7, side)] * side;
    if (p > 0 && p !== BISHOP) return false;
  }
  return true;
}

/** 読んでみて、損が大きいので見送ることにした戦法（名前か、飛車の行き先）と囲い */
export type Veto = ReadonlySet<string>;
const NONE: Veto = new Set();

/** 戦法を選ぶ */
function chooseForm(scene: Scene, person: Person, known: number, current: Form | null, ply: number, veto: Veto): Form | null {
  const lines = ply > 5 ? (BOOK.get(scene.board.key()) ?? []).flatMap((b) => b.uses) : [];
  let best: Form | null = null;
  let top = -Infinity;
  for (const form of FORMS) {
    if (form.level > known || form.against !== (scene.foe ?? "居") || !possible(form, scene) || veto.has(form.name) || (form.rook && veto.has(form.rook))) continue;
    if (form !== current && !holds(form.when, scene, form.rook)) continue;
    const waiting = form.name === WAITING;
    const score =
      Math.log(form.liked) + person.likes(form.name) - MISFIT * misfits(form, scene) + (form.style === person.favorite ? FAVORITE : 0) +
      (form === current && !waiting ? person.stubborn : 0) + (lines.includes(form.name) ? 2.5 : 0) + (waiting && scene.leaning ? 2.5 : 0);
    if (score > top) [best, top] = [form, score];
  }
  return best;
}

/** 囲いの手が全部済んだか */
function built(fort: Fort, scene: Scene): boolean {
  return fort.lane.orders.some((steps) => steps.every((s, i) => isDone(steps, i, scene) || (s.only !== undefined && !holds(s.only, scene))));
}

/** 最初に作る囲いを選ぶ。今の玉と金銀から、行ったり来たりせずに組める形だけを考える */
function chooseRoot(form: Form, scene: Scene, person: Person, known: number, veto: Veto = NONE): Fort | null {
  const { board, side } = scene;
  let best: Fort | null = null;
  let top = -Infinity;
  for (const root of FORTS) {
    if (root.after.length || root.level > known || !holds(root.when, scene, form.rook) || veto.has(root.name)) continue;
    const family = beyond(root).filter((f) => form.forts.has(f));
    if (!family.length) continue;
    // 玉の収まる場所が自分の金銀でふさがっているなら、その囲いには組めない
    const blocked = root.lane.orders.every((steps) => {
      const seat = steps.findLast((p) => p.type === KING);
      return seat !== undefined && [GOLD, SILVER].includes(board.cells[turn(seat.sq, side)] * side);
    });
    if (blocked) continue;
    const places = new Set([...form.places, ...family.flatMap((f) => [...f.places])]);
    let off = 0;
    for (let sq = 0; sq < 81; sq++) {
      const type = board.cells[sq] * side;
      const at = turn(sq, side);
      if ((type === KING || type === GOLD || type === SILVER) && HOME[at] !== type && !places.has(spot(type, at))) off += type === KING ? 2 : 1;
    }
    const score = Math.log(root.liked) + person.likes(root.name) - MISFIT * 1.5 * off;
    if (score > top) [best, top] = [root, score];
  }
  return best;
}

/** 組み上がった囲いの、次の形を選ぶ */
function chooseNext(fort: Fort, form: Form, scene: Scene, person: Person, known: number, veto: Veto = NONE): Fort | null {
  // 前の戦法で組んだ囲いなら、その囲いの続きへ進む
  const loyal = beyond(fort).some((f) => form.forts.has(f));
  const ways = fort.next.filter((f) => (form.forts.has(f) || !loyal) && f.level <= known && holds(f.when, scene, form.rook) && !veto.has(f.name));
  return ways.length ? ways.reduce((a, b) => (Math.log(a.liked) + person.likes(a.name) >= Math.log(b.liked) + person.likes(b.name) ? a : b)) : null;
}

/** 目指している戦法と囲い */
interface Plan {
  form: Form;
  fort: Fort | null;
}

/**
 * 目標を決め直す。戦法を替えるのは、相手の飛車が動いて前提が崩れたとき、自分の飛車を振れなくなったとき、出だしでほかの戦法が選べるようになったときだけ。
 * 組んだ囲いは、戦法を替えても崩さない。
 */
function rethink(plan: Plan | null, scene: Scene, person: Person, known: number, ply: number, veto: Veto): Plan | null {
  let form = plan?.form ?? null;
  if (form && (veto.has(form.name) || (form.rook && veto.has(form.rook)))) form = null;
  const upset = !form || (ply <= MANEUVER && ((scene.foe !== null && form.against !== scene.foe) || !possible(form, scene)));
  // 出だしで、相手の歩の形が戦法の前提に合わなくなったら考え直す（角道を止められたら相掛かりにはならない）
  const theirs = form?.when?.split(",").filter((c) => /^-?p/.test(c)).join(",");
  const spoiled = ply <= EARLY * 2 && !!theirs && !holds(theirs, scene, form?.rook);
  const early = ply <= EARLY || (form?.name === WAITING && ply <= EARLY * 2);
  if (upset || early || spoiled) form = chooseForm(scene, person, known, spoiled ? null : form, ply, veto) ?? form;
  if (!form) return null;
  let fort = plan?.fort ?? null;
  // 見送った囲いの代わりを、同じところから選び直す。発展の途中なら、今の囲いのまま別の形へ進む
  if (fort && veto.has(fort.name)) fort = fort.after.length ? (FORTS.find((f) => fort!.after.includes(f.name) && built(f, scene)) ?? null) : null;
  const suits = !!fort && beyond(fort).some((f) => form.forts.has(f)) && (fort.after.length > 0 || holds(fort.when, scene, form.rook));
  // 1つでも組み上がった囲いがあれば、戦法が変わってもそのまま使う
  const settled = !!fort && (fort.after.length > 0 || (kingMoved(scene) && built(fort, scene)));
  if (!suits) {
    const fresh = chooseRoot(form, scene, person, known, veto);
    const same = !!fort && !fort.next.length && !fort.after.length && !!fresh && built(fresh, scene);
    if (!settled || same) fort = fresh;
  }
  for (let next; fort && built(fort, scene) && (next = chooseNext(fort, form, scene, person, known, veto)); ) fort = next;
  return { form, fort };
}

// ---- 次の手 ----

/** 思い浮かんだ手 */
export interface Idea {
  /** 先に指したい度合い */
  weight: number;
  /** 思い浮かんだ理由 */
  why: string;
  /** 飛車をどうするかなど、その人が譲らない手か */
  firm?: boolean;
}

export interface Shaping {
  strategy: string;
  castle: string;
  /** 型や定跡、決まった受け答えとして、読まなくても思い浮かぶ手 */
  steps: Map<M, Idea>;
  /** 囲いに付いた駒を動かす手や、前にいたマスへ理由なく戻る手 */
  breaks: Set<M>;
  /** 駒がぶつかっていて、予定より読みを優先したい局面か */
  clash: boolean;
  /** これから飛車を振るつもりなら、その行き先（戦法の飛車の場所）と、損を確かめるための手 */
  swing?: { to: string; moves: M[] };
  /** 囲いの残りの手順。盤のマスの番号で書く */
  castling: { type: number; sq: number }[];
  /** 損をどれだけ気にしないか。1局の間は変わらない（0.6〜1.4） */
  width: number;
}

/** もう済んだ手か */
function isDone(steps: Step[], i: number, { board, side, visited }: Scene): boolean {
  const { type, sq, from } = steps[i];
  if (visited.has(spot(type, sq))) return true;
  // 玉や銀が先の場所まで進んでいれば、途中は済んだものとみなす
  if (steps.some((s, j) => j > i && type !== PAWN && s.type === type && s.from === from && visited.has(spot(type, s.sq)))) return true;
  return from !== undefined && board.cells[turn(from, side)] !== type * side;
}

/** 戦法と囲いの、次の手 */
function nextSteps({ form, fort }: Plan, person: Person, scene: Scene, legal: M[], idle: boolean): Map<M, { weight: number; firm: boolean }> {
  const { board, side, visited } = scene;
  const met = (c?: string) => holds(c, scene, form.rook);
  const movesTo = ({ type, sq, from }: Step): M[] =>
    legal.filter((m) => !isDrop(m) && toOf(m) === turn(sq, side) && board.cells[fromOf(m)] === type * side && m >> 14 === 0 && !board.cells[toOf(m)] &&
      (from === undefined || fromOf(m) === turn(from, side)) && board.exchange(m) >= 0);
  const lanes = [...form.parsed, ...(fort ? [{ ...fort.lane, name: fort.after.length ? "固" : "玉" }] : [])];
  // 角道や飛車先を突くまでは、ほかの駒組みを始めない
  const opening = form.parsed.some((l) => l.name === "始" && person.orders(l).every((o) => o.some((p, i) => !isDone(o, i, scene) && (!p.only || met(p.only)) && !p.urgent && movesTo(p).length)));
  type Steps = Map<M, { weight: number; firm: boolean }>;
  const calm: Steps = new Map();
  const hasty: Steps = new Map();
  const add = (to: Steps, ms: M[], w: number, firm = false) => {
    for (const m of ms) {
      const was = to.get(m);
      to.set(m, { weight: Math.max(was?.weight ?? 0, w / ms.length), firm: firm || !!was?.firm });
    }
  };

  for (const lane of lanes) for (const steps of person.orders(lane)) {
    for (const [i, s] of steps.entries()) if (s.urgent && !isDone(steps, i, scene) && met(s.urgent)) add(hasty, movesTo(s), 1, true);
    if (!met(lane.gate)) continue;
    let pace = (person.pace[lane.name] ?? 1) * (lane.name !== "始" && opening ? 0.06 : 1);
    if (lane.name === "飛" && person.watches && !scene.foe) pace *= 0.15;
    let first = true;
    for (let i = 0; i < steps.length; i++) {
      if (isDone(steps, i, scene) || (steps[i].only && !met(steps[i].only))) continue;
      if (steps[i].wait && !met(steps[i].wait)) break;
      // 同じ駒の続きの場所へ直接行けるなら、そちらへ
      let at = i;
      for (let j = i + 1; j < steps.length && steps[j].type === steps[i].type && steps[i].type !== PAWN && steps[j].from === steps[i].from; j++) {
        if (!(steps[j].wait && !met(steps[j].wait)) && movesTo(steps[j]).length) at = j;
      }
      const moves = movesTo(steps[at]);
      add(calm, moves, first ? pace : pace * SKIP_AHEAD, first && (lane.name === "始" || lane.name === "飛"));
      if (!first || !moves.length) break;
      first = false;
      i = at;
    }
  }
  // 飛車先の歩を交換できるなら、受けられる前にする
  const swap = stepOf("P2d");
  const open = form.style === "居" && visited.has(spot(PAWN, squareOf("2e"))) && ["-b3c", "-s3c", visited.has(spot(GOLD, squareOf("7h"))) ? "" : "-p8e"].every((c) => !c || met(c));
  if (open && !visited.has(spot(swap.type, swap.sq))) add(hasty, movesTo(swap), 1);
  // 端の歩は、突かれたら受ける。自分からも時々突く
  for (const [mine, theirs] of [["P1f", "p1d"], ["P9f", "p9d"]]) {
    const step = stepOf(mine);
    if (!visited.has(spot(step.type, step.sq))) add(calm, movesTo(step), person.pace.端 * (met(theirs) ? 2 : 0.3) * (opening ? 0.06 : 1));
  }
  if (hasty.size) return hasty;
  if (!calm.size && idle) for (const [i, step] of ordersOf(SPARE[form.style])[0].entries()) if (!visited.has(spot(step.type, step.sq))) add(calm, movesTo(step), 1 / (1 + 0.3 * i));
  return calm;
}

/** 得をする駒の取り合いか、歩や銀のぶつかり合いがあるか。角どうしの向かい合いは、序盤ではふつうのことなので数えない */
function clashing(board: Board, legal: M[]): boolean {
  const live = (b: Board, ms: M[]) => ms.some((m) => {
    if (isDrop(m) || !b.cells[toOf(m)]) return false;
    const gain = b.exchange(m);
    return gain > 0 || (gain === 0 && b.movingType(m) !== BISHOP);
  });
  const theirs = board.clone();
  theirs.side = -board.side as Side;
  return live(board, legal) || live(theirs, theirs.legalMoves());
}

/** 相手が8筋の歩を伸ばしてきたら、交換される前に7七角か7八金で受ける。planned は、その駒がそこへ行く予定か（"B7g"、"G7h"）。どちらも予定になければ、どちらもありとする */
function guards({ board, side }: Pick<Scene, "board" | "side">, legal: M[], planned: (piece: string) => boolean): M[] {
  const at = (sq: string) => turn(squareOf(sq), side);
  const has = (piece: string) => board.cells[at(piece.slice(1))] === TYPES[piece[0]] * side;
  const rookBehind = [0, 1, 2, 3].some((r) => board.cells[turn(63 + r, side)] === -ROOK * side);
  if (board.cells[at("8e")] !== -PAWN * side || !rookBehind || !has("P8g") || has("B7g") || has("G7h") || has("S7g") || has("R8h") || has("R7h") || has("R7f")) return [];
  const ways = ["B7g", "G7h"].filter(planned);
  return legal.filter((m) => !isDrop(m) && (ways.length ? ways : ["B7g", "G7h"]).some((w) => toOf(m) === at(w.slice(1)) && board.cells[fromOf(m)] === TYPES[w[0]] * side) && board.exchange(m) >= 0);
}

/** 決まった受け答え。取られたら取り返す、飛車先を受ける、飛車を引く。 */
function reflexes({ board, side }: Pick<Scene, "board" | "side">, legal: M[], last: M | null, taken: number, taste: number | null): Map<M, Idea> {
  const out = new Map<M, Idea>();
  const at = (sq: string) => turn(squareOf(sq), side);
  if (last !== null && taken) {
    const back = legal.filter((m) => toOf(m) === toOf(last) && !isDrop(m) && board.exchange(m) >= 0);
    // 8八の角を取られたら、ふつうは銀で取り返す
    const silver = back.filter((m) => toOf(m) === at("8h") && board.cells[fromOf(m)] === SILVER * side);
    for (const m of silver.length ? silver : back) out.set(m, { weight: 1, why: "取られたら取り返す" });
    if (out.size) return out;
  }
  const rookIn = [at("8f"), at("8d"), at("8e")].find((sq) => board.cells[sq] === -ROOK * side);
  const mine = Array.from({ length: 9 }, (_, r) => turn(63 + r, side)).some((sq) => board.cells[sq] === PAWN * side);
  if (rookIn === at("8f") && !mine) {
    for (const m of legal) if (isDrop(m) && dropType(m) === PAWN && toOf(m) === at("8g")) return out.set(m, { weight: 1, why: "飛車先に歩を受ける" });
  }
  if (board.cells[at("2d")] === ROOK * side && board.cells[at("2c")] === -PAWN * side) {
    const low = taste === null ? 0.5 : fancy(taste, "飛車を深く引く") < 0.6 ? 0.9 : 0.1;
    for (const m of legal) {
      if (isDrop(m) || fromOf(m) !== at("2d")) continue;
      if (toOf(m) === at("2h")) out.set(m, { weight: low, why: "飛車を引く" });
      if (toOf(m) === at("2f")) out.set(m, { weight: 1 - low, why: "飛車を引く" });
    }
  }
  return out;
}

/**
 * 目標を持たない人の、決まった受け答え（学んだ序盤で使う）。shapingFor と同じく、取り返す手や飛車の手があれば、8筋の受けは考えない。
 * @param taken 相手の直前の手 last で取られた駒の種類。取られていなければ 0
 */
export function repliesTo(board: Board, legal: M[], last: M | null, taken: number): Map<M, Idea> {
  const at = { board, side: board.side };
  const quick = reflexes(at, legal, last, taken, null);
  return quick.size ? quick : new Map(guards(at, legal, () => false).map((m) => [m, { weight: 1, why: "飛車先を受ける", firm: true }]));
}

/** 平手の初期局面から始まる対局か。棋譜から学んだモデルは、平手しか知らない */
export const isStandard = (start: Board): boolean => start.key() === STANDARD;

/**
 * 初手からたどって、今の目標と、思い浮かぶ手を求める。
 * taste は対局ごとの好み。null なら好みを入れず、どの順番もありとする。known は知っている戦法や囲いの範囲（0〜1）。
 * only を渡すと、その戦法だけを考える。
 */
export function shapingFor(start: Board, moves: M[], taste: number | null, known = 1, only?: string, veto: Veto = NONE): Shaping {
  const board = start.clone();
  const side = (moves.length % 2 ? -board.side : board.side) as Side;
  const person = personOf(taste);
  const fixed = only ? (FORMS.find((f) => f.name === only) ?? null) : null;
  const visited = new Set<number>();
  for (let sq = 0; sq < 81; sq++) if (board.cells[sq] * side > 0) visited.add(spot(board.cells[sq] * side, turn(sq, side)));
  const look = (): Scene => {
    const { style, leaning } = styleOf(board, -side as Side);
    return { board, side, visited, foe: style, leaning, bishopsOff: !board.cells.some((c) => Math.abs(c) === BISHOP) };
  };
  const review = (plan: Plan | null, ply: number, veto = NONE): Plan | null => {
    if (!fixed) return rethink(plan, look(), person, known, ply, veto);
    let fort = plan?.fort ?? chooseRoot(fixed, look(), person, known);
    for (let next; fort && built(fort, look()) && (next = chooseNext(fort, fixed, look(), person, known)); ) fort = next;
    return { form: fixed, fort };
  };
  let plan: Plan | null = null;
  let taken = 0;
  for (const [i, m] of moves.entries()) {
    if (board.side === side && i < TRACKING_PLIES) plan = review(plan, i + 1);
    taken = Math.abs(board.cells[toOf(m)]);
    const type = board.movingType(m);
    board.do(m);
    if (board.side !== side && !isDrop(m)) visited.add(spot(type, turn(toOf(m), side)));
  }
  const ply = moves.length + 1;
  if (ply <= TRACKING_PLIES) plan = review(plan, ply, veto);
  const shaping: Shaping = { strategy: plan?.form.name ?? "", castle: plan?.fort?.name ?? "", steps: new Map(), breaks: new Set(), clash: false, castling: [], width: 1 };
  if (!plan) return shaping;
  const { form, fort } = plan;
  const scene = look();
  const legal = board.legalMoves();
  shaping.clash = clashing(board, legal);

  if (ply <= BUILDING_PLIES) {
    const book = (BOOK.get(board.key()) ?? []).filter((b) => b.uses.includes(form.name));
    const quick = reflexes(scene, legal, moves.at(-1) ?? null, taken, taste);
    const guard = guards(scene, legal, (piece) => {
      const at = spot(TYPES[piece[0]], squareOf(piece.slice(1)));
      return (form.places.has(at) || !!fort?.places.has(at)) && !visited.has(at);
    });
    // 定跡と決まった受け答えは、駒がぶつかっていても迷わず指す
    if (book.length || quick.size) shaping.clash = false;
    if (book.length) for (const { move, name } of book) shaping.steps.set(move, { weight: 1, why: `定跡: ${name}`, firm: true });
    else if (quick.size) shaping.steps = quick;
    else if (guard.length) for (const m of guard) shaping.steps.set(m, { weight: 1, why: "飛車先を受ける", firm: true });
    else for (const [m, { weight, firm }] of nextSteps(plan, person, scene, legal, !shaping.clash)) shaping.steps.set(m, { weight, firm, why: `駒組み: ${fort ? `${form.name}・${fort.name}` : form.name}` });
  }
  const kept = (s: number) => form.places.has(s) || !!fort?.places.has(s) || CASTLE_PLACES[form.style].has(s);
  for (const m of legal) {
    if (isDrop(m) || shaping.steps.has(m) || board.cells[toOf(m)]) continue;
    const type = board.movingType(m);
    const here = turn(fromOf(m), side);
    const back = visited.has(spot(type, turn(toOf(m), side))) && !board.isAttacked(fromOf(m), -side as Side);
    if (back || ((type === KING || type === GOLD || type === SILVER) && HOME[here] !== type && kept(spot(type, here)))) shaping.breaks.add(m);
  }
  if (ply <= HABIT_PLIES && isStandard(start)) mixHabits(shaping, form, scene, moves, legal, intentOf(plan, person, known, veto));
  shaping.swing = swingOf(form, scene, legal);
  shaping.castling = (fort ? person.orders(fort.lane)[0] : []).filter((s, i, all) => !isDone(all, i, scene) && !(s.wait && !holds(s.wait, scene, form.rook)) && !(s.only && !holds(s.only, scene, form.rook))).map((s) => ({ type: s.type, sq: turn(s.sq, side) }));
  shaping.width = taste === null ? 1 : 0.6 + 0.8 * fancy(taste, "損を気にしない");
  return shaping;
}

/** まだ飛車が動いていなければ、振る手。道がふさがっていれば、今すぐ振れるほかの筋で代える */
function swingOf(form: Form, { board, side }: Scene, legal: M[]): Shaping["swing"] {
  const home = turn(squareOf("2h"), side);
  if (!form.rook || board.cells[home] !== ROOK * side) return undefined;
  const swings = legal.filter((m) => !isDrop(m) && fromOf(m) === home && rankOf(turn(toOf(m), side)) === 7);
  const target = swings.filter((m) => turn(toOf(m), side) === squareOf(form.rook!.slice(1)));
  const moves = target.length ? target : form.style === "振" ? swings.filter((m) => fileOf(turn(toOf(m), side)) >= 4) : [];
  return moves.length ? { to: form.rook, moves } : undefined;
}

/** 飛車をどこへ振り、最後は玉をどこへ囲うつもりか。舟囲いの人でも、穴熊が好きなら初めから穴熊のつもりで組む */
function intentOf({ form, fort }: Plan, person: Person, known: number, veto: Veto): Intent {
  let king: number | undefined;
  for (let f: Fort | null = fort; f; ) {
    king = f.lane.orders[0].findLast((p) => p.type === KING)?.sq ?? king;
    const ways: Fort[] = f.next.filter((n) => form.forts.has(n) && n.level <= known && !veto.has(n.name));
    f = ways.length ? ways.reduce((a, b) => (Math.log(a.liked) + person.likes(a.name) >= Math.log(b.liked) + person.likes(b.name) ? a : b)) : null;
  }
  // 美濃から先の囲いのように、玉がもう動かない形は、元の囲いの場所を使う
  for (let f = fort; f && king === undefined; f = FORTS.find((x) => f!.after.includes(x.name)) ?? null) king = f.lane.orders[0].findLast((p) => p.type === KING)?.sq;
  return { rook: form.rook ? fileOf(squareOf(form.rook.slice(1))) + 1 : 0, king };
}

/** 棋譜から学んだ「この形なら人はこう指す」に、その人の目標を混ぜる。よく指される手は、目標になくても思い浮かぶ */
function mixHabits(shaping: Shaping, form: Form, { board, side }: Scene, moves: M[], legal: M[], intent: Intent): void {
  const habit = habitOf(board, moves, legal, intent);
  const target = form.rook ? fileOf(squareOf(form.rook.slice(1))) : -1;
  const home = board.cells[turn(squareOf("2h"), side)] === ROOK * side;
  /** 飛車をどうするかの好みに反する手 */
  const against = (m: M): boolean => {
    if (isDrop(m)) return false;
    const [from, to] = [turn(fromOf(m), side), turn(toOf(m), side)];
    if (form.style === "振" && home) return (board.movingType(m) === ROOK && fileOf(to) !== target) || from === squareOf("2g");
    return form.style === "居" && board.movingType(m) === ROOK && fileOf(to) >= 4 && rankOf(to) > 5;
  };
  const steps = new Map<M, Idea>();
  for (const [i, m] of legal.entries()) {
    const idea = shaping.steps.get(m);
    if (!idea && habit[i] < COMMON) continue;
    const push = idea ? (idea.firm ? FIRM : PLANNED) + 0.2 * Math.log(idea.weight) : (against(m) ? -FIRM : 0) + (shaping.breaks.has(m) ? -PLANNED : 0);
    steps.set(m, { weight: habit[i] * Math.exp(push), why: idea?.why ?? "この形でよく指される手", firm: idea?.firm });
  }
  shaping.steps = steps;
}

/** どれかの囲いで、玉と金銀が収まる場所 */
const CASTLE_PLACES: Record<Style, Set<number>> = {
  居: new Set(FORTS.filter((f) => f.style === "居").flatMap((f) => [...f.places])),
  振: new Set(FORTS.filter((f) => f.style === "振").flatMap((f) => [...f.places])),
};
