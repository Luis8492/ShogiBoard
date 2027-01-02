import { describe, expect, it } from "vitest";
import { Board, usiToMove } from "../src/human/board";
import { isBigTarget, leaves, threatAfter } from "../src/human/threat";

describe("相手の直前の手でできた当たり", () => {
  // 後手が 5三の歩を突いて、5五の飛車に当てる
  const before = "8k/9/4p4/9/4R4/9/9/9/K8 w - 1";

  it("直前の手でできた当たりを見つけ、でき方と、当てられた駒の大きさが分かる", () => {
    const board = Board.fromSfen(before);
    const threat = threatAfter(board, usiToMove("5c5d"))!;
    expect(threat.kind).toBe("隣から");
    expect(isBigTarget(board, threat)).toBe(true);
    // 前からあった当たりは、数えない
    const still = Board.fromSfen("8k/9/9/4p4/4R4/9/9/9/K8 w - 1");
    expect(threatAfter(still, usiToMove("1a1b"))).toBeNull();
  });

  it("逃げる手、当てた駒を取る手は放置ではなく、関係のない手は放置", () => {
    const board = Board.fromSfen(before);
    const threat = threatAfter(board, usiToMove("5c5d"))!;
    expect(leaves(board, threat, usiToMove("9i9h"))).toBe(true);
    expect(leaves(board, threat, usiToMove("5e5h"))).toBe(false);
    expect(leaves(board, threat, usiToMove("5e5d"))).toBe(false);
  });

  it("小さな駒への当たりは、飛車・角への当たりと区別する", () => {
    const board = Board.fromSfen("8k/9/4p4/9/4S4/9/9/9/K8 w - 1");
    const threat = threatAfter(board, usiToMove("5c5d"))!;
    expect(threat).not.toBeNull();
    expect(isBigTarget(board, threat)).toBe(false);
  });
});
