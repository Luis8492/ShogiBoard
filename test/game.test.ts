import { Position, SpecialMoveType } from "tsshogi";
import { describe, expect, it } from "vitest";
import { evalPosition, formatScore, judgeMove } from "../src/game/evaluation";
import { formatPv, importText, toKif } from "../src/game/formats";
import {
  branchStart,
  children,
  deserializeTree,
  enginePosition,
  hasLegalMove,
  latestReading,
  leafOf,
  nodeData,
  nodeJudgement,
  serializeTree,
  setPlayerNames,
} from "../src/game/tree";
import { play, recordOf, usiOf } from "./fixtures";

/** ７六歩△３四歩▲２六歩△８四歩 と、3手目▲６六歩 の分岐を持つ棋譜 */
function branched() {
  const record = recordOf("7g7f", "3c3d", "2g2f", "8c8d");
  const fork = record.first.next!.next!;
  record.gotoNode(fork);
  play(record, "6g6f");
  return { record, fork };
}

const analysis = (cp: number, ...pv: string[]) => ({
  depth: 10,
  nodes: 1000,
  searched: 1000,
  lines: [{ cp, pv }],
});

describe("棋譜ツリー", () => {
  it("分岐・解析結果・終局・開いていた局面を保存して復元する", () => {
    const { record, fork } = branched();
    setPlayerNames(record, "あなた", "AI");
    nodeData(record.current).analysis = analysis(-80, "8c8d");
    fork.comment = "ここが分かれ目";
    record.append(SpecialMoveType.RESIGN);

    const saved = JSON.parse(JSON.stringify(serializeTree(record)));
    const restored = deserializeTree(saved);

    const node = restored.first.next!.next!;
    expect(node.comment).toBe("ここが分かれ目");
    expect(children(node).map(usiOf)).toEqual(["2g2f", "6g6f"]);
    expect(nodeData(children(node)[1]).analysis?.lines[0].cp).toBe(-80);
    expect(restored.current.displayText).toBe("投了");
    expect(restored.current.prev).toBe(children(node)[1]);
    expect(serializeTree(restored)).toEqual(saved);
  });

  it("表示中の局面ではなく指定した局面を開き直せる", () => {
    const { record, fork } = branched();
    expect(usiOf(deserializeTree(serializeTree(record, fork)).current)).toBe("3c3d");
  });

  it("手順ごとエンジンに渡す", () => {
    const { record, fork } = branched();
    expect(enginePosition(record, fork)).toMatch(/^sfen lnsg.* b - 1 moves 7g7f 3c3d$/);
    expect(enginePosition(record, record.first)).not.toContain("moves");
  });

  it("選択中の分岐の末端が分かる", () => {
    const { fork } = branched();
    expect(usiOf(leafOf(fork))).toBe("6g6f");
  });

  it("解析が済んだか、ある程度読んだ局面のうち、遡っていちばん近いものの評価が分かる", () => {
    const { record, fork } = branched();
    const node = record.current;
    const reading = (cp: number, nodes: number) => ({ depth: 1, nodes, lines: [{ cp, pv: [] }] });
    const latest = () => latestReading(node, 100)?.lines[0].cp;
    expect(latest()).toBeUndefined();

    nodeData(record.first).analysis = analysis(30);
    nodeData(fork.next!).analysis = analysis(-500); // 別の分岐の評価は使わない
    expect(latest()).toBe(30);

    nodeData(fork).live = reading(200, 100);
    nodeData(node).live = reading(999, 99); // 読み始めたばかりの評価は使わない
    expect(latest()).toBe(200);

    nodeData(node).live = reading(-60, 100);
    expect(latest()).toBe(-60);

    nodeData(node).analysis = analysis(-80);
    expect(latest()).toBe(-80);
  });

  it("本譜から外れた最初の手が分かる", () => {
    const { record, fork } = branched();
    const [main, side] = children(fork);
    // 分岐の中でさらに分かれても、最初に外れた手を返す
    play(record, "8c8d");
    record.gotoNode(side);
    const nested = play(record, "4a3b");

    expect(branchStart(record.first)).toBeNull();
    expect(branchStart(fork)).toBeNull();
    // 分岐を選んで表示していても、本譜は先頭の手のまま変わらない
    expect(branchStart(main.next!)).toBeNull();
    expect(branchStart(side)).toBe(side);
    expect(branchStart(nested)).toBe(side);
  });
});

