import {
  Color,
  type ImmutablePosition,
  Move,
  type Node,
  Position,
  Record as ShogiRecord,
  RecordMetadataKey,
  SpecialMoveType,
  Square,
  handPieceTypes,
  isKnownSpecialMove,
  specialMove,
} from "tsshogi";
import type { SearchSnapshot } from "../engine/usi";
import { type Judgement, judgeMove } from "./evaluation";

/** 最後まで終わった解析の結果。途中で打ち切ったものは含めない。 */
export interface Analysis extends SearchSnapshot {
  /** 読んだ量の設定値。詰みなどで早く終わると nodes はこれより少なくなる。 */
  searched: number;
}

/** 棋譜の各ノードに持たせる付加情報 */
export interface NodeData {
  id: number;
  analysis?: Analysis;
  /** 解析の途中経過。画面に出すだけで、悪手の判定や保存には使わない。 */
  live?: SearchSnapshot;
}

let nextId = 1;

export function nodeData(node: Node): NodeData {
  if (!node.customData) node.customData = { id: nextId++ } satisfies NodeData;
  return node.customData as NodeData;
}

export const signOf = (color: Color): 1 | -1 => (color === Color.BLACK ? 1 : -1);

export function children(node: Node): Node[] {
  const out: Node[] = [];
  for (let c = node.next; c; c = c.branch) out.push(c);
  return out;
}

export function siblings(node: Node): Node[] {
  return node.prev ? children(node.prev) : [node];
}

/** 開始局面から node までの経路（両端を含む） */
export function pathTo(node: Node): Node[] {
  const path: Node[] = [];
  for (let n: Node | null = node; n; n = n.prev) path.push(n);
  return path.reverse();
}

/** node の後ろに何手続いているか（最も長い経路） */
export function lengthAfter(node: Node): number {
  let max = 0;
  const stack: Node[] = children(node);
  while (stack.length) {
    const n = stack.pop()!;
    if (n.move instanceof Move) max = Math.max(max, n.ply - node.ply);
    stack.push(...children(n));
  }
  return max;
}

/** node より後で分岐選択に従って進んだ末端 */
export function leafOf(node: Node): Node {
  let n = node;
  for (;;) {
    const kids = children(n);
    if (!kids.length) return n;
    n = kids.find((k) => k.activeBranch) ?? kids[0];
  }
}

export const isMoveNode = (node: Node): boolean => node.move instanceof Move;

export const isStart = (node: Node): boolean => node.prev === null;

/** 終局を表すノード（投了・詰みなど） */
export const isTerminal = (node: Node): boolean => !isMoveNode(node) && !isStart(node);

/** エンジンに渡す position コマンドの引数。千日手を正しく見せるため手順ごと渡す。 */
export function enginePosition(record: ShogiRecord, node: Node): string {
  const moves = pathTo(node)
    .map((n) => (n.move instanceof Move ? n.move.usi : ""))
    .filter(Boolean);
  const base = `sfen ${record.initialPosition.sfen}`;
  return moves.length ? `${base} moves ${moves.join(" ")}` : base;
}

export function positionAt(node: Node): Position {
  return Position.newBySFEN(node.sfen)!;
}

/** 合法手が1つでもあるか（詰みの判定用） */
export function hasLegalMove(position: ImmutablePosition): boolean {
  const { board, color } = position;
  const empties: Square[] = [];
  for (const sq of Square.all) if (!board.at(sq)) empties.push(sq);
  for (const from of board.listNonEmptySquares()) {
    if (board.at(from)!.color !== color) continue;
    for (const to of Square.all) {
      const move = position.createMove(from, to);
      if (!move) continue;
      if (position.isValidMove(move) || position.isValidMove(move.withPromote())) return true;
    }
  }
  const hand = position.hand(color);
  for (const type of handPieceTypes) {
    if (!hand.count(type)) continue;
    for (const to of empties) {
      const move = position.createMove(type, to);
      if (move && position.isValidMove(move)) return true;
    }
  }
  return false;
}

