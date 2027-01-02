// 人間風の指し手選び。エンジンの読みで手の損を調べ、人がその手を指す確率で選ぶ。
//
//   1. エンジンに読ませて、それぞれの手の値打ちを得る。
//   2. 自分の手を足切りして、検討する手を選ぶ（sight.ts の shortlist）。
//   3. 検討する手を1手ずつ読み直して、損を確かめる。
//   4. 検討する手から、目につく手ほど、損の小さい手ほど高い確率で、1手を選ぶ（sight.ts の desires）。
//   5. 選んだ手の先を読んで、相手の応手の予想と、次に指すつもりの手を覚える。
//
// 詰みは、手数で決まる。その一手で読み切れる手数までの詰みは必ず見え、それより長い詰みは、詰みだと知らないときの値に置き換える。
// すべての手を検討し、わずかな損も避け、どんな詰みも読み切れれば、エンジンの最善手だけを指す。
// 知っている形や手筋は、手を選ぶのではなく、目の行きやすさを変える。
import { Board, type M, type Side, ROOK, moveToUsi, toOf, usiToMove } from "./board.ts";
import { MACHINE_LIKE, MACHINE_LIKE_FROM, featuresOfBlunder, machineLikeness, sceneOf } from "./blunder.ts";
import { type Flow, type Gaze, gazeAt, leanOf } from "./gaze.ts";
import { type Aim, type Habits, type RookPlan, bandOf, nextAim, nextRook, readHabits, rookOf } from "./habit.ts";
import { IDEAS } from "./ideas.ts";
import { trailOf } from "./impression.ts";
import { BUILDING_PLIES, COMMON, type Idea, type Shaping, isStandard, repliesTo, shapingFor } from "./plans.ts";
import { OUTLOOK_PLIES, collapses, swingLoss } from "./outlook.ts";
import { type Profile, mixAt } from "./profile.ts";
import { isBigTarget, leaves, threatAfter } from "./threat.ts";
import { BLUNDER, DECIDED, MATE, PIECE, type Seen, desires, glanceOf, hopeOf, oddsOf, pressWeight, reachOf, shortlist, slipOf, worthOf } from "./sight.ts";

/** 読む量。候補の数と、go コマンドの引数。 */
const ROOT = { multipv: 40, go: "nodes 150000" };
/** 今の局面に詰みがあるかを確かめる読み */
const SPOT = { multipv: 1, go: "nodes 60000" };
/** 検討する手の値打ち。並べて比べる読みは1手あたりが浅いので、1手ずつ読み直して、2つの読みを平均する */
const CHECK = { multipv: 1, go: "nodes 12000" };
/** 指すと決めた手の先の、相手の応手と、その次の自分の手 */
const REPLY = { multipv: 12, go: "nodes 15000" };
const FOLLOW = { multipv: 8, go: "nodes 6000" };
/** 検討する手それぞれの後の、相手の応手を並べる読み。相手の損の見込み（sight.ts の slipOf）に使う */
const PRESS = { multipv: 8, go: "nodes 40000" };
/** 相手の損の見込みを当てにする重み（sight.ts の pressWeight）がこれより小さい形勢では、相手の応手を読まない */
const MIN_PRESS = 0.05;
/** 読み切れない詰みの先が、詰みだと知らなければどう見えるかを確かめる、浅い読み */
const CALM = { multipv: 8, go: "depth 3" };
/** 詰まされる筋を、何手先までたどって確かめるか */
const MAX_CALM = 6;
/** 次に指すつもりの手を覚えておく、相手の応手の数 */
const MAX_REPLIES = 3;
/** 悪手の割合を数えるときの、評価値の上限。大差がついた局面の、大きすぎる値の差を数えないため */
const CAP = 5000;
/** 思い浮かんだ駒組みの手は、ほかの手がこれより良く見えない限り、比べずに指す（許す損 allow に対する割合） */
const ROUTINE = 0.55;
/** 駒がぶつかっているときは、読みを優先する */
const ROUTINE_IN_CLASH = 0.1;
/** 駒組みの手どうしでは、これだけ悪く見えると選ばれる割合がおよそ1/3になる（allow に対する割合） */
const EASE = 0.2;
/** 組んだ囲いを崩す手を嫌う度合い。これだけ目が行きにくいとみなす。人が崩す手を指した回数に合わせた値 */
const BREAK = 0.45;
/** 並べなかった手は、並べた中でいちばん悪い手より少し悪いとみなす */
const UNLISTED = 0.02;
/** 良い順の手と、手番側から見た評価値 */
export type Ranking = [usi: string, cp: number][];