describe("hasLegalMove", () => {
  it.each([
    ["頭金で詰み", "4k4/4G4/4P4/9/9/9/9/9/4K4 w - 1", false],
    ["金に支えがなければ取れる", "4k4/4G4/9/9/9/9/9/9/4K4 w - 1", true],
    ["合駒で受かる", "4k4/3p1p3/9/9/9/9/9/9/4L3K w p 1", true],
  ])("%s", (_, sfen, expected) => {
    expect(hasLegalMove(Position.newBySFEN(sfen)!)).toBe(expected);
  });
});

describe("指し手の評価", () => {
  it("勝率の低下で悪手を判定する", () => {
    const { record, fork } = branched();
    nodeData(fork).analysis = analysis(100, "2g2f");
    nodeData(record.current).analysis = analysis(-900, "8c8d");
    expect(nodeJudgement(record.current)?.judgement).toBe("blunder");
  });

  it("エンジンの最善手と同じなら最善とする", () => {
    const args = { before: [{ cp: 0, pv: ["7g7f"] }], after: { cp: -300, pv: [] }, moverSign: 1 as const };
    expect(judgeMove({ ...args, usi: "7g7f" })?.judgement).toBe("best");
    expect(judgeMove({ ...args, usi: "2g2f" })?.judgement).toBe("dubious");
  });

  it("後手の手は後手から見て評価する", () => {
    const args = { before: [{ cp: 0, pv: ["8c8d"] }], usi: "3c3d", moverSign: -1 as const };
    expect(judgeMove({ ...args, after: { cp: 1500, pv: [] } })?.judgement).toBe("blunder");
    expect(judgeMove({ ...args, after: { cp: -1500, pv: [] } })?.judgement).toBeUndefined();
  });

  it("大勢が決した後の評価値の変動は悪手にしない", () => {
    const r = judgeMove({ before: [{ cp: 4000, pv: ["7g7f"] }], after: { cp: 2500, pv: [] }, usi: "2g2f", moverSign: 1 });
    expect(r?.judgement).toBeUndefined();
  });

  it("評価値を読みやすく表示する", () => {
    expect(formatScore({ cp: 120 })).toBe("+120");
    expect(formatScore({ cp: -120 })).toBe("−120");
    expect(formatScore({ cp: -29993, mate: 7 })).toBe("後手7手詰");
    expect(formatScore({ cp: 30000, mate: 0 })).toBe("先手勝ち");
  });
});

describe("棋譜の入出力", () => {
  it("KIFに書き出して読み戻しても分岐が残る", () => {
    const { record } = branched();
    const kif = toKif(record, false);
    expect(kif).toContain("変化：3手");
    const back = importText(kif);
    if (back instanceof Error) throw back;
    expect(children(back.first.next!.next!).map(usiOf)).toEqual(["2g2f", "6g6f"]);
  });

  it("評価値をコメントとして書き出し、元の棋譜のコメントは変えない", () => {
    const { record } = branched();
    record.current.comment = "メモ";
    nodeData(record.current).analysis = analysis(-80, "8c8d");
    const kif = toKif(record, true);
    expect(kif).toContain("*評価値 −80 読み筋 ☖８四歩");
    expect(kif).toContain("*メモ");
    expect(record.current.comment).toBe("メモ");
  });

  it("SFENとUSIを読み込める", () => {
    const sfen = "4k4/9/4P4/9/9/9/9/9/4K4 b G 1";
    for (const text of [sfen, `sfen ${sfen}`]) {
      const r = importText(text);
      expect(r instanceof Error ? r : r.sfen).toBe(sfen);
    }
    const usi = importText("position startpos moves 7g7f 3c3d");
    expect(usi instanceof Error ? usi : usi.length).toBe(2);
    expect(importText("  ")).toBeInstanceOf(Error);
  });

  it("読み筋を日本語にし、直前と同じ地点は「同」にする", () => {
    const record = recordOf("7g7f", "3c3d");
    expect(formatPv(record.current, ["8h2b+", "3a2b"])).toEqual(["☗２二角成", "☖同　銀"]);
  });
});

describe("形勢の位置", () => {
  it("勝率でも評価値でも互角は中央になり、評価値は±4500で振り切れる", () => {
    expect(evalPosition(0, "rate")).toBe(0.5);
    expect(evalPosition(0, "score")).toBe(0.5);
    expect(evalPosition(2250, "score")).toBe(0.75);
    expect(evalPosition(4500, "score")).toBe(1);
    expect(evalPosition(30000, "score")).toBe(1);
    expect(evalPosition(-5000, "score")).toBe(0);
  });
});
