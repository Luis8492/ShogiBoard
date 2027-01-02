import { describe, expect, it } from "vitest";
import { Board, usiToMove } from "../src/human/board";
import { IDEAS, Scene, ideasFor } from "../src/human/ideas";

/** その手に当てはまる格言と手筋の名前 */
function names(sfen: string, usi: string, opts: { ply?: number; last?: string } = {}): string[] {
  const board = Board.fromSfen(sfen);
  const m = usiToMove(usi);
  expect(board.legalMoves(), `${usi} は合法手`).toContain(m);
  const before = board.key();
  const found = ideasFor(new Scene(board, opts.ply ?? 60, opts.last ? usiToMove(opts.last) : null), m).map((i) => IDEAS[i].name);
  expect(board.key()).toBe(before);
  return found;
}

describe("格言と手筋", () => {
  it.each([
    ["叩きの歩", "4k4/4g4/9/9/9/9/9/9/4K4 b P 60", "P*5c"],
    ["垂れ歩", "4k4/9/9/9/9/9/9/9/4K4 b P 60", "P*2d"],
    ["継ぎ歩・合わせの歩", "4k4/9/9/7p1/9/9/9/9/4K4 b P 60", "P*2e"],
    ["焦点の歩に好手あり", "4k4/3g1g3/9/9/9/9/9/9/4K4 b P 60", "P*5c"],
    ["金底の歩は岩より固し", "4k4/9/9/9/9/9/9/3G5/6K2 b P 60", "P*6i"],
    ["戦いは歩の突き捨てから", "4k4/9/9/4p4/9/4P4/9/9/6K2 b - 60", "5f5e"],
    ["ふんどしの桂", "4k4/9/3g1g3/9/9/9/9/9/4K4 b N 60", "N*5e"],
    ["割り打ちの銀", "8k/4g1r2/9/9/9/9/9/9/4K4 b S 60", "S*4a"],
    ["田楽刺し", "4k4/1r7/9/1s7/9/9/9/9/4K4 b L 60", "L*8g"],
    ["下段の香に力あり", "4k4/1r7/9/1s7/9/9/9/9/4K4 b L 60", "L*8h"],
    ["王手飛車・王手銀取り", "4k4/9/9/9/8r/9/9/9/K8 b B 60", "B*2d"],
    ["頭金", "4k4/9/4P4/9/9/9/9/9/4K4 b G 60", "G*5b"],
    ["玉の腹から銀を打て", "9/4k4/9/9/9/9/9/9/4K4 b S 60", "S*4b"],
    ["桂頭の銀", "4k4/9/9/9/2n6/9/9/9/4K4 b S 60", "S*7f"],
    ["歩越し銀には歩で受けよ", "4k4/9/9/9/2s6/9/2P6/9/4K4 b - 60", "7g7f"],
    ["底歩には香", "2p1k4/2g6/9/9/9/9/9/9/4K4 b L 60", "L*7g"],
    ["金は引く手に好手あり", "4k4/9/9/9/9/9/9/3G5/4K4 b - 60", "6h6i"],
    ["居玉は避けよ", "4k4/9/9/9/9/9/9/9/4K4 b - 20", "5i6h"],
    ["中合いの歩", "4k4/9/9/9/4r4/9/9/9/4K4 b P 60", "P*5g"],
    ["振り飛車には角交換を狙え", "lnsgkgsnl/6rb1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL b - 7", "8h2b+"],
  ])("%s", (name, sfen, usi) => {
    expect(names(sfen, usi, { ply: 20 })).toContain(name);
  });

  it("後手から見ても、同じ形を左右逆に見分ける", () => {
    expect(names("4k4/9/9/9/9/9/9/4G4/4K4 w p 60", "P*5g")).toContain("叩きの歩");
    expect(names("6k2/3g5/9/9/9/9/9/9/4K4 w p 60", "P*6a")).toContain("金底の歩は岩より固し");
  });

  it("成立しているかは問わないが、形が違えば当てはまらない", () => {
    // 飛車まで利いていて、ただ取られるだけの突き捨てでも、格言には当てはまる
    expect(names("4r3k/9/9/4p4/9/4P4/9/9/K8 b - 60", "5f5e")).toContain("戦いは歩の突き捨てから");
    expect(names("4k4/9/9/9/9/9/9/9/4K4 b G 60", "G*5b")).not.toContain("頭金");
    expect(names("4k4/9/9/9/9/4P4/9/9/6K2 b - 60", "5f5e")).not.toContain("戦いは歩の突き捨てから");
  });

  it("次に1手で詰む手を、詰めろと見分ける", () => {
    // 5三に歩を打てば、次に頭金がある
    expect(names("4k4/9/9/9/9/9/9/9/K8 b PG 60", "P*5c")).toContain("詰めろをかける");
    expect(names("4k4/9/9/9/9/9/9/9/K8 b P 60", "P*5c")).not.toContain("詰めろをかける");
  });
});
