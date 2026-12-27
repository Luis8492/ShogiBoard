import { batch, computed, signal } from "@preact/signals";
import {
  Color,
  JishogiDeclarationResult,
  JishogiDeclarationRule,
  Move,
  type Node,
  Position,
  Record as ShogiRecord,
  SpecialMoveType,
  isKnownSpecialMove,
  judgeJishogiDeclaration,
  reverseColor,
} from "tsshogi";
import { getLevel, pickMove, searchPlan } from "../engine/levels";
import { type LoadedEngine, loadEngine } from "../engine/loader";
import { type Job, Scheduler } from "../engine/scheduler";
import type { SearchResult } from "../engine/usi";
import {
  type SavedGame,
  type Settings,
  loadGame,
  loadSettings,
  saveGame,
  storeSettings,
} from "./storage";
import {
  children,
  deserializeTree,
  enginePosition,
  hasLegalMove,
  isStart,
  isTerminal,
  nodeData,
  pathTo,
  playerNames,
  serializeTree,
  setPlayerNames,
  signOf,
} from "./tree";

const ANALYSIS_MULTIPV = 3;
/** 弱いレベルは一瞬で指し終わるので、指し手を見失わない程度の間を置く */
const MIN_THINK_MS = 600;
/** 王手をかけられたとき。すぐ指すと、盤に出す「王手」の表示が途中で切れる */
const MIN_THINK_CHECKED_MS = 1200;
const SAVED_PV_LENGTH = 20;

export interface MatchConfig {
  human: Color;
  level: number;
}

// ---- 状態 ----

/** Record は破壊的に更新されるので、変更のたびに rev を進めて再描画させる */
const rev = signal(0);
export const record = signal(new ShogiRecord());
/** play: 相手AIが応手する / review: 自由に動かせる（AIは指さない） */
export const mode = signal<"play" | "review">("review");
export const config = signal<MatchConfig | null>(null);
/** 対局の途中で前の局面などを見ているとき、対局が進んでいる局面 */
export const liveNode = signal<Node | null>(null);
export const flipped = signal(false);
/** 対局が終わった直後に大きく出す勝敗。閉じるか、次の操作をすると消える。 */
export const outcome = signal<{ kind: "win" | "lose" | "draw"; reason: string } | null>(null);
export const settings = signal<Settings>(
  loadSettings({
    analysisNodes: 4_000_000,
    showEval: true,
    evalUnit: "rate",
    showGraph: false,
    aiResigns: true,
  }),
);
export const engineState = signal<
  { kind: "loading" } | { kind: "ready" } | { kind: "error"; message: string }
>({ kind: "loading" });

/** 保存先のID。null の間は自動保存しない。 */
let gameId: string | null = newId();
let createdAt = Date.now();
/** 待ったの後は、指し直した方を本譜（先頭の分岐）にする */
let promoting = false;
/** AIの指し手が決まり、表示の間を置いているとき */
let pendingAi: { node: Node; timer: ReturnType<typeof setTimeout> } | null = null;

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const current = computed(() => {
  rev.value;
  return record.value.current;
});

export const aiTurn = computed(
  () =>
    mode.value === "play" &&
    config.value !== null &&
    !isTerminal(current.value) &&
    current.value.nextColor !== config.value.human,
);

/** 再描画のために rev を購読する。Record の中身を読むコンポーネントの先頭で呼ぶ。 */
export const useRecord = (): ShogiRecord => {
  rev.value;
  return record.value;
};

function changed(): void {
  outcome.value = null;
  rev.value++;
  poke();
  scheduleSave();
}

// ---- エンジン ----

const ANALYSIS_HASH_MB = 32;
const PLAYER_HASH_MB = 8;

let engines: LoadedEngine[] = [];
let schedulers: Scheduler[] = [];

function poke(): void {
  for (const s of schedulers) s.poke();
}

/**
 * 解析用と対局用に、エンジンを別々に動かす。
 * 1つを使い回すと、指すたびに解析が打ち切られてそれまでの読みが無駄になり、対局中に解析が進まない。
 */