export interface ThinkRequest {
  /** 開始局面のSFEN */
  start: string;
  /** そこからの指し手（USI） */
  moves: string[];
  profile: Profile;
  /** 対局ごとに決めた 0〜1 の数。戦型の好みに使うので、1局の間は変えない。 */
  taste: number;
  /** 局面（position コマンドの引数）を読んで、良い手を順に並べる。 */
  search: (position: string, multipv: number, go: string) => Promise<Ranking>;
  /** 前の手番で考えたこと（Thought.memory）。渡さなければ、白紙から考える */
  memory?: Memory;
  /**
   * 相手の直前の手の損（評価値）。渡さなければ、前の手番の読み（memory.value）と今の読みの差から見積もる。
   * 人の対局の局面を指させて測るときに、採点で分かっている値を渡す
   */
  swing?: number;
  /** false なら、選んだ手の先を読まない（応手の予想と、次の手番への記憶が付かない。この手番で選ぶ手は変わらない）。同じ局面を何度も指させて測るときに使う */
  foresee?: boolean;
  /**
   * 40手目までの手の選び方。省けば "learned-rook"。"usual" なら、手書きの型や定跡を使う「いつもの駒組み」（setups.ts、plans.ts）で選ぶ。
   * "learned" なら、手書きの型や定跡ではなく「学んだ序盤」で選ぶ。中盤と同じ式に、人がその手を指す割合の項を足す（habit.ts、docs/opening-likeness.md）。
   * "learned-rook" は、それに加えて、飛車を振るか、どの筋へ振るかを、対局の初めに taste で1つ決め、そのつもりで指す人の割合を使う。
   * 振る手はエンジンから見ると損でも、振ると決めた人の割合が高いので、選ばれやすくなる。
   * "learned-rook-review" は、決めたつもりを、手番ごとに盤を見て見直す。その筋へ振る人が減る局面になれば、減った分だけあきらめる。
   * 平手でない対局では、どれを渡しても "usual" と同じ（棋譜から学んだモデルは、平手しか知らない）
   */
  opening?: "usual" | "learned" | "learned-rook" | "learned-rook-review";
  /** 学んだ序盤での、玉の行き先（手番の側から見たマス）。渡さなければ、今の盤から引く。人の対局の局面で測るときに、その人が実際に囲ったマスを渡す */
  aim?: number;
  /** 学んだ序盤での、飛車の筋のつもり（habit.ts の ROOKS）。測るときに、その人が実際に振った筋を渡す */
  rook?: number;
  /** 検討している手それぞれの、式の部品を受け取る。重みを求めるときに使う。詰みを読み切ったときや、駒組みの手だけから選んだときは、呼ばない */
  inspect?: (parts: Part[]) => void;
  random?: () => number;
}

/** 検討している手1つの、指したさの式（sight.ts の desires）の部品 */
export interface Part {
  usi: string;
  /** 目の行きやすさ */
  gaze: number;
  /** いちばん良い手との、値打ちの差 */
  loss: number;
  /** 検討している手のうち、悪手の割合 */
  blunders: number;
  seen: Seen;
  /** 学んだ序盤での、人がその手を指す割合 */
  habit?: number;
  /** 学んだ序盤での、決めた飛車の筋の人の盤に、どれだけ近づくか（habit.ts の toward）。筋を決めていなければ、なし */
  toward?: number;
  /** この手を指す確率 */
  chance: number;
}

/**
 * 次の手番へ持ち越す、読み筋の記憶。相手が読んだとおりに応じたら、そこで指すつもりだった手は、探さなくても思い出せる。
 * 手順が食い違えば（待った、別の対局）、使わない。
 */
export interface Memory {
  /** 覚えたときの手順。自分の指した手まで（USI を空白で区切る） */
  line: string;
  /** 相手の応手ごとの、その次に指すつもりだった手 */
  plans: Record<string, string>;
  /** 指した手の後の形勢を、どう見ていたか（自分から見た評価値）。次の手番で、相手の手が悪手だったかを見積もるのに使う */
  value?: number;
  /** 学んだ序盤での、玉の行き先 */
  aim?: Aim;
  /** 学んだ序盤での、見直している飛車の筋のつもり */
  rook?: RookPlan;
}

export interface Candidate {
  usi: string;
  /** 本人にはどう見えているか（worthOf の値）。本当の値と違うのは、詰みを読み切れていないときだけ */
  seems: number;
  /** 本当の値 */
  truth: number;
  /** この手を指す確率 */
  chance: number;
  /** 目につく順位。合法手の中で何番目か（1から） */
  eyeRank: number;
  /** 検討した理由になりうる知識（格言・手筋・定跡・目指す形） */
  ideas: string[];
  /** 予想している相手の応手。指した手にだけ付ける */
  expects?: string;
  /** 今動いた駒を取る手など、すぐ目に入る理由があれば、それ（棋譜のコメント用） */
  seenBy?: string;
}

