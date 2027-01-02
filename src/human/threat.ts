// 相手の直前の手でできた当たりと、それを放置する手。エンジンは使わない。
//
// 当たり: 相手が次に取れば、駒の取り合いで大きく得（BIG 以上。銀1枚のタダ取りが 990）になるマス。直前の手の前にはなかったものだけ。
// でき方: 直前に動いた駒が、隣から / 2〜3マス先から / 4マス以上先から / 桂で当てた。別の駒が当てた（開き利き、守りが外れた）。2つ以上できた（両取り）。
// 受け方: 解消した / 別の大きな手（大きな駒得の取る手か、王手）を指した / 放置した。
import { BISHOP, type Board, KNIGHT, type M, PROMOTED, ROOK, type Side, distance, fromOf, isDrop, toOf } from "./board.ts";

export const BIG = 900;
export const KINDS = ["隣から", "2〜3マス先から", "4マス以上先から", "桂で", "別の駒から", "両取り"] as const;
export type Kind = (typeof KINDS)[number];
export interface Threat { kind: Kind; from: number; to: number }

/** 手番でない側が、いま取れば得になる取る手。マス → [得, 取る駒のマス] */
export function captures(board: Board): Map<number, [gain: number, from: number]> {
  const out = new Map<number, [number, number]>();
  board.side = -board.side as Side;
  for (const r of board.legalMoves()) {
    if (isDrop(r) || !board.cells[toOf(r)]) continue;
    const gain = board.exchange(r);
    if (gain > (out.get(toOf(r))?.[0] ?? 0)) out.set(toOf(r), [gain, fromOf(r)]);
  }
  board.side = -board.side as Side;
  return out;
}

/**
 * board で last を指すとできる、いちばん大きな当たり。なければ null。board は last を指した後の局面にして返す。
 * 王手がかかった局面は数えない。
 */
export function threatAfter(board: Board, last: M): Threat | null {
  board.side = -board.side as Side;
  const old = captures(board);
  board.side = -board.side as Side;
  board.do(last);
  if (board.inCheck(board.side)) return null;
  const fresh = [...captures(board)].filter(([to, [gain]]) => gain >= BIG && (old.get(to)?.[0] ?? 0) < BIG).sort((a, b) => b[1][0] - a[1][0]);
  if (!fresh.length) return null;
  const [to, [, from]] = fresh[0];
  const far = distance(from, to);
  const kind: Kind = fresh.length > 1 ? "両取り" : from !== toOf(last) ? "別の駒から" : Math.abs(board.cells[from]) === KNIGHT ? "桂で" : far === 1 ? "隣から" : far <= 3 ? "2〜3マス先から" : "4マス以上先から";
  return { kind, from, to };
}

/** 当たりのある局面 board で m を指すのは、放置か */
export function leaves(board: Board, threat: Threat, m: M): boolean {
  const target = board.cells[threat.to];
  if (!isDrop(m) && fromOf(m) === threat.to) return false;
  if (!isDrop(m) && board.cells[toOf(m)] !== 0 && board.exchange(m) >= BIG) return false;
  const captured = board.do(m);
  let left = !board.inCheck(board.side) && board.cells[threat.to] === target;
  if (left) left = board.legalMoves().some((r) => !isDrop(r) && fromOf(r) === threat.from && toOf(r) === threat.to && board.exchange(r) >= BIG);
  board.undo(m, captured);
  return left;
}

/** 当てられたのが、飛車か角（成った駒も）か */
export function isBigTarget(board: Board, threat: Threat): boolean {
  const type = Math.abs(board.cells[threat.to]) % PROMOTED;
  return type === ROOK || type === BISHOP;
}
