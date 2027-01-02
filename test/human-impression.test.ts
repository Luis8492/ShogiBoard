import { describe, expect, it } from "vitest";
import { Board, usiToMove } from "../src/human/board";
import { appealOf, featuresOf, trailOf } from "../src/human/impression";
import { WEIGHTS, gazeAt, leanOf } from "../src/human/gaze";

const look = (sfen: string, usi: string, last?: string) =>
  featuresOf(Board.fromSfen(sfen), usiToMove(usi), last ? usiToMove(last) : null, null);
const appeal = (...args: Parameters<typeof look>) => appealOf(look(...args), WEIGHTS.impression);

describe("第一感", () => {
  // 2八の飛車に、2七の歩（桂の利きあり）が当たっている
  const attacked = "4k4/9/9/9/7n1/6p2/7p1/7R1/K6S1 b - 60";

  it("飛車を取られっぱなしにする手は、逃げる手より浮かびにくい", () => {
    expect(look(attacked, "9i9h").leaves).toBeGreaterThan(1);
    expect(look(attacked, "2h5h").leaves).toBe(0);
    expect(appeal(attacked, "2h5h")).toBeGreaterThan(appeal(attacked, "9i9h") + 2);
  });

  it("次に駒を取る狙いと、王手を数える", () => {
    // 5五の飛車を、香で狙う
    expect(look("k8/9/9/9/4r4/9/9/9/K8 b L 60", "L*5g").aims).toBe(1.5);
    expect(look("4k4/9/9/9/9/9/9/9/K8 b G 60", "G*5b").checks).toBe(1);
  });

  it("直前の手の近くほど目が行く", () => {
    const sfen = "4k4/9/4p4/9/9/4P4/9/9/4K4 b - 60";
    expect(look(sfen, "5f5e", "5c5d").nearLast).toBeGreaterThan(look(sfen, "5i5h", "5c5d").nearLast);
  });

  it("理由もなく元の場所へ戻る手を見分け、取った後や当たりの後は数えない", () => {
    const wanders = (sfen: string, line: string, usi: string) => {
      const start = Board.fromSfen(sfen);
      const moves = line.split(" ").map(usiToMove);
      const trail = trailOf(start, moves, start.side);
      for (const m of moves) start.do(m);
      return featuresOf(start, usiToMove(usi), null, null, trail).wanders;
    };
    // 7七 → 5五 → 8八 → 7七 と一回りする角
    const open = "4k4/9/9/9/9/9/2B6/9/4K4 b - 40";
    expect(wanders(open, "7g5e 5a5b 5e8h 5b5a", "8h7g")).toBe(1);
    expect(wanders(open, "7g5e 5a5b 5e8h 5b5a", "8h9g")).toBe(0);
    // 5五で歩を取った
    expect(wanders("4k4/9/9/9/4p4/9/2B6/9/4K4 b - 40", "7g5e 5a5b", "5e7g")).toBe(0);
    // 5五の角に歩が当たった
    expect(wanders("4k4/9/4p4/9/9/9/2B6/9/4K4 b - 40", "7g5e 5c5d", "5e7g")).toBe(0);
  });

  it("弱い人ほど駒取りに、強い人ほど玉を動かす手に目が行く。棋譜のない範囲には伸ばさない", () => {
    expect([leanOf(900), leanOf(1650), leanOf(2400)]).toEqual([-1, 0, 1]);
    expect([leanOf(300), leanOf(3000)]).toEqual([-1, 1]);
    // 5五の飛車を香で取る手と、玉を寄る手
    const board = Board.fromSfen("4k4/9/9/9/4r4/9/4L4/9/4K4 b - 60");
    const moves = ["5g5e", "5i4h"].map(usiToMove);
    const at = (rating: number) => gazeAt(board, moves, { ply: 60, last: null, beforeLast: null, lean: leanOf(rating) }).map((g) => g.score);
    const [weak, middle, strong] = [at(900), at(1650), at(2400)];
    expect(weak[0]).toBeGreaterThan(middle[0]);
    expect(middle[0]).toBeGreaterThan(strong[0]);
    expect(strong[1]).toBeGreaterThan(middle[1]);
    expect(middle[1]).toBeGreaterThan(weak[1]);
    // 傾きを省くと、真ん中の棋力
    expect(gazeAt(board, moves, { ply: 60, last: null, beforeLast: null }).map((g) => g.score)).toEqual(middle);
  });
});
