import { Color, InitialPositionSFEN, Move } from "tsshogi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsiClient } from "../src/engine/usi";
import * as store from "../src/game/store";
import { children, pathTo } from "../src/game/tree";
import { usiOf } from "./fixtures";

/** 相手の応手。キーはそこまでの手順。 */
const replies: Record<string, string> = {};

// 実物のエンジンの代わりに、台本どおりに指す偽エンジンを使う
vi.mock("../src/engine/loader", () => ({
  defaultThreads: () => 1,
  loadEngine: async () => {
    let emit: (line: string) => void = () => {};
    let moves = "";
    const port = {
      onLine: (l: (line: string) => void) => (emit = l),
      post: (c: string) => {
        if (c === "isready") queueMicrotask(() => emit("readyok"));
        if (c.startsWith("position")) moves = c.split(" moves ")[1] ?? "";
        if (c.startsWith("go")) {
          const best = replies[moves] ?? "resign";
          queueMicrotask(() => {
            if (best !== "resign") emit(`info depth 9 score cp 30 multipv 1 nodes 1000 pv ${best}`);
            emit(`bestmove ${best}`);
          });
        }
      },
    };
    return { client: new UsiClient(port), terminate: () => {} };
  },
}));

const play = async (usi: string) => {
  store.playMove(store.record.value.position.createMoveByUSI(usi)!);
  await vi.advanceTimersByTimeAsync(700);
};
const line = () => pathTo(store.current.value).map(usiOf).filter(Boolean);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("crossOriginIsolated", true);
  for (const key of Object.keys(replies)) delete replies[key];
  Object.assign(replies, {
    "7g7f": "3c3d",
    "7g7f 3c3d 2g2f": "8c8d",
    "7g7f 3c3d 6g6f": "4c4d",
  });
  store.newGame({ human: Color.BLACK, level: 5 }, InitialPositionSFEN.STANDARD);
  await store.startEngine();
});

afterEach(() => vi.useRealTimers());

describe("対局", () => {
  it("相手が応手する", async () => {
    await play("7g7f");
    expect(line()).toEqual(["7g7f", "3c3d"]);
  });

  it("対局中でも、指した局面が解析されていく", async () => {
    await play("7g7f");
    for (const node of pathTo(store.current.value)) {
      expect(node.customData).toMatchObject({ analysis: { searched: expect.any(Number) } });
    }
  });

  it("待ったで戻した手順が分岐として残り、指し直した方が本譜になる", async () => {
    await play("7g7f");
    await play("2g2f");
    store.takeBack();
    expect(line()).toEqual(["7g7f", "3c3d"]);
    expect(store.mode.value).toBe("play");

    await play("6g6f");
    expect(line()).toEqual(["7g7f", "3c3d", "6g6f", "4c4d"]);

    const fork = store.record.value.first.next!.next!;
    expect(children(fork).map(usiOf)).toEqual(["6g6f", "2g2f"]);
    expect(usiOf(children(fork)[1].next!)).toBe("8c8d");
  });

  it("相手が考えている間に待ったすると、応手は指されない", async () => {
    await play("7g7f");
    store.playMove(store.record.value.position.createMoveByUSI("2g2f")!);
    await vi.advanceTimersByTimeAsync(100);
    store.takeBack();
    await vi.advanceTimersByTimeAsync(2000);
    expect(line()).toEqual(["7g7f", "3c3d"]);
  });

  it("初手の前には待ったできない", async () => {
    expect(store.canTakeBack.value).toBe(false);
    await play("7g7f");
    expect(store.canTakeBack.value).toBe(true);
  });

  it("検討中は相手が指さず、対局に戻ると続きから指せる", async () => {
    await play("7g7f");
    store.goto(store.record.value.first);
    expect(store.mode.value).toBe("review");
    await play("2g2f");
    expect(line()).toEqual(["2g2f"]);

    store.returnToLive();
    expect(line()).toEqual(["7g7f", "3c3d"]);
    await play("2g2f");
    expect(line()).toEqual(["7g7f", "3c3d", "2g2f", "8c8d"]);
  });

  it("途中の局面から別の対局を始めても、元の本譜は変わらない", async () => {
    await play("7g7f");
    await play("2g2f");
    store.goto(store.record.value.first.next!.next!);
    store.playFromHere({ human: Color.BLACK, level: 5 });
    await play("6g6f");
    const fork = store.record.value.first.next!.next!;
    expect(children(fork).map(usiOf)).toEqual(["2g2f", "6g6f"]);
  });

  it("相手の手番では投了できない", async () => {
    await play("7g7f");
    store.playMove(store.record.value.position.createMoveByUSI("2g2f")!);
    store.resign();
    expect(store.current.value.move).toBeInstanceOf(Move);
    await vi.advanceTimersByTimeAsync(700);
    store.resign();
    expect(store.resultText(store.current.value)).toBe("投了・後手の勝ち");
  });

  it("相手の投了で終局し、戻って続きを指せる", async () => {
    await play("9g9f");
    expect(store.resultText(store.current.value)).toBe("投了・先手の勝ち");
    expect(store.mode.value).toBe("review");
    store.step(-1);
    await play("3c3d");
    expect(line()).toEqual(["9g9f", "3c3d"]);
  });
});