export async function startEngine(): Promise<void> {
  for (const s of schedulers) s.close();
  for (const e of engines) e.terminate();
  schedulers = [];
  engines = [];
  analyzingNode = null;
  cancelPendingAi();
  engineState.value = { kind: "loading" };
  if (!globalThis.crossOriginIsolated) {
    engineState.value = {
      kind: "error",
      message: "このブラウザではエンジンを動かせません（SharedArrayBuffer が無効です）",
    };
    return;
  }
  try {
    const analyst = await loadEngine(ANALYSIS_HASH_MB);
    engines = [analyst];
    let player: LoadedEngine | null = null;
    try {
      player = await loadEngine(PLAYER_HASH_MB);
      engines.push(player);
    } catch (e) {
      // メモリの少ない端末では2つ目を確保できないことがある。遅くはなるが、1つで両方をこなす。
      console.warn("対局用のエンジンを起動できないため、解析用と兼用します", e);
    }
    engineState.value = { kind: "ready" };
    schedulers = player
      ? [
          new Scheduler(player.client, nextAiJob, engineFailed),
          new Scheduler(analyst.client, nextAnalysisJob, engineFailed),
        ]
      : [new Scheduler(analyst.client, () => nextAiJob() ?? nextAnalysisJob(), engineFailed)];
  } catch (e) {
    engineFailed(e);
  }
}

function engineFailed(e: unknown): void {
  console.error(e);
  engineState.value = {
    kind: "error",
    message: `エンジンを起動できませんでした: ${e instanceof Error ? e.message : String(e)}`,
  };
}

function nextAiJob(): Job | null {
  const node = current.peek();
  return aiTurn.peek() && pendingAi?.node !== node ? aiJob(node) : null;
}

/** 解析を始めて、まだ終わっていない局面 */
let analyzingNode: Node | null = null;

/**
 * 次に解析する局面。表示中の局面 → そこから遡った局面 → 残り、の順。
 *
 * どの局面も設定された量だけ読み、読み終えたら時間が余ってもそれ以上は読まない。
 * 対局中に間に合わなかった局面は未解析のまま残り、対局後に続きを読む。
 * 浅い仮の答えを先に出すと、後から評価が変わって混乱のもとになるので、そうはしない。
 */
function nextAnalysisJob(): Job | null {
  const node = current.peek();
  // 対局中は、手が進んでも読みかけの局面を最後まで読む。検討中は、見ている局面を優先する。
  const unfinished =
    mode.peek() === "play" && analyzingNode && needsAnalysis(analyzingNode) ? analyzingNode : null;
  const target = unfinished ?? nearestUnanalyzed(node);
  return target && analysisJob(target, settings.peek().analysisNodes);
}

const needsAnalysis = (node: Node): boolean =>
  !isTerminal(node) &&
  (nodeData(node).analysis?.searched ?? 0) < settings.value.analysisNodes;

/** 表示中の局面に近いところから遡り、次に残り全部（先の手や分岐）を見る */
function nearestUnanalyzed(node: Node): Node | null {
  for (const n of pathTo(node).reverse()) if (needsAnalysis(n)) return n;
  let found: Node | null = null;
  record.peek().forEach((n) => {
    if (!found && needsAnalysis(n)) found = n;
  });
  return found;
}

/** まだ解析が終わっていない局面の数（分岐も含む） */
export const remaining = computed(() => {
  rev.value;
  let count = 0;
  record.value.forEach((n) => {
    if (needsAnalysis(n)) count++;
  });
  return count;
});

/** 解析の対象になる局面の数（分岐も含む） */
export const analyzable = computed(() => {
  rev.value;
  let count = 0;
  record.value.forEach((n) => {
    if (!isTerminal(n)) count++;
  });
  return count;
});

/** この端末が1秒間に読む局面数。所要時間の目安を出すために使う。 */
export const nodesPerSecond = signal<number | null>(null);

function analysisJob(node: Node, nodes: number): Job {
  const data = nodeData(node);
  let startedAt = 0;
  return {
    key: `analyze:${data.id}:${nodes}`,
    position: enginePosition(record.peek(), node),
    sideSign: signOf(node.nextColor),
    multipv: ANALYSIS_MULTIPV,
    go: `nodes ${nodes}`,
    // ハッシュは消さない。隣の局面の読みを引き継ぐと、同じ量でも1手ほど深く読める
    onStart: () => {
      analyzingNode = node;
      startedAt = performance.now();
    },
    onUpdate: (snapshot) => {
      data.live = snapshot;
      throttledRender();
    },
    onDone: (result, aborted) => {
      if (aborted) return;
      analyzingNode = null;
      const seconds = (performance.now() - startedAt) / 1000;
      // 詰みなどですぐ終わった局面は、速さの目安にならない
      if (seconds > 0.5) {
        const speed = result.nodes / seconds;
        const old = nodesPerSecond.peek();
        nodesPerSecond.value = old ? old * 0.8 + speed * 0.2 : speed;
      }
      data.analysis = {
        depth: result.depth,
        nodes: result.nodes,
        lines: result.lines.map((l) => ({ ...l, pv: l.pv.slice(0, SAVED_PV_LENGTH) })),
        searched: nodes,
      };
      delete data.live;
      rev.value++;
      scheduleSave();
    },
  };
}

