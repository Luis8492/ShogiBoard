import { describe, expect, it } from "vitest";
import { OPENING_PLIES } from "../src/engine/plan";
import { MAX_SECONDS, OPPONENTS, getOpponent, nodesFor, opponentForLevel, wayOf } from "../src/game/opponents";

const goOf = (id: string, ply: number, speed: number | null) => {
  const way = wayOf(getOpponent(id)!, ply, speed);
  return "plan" in way ? way.plan.go : way.profile.id;
};

describe("段階で選ぶ相手", () => {
  it("id は重ならず、上の段階ほど多く読む", () => {
    expect(new Set(OPPONENTS.map((o) => o.id)).size).toBe(OPPONENTS.length);
    const nodes = OPPONENTS.flatMap((o) => o.nodes ?? []);
    expect(nodes).toEqual([1_200_000, 2_500_000]);
    expect(getOpponent("")).toBeUndefined();
  });

  it("速さを測っていなければ、そのまま読む。測ってあれば、決めた時間で読める量までに抑える", () => {
    expect(nodesFor(2_500_000, null)).toBe(2_500_000);
    expect(nodesFor(2_500_000, 1_000_000)).toBe(2_500_000);
    expect(nodesFor(2_500_000, 301_234)).toBe(1_500_000);
    expect(nodesFor(2_500_000, 301_234) / 301_234).toBeLessThanOrEqual(MAX_SECONDS);
    // とても遅い端末でも、読む量は0にならない
    expect(nodesFor(1_200_000, 1)).toBeGreaterThan(0);
  });

  it("AI 中までは自分で選び、AI 上から上はエンジンの最善手を指す", () => {
    expect(goOf("dan9", 0, null)).toBe("dan9");
    expect(goOf("ai1", 0, null)).toBe("ai1");
    expect(goOf("ai2", OPENING_PLIES, null)).toBe("ai2");
    expect(goOf("ai4", OPENING_PLIES, null)).toBe("nodes 2500000");
    expect(goOf("ai4", OPENING_PLIES, 300_000)).toBe("nodes 1500000");
  });

  it("前の版の Lv1〜10 は、どれも今ある段階に読み替える。上の Lv ほど、上の段階になる", () => {
    const ranks = Array.from({ length: 10 }, (_, i) => OPPONENTS.findIndex((o) => o.id === opponentForLevel(i + 1)));
    expect(ranks.every((rank, i) => rank >= (ranks[i - 1] ?? 0))).toBe(true);
    expect(ranks[9]).toBe(OPPONENTS.length - 1);
    // Lv がないか、範囲の外なら、いちばん下の段階
    for (const level of [null, undefined, 0, 11]) expect(opponentForLevel(level)).toBe(OPPONENTS[0].id);
  });

  it("いつも最善手を指す段階も、最初の数手は散らす", () => {
    for (const id of ["ai2", "ai3", "ai4"]) {
      const way = wayOf(getOpponent(id)!, 0, null);
      expect("plan" in way && way.plan.temperature).toBeGreaterThan(0);
    }
  });
});