export interface Thought {
  /** 指す手。合法手がなければ "resign" */
  usi: string;
  /** 目指している戦法と囲い */
  strategy: string;
  castle: string;
  /** 検討した手。指した手が先頭で、あとは指す確率の高い順。 */
  candidates: Candidate[];
  /** 検討しなかった手のうち、指した手より本当は良かったもの。良い順。 */
  missed: string[];
  /** AI らしい悪手として外した手と、その AI らしさ（0〜1）。AI らしい順。late は、検討して読み直した後で外した手（ほかは、足切りの前）。 */
  barred?: { usi: string; like: number; late?: boolean }[];
  /** どう指しても負けだと分かったか */
  hopeless: boolean;
  /** 前の手番から覚えていた、指すつもりの手 */
  remembers?: string;
  /** 覚えていなければ、その手は検討しなかったか */
  recalled?: boolean;
  /** 次の手番へ持ち越す記憶 */
  memory?: Memory;
}

/** 棋譜から学んだ割合が高くて、思い浮かんだ手に付ける理由 */
const FAMILIAR = "この形でよく指される手";

/** 人が考えるくらいの時間（ミリ秒）。覚えた手や、よく指される手は早く、迷う局面では長い。 */
export function pauseFor(thought: Thought, random: () => number = Math.random): number {
  const [first] = thought.candidates;
  const torn = Math.max(0, ...thought.candidates.map((c) => c.chance)) < 0.35;
  const routine = first?.ideas.some((x) => x === FAMILIAR || x.startsWith("定跡") || x.startsWith("駒組み"));
  const [min, max] = routine ? [700, 1800] : torn ? [2000, 6000] : [1000, 3500];
  return min + (max - min) * random();
}

/** 読み切れない詰みを置き換えた後の値と、読み切った詰みの手 */
interface Sober {
  ranking: Ranking;
  sure: Set<string>;
}

/** 1つの局面の合法手と、その値打ち */
interface View {
  usi: string[];
  worth: number[];
  /** 手番側から見た評価値 */
  cp: number[];
  looks: Gaze[];
}

