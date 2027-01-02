import { describe, expect, it } from "vitest";
import { Board, usiToMove } from "../src/human/board";
import { MACHINE_LIKE, featuresOfBlunder, machineLikeness, sceneOf } from "../src/human/blunder";

const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";

/** 初手からの手順の最後の局面で、手 usi（損 loss）の特徴 */
function look(line: string, usi: string, best: string, loss: number, cp: number) {
  const moves = line.split(" ").map(usiToMove);
  const prior = Board.fromSfen(START);
  for (const m of moves.slice(0, -1)) prior.do(m);
  const scene = sceneOf(prior, moves.at(-1)!)!;
  return featuresOfBlunder(scene, usiToMove(usi), usiToMove(best), loss, cp, moves.length);
}

// 後手が、9三の桂を跳ねて 8五の歩を取った。7七の桂でただで取れる（lishogi の対局 kNqPqAYL の51手目）
const knight =
  "7g7f 2c2d 8h7g 7c7d 2h8h 7a7b 7i6h 7b7c 6g6f 7c8d 6h6g 3a3b 8g8f 3b2c 8f8e 8d7c 1g1f 1c1d 9g9f 9c9d 5i4h 5a4b 6i7h 3c3d 4i5h 6a5b " +
  "7g6h 2a1c 5g5f 4b3a 3i3h 2d2e 4g4f 5b4b 3g3f 4b3b 3h4g 8a9c 8i7g 6c6d 6h5g 5c5d 9f9e 9d9e 9i9e P*9d 9e9d 4c4d 8h9h 9c8e";
// 先手が、4九に香を打って、4筋を狙った。後手は、角で5六の銀を取れる（SZ3d2CaC の42手目）
const lance =
  "3i4h 3c3d 4g4f 4c4d 4h4g 8b4b 2h4h 5a6b 4g5f 4a5b 9g9f 9c9d 7g7f 7a7b 5i6h 6b7a 6h7h 1c1d 1g1f 1a1b 4i5h 7a8b 8h7g 3d3e 7i8h 2c2d " +
  "4f4e 4d4e 7g2b+ 3a2b B*6e B*5d 6e5d 5c5d B*3d 2a3c 3d1b+ B*2c 1b2a 4e4f L*4i";
// 後手が、8三の歩で 8四の銀を取った（NX5NFdNY の51手目）
const silver =
  "7g7f 3c3d 6i7h 4c4d 7i6h 8b4b 6g6f 5a6b 6h6g 6b7b 2h6h 7b8b 9g9f 9c9d 5i4h 3a3b 4h3h 3b4c 3h2h 2a3c 3i4h 1c1d 4i3h 7a7b 8g8f 4a5b " +
  "8f8e 4c5d 7f7e 8a9c 6g7f 6c6d 9f9e 9d9e 9i9e 9c8e 9e9a+ 8b9a L*9i P*9g 7f8e 9a8a 9i9g 8a7a 9g9b+ 7a6b P*8b L*8d 8e8d 8c8d";

describe("悪手の AI らしさ", () => {
  it("ただで取れる桂を取らずに、金を寄る手は、AI らしい", () => {
    const x = look(knight, "7h6h", "7g8e", 929, 1383);
    expect(x["取り返せるのに取り返さない"]).toBe(1);
    expect(x["静かな手"]).toBe(1);
    expect(x["狙いなし"]).toBe(1);
    expect(x["取れた駒"]).toBeCloseTo(0.4);
    expect(machineLikeness(x)).toBeGreaterThan(MACHINE_LIKE);
  });

  it("戦いの最中に、玉を引くだけの手は、AI らしい", () => {
    const x = look(lance, "8b7a", "2c5f", 422, -220);
    expect(x["駒:玉"]).toBe(1);
    expect(x["狙いなし"]).toBe(1);
    expect(x["最善が取る手"]).toBeCloseTo(0.5);
    expect(machineLikeness(x)).toBeGreaterThan(MACHINE_LIKE);
  });

  it("桂を打って銀に当てる手は、悪手でも人らしい", () => {
    const x = look(silver, "N*4f", "L*2f", 325, 723);
    expect(x["打つ"]).toBe(1);
    expect(x["狙いなし"]).toBe(0);
    expect(x["利きを付けた駒"]).toBeCloseTo(0.5);
    expect(x["利きを付けた数"]).toBeCloseTo(2 / 3);
    expect(machineLikeness(x)).toBeLessThan(MACHINE_LIKE);
  });

  it("取られた駒を取り返す手は、損が大きくても人らしい", () => {
    // 跳ねてきた桂を取る手（この局面の最善手）に、仮に悪手として点を付ける
    const x = look(knight, "7g8e", "7g8e", 300, 1383);
    expect(x["取る"]).toBe(1);
    expect(x["動いた駒を取る"]).toBe(1);
    expect(x["取り返す"]).toBe(1);
    expect(machineLikeness(x)).toBeLessThan(0.2);
  });

  it("形勢と手数は、式を作った範囲（±1500、41〜110手目）の外へ伸ばさない", () => {
    const [inside, outside] = [look(knight, "7h6h", "7g8e", 929, 1500), look(knight, "7h6h", "7g8e", 929, 4000)];
    expect(outside["形勢"]).toBe(inside["形勢"]);
    expect(outside["形勢の大きさ"]).toBe(1.5);
    expect(look(knight, "7h6h", "7g8e", 100, 0)["損"]).toBe(0);
  });

  it("玉のいない盤では、調べない", () => {
    expect(sceneOf(Board.fromSfen("4k4/9/9/9/9/9/9/9/4R4 b - 1"), usiToMove("5i5h"))).toBeNull();
  });
});