let renderTimer: ReturnType<typeof setTimeout> | null = null;
function throttledRender(): void {
  renderTimer ??= setTimeout(() => {
    renderTimer = null;
    rev.value++;
  }, 200);
}

function aiJob(node: Node): Job {
  const { level: levelId } = config.peek()!;
  const level = getLevel(levelId);
  const plan = searchPlan(level, node.ply);
  const sideSign = signOf(node.nextColor);
  const startedAt = Date.now();
  return {
    key: `move:${nodeData(node).id}:${levelId}`,
    position: enginePosition(record.peek(), node),
    sideSign,
    multipv: plan.multipv,
    go: plan.go,
    // 前の手の読みを引き継ぐと、レベルごとの強さが安定しない
    clearHash: true,
    onDone: (result, aborted) => {
      if (aborted || !aiTurn.peek() || current.peek() !== node) return;
      const minimum = record.peek().position.checked ? MIN_THINK_CHECKED_MS : MIN_THINK_MS;
      const wait = Math.max(0, minimum - (Date.now() - startedAt));
      pendingAi = {
        node,
        timer: setTimeout(() => {
          pendingAi = null;
          applyAiMove(result, plan.temperature, sideSign);
        }, wait),
      };
    },
  };
}

function applyAiMove(result: SearchResult, temperature: number, sideSign: 1 | -1): void {
  const best = result.lines[0];
  const sees_loss = best?.mate !== undefined && best.cp * sideSign < 0;
  if (result.bestmove === "win") {
    finish(SpecialMoveType.ENTERING_OF_KING);
  } else if (result.bestmove === "resign" || (sees_loss && settings.peek().aiResigns)) {
    finish(SpecialMoveType.RESIGN);
  } else {
    const move = record.peek().position.createMoveByUSI(pickMove(result, temperature, sideSign));
    if (move && record.peek().position.isValidMove(move)) appendMove(move);
    else finish(SpecialMoveType.RESIGN);
  }
}

function cancelPendingAi(): void {
  if (pendingAi) clearTimeout(pendingAi.timer);
  pendingAi = null;
}

// ---- 対局の操作 ----

export function newGame(match: MatchConfig, initialSfen: string): void {
  const rec = new ShogiRecord(Position.newBySFEN(initialSfen)!);
  const ai = `やねうら王 Lv${match.level}`;
  const humanIsBlack = match.human === Color.BLACK;
  setPlayerNames(rec, humanIsBlack ? "あなた" : ai, humanIsBlack ? ai : "あなた");
  replaceRecord(rec, { match, playing: true });
}

/** 表示中の局面から対局を始める。元の手順は分岐として残る。 */
export function playFromHere(match: MatchConfig): void {
  cancelPendingAi();
  batch(() => {
    if (isTerminal(record.value.current)) record.value.goBack();
    config.value = match;
    mode.value = "play";
    liveNode.value = null;
    flipped.value = match.human === Color.WHITE;
    promoting = false;
    changed();
  });
  finishIfOver();
}

export function openRecord(rec: ShogiRecord): void {
  replaceRecord(rec, { match: null, playing: false });
}

function replaceRecord(rec: ShogiRecord, opts: { match: MatchConfig | null; playing: boolean }): void {
  flushSave();
  cancelPendingAi();
  analyzingNode = null;
  gameId = newId();
  createdAt = Date.now();
  promoting = false;
  batch(() => {
    record.value = rec;
    config.value = opts.match;
    mode.value = opts.playing ? "play" : "review";
    liveNode.value = null;
    flipped.value = opts.match?.human === Color.WHITE;
    changed();
  });
}

/** 盤を触って動かせる側。null なら動かせない。 */
export const movable = computed((): Color | null => {
  const turn = current.value.nextColor;
  // 対局中は、前の局面を見ているときも含めて自分の手番だけ。対局していなければ両方動かせる。
  if (mode.value === "review" && !liveNode.value) return turn;
  return turn === config.value?.human ? turn : null;
});