export async function think(request: ThinkRequest): Promise<Thought> {
  const { profile, random = Math.random } = request;
  const { sight } = profile;
  const lean = leanOf(profile.rating);
  const board = Board.fromSfen(request.start);
  const moves = request.moves.map(usiToMove);
  const trail = trailOf(board, moves, (moves.length % 2 ? -board.side : board.side) as Side);
  for (const m of moves.slice(0, -1)) board.do(m);
  // 直前の手が指される前の盤
  const prior = board.clone();
  if (moves.length) board.do(moves.at(-1)!);
  const nothing: Thought = { usi: "resign", strategy: "", castle: "", candidates: [], missed: [], hopeless: false };
  if (!board.hasLegalMove()) return nothing;

  const look = (line: M[], effort: { multipv: number; go: string }) => {
    const all = [...request.moves, ...line.map(moveToUsi)];
    return request.search(`sfen ${request.start}${all.length ? ` moves ${all.join(" ")}` : ""}`, effort.multipv, effort.go);
  };
  // この一手で読み切れる詰みの手数（今の局面から数える）。自分の詰みと相手の詰みは、別に決める
  const [reach, guard] = [reachOf(profile.mate, random()), reachOf(profile.threat, random())];
  /** depth 手先の局面の手番側から見た値 cp が、読み切れない詰みか */
  const unread = (cp: number, depth: number) => {
    if (Math.abs(cp) <= DECIDED) return false;
    const mine = cp > 0 === (depth % 2 === 0);
    return depth + MATE - Math.abs(cp) > (mine ? reach : guard);
  };
  /**
   * line の後の局面が、手番側にどう見えるか。浅く読み、読み切れない詰みの筋を除いた中で、いちばん良い値を返す。
   * どう指しても詰まされるなら、いちばん粘れる手の先を見る。どの手でも詰むなら、詰みは読めなくても大差だと分かる。
   */
  const calm = new Map<string, Promise<number>>();
  const feel = (line: M[]): Promise<number> => {
    const key = line.map(moveToUsi).join(" ");
    if (!calm.has(key)) {
      const value = async () => {
        const lines = (await look(line, CALM)).sort((a, b) => b[1] - a[1]);
        // もう詰んでいる局面は、そこまで目が行けば分かる
        if (!lines.length) return -MATE;
        const plain = lines.find(([, cp]) => !unread(cp, line.length));
        if (plain) return plain[1];
        const [usi, cp] = lines[0];
        if (cp > 0 || line.length >= MAX_CALM) return Math.sign(cp) * DECIDED;
        return -(await feel([...line, usiToMove(usi)]));
      };
      calm.set(key, value());
    }
    return calm.get(key)!;
  };
  /** 読み切れない詰みを、詰みだと知らないときの値に置き換える。読み切った詰みには印を付ける */
  const sober = async (line: M[], ranking: Ranking): Promise<Sober> => {
    const out: Sober = { ranking: [], sure: new Set() };
    for (const [usi, cp] of ranking) {
      const lost = unread(cp, line.length);
      if (cp > DECIDED && !lost) out.sure.add(usi);
      out.ranking.push([usi, lost ? -(await feel([...line, usiToMove(usi)])) : cp]);
    }
    return out;
  };
  const view = (at: Board, ranking: Ranking, flow: Flow): View => {
    const values = new Map(ranking);
    // 読みが打ち切られて何も並ばなければ、どの手も同じとみなす
    const worst = values.size ? Math.min(...values.values()) : 0;
    const legal = at.legalMoves();
    const usi = legal.map(moveToUsi);
    const cp = usi.map((u) => values.get(u) ?? worst);
    const worth = usi.map((u, i) => worthOf(cp[i]) - (values.has(u) ? 0 : UNLISTED));
    return { usi, worth, cp, looks: gazeAt(at, legal, { ...flow, lean }) };
  };
  /**
   * 手 list の中から選ぶとき、それぞれをどれだけ指したいか。dull は、手ごとに目の行きやすさを割り引く分。
   * seen は、手ごとの損の見え方。渡さなければ、駒の損は見ずに、評価値の差だけで決める（相手の応手を予想するとき）。
   * mind は、手の選び方の決め手。渡さなければ、いつもの sight
   */
  const wish = ({ looks, worth, cp }: View, list: number[], dull: (i: number) => number = () => 0, seen?: Seen[], mind = sight): number[] => {
    const [top, best] = [Math.max(...list.map((i) => worth[i])), Math.max(...list.map((i) => clip(cp[i])))];
    const blunders = blundersIn(cp, list);
    const how = seen ?? list.map((i) => ({ drop: best - clip(cp[i]), plain: 0, gives: false }));
    return desires(list.map((i) => looks[i].score - dull(i)), list.map((i) => top - worth[i]), blunders, mind, how);
  };
  /** 足切りで残った手を、指したい順に並べる */
  const likeliest = (at: View): number[] => {
    const kept = shortlist(at.looks.map((g) => g.score), at.worth, sight);
    const desire = wish(at, kept);
    return kept.map((i, k) => [i, desire[k]]).sort((a, b) => b[1] - a[1]).map(([i]) => i);
  };

  const [last, beforeLast] = [moves.at(-1) ?? null, moves.at(-2) ?? null];
  const ply = moves.length + 1;
  const ranking = await look([], ROOT);
  // 40手を並べる読みは、長い詰みを見つけにくい。詰みがあるかは、最善手だけを読んで確かめる
  const [spot] = await look([], SPOT);
  if (spot && spot[1] > DECIDED) {
    const at = ranking.findIndex(([usi]) => usi === spot[0]);
    if (at < 0) ranking.push(spot);
    else if (ranking[at][1] < spot[1]) ranking[at] = spot;
    ranking.sort((a, b) => b[1] - a[1]);
  }
  const way = isStandard(Board.fromSfen(request.start)) ? (request.opening ?? "learned-rook") : "usual";
  const learned = way !== "usual" && ply <= BUILDING_PLIES ? await learnedOpening() : null;
  const { strategy, castle, steps, breaks, clash } = learned ?? (await shapingAfterReading(request, moves, board, ranking));
  const { ranking: felt, sure } = await sober([], ranking);
  const root = view(board, felt, { ply, last, beforeLast, trail });
  // 読み切れなかった詰みも含めた、本当の値
  const exact = new Map(ranking);
  const truths = root.usi.map((usi, i) => (unread(exact.get(usi) ?? 0, 0) ? worthOf(exact.get(usi)!) : root.worth[i]));
  const gaze = root.looks.map((g) => g.score);
  // 評価値だけで選ぶAIのような悪手は、人は指さないので、足切りの前に外す。駒組みの手でも、覚えていた手でも、戻さない
  const barred = machineLike([...root.usi.keys()], profile.machineEarly ?? MACHINE_LIKE);
  const open = [...root.usi.keys()].filter((i) => !barred.has(i));
  const considered = new Set(shortlist(open.map((i) => gaze[i]), open.map((i) => root.worth[i]), sight).map((k) => open[k]));
  // 読み切った詰み、駒組みの続き、決まった受け答えは、足切りによらず思い浮かぶ
  root.usi.forEach((usi, i) => (sure.has(usi) || (steps.has(usiToMove(usi)) && !barred.has(i))) && considered.add(i));
  // 相手が読んだとおりに応じたら、そこで指すつもりだった手は覚えている
  const { memory } = request;
  const meant = memory && memory.line === request.moves.slice(0, -1).join(" ") ? root.usi.indexOf(memory.plans[request.moves.at(-1)!]) : -1;
  const intent = barred.has(meant) ? -1 : meant;
  const recalled = intent >= 0 && !considered.has(intent);
  if (intent >= 0) considered.add(intent);
  const reading = [...considered];

  // 検討する手を、1手ずつ読み直す。先に詰みを読み切っていれば、迷わないので確かめない
  const rereads = !reading.some((i) => root.cp[i] > DECIDED);
  /** 読み直したときの、相手のいちばん良い応手 */
  const answers = new Map<number, string>();
  if (rereads) {
    for (const i of reading) {
      const m = usiToMove(root.usi[i]);
      const [check] = await look([m], CHECK);
      if (check) answers.set(i, check[0]);
      if (!check || root.cp[i] < -DECIDED) continue;
      const hidden = unread(check[1], 1);
      const again = hidden ? -(await feel([m])) : -check[1];
      // 詰みだと分かれば、それがその手の値。そうでなければ、2つの読みを平均する
      root.cp[i] = Math.abs(again) > DECIDED ? again : (clip(root.cp[i]) + again) / 2;
      root.worth[i] = worthOf(root.cp[i]);
      if (hidden) truths[i] = worthOf(-check[1]);
      else if (!unread(exact.get(root.usi[i]) ?? 0, 0)) truths[i] = root.worth[i];
    }
  }
  // 読み直して悪手と分かった手にも、同じ式を当てて、くじの前に外す。値と最善手は、くじが使うもの（検討している手の中で比べる）
  const late = rereads ? machineLike(reading, profile.machineLate ?? MACHINE_LIKE) : new Map<number, number>();
  for (const i of late.keys()) considered.delete(i);
  const list = [...considered];

  const chances = await decide();
  const chosen = pick(chances, random());
  const outlook: Outlook = request.foresee === false ? { plans: {} } : await outlookOf(root.usi[chosen]);

  /** 手 among のうち、悪手（その中でいちばん良い手から BLUNDER 以上の損）で、AI らしさが limit を超える手と、その AI らしさ */
  function machineLike(among: number[], limit: number): Map<number, number> {
    const out = new Map<number, number>();
    const scene = last !== null && ply >= MACHINE_LIKE_FROM && limit < 1 ? sceneOf(prior, last) : null;
    if (!scene || !among.length) return out;
    const top = among.reduce((at, i) => (root.cp[i] > root.cp[at] ? i : at));
    const [best, high] = [usiToMove(root.usi[top]), clip(root.cp[top])];
    for (const i of among) {
      // 並べた読みにない手の値は、並んだ中でいちばん悪い手の値（view）
      const loss = high - clip(root.cp[i]);
      if (loss < BLUNDER || sure.has(root.usi[i])) continue;
      const like = machineLikeness(featuresOfBlunder(scene, usiToMove(root.usi[i]), best, loss, high, moves.length));
      if (like > limit) out.set(i, like);
    }
    return out;
  }

  /**
   * 手 among それぞれの、損の見え方（sight.ts の Seen）。
   * ひと目で分かる駒の損は、取って得る分から、指した後にいちばん得な取り方で取られる分を引いた値を、among の中でいちばん良い手と比べた差。
   */
  async function seenOf(among: number[]): Promise<Seen[]> {
    const side = board.side;
    const base = board.material() * side;
    const high = Math.max(...among.map((i) => clip(root.cp[i])));
    // 相手の損の見込みは、優勢なほど当てにする。当てにしない形勢では、読まない
    const presses = rereads && sight.press > 0 && pressWeight(high) >= MIN_PRESS;
    // 相手の直前の手でできた、飛車か角への当たり
    const threat = last !== null && sight.hang > 0 ? threatAfter(prior.clone(), last) : null;
    const big = threat !== null && isBigTarget(board, threat) ? threat : null;
    const rows: (Seen & { lack: number })[] = [];
    for (const i of among) {
      const m = usiToMove(root.usi[i]);
      const after = board.clone();
      after.do(m);
      const plain = after.material() * side - base - after.worstCapture(side);
      const replies = presses && after.hasLegalMove() ? view(after, await look([m], PRESS), { ply: ply + 1, last: m, beforeLast: last }) : null;
      const hope = replies ? hopeOf(slipOf(replies.looks.map((g) => g.score), replies.worth, replies.cp, sight), high) : undefined;
      const reply = answers.has(i) ? usiToMove(answers.get(i)!) : null;
      if (reply !== null && after.legalMoves().includes(reply)) after.do(reply);
      rows.push({ drop: high - clip(root.cp[i]), plain: 0, lack: plain, gives: after.material() * side - base <= -PIECE, hangs: big !== null && leaves(board, big, m), hope });
    }
    const most = Math.max(...rows.map((r) => r.lack));
    return rows.map(({ lack, ...r }) => ({ ...r, plain: r.drop > 0 ? Math.min(1, (most - lack) / Math.max(r.drop, 1)) : 0 }));
  }

  /**
   * 相手の直前の手が、悪手だったか。前の手番で見ていた形勢より、今の形勢が BLUNDER 以上良ければ、悪手だったとみる。
   * 悪手の直後は、とがめる手を見つけにくい（人が最善手を指す割合が、式の予想より低い）ので、損を避ける強さを下げる。
   */
  function gifted(among: number[]): boolean {
    const before = memory && memory.line === request.moves.slice(0, -1).join(" ") ? memory.value : undefined;
    const now = Math.max(...among.map((i) => clip(root.cp[i])));
    return (request.swing ?? (before === undefined ? 0 : now - before)) >= BLUNDER;
  }

  /** 学んだ序盤での、玉の行き先と、人がそれぞれの手を指す割合、必ず検討する手（決まった受け答えと、人がよく指す手） */
  async function learnedOpening() {
    const habits = await readHabits();
    const band = bandOf(profile.rating);
    const held = request.memory?.line === request.moves.slice(0, -1).join(" ") ? request.memory : undefined;
    const plan = way === "learned-rook-review" && request.rook === undefined ? reviewRook(habits, band, held?.rook) : undefined;
    const rook = request.rook ?? plan?.file ?? (way === "learned-rook" ? rookOf(band, request.taste) : undefined);
    const aim = request.aim === undefined ? nextAim(held?.aim, habits.kings(board, moves, band, rook), random) : undefined;
    const legal = board.legalMoves();
    const shares = habits.moves(board, moves, legal, band, { king: aim?.king ?? request.aim, rook });
    const habit = new Map(legal.map((m, i) => [moveToUsi(m), shares[i]]));
    const steps = new Map<M, Idea>();
    for (const [i, m] of legal.entries()) if (shares[i] >= COMMON) steps.set(m, { weight: shares[i], why: FAMILIAR });
    for (const [m, idea] of repliesTo(board, legal, last, last === null ? 0 : Math.abs(prior.cells[toOf(last)]))) steps.set(m, idea);
    const toward = rook === undefined ? undefined : (m: M) => habits.toward(board, moves, m, band, rook);
    return { strategy: "", castle: "", steps, breaks: new Set<M>(), clash: false, aim, rook: plan, habit, toward };
  }

  /** 飛車の筋のつもりを見直す。前の手番のものがなければ、好みで決めた筋を、初手の局面から持っていたとみなす */
  function reviewRook(habits: Habits, band: number, held?: RookPlan): RookPlan {
    const plan = held ?? { file: rookOf(band, request.taste), odds: Array.from(habits.rooks(Board.fromSfen(request.start), [], band)) };
    // 決めた筋に飛車がいる（振り終えた）あいだは、見直さない
    const at = (plan.file - 1) * 9;
    const camp = [6, 7, 8].map((rank) => (board.side === 1 ? at + rank : 80 - at - rank));
    if (plan.file > 0 && camp.some((sq) => board.cells[sq] === ROOK * board.side)) return plan;
    return nextRook(plan, habits.rooks(board, moves, band), random);
  }

  /** 検討している手それぞれを、指す確率 */
  async function decide(): Promise<Map<number, number>> {
    // 詰みだと分かった手があれば、いちばん短い詰みを指す（読み切れない手数でも、その先が詰んだ形なら、見れば分かる）
    const mates = list.filter((i) => root.cp[i] > DECIDED).sort((a, b) => root.cp[b] - root.cp[a]);
    if (mates.length) return new Map([[mates[0], 1]]);
    // 詰まされると読み切った手は、ほかに手があれば指さない
    const safe = list.filter((i) => root.cp[i] >= -DECIDED);
    const pool = learned ? commonOf(safe.length ? safe : list, learned.habit) : safe.length ? safe : list;
    const mind = gifted(pool) ? { ...sight, care: sight.care - sight.slack } : sight;
    if (learned) {
      // 序盤は損得の差が小さく、中盤の式だけでは形がまとまらない。人がその手を指す割合を足し、損と見た目の重みも、手数に合わせる
      const { habit, care, eye } = mixAt(profile.opening, ply);
      const seen = await seenOf(pool);
      const shares = pool.map((i) => learned.habit.get(root.usi[i])!);
      const toward = learned.toward && pool.map((i) => learned.toward!(usiToMove(root.usi[i])));
      const [top, blunders] = [Math.max(...pool.map((i) => root.worth[i])), blundersIn(root.cp, pool)];
      /** 損を避ける強さを times 倍したときの指したさ。capped なら、損を BLUNDER で頭打ちにする */
      const avoid = (times: number, capped: boolean) => {
        const cut = seen.map(({ drop }) => (capped && drop > BLUNDER ? BLUNDER / drop : 1));
        const how = { ...mind, eye: mind.eye * eye, care: mind.care * times, crowd: mind.crowd * times, plain: mind.plain * times, flat: mind.flat * times };
        return desires(pool.map((i) => gaze[i]), pool.map((i, k) => (top - root.worth[i]) * cut[k]), blunders, how, seen.map((s, k) => ({ ...s, drop: s.drop * cut[k] })));
      };
      // 大きな損（BLUNDER を超えた分）は、出だしでも中盤と同じだけ避ける
      const grave = Math.max(1, care);
      const [small, full, held] = [avoid(care, true), avoid(grave, false), avoid(grave, true)];
      return weigh(pool, small.map((d, k) => d + full[k] - held[k] + habit * Math.log(shares[k]) + profile.opening.plan * (toward?.[k] ?? 0)), seen, shares, toward);
    }
    // 駒組みの手がどれも悪くなければ、その中から選ぶ。はっきり良い手があるときや、駒がぶつかっているときは離れる
    const best = Math.max(...pool.map((i) => root.worth[i]));
    const step = (i: number) => steps.get(usiToMove(root.usi[i]));
    const routine = pool.filter((i) => step(i) && root.worth[i] >= best - profile.allow * (clash ? ROUTINE_IN_CLASH : ROUTINE));
    if (routine.length) {
      const odds = oddsOf(routine.map((i) => Math.log(step(i)!.weight) + root.worth[i] / Math.max(1e-6, EASE * profile.allow)));
      return new Map(routine.map((i, k) => [i, odds[k]]));
    }
    const seen = await seenOf(pool);
    return weigh(pool, wish(root, pool, (i) => (breaks.has(usiToMove(root.usi[i])) ? BREAK : 0), seen, mind), seen);
  }

  /** 学んだ序盤で、くじに入れる手。人がほとんど指さない手を外す。ただし、残る手のどれよりも、はっきり良い手は外さない */
  function commonOf(among: number[], habit: Map<string, number>): number[] {
    const usual = (i: number) => habit.get(root.usi[i])! >= profile.opening.floor;
    const kept = among.filter(usual);
    if (!kept.length) return among;
    const best = Math.max(...kept.map((i) => clip(root.cp[i])));
    return among.filter((i) => usual(i) || clip(root.cp[i]) >= best + BLUNDER);
  }

  /** 指したさを、指す確率に直す。式の部品を求められていれば、渡す */
  function weigh(pool: number[], desire: number[], seen: Seen[], habit?: number[], toward?: number[]): Map<number, number> {
    const odds = oddsOf(desire);
    if (request.inspect) {
      const top = Math.max(...pool.map((i) => root.worth[i]));
      const blunders = blundersIn(root.cp, pool);
      request.inspect(pool.map((i, k) => ({ usi: root.usi[i], gaze: gaze[i], loss: top - root.worth[i], blunders, seen: seen[k], habit: habit?.[k], toward: toward?.[k], chance: odds[k] })));
    }
    return new Map(pool.map((i, k) => [i, odds[k]]));
  }

  /** 選んだ手の先。相手も自分と同じ目で指すとみて、いちばん指しそうな応手と、その次に自分が指しそうな手を読む */
  async function outlookOf(usi: string): Promise<Outlook> {
    const m = usiToMove(usi);
    const after = board.clone();
    after.do(m);
    if (!after.hasLegalMove()) return { plans: {} };
    const { ranking: answers } = await sober([m], await look([m], REPLY));
    const replies = view(after, answers, { ply: ply + 1, last: m, beforeLast: last });
    const plans: Record<string, string> = {};
    const likely = likeliest(replies).slice(0, MAX_REPLIES);
    for (const r of likely) {
      const reply = usiToMove(replies.usi[r]);
      const then = after.clone();
      then.do(reply);
      if (!then.hasLegalMove()) continue;
      const next = view(then, (await sober([m, reply], await look([m, reply], FOLLOW))).ranking, { ply: ply + 2, last: reply, beforeLast: m });
      plans[replies.usi[r]] = next.usi[likeliest(next)[0]];
    }
    return { expects: replies.usi[likely[0]], plans };
  }
  const eyeRanks = new Map([...gaze.keys()].sort((a, b) => gaze[b] - gaze[a]).map((i, n) => [i, n + 1]));
  const candidates = list
    .sort((a, b) => +(b === chosen) - +(a === chosen) || (chances.get(b) ?? 0) - (chances.get(a) ?? 0) || root.worth[b] - root.worth[a])
    .map((i): Candidate => {
      const m = usiToMove(root.usi[i]);
      const glance = glanceOf(board, m, last, beforeLast);
      return {
        usi: root.usi[i],
        seems: root.worth[i],
        truth: truths[i],
        chance: chances.get(i) ?? 0,
        eyeRank: eyeRanks.get(i)!,
        ideas: [...(steps.has(m) ? [steps.get(m)!.why] : []), ...root.looks[i].ideas.map((n) => IDEAS[n].name)],
        expects: i === chosen ? outlook.expects : undefined,
        seenBy: i === intent ? "前の手番からのつもり" : glance ? (glance === "retakes" ? "今動いた駒を取る" : "動かした駒の続き") : undefined,
      };
    });
  const missed = [...root.usi.keys()].filter((i) => !considered.has(i) && !barred.has(i) && !late.has(i) && truths[i] > truths[chosen]).sort((a, b) => truths[b] - truths[a]).map((i) => root.usi[i]);
  return {
    usi: root.usi[chosen],
    // 学んだ序盤は、型を目指さない。41手目から後に、囲いを崩さないために当てはめた型は、目指した形ではないので、名前を出さない
    strategy: way === "usual" ? strategy : "",
    castle: way === "usual" ? castle : "",
    candidates,
    missed,
    barred: [...[...barred].map(([i, like]) => ({ usi: root.usi[i], like })), ...[...late].map(([i, like]) => ({ usi: root.usi[i], like, late: true }))].sort((a, b) => b.like - a.like),
    // 詰まされる手しかなく、それを読み切っているとき
    hopeless: Math.max(...root.worth) < worthOf(10 - MATE),
    remembers: intent >= 0 ? root.usi[intent] : undefined,
    recalled,
    memory: { line: [...request.moves, root.usi[chosen]].join(" "), plans: outlook.plans, value: clip(root.cp[chosen]), ...(learned?.aim && { aim: learned.aim }), ...(learned?.rook && { rook: learned.rook }) },
  };
}

