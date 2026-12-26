import { batch, computed, signal } from "@preact/signals";
import {
  Color,
  JishogiDeclarationResult,
  JishogiDeclarationRule,
  type Move,
  type Node,
  Position,
  Record as ShogiRecord,
  SpecialMoveType,
  isKnownSpecialMove,
  judgeJishogiDeclaration,
  reverseColor,
} from "tsshogi";
import { getLevel, pickMove, searchPlan } from "../engine/levels";
import { type LoadedEngine, defaultThreads, loadEngine } from "../engine/loader";
import { type Job, Scheduler } from "../engine/scheduler";
import type { SearchResult, SearchSnapshot } from "../engine/usi";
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
/** 表示中の局面は、他の局面の何倍まで深く読むか */
const FOCUS_FACTOR = 10;
/** 最初に全局面を浅く一巡するときの解析量（通常の何分の1か） */
const SKIM_DIVISOR = 10;
/** 弱いレベルは一瞬で指し終わるので、指し手を見失わない程度の間を置く */
const MIN_THINK_MS = 600;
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
/** 対局を中断して検討しているとき、戻る先の局面 */
export const liveNode = signal<Node | null>(null);
export const flipped = signal(false);
export const settings = signal<Settings>(
  loadSettings({ analysisNodes: 1_000_000, threads: defaultThreads(), showEval: true, aiResigns: true }),
);
export const engineState = signal<
  { kind: "loading" } | { kind: "ready" } | { kind: "error"; message: string }
>({ kind: "loading" });
/** いま解析中の局面 */
export const analyzing = signal<Node | null>(null);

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
  rev.value++;
  scheduler?.poke();
  scheduleSave();
}

// ---- エンジン ----

let engine: LoadedEngine | null = null;
let scheduler: Scheduler | null = null;

export async function startEngine(): Promise<void> {
  scheduler?.close();
  engine?.terminate();
  scheduler = null;
  engine = null;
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
    engine = await loadEngine(settings.value.threads);
    engineState.value = { kind: "ready" };
    scheduler = new Scheduler(engine.client, nextJob, engineFailed);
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

/**
 * いま最優先でやるべき仕事。
 * 相手の指し手 → 表示中の局面 → 残りの局面を浅く一巡 → 残りの局面を深く → 表示中の局面をさらに深く、の順。
 * 浅く一巡しておくことで、長い棋譜を読み込んでもすぐに全体の形勢が見える。
 */
function nextJob(): Job | null {
  const node = current.peek();
  if (aiTurn.peek() && pendingAi?.node !== node) return aiJob(node);
  const base = settings.peek().analysisNodes;
  if (needsAnalysis(node, base)) return analysisJob(node, base);
  for (const nodes of [base / SKIM_DIVISOR, base]) {
    const target = nearestUnanalyzed(node, nodes);
    if (target) return analysisJob(target, nodes);
  }
  if (needsAnalysis(node, base * FOCUS_FACTOR)) return analysisJob(node, base * FOCUS_FACTOR);
  analyzing.value = null;
  return null;
}

const needsAnalysis = (node: Node, nodes: number): boolean =>
  !isTerminal(node) && (nodeData(node).analysis?.searched ?? 0) < nodes;

/** 表示中の局面に近いところから遡り、次に残り全部（先の手や分岐）を見る */
function nearestUnanalyzed(node: Node, nodes: number): Node | null {
  for (const n of pathTo(node).reverse()) if (needsAnalysis(n, nodes)) return n;
  let found: Node | null = null;
  record.peek().forEach((n) => {
    if (!found && needsAnalysis(n, nodes)) found = n;
  });
  return found;
}

function analysisJob(node: Node, nodes: number): Job {
  const data = nodeData(node);
  return {
    key: `analyze:${data.id}:${nodes}`,
    position: enginePosition(record.peek(), node),
    sideSign: signOf(node.nextColor),
    multipv: ANALYSIS_MULTIPV,
    go: `nodes ${nodes}`,
    onUpdate: (snapshot) => {
      if (analyzing.peek() !== node) analyzing.value = node;
      if (storeAnalysis(node, snapshot, 0)) throttledRender();
    },
    onDone: (result, aborted) => {
      storeAnalysis(node, result, aborted ? 0 : nodes);
      rev.value++;
      scheduleSave();
    },
  };
}

function storeAnalysis(node: Node, snapshot: SearchSnapshot, searched: number): boolean {
  const data = nodeData(node);
  const old = data.analysis;
  const better = snapshot.lines.length > 0 && (!old || snapshot.depth >= old.depth);
  if (better) {
    data.analysis = {
      depth: snapshot.depth,
      nodes: Math.max(snapshot.nodes, old?.nodes ?? 0),
      lines: snapshot.lines.map((l) => ({ ...l, pv: l.pv.slice(0, SAVED_PV_LENGTH) })),
      searched: Math.max(searched, old?.searched ?? 0),
    };
  } else if (searched) {
    data.analysis = {
      ...(old ?? { depth: 0, nodes: 0, lines: [] }),
      searched: Math.max(searched, old?.searched ?? 0),
    };
  }
  return better;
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
    clearHash: levelId < 10,
    onDone: (result, aborted) => {
      if (aborted || !aiTurn.peek() || current.peek() !== node) return;
      const wait = Math.max(0, MIN_THINK_MS - (Date.now() - startedAt));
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

/** 盤を触って指した手。対局中は自分の手番でだけ受け付ける。 */
export function playMove(move: Move): void {
  if (aiTurn.value) return;
  appendMove(move);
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

/** 対局中に他の局面へ移ると検討モードに入り、「対局に戻る」で元の局面に戻れる */
export function goto(node: Node): void {
  if (node === record.value.current) return;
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
  for (const usi of pv) {
    const move = rec.position.createMoveByUSI(usi);
    if (!move || !rec.append(move)) break;
  }
  rec.gotoNode(back);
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
  rec.gotoNode(node);
  rec.removeCurrentMove();
  rec.gotoNode(back);
  changed();
}

// ---- 終局の表示 ----

export function resultText(node: Node): string | null {
  if (!isTerminal(node)) return null;
  const move = node.move as Exclude<Node["move"], Move>;
  const loserToMove = [SpecialMoveType.RESIGN, SpecialMoveType.MATE, SpecialMoveType.TIMEOUT, SpecialMoveType.FOUL_LOSE];
  const winnerToMove = [SpecialMoveType.FOUL_WIN, SpecialMoveType.ENTERING_OF_KING];
  const name = (c: Color) => (c === Color.BLACK ? "先手" : "後手");
  if (isKnownSpecialMove(move)) {
    if (loserToMove.includes(move.type)) return `${node.displayText}・${name(reverseColor(node.nextColor))}の勝ち`;
    if (winnerToMove.includes(move.type)) return `${node.displayText}・${name(node.nextColor)}の勝ち`;
  }
  return node.displayText;
}

// ---- 設定 ----

export function updateSettings(patch: Partial<Settings>): void {
  const restart = patch.threads !== undefined && patch.threads !== settings.value.threads;
  settings.value = { ...settings.value, ...patch };
  storeSettings(settings.value);
  if (restart) void startEngine();
  else scheduler?.poke();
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
  gameId = game.id;
  createdAt = game.createdAt;
  promoting = false;
  batch(() => {
    record.value = deserializeTree(game.tree);
    config.value = game.config && { human: game.config.human as Color, level: game.config.level };
    mode.value = game.playing && game.config ? "play" : "review";
    liveNode.value = null;
    flipped.value = game.config?.human === Color.WHITE;
    rev.value++;
  });
  scheduler?.poke();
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
