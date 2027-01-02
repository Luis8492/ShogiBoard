import { describe, expect, it } from "vitest";
import { Board, KING, moveToUsi, toOf, usiToMove } from "../src/human/board";
import { collapses, outlook } from "../src/human/outlook";
import type { Ranking } from "../src/human/think";

const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const sq = (text: string): number => (Number(text[0]) - 1) * 9 + text.charCodeAt(1) - 97;
/** 先手が、玉を 6八、7八 と囲うつもり */
const CASTLING = [
  { type: KING, sq: sq("6h") },
  { type: KING, sq: sq("7h") },
];
const NOW: Ranking = [["7g7f", 0]];

/**
 * エンジンの代わり。先手の囲いの手の評価値（step）と、読みの終わりの評価値（ends。呼ばれるたびに次の値）だけを決められる。
 * ほかの手は、囲いと関係のない手を評価値0で返す。
 */
function engine(step: number, ends: number[]) {
  const lines: string[][] = [];
  const read = async (line: string[], go: string): Promise<Ranking> => {
    if (go.startsWith("nodes")) {
      lines.push(line);
      return [["-", ends.shift() ?? 0]];
    }
    const only = go.split(" searchmoves ")[1];
    if (only) return [[only, step]];
    const board = Board.fromSfen(START);
    for (const usi of line) board.do(usiToMove(usi));
    const quiet = board.legalMoves().find((m) => !CASTLING.some((c) => c.sq === toOf(m)))!;
    return [[moveToUsi(quiet), 0]];
  };
  return { read, lines };
}
const board = () => Board.fromSfen(START);

describe("囲いの先行き", () => {
  it("囲いの手が悪くなければ、囲いを進める", async () => {
    const { read, lines } = engine(-50, [0]);
    expect(await outlook(board(), CASTLING, NOW, 4, read)).toBeCloseTo(0);
    expect(lines[0]).toEqual(expect.arrayContaining(["5i6h", "6h7h"]));
  });

  it("囲いの手がはっきり悪い間は、受ける。受けに追われて進まなければ、見込みがない", async () => {
    const { read, lines } = engine(-600, [0]);
    expect(await outlook(board(), CASTLING, NOW, 4, read)).toBe(1);
    expect(lines[0]).not.toContain("5i6h");
  });

  it("自分が得をしていて進まなかっただけなら、見込みがないとはしない", async () => {
    const { read } = engine(-600, [500]);
    expect(await outlook(board(), CASTLING, NOW, 4, read)).toBeLessThan(-0.05);
  });

  it("いま一手だけ飛び抜けて良い手があるときは、その得を基準に入れない", async () => {
    const shot: Ranking = [
      ["2g2f", 600],
      ["7g7f", 0],
    ];
    // 飛び抜けた手を指して得をしただけ。囲いは進んでいないが、見込みがないとはしない
    expect(await outlook(board(), CASTLING, shot, 4, engine(-600, [600]).read)).toBeLessThan(-0.05);
    // 良い手がいくつもあるなら、いちばん良い手が基準
    const many: Ranking = [
      ["2g2f", 600],
      ["7g7f", 580],
    ];
    expect(await outlook(board(), CASTLING, many, 4, engine(-600, [600]).read)).toBe(1);
  });

  it("囲いは進んでも、大きく損をするなら、その損を返す", async () => {
    const { read } = engine(0, [-800]);
    expect(await outlook(board(), CASTLING, NOW, 4, read)).toBeGreaterThan(0.2);
  });

  it("見送るのは、3回のうち2回で崩れると出たときだけ。1回目が大丈夫なら、それ以上は読まない", async () => {
    const votes = async (...ends: number[]) => {
      const { read, lines } = engine(0, ends);
      return [await collapses(board(), CASTLING, NOW, 4, 0.1, read), lines.length];
    };
    const [BAD, FINE] = [-800, 0];
    expect(await votes(FINE, BAD, BAD)).toEqual([false, 1]);
    expect(await votes(BAD, BAD, FINE)).toEqual([true, 2]);
    expect(await votes(BAD, FINE, BAD)).toEqual([true, 3]);
    expect(await votes(BAD, FINE, FINE)).toEqual([false, 3]);
  });
});