interface Outlook {
  /** 相手がいちばん指しそうな応手 */
  expects?: string;
  /** 応手ごとの、その次に指すつもりの手 */
  plans: Record<string, string>;
}

const clip = (cp: number): number => Math.max(-CAP, Math.min(CAP, cp));

/** 手 list のうち、悪手（その中でいちばん良い手から BLUNDER 以上の損）の割合 */
function blundersIn(cp: number[], list: number[]): number {
  const best = Math.max(...list.map((i) => clip(cp[i])));
  return list.filter((i) => best - clip(cp[i]) >= BLUNDER).length / list.length;
}

/** 確率に従って1つを選ぶ。luck は 0〜1 の乱数 */
function pick(chances: Map<number, number>, luck: number): number {
  let [left, at] = [luck, -1];
  for (const [i, p] of chances) {
    if (p <= 0) continue;
    at = i;
    if ((left -= p) < 0) break;
  }
  return at;
}

/** 戦型の損は、いつまで気にするか。飛車を振ってしまえば、もう気にしない */
const SWING_PLIES = 24;
/** 囲いの先行きで、これより大きく損をするなら見送る（勝率）。崩れる囲いは経験と知識で分かるので、棋力によらない */
const CLEARLY_BAD = 0.1;
const MAX_VETOES = 4;