/** 盤を触って指した手 */
export function playMove(move: Move): void {
  if (movable.value !== move.color) return;
  const live = liveNode.value;
  if (!live) return appendMove(move);

  const next = pathTo(live).find((n) => n.prev === current.value);
  if (next?.move instanceof Move && next.move.equals(move)) return goto(next);
  // 対局の途中で前の局面に戻り、違う手を指した。待ったと同じく、そこから対局を続ける。
  batch(() => {
    liveNode.value = null;
    mode.value = "play";
    promoting = true;
    appendMove(move);
  });
}

function appendMove(move: Move): void {
  const rec = record.peek();
  if (!rec.append(move)) return;
  gameId ??= newId();
  if (promoting && mode.peek() === "play") {
    while (rec.swapWithPreviousBranch());
    // 以前の手順をなぞっている間は続け、新しい手順に入ったら終わり
    if (!rec.current.next) promoting = false;
  }
  changed();
  finishIfOver();
}

function finishIfOver(): void {
  if (mode.peek() !== "play") return;
  const rec = record.peek();
  if (!hasLegalMove(rec.position)) {
    finish(SpecialMoveType.MATE);
  } else if (rec.repetition) {
    const checker = rec.perpetualCheck;
    finish(
      checker === null
        ? SpecialMoveType.REPETITION_DRAW
        : checker === rec.position.color
          ? SpecialMoveType.FOUL_LOSE
          : SpecialMoveType.FOUL_WIN,
    );
  }
}

function finish(type: SpecialMoveType): void {
  cancelPendingAi();
  batch(() => {
    record.value.append(type);
    mode.value = "review";
    liveNode.value = null;
    promoting = false;
    changed();
    const winner = winnerOf(record.value.current);
    outcome.value = {
      kind: winner === null ? "draw" : winner === config.value?.human ? "win" : "lose",
      reason: `${record.value.current.displayText}・${record.value.current.ply - 1}手`,
    };
  });
}

/** 自分の手番でだけ投了できる（相手の手番で記録すると、相手が投了したことになるため） */
export function resign(): void {
  if (mode.value === "play" && !aiTurn.value) finish(SpecialMoveType.RESIGN);
}
export const declareWin = (): void => finish(SpecialMoveType.ENTERING_OF_KING);

export const canDeclareWin = (): boolean => {
  const position = record.value.position;
  return (
    mode.value === "play" &&
    !aiTurn.value &&
    judgeJishogiDeclaration(JishogiDeclarationRule.GENERAL27, position, position.color) ===
      JishogiDeclarationResult.WIN
  );
};

/** 待ったで戻る先。直前の自分の手番。 */
function takeBackTarget(): Node | null {
  const match = config.value;
  if (mode.value !== "play" || !match) return null;
  for (let n = current.value.prev; n; n = n.prev) if (n.nextColor === match.human) return n;
  return null;
}

export const canTakeBack = computed(() => takeBackTarget() !== null);

/** 待った。戻した手順は消さず、分岐として残す。 */
export function takeBack(): void {
  const target = takeBackTarget();
  if (!target) return;
  cancelPendingAi();
  record.value.gotoNode(target);
  promoting = true;
  changed();
}

// ---- 棋譜の移動 ----

/** 対局中に他の局面へ移ると、相手は待つ。元の局面に戻るか、違う手を指すと対局が続く。 */
export function goto(node: Node): void {
  if (node === record.value.current) return;
  if (node === liveNode.value) return returnToLive();
  batch(() => {
    if (mode.value === "play") {
      cancelPendingAi();
      liveNode.value = record.value.current;
      mode.value = "review";
    }
    record.value.gotoNode(node);
    changed();
  });
}

export function returnToLive(): void {
  const node = liveNode.value;
  if (!node) return;
  batch(() => {
    record.value.gotoNode(node);
    liveNode.value = null;
    mode.value = "play";
    changed();
  });
}

export function step(delta: 1 | -1): void {
  const node = record.value.current;
  const next = delta < 0 ? node.prev : activeChild(node);
  if (next) goto(next);
}

const activeChild = (node: Node): Node | null =>
  children(node).find((n) => n.activeBranch) ?? node.next;

/** 読み筋を棋譜に分岐として加える。表示中の局面は変えない。 */
export function addPvBranch(base: Node, pv: string[]): void {
  const rec = record.value;
  const back = rec.current;
  rec.gotoNode(base);
  const added: string[] = [];
  for (const usi of pv) {
    const move = rec.position.createMoveByUSI(usi);
    if (!move || !rec.append(move)) break;
    added.push(usi);
  }
  rec.gotoNode(back);
  if (added.length) (nodeData(base).addedPvs ??= []).push(added);
  gameId ??= newId();
  changed();
}