/** その手の良し悪し。前後どちらかの局面が未解析なら null。 */
export function nodeJudgement(node: Node): { judgement?: Judgement; loss: number } | null {
  if (!(node.move instanceof Move) || !node.prev) return null;
  const before = nodeData(node.prev).analysis;
  const after = nodeData(node).analysis;
  if (!before?.lines.length || !after?.lines.length) return null;
  return judgeMove({
    before: before.lines,
    after: after.lines[0],
    usi: node.move.usi,
    moverSign: signOf(node.move.color),
  });
}

// ---- 保存形式 ----

interface SavedNode {
  /** 親の添字。配列の先頭は開始局面 */
  p: number;
  /** USI形式の指し手、または "!" + 特殊な指し手の種別 */
  m: string;
  c?: string;
  a?: Analysis;
}

export interface SavedTree {
  sfen: string;
  names: [string, string];
  root: { c?: string; a?: Analysis };
  nodes: SavedNode[];
  /** 開いていた局面の添字 */
  current: number;
}

/** @param current 再開時に開く局面 */
export function serializeTree(record: ShogiRecord, current: Node = record.current): SavedTree {
  const index = new Map<Node, number>([[record.first, 0]]);
  const nodes: SavedNode[] = [];
  // 行きがけ順で並べると、読み込み時にほとんど局面を戻さずに追加していける
  const stack: Node[] = children(record.first).reverse();
  while (stack.length) {
    const node = stack.pop()!;
    const move =
      node.move instanceof Move
        ? node.move.usi
        : isKnownSpecialMove(node.move)
          ? `!${node.move.type}`
          : null;
    if (move === null) continue;
    const saved: SavedNode = { p: index.get(node.prev!)!, m: move };
    if (node.comment) saved.c = node.comment;
    const analysis = nodeData(node).analysis;
    if (analysis) saved.a = analysis;
    nodes.push(saved);
    index.set(node, nodes.length);
    stack.push(...children(node).reverse());
  }
  const root: SavedTree["root"] = {};
  if (record.first.comment) root.c = record.first.comment;
  const rootAnalysis = nodeData(record.first).analysis;
  if (rootAnalysis) root.a = rootAnalysis;
  const [black, white] = playerNames(record);
  return {
    sfen: record.initialPosition.sfen,
    names: [black, white],
    root,
    nodes,
    current: index.get(current) ?? 0,
  };
}

export function deserializeTree(saved: SavedTree): ShogiRecord {
  const record = new ShogiRecord(Position.newBySFEN(saved.sfen) ?? undefined);
  setPlayerNames(record, saved.names[0], saved.names[1]);
  if (saved.root.c) record.first.comment = saved.root.c;
  if (saved.root.a) nodeData(record.first).analysis = saved.root.a;
  const nodes: (Node | null)[] = [record.first];
  for (const s of saved.nodes) {
    const parent = nodes[s.p];
    let node: Node | null = null;
    if (parent && (record.current === parent || record.gotoNode(parent))) {
      const move = s.m.startsWith("!")
        ? specialMove(s.m.slice(1) as SpecialMoveType)
        : record.position.createMoveByUSI(s.m);
      if (move && record.append(move, { ignoreValidation: true })) {
        node = record.current;
        if (s.c) node.comment = s.c;
        if (s.a) nodeData(node).analysis = s.a;
      }
    }
    nodes.push(node);
  }
  record.resetAllBranchSelection();
  record.gotoNode(nodes[saved.current] ?? record.first);
  return record;
}

export function playerNames(record: ShogiRecord): [string, string] {
  const get = (key: RecordMetadataKey) => record.metadata.getStandardMetadata(key);
  return [
    get(RecordMetadataKey.BLACK_NAME) || get(RecordMetadataKey.SHITATE_NAME) || "先手",
    get(RecordMetadataKey.WHITE_NAME) || get(RecordMetadataKey.UWATE_NAME) || "後手",
  ];
}

export function setPlayerNames(record: ShogiRecord, black: string, white: string): void {
  record.metadata.setStandardMetadata(RecordMetadataKey.BLACK_NAME, black);
  record.metadata.setStandardMetadata(RecordMetadataKey.WHITE_NAME, white);
}