/**
 * 戦型と囲いを、読んで確かめてから決める。
 * 飛車を振る損が許せる幅を超えるか、囲いに向かうと崩れると分かれば、見送って別のものを選び直す。
 */
async function shapingAfterReading({ start, profile, taste, search, moves: usi }: ThinkRequest, moves: M[], board: Board, ranking: Ranking): Promise<Shaping> {
  const veto = new Set<string>();
  const plan = () => shapingFor(Board.fromSfen(start), moves, taste, profile.knowledge, undefined, veto);
  let shaping = plan();
  if (!ranking.length || moves.length >= OUTLOOK_PLIES || moves.length < 2) return shaping;
  const read = (line: string[], go: string, multipv = 1) => search(`sfen ${start} moves ${[...usi, ...line].join(" ")}`, multipv, go);
  const losses = new Map<string, number>();
  const failed = new Map<string, boolean>();
  for (let n = 0; n < MAX_VETOES; n++) {
    const { swing, castling, castle, width } = shaping;
    if (swing && moves.length < SWING_PLIES && !veto.has(swing.to)) {
      if (!losses.has(swing.to)) losses.set(swing.to, await swingLoss(swing.moves, ranking, read));
      if (losses.get(swing.to)! > profile.allow * width) {
        veto.add(swing.to);
        shaping = plan();
        continue;
      }
    }
    if (!castling.length || failed.has(castle)) break;
    failed.set(castle, await collapses(board, castling, ranking, profile.sees, CLEARLY_BAD, read));
    if (!failed.get(castle)) break;
    veto.add(castle);
    shaping = plan();
  }
  // どの囲いも間に合わないなら、囲うより目の前の戦いを読む
  if (failed.get(shaping.castle)) shaping.clash = true;
  return shaping;
}
