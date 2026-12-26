import { Move, type Node, Record as ShogiRecord } from "tsshogi";

export function recordOf(...moves: string[]): ShogiRecord {
  const record = new ShogiRecord();
  play(record, ...moves);
  return record;
}

export function play(record: ShogiRecord, ...moves: string[]): Node {
  for (const usi of moves) {
    const move = record.position.createMoveByUSI(usi);
    if (!move || !record.append(move)) throw new Error(`illegal move: ${usi}`);
  }
  return record.current;
}

export const usiOf = (node: Node): string => (node.move instanceof Move ? node.move.usi : "");
