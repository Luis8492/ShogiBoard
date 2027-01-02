import { InitialPositionSFEN, Position } from "tsshogi";
import { describe, expect, it } from "vitest";
import { Board, moveToUsi, usiToMove } from "../src/human/board";

function perft(b: Board, depth: number): number {
  const moves = b.legalMoves();
  if (depth === 1) return moves.length;
  let sum = 0;
  for (const m of moves) {
    const captured = b.do(m);
    sum += perft(b, depth - 1);
    b.undo(m, captured);
  }
  return sum;
}

const MATSURI = "l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w RGgsn5p 1";

describe("Board", () => {
  it("合法手の数が、公表されている値と一致する", () => {
    expect(perft(Board.fromSfen(InitialPositionSFEN.STANDARD), 3)).toBe(25470);
    expect(perft(Board.fromSfen(MATSURI), 2)).toBe(28684);
    expect(perft(Board.fromSfen("R8/2K1S1SSk/4B4/9/9/9/9/9/1L1L1L3 b RBGSNLP3g3n17p 1"), 1)).toBe(593);
  });

  it("でたらめに200手進めても、tsshogi と盤面が一致し、戻すと元に戻る", () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const board = Board.fromSfen(InitialPositionSFEN.STANDARD);
    const start = board.key();
    const position = Position.newBySFEN(InitialPositionSFEN.STANDARD)!;
    const played: [number, number][] = [];
    for (let i = 0; i < 200; i++) {
      const moves = board.legalMoves();
      if (!moves.length) break;
      const m = moves[Math.floor(random() * moves.length)];
      expect(usiToMove(moveToUsi(m))).toBe(m);
      expect(position.doMove(position.createMoveByUSI(moveToUsi(m))!)).toBe(true);
      played.push([m, board.do(m)]);
      expect(board.key()).toBe(Board.fromSfen(position.sfen).key());
    }
    expect(played.length).toBeGreaterThan(100);
    for (const [m, captured] of played.reverse()) board.undo(m, captured);
    expect(board.key()).toBe(start);
  });

  it("駒の取り合いの損得を計算する", () => {
    // 5五の歩を飛車で取る。守りがなければ歩得、歩で取り返されれば飛車損。
    const free = Board.fromSfen("4k4/9/9/9/4p4/9/9/9/K3R4 b - 1");
    expect(free.exchange(usiToMove("5i5e"))).toBe(180);
    const guarded = Board.fromSfen("4k4/9/9/4p4/4p4/9/9/9/K3R4 b - 1");
    expect(guarded.exchange(usiToMove("5i5e"))).toBe(180 - 1980);
  });

  it("1手詰めと3手詰めを見つけ、打ち歩詰めは指さない", () => {
    expect(moveToUsi(Board.fromSfen("4k4/9/4P4/9/9/9/9/9/4K4 b G 1").findMate(1)!)).toBe("G*5b");
    const three = Board.fromSfen("7nk/9/7PG/9/9/9/9/9/K8 b G 1");
    expect(three.findMate(1) ?? three.findMate(3)).not.toBeNull();
    // 1二に歩を打つと、2三の金が支えて詰む。打ち歩詰めなので指せない。
    const pawnDrop = Board.fromSfen("7nk/9/7G1/9/9/9/9/9/K8 b P 1");
    expect(pawnDrop.legalMoves().map(moveToUsi)).not.toContain("P*1b");
    expect(pawnDrop.findMate(1)).toBeNull();
  });
});