export function promoteToMain(node: Node): void {
  const rec = record.value;
  const back = rec.current;
  for (let n: Node | null = node; n && !isStart(n); n = n.prev) {
    rec.gotoNode(n);
    while (rec.swapWithPreviousBranch());
  }
  rec.gotoNode(back);
  changed();
}

/** その手以降を削除する。対局の続きが含まれる場合は対局も終わる。 */
export function removeBranch(node: Node): void {
  const parent = node.prev;
  if (!parent) return;
  const rec = record.value;
  const back = pathTo(rec.current).includes(node) ? parent : rec.current;
  if (liveNode.value && pathTo(liveNode.value).includes(node)) liveNode.value = null;
  analyzingNode = null;
  rec.gotoNode(node);
  rec.removeCurrentMove();
  rec.gotoNode(back);
  changed();
}

// ---- 終局の表示 ----

const LOSER_TO_MOVE = [
  SpecialMoveType.RESIGN,
  SpecialMoveType.MATE,
  SpecialMoveType.TIMEOUT,
  SpecialMoveType.FOUL_LOSE,
];
const WINNER_TO_MOVE = [SpecialMoveType.FOUL_WIN, SpecialMoveType.ENTERING_OF_KING];

/** 終局した局面の勝者。引き分けや中断なら null */
function winnerOf(node: Node): Color | null {
  const { move } = node;
  if (move instanceof Move || !isKnownSpecialMove(move)) return null;
  if (LOSER_TO_MOVE.includes(move.type)) return reverseColor(node.nextColor);
  if (WINNER_TO_MOVE.includes(move.type)) return node.nextColor;
  return null;
}

export function resultText(node: Node): string | null {
  if (!isTerminal(node)) return null;
  const winner = winnerOf(node);
  if (!winner) return node.displayText;
  return `${node.displayText}・${winner === Color.BLACK ? "先手" : "後手"}の勝ち`;
}

// ---- 設定 ----

export function updateSettings(patch: Partial<Settings>): void {
  settings.value = { ...settings.value, ...patch };
  storeSettings(settings.value);
  poke();
}

// ---- 保存 ----

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(flushSave, 1000);
}

export function flushSave(): void {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const rec = record.peek();
  if (!gameId || !rec.first.next) return;
  const live = liveNode.peek();
  const match = config.peek();
  const [black, white] = playerNames(rec);
  const game: SavedGame = {
    id: gameId,
    title: `${black} 対 ${white}`,
    createdAt,
    updatedAt: Date.now(),
    moves: rec.length,
    config: match && { human: match.human, level: match.level },
    playing: mode.peek() === "play" || live !== null,
    tree: serializeTree(rec, live ?? rec.current),
  };
  void saveGame(game).catch((e) => console.error("棋譜を保存できませんでした", e));
  rememberLast(gameId);
}

function rememberLast(id: string): void {
  try {
    localStorage.setItem("lastGame", id);
  } catch {
    // 保存できなくても続行する
  }
}

export function openSaved(game: SavedGame): void {
  flushSave();
  cancelPendingAi();
  analyzingNode = null;
  gameId = game.id;
  createdAt = game.createdAt;
  promoting = false;
  batch(() => {
    record.value = deserializeTree(game.tree);
    config.value = game.config && { human: game.config.human as Color, level: game.config.level };
    mode.value = game.playing && game.config ? "play" : "review";
    liveNode.value = null;
    flipped.value = game.config?.human === Color.WHITE;
    outcome.value = null;
    rev.value++;
  });
  poke();
  rememberLast(game.id);
}

/** 前回開いていた棋譜を復元する。スマホではタブがよく破棄されるため、対局中でも続きから指せるようにする。 */
export async function restoreLast(): Promise<boolean> {
  try {
    const id = localStorage.getItem("lastGame");
    const game = id ? await loadGame(id) : undefined;
    if (!game) return false;
    openSaved(game);
    return true;
  } catch (e) {
    console.error("前回の棋譜を復元できませんでした", e);
    return false;
  }
}

/** いま開いている棋譜が保存一覧から消されたとき、続きを指すまでは自動保存で復活させない */
export function forgetIfCurrent(id: string): void {
  if (id !== gameId) return;
  gameId = null;
  createdAt = Date.now();
}
