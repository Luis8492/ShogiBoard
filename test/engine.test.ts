import { describe, expect, it, vi } from "vitest";
import { pickMove, searchPlan } from "../src/engine/plan";
import { type Job, Scheduler } from "../src/engine/scheduler";
import { type EnginePort, MATE_CP, MAX_CP, type SearchResult, UsiClient, parseInfo } from "../src/engine/usi";

describe("parseInfo", () => {
  const text = "info depth 15 seldepth 18 score cp -34 multipv 3 nodes 649165 nps 1 time 544 pv 8c8d P*2c 2h2b+";

  it("手番側の評価値を先手から見た値に直す", () => {
    expect(parseInfo(text, 1)).toEqual({
      depth: 15,
      nodes: 649165,
      multipv: 3,
      line: { cp: -34, pv: ["8c8d", "P*2c", "2h2b+"] },
    });
    expect(parseInfo(text, -1)?.line.cp).toBe(34);
  });

  it("詰みを手数付きで読み取る", () => {
    expect(parseInfo("info depth 3 score mate 5 nodes 9 pv G*5b", -1)?.line).toEqual({
      cp: -(MATE_CP - 5),
      mate: 5,
      pv: ["G*5b"],
    });
  });

  it("手番側が既に詰んでいる局面（mate -0）を負けと読む", () => {
    expect(parseInfo("info depth 1 score mate -0 nodes 0 pv resign", 1)?.line).toEqual({
      cp: -MATE_CP,
      mate: 0,
      pv: [],
    });
  });

  it("詰みではない値は、どんなに大きくても詰みより下に抑える", () => {
    // やねうら王が千日手がらみの局面に返す値
    const line = parseInfo("info depth 8 score cp 31111 multipv 10 pv 7e6g 4a7a+", 1)?.line;
    expect(line).toEqual({ cp: MAX_CP, pv: ["7e6g", "4a7a+"] });
    expect(parseInfo("info depth 8 score cp -31111 pv 7e6g", 1)?.line.cp).toBe(-MAX_CP);
    expect(MAX_CP).toBeLessThan(parseInfo("info depth 8 score mate 99 pv G*5b", 1)!.line.cp);
  });

  it("途中経過や文字列の行は無視する", () => {
    expect(parseInfo("info depth 3 score cp 5 lowerbound nodes 1 pv 7g7f", 1)).toBeNull();
    expect(parseInfo("info string loading eval file", 1)).toBeNull();
  });
});

describe("pickMove", () => {
  const result = (cps: number[]): SearchResult => ({
    bestmove: "7g7f",
    depth: 1,
    nodes: 1,
    lines: cps.map((cp, i) => ({ cp, pv: [["7g7f", "2g2f", "9g9f"][i]] })),
  });

  it("温度0なら最善手", () => {
    expect(pickMove(result([50, 40]), 0, 1, () => 0.99)).toBe("7g7f");
  });

  it("差が小さければ次善手も選び、大きければまず選ばない", () => {
    expect(pickMove(result([50, 40]), 100, 1, () => 0.9)).toBe("2g2f");
    expect(pickMove(result([50, -2000]), 100, 1, () => 0.999)).toBe("7g7f");
  });

  it("後手番では評価値の符号を逆に見る", () => {
    expect(pickMove(result([-50, 2000]), 100, -1, () => 0.999)).toBe("7g7f");
  });

  it("投了や宣言はそのまま返す", () => {
    expect(pickMove({ ...result([0, 0]), bestmove: "resign" }, 100, 1)).toBe("resign");
  });

  it("最善手を指す相手も、序盤だけは手を散らす", () => {
    const best = { go: "nodes 2500000", multipv: 1, temperature: 0 };
    expect(searchPlan(best, 0).temperature).toBeGreaterThan(0);
    expect(searchPlan(best, 40)).toBe(best);
  });
});

/** コマンドを記録し、stop されるまで探索を続ける偽エンジン */
function fakeEngine() {
  const sent: string[] = [];
  let emit: (line: string) => void = () => {};
  const port: EnginePort = {
    onLine: (l) => (emit = l),
    post: (c) => {
      sent.push(c);
      if (c === "isready") queueMicrotask(() => emit("readyok"));
      if (c === "stop") queueMicrotask(() => emit("bestmove 7g7f"));
    },
  };
  return { port, sent, emit: (line: string) => emit(line) };
}

const job = (key: string, extra: Partial<Job> = {}): Job => ({
  key,
  position: key,
  sideSign: 1,
  multipv: 1,
  go: "nodes 1",
  onDone: () => {},
  ...extra,
});

describe("Scheduler", () => {
  it("優先順位が変わったら実行中の探索を打ち切って乗り換える", async () => {
    const engine = fakeEngine();
    const done = vi.fn();
    let next: Job | null = job("a", { onDone: (_, aborted) => done("a", aborted) });
    const scheduler = new Scheduler(new UsiClient(engine.port), () => next, () => {});
    await vi.waitFor(() => expect(engine.sent).toContain("position a"));

    scheduler.poke();
    expect(engine.sent).not.toContain("stop");

    next = job("b", { onDone: (_, aborted) => done("b", aborted) });
    scheduler.poke();
    await vi.waitFor(() => expect(engine.sent).toContain("position b"));
    expect(done).toHaveBeenCalledWith("a", true);

    next = null;
    engine.emit("bestmove 2g2f");
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith("b", false));
  });

  it("仕事がない間は止まり、poke で再開する", async () => {
    const engine = fakeEngine();
    let next: Job | null = null;
    const scheduler = new Scheduler(new UsiClient(engine.port), () => next, () => {});
    await Promise.resolve();
    expect(engine.sent).toEqual([]);
    next = job("c");
    scheduler.poke();
    await vi.waitFor(() => expect(engine.sent).toContain("position c"));
  });

  it("ハッシュ消去を待つ間に打ち切られても、探索が走りっぱなしにならない", async () => {
    const engine = fakeEngine();
    const client = new UsiClient(engine.port);
    const search = client.search({ position: "x", sideSign: 1, multipv: 1, go: "infinite", clearHash: true });
    client.stop();
    await expect(search).resolves.toMatchObject({ bestmove: "7g7f" });
  });
});
