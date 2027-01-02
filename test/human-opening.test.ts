import { describe, expect, it } from "vitest";
import { Board, moveToUsi, usiToMove } from "../src/human/board";
import { type Intent, SCENES, habitOf, keyOf, sceneOf } from "../src/human/opening";

const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const after = (line: string) => {
  const board = Board.fromSfen(START);
  const moves = line.split(" ").filter(Boolean).map(usiToMove);
  for (const m of moves) {
    expect(board.legalMoves()).toContain(m);
    board.do(m);
  }
  return { board, moves };
};
/** よく指される順に並べた手と、その割合 */
const habits = (line: string, intent?: Intent) => {
  const { board, moves } = after(line);
  const legal = board.legalMoves();
  const p = habitOf(board, moves, legal, intent);
  return legal.map((m, i) => ({ usi: moveToUsi(m), p: p[i] })).sort((a, b) => b.p - a.p);
};

describe("棋譜から学んだ、序盤の指しやすさ", () => {
  it("初手は角道か飛車先を突く", () => {
    const [first, second, ...rest] = habits("");
    expect([first.usi, second.usi].sort()).toEqual(["2g2f", "7g7f"]);
    expect(first.p + second.p).toBeGreaterThan(0.9);
    expect(rest).toHaveLength(28);
  });

  it("割合の合計は、ほぼ1になる", () => {
    for (const line of ["", "7g7f 3c3d", "7g7f 8c8d 2g2f 8d8e 6i7h 8e8f 8g8f 8b8f"]) {
      expect(habits(line).reduce((sum, x) => sum + x.p, 0)).toBeCloseTo(1, 1);
    }
  });

  it("飛車を振るつもりの人は、その筋へ振る", () => {
    const line = "7g7f 3c3d 6g6f 8c8d";
    const chance = (rook: number, usi: string) => habits(line, { rook }).find((x) => x.usi === usi)!.p;
    expect(chance(6, "2h6h")).toBeGreaterThan(0.3);
    expect(chance(6, "2h6h")).toBeGreaterThan(3 * chance(0, "2h6h"));
    expect(chance(7, "2h7h")).toBeGreaterThan(3 * chance(6, "2h7h"));
  });

  it("先手でも後手でも、同じ形なら同じ番号になる", () => {
    // 先手が 7六歩・6六歩、後手が 3四歩の局面と、先後を入れ替えて同じ形にした局面
    const black = after("7g7f 3c3d 6g6f 5a4b").board;
    const white = after("7g7f 3c3d 5i6h 4c4d").board;
    const flipped = white.clone();
    flipped.side = -1;
    const ids = (b: Board) => sceneOf(b, []).slice(1).sort((x, y) => x - y);
    expect(ids(flipped)).toEqual(ids(black));
    expect(keyOf(flipped, usiToMove("8b4b"))).toBe(keyOf(black, usiToMove("2h6h")));
    for (const id of sceneOf(black, [usiToMove("5a4b")], { rook: 9, king: 80 })) expect(id).toBeLessThan(SCENES);
  });

  it("棋譜にない手にも、わずかな割合が付く", () => {
    for (const { p } of habits("7g7f 3c3d")) expect(p).toBeGreaterThan(0);
  });
});
