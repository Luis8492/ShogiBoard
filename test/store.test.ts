import { Color, InitialPositionSFEN, Move } from "tsshogi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsiClient } from "../src/engine/usi";
import * as store from "../src/game/store";
import { children, isPvAdded, nodeData, pathTo, playerNames, serializeTree } from "../src/game/tree";
import { readHabits } from "../src/human/habit";
import { usiOf } from "./fixtures";

/** 台本どおりに指させる相手。エンジンの最善手を指す段階なので、偽エンジンの答えをそのまま指す */
const AI = { id: "ai4", taste: 0 };

/** 相手の応手。キーはそこまでの手順。 */
const replies: Record<string, string> = {};

/** 解析に回された局面（手順）の記録 */
const analyzed: string[] = [];
const ANALYSIS = "go nodes 4000000";
const ANALYSIS_MS = 1000;
/** 解析のほかに、エンジンに読ませた量の記録 */
const sent: string[] = [];
/** 「go nodes N」に、1秒あたりこの量の速さで答える。null なら即答する */
let pace: number | null = null;

// 実物のエンジンの代わりに、台本どおりに指す偽エンジンを使う。応手は即答し、解析には1秒かかる。
vi.mock("../src/engine/loader", () => ({
  loadEngine: async () => {
    let emit: (line: string) => void = () => {};
    let moves = "";
    let running: ReturnType<typeof setTimeout> | null = null;
    const finish = (best: string) => {
      running = null;
      emit(`bestmove ${best}`);
    };
    const port = {
      onLine: (l: (line: string) => void) => (emit = l),
      post: (c: string) => {
        if (c === "isready") queueMicrotask(() => emit("readyok"));
        if (c.startsWith("position")) moves = c.split(" moves ")[1] ?? "";
        if (c === ANALYSIS) {
          analyzed.push(moves);
          queueMicrotask(() => emit("info depth 3 score cp 30 multipv 1 nodes 1000 pv 1g1f"));
          running = setTimeout(() => finish("1g1f"), ANALYSIS_MS);
        } else if (c === "go infinite") {
          running = setTimeout(() => finish("1g1f"), 1e9);
        } else if (c.startsWith("go")) {
          sent.push(c);
          const best = replies[moves] ?? "resign";
          const answer = () => {
            if (best !== "resign") emit(`info depth 9 score cp 30 multipv 1 nodes 1000 pv ${best}`);
            finish(best);
          };
          if (pace) running = setTimeout(answer, (Number(c.split(" ")[2]) / pace) * 1000);
          else queueMicrotask(answer);
        }
        if (c === "stop" && running) {
          clearTimeout(running);
          queueMicrotask(() => finish("1g1f"));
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
  analyzed.length = 0;
  store.newGame({ human: Color.BLACK, persona: AI }, InitialPositionSFEN.STANDARD);
  await store.startEngine();
});

afterEach(() => vi.useRealTimers());

describe("対局", () => {
  it("相手が応手する", async () => {
    await play("7g7f");
    expect(line()).toEqual(["7g7f", "3c3d"]);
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

  it("前の局面を見ている間は相手が指さず、対局に戻ると続きから指せる", async () => {
    await play("7g7f");
    store.goto(store.record.value.first);
    expect(store.mode.value).toBe("review");
    await vi.advanceTimersByTimeAsync(2000);
    expect(line()).toEqual([]);

    store.returnToLive();
    expect(line()).toEqual(["7g7f", "3c3d"]);
    await play("2g2f");
    expect(line()).toEqual(["7g7f", "3c3d", "2g2f", "8c8d"]);
  });

  it("前の局面に戻って違う手を指すと、そこから対局が続き、指し直した方が本譜になる", async () => {
    await play("7g7f");
    await play("2g2f");
    const fork = store.record.value.first.next!.next!;
    store.goto(fork);
    await play("6g6f");
    expect(store.mode.value).toBe("play");
    expect(store.liveNode.value).toBeNull();
    expect(line()).toEqual(["7g7f", "3c3d", "6g6f", "4c4d"]);
    expect(children(fork).map(usiOf)).toEqual(["6g6f", "2g2f"]);
  });

  it("前の局面に戻って同じ手を指すと、棋譜をなぞるだけで対局は変わらない", async () => {
    await play("7g7f");
    await play("2g2f");
    store.goto(store.record.value.first);
    await play("7g7f");
    expect(line()).toEqual(["7g7f"]);
    expect(store.liveNode.value).not.toBeNull();
    store.step(1);
    await play("2g2f");
    store.step(1);
    // 対局の局面まで進んだら、そのまま対局に戻る
    expect(store.liveNode.value).toBeNull();
    expect(store.mode.value).toBe("play");
    expect(line()).toEqual(["7g7f", "3c3d", "2g2f", "8c8d"]);
  });

  it("対局の途中では、前の局面でも相手の駒は動かせない", async () => {
    await play("7g7f");
    store.goto(store.record.value.first.next!);
    expect(store.movable.value).toBeNull();
    await play("8c8d");
    expect(line()).toEqual(["7g7f"]);
  });

  it("終局すると勝敗を出し、棋譜を動かすと消える", async () => {
    await play("9g9f");
    expect(store.outcome.value).toEqual({ kind: "win", reason: "投了・1手" });
    store.step(-1);
    expect(store.outcome.value).toBeNull();
    // 終局後の検討では両方の駒を動かせる
    expect(store.movable.value).toBe(Color.WHITE);

    store.newGame({ human: Color.BLACK, persona: AI }, InitialPositionSFEN.STANDARD);
    store.resign();
    expect(store.outcome.value?.kind).toBe("lose");
  });

  it("詰ませたら勝利になる", async () => {
    store.newGame({ human: Color.BLACK, persona: AI }, "4k4/9/4P4/9/9/9/9/9/4K4 b G 1");
    await play("G*5b");
    expect(store.outcome.value).toEqual({ kind: "win", reason: "詰み・1手" });
  });

  it("人間風の相手は、間を置いてから、よく指される手で応じる", async () => {
    // 偽の時計を進めても、モデルの読み込みは終わらないので、先に読んでおく
    await readHabits();
    const persona = { id: "kyu9", taste: 0 };
    store.newGame({ human: Color.BLACK, persona }, InitialPositionSFEN.STANDARD);
    await play("7g7f");
    expect(line()).toEqual(["7g7f"]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(line()).toHaveLength(2);
    expect(store.record.value.metadata.getStandardMetadata("whiteName" as never)).toBe("人間風 9級");
  });

  it("人間風の相手が考えている間に待ったをしても、前の局面の手は指されない", async () => {
    const persona = { id: "kyu9", taste: 0 };
    store.newGame({ human: Color.BLACK, persona }, InitialPositionSFEN.STANDARD);
    await play("7g7f");
    store.takeBack();
    await vi.advanceTimersByTimeAsync(5000);
    expect(line()).toEqual([]);
  });

  it("AI 上から上は、エンジンの最善手を、決めた量だけ読んで指す", async () => {
    const line = "7g7f 3c3d 2g2f 4c4d 2f2e 2b3c 3i4h 3a3b 5g5f 8b4b 5i6h 5a6b";
    store.newGame({ human: Color.BLACK, persona: { id: "ai4", taste: 0 } }, InitialPositionSFEN.STANDARD);
    expect(playerNames(store.record.value)[1]).toBe("AI 全力");
    const moves = line.split(" ");
    for (let i = 0; i < moves.length; i += 2) replies[moves.slice(0, i + 1).join(" ")] = moves[i + 1];
    replies[`${line} 6h7h`] = "6b7b";
    for (const usi of moves.filter((_, i) => i % 2 === 0)) await play(usi);
    sent.length = 0;
    await play("6h7h");
    expect(sent).toEqual(["go nodes 2500000"]);
    expect(usiOf(store.current.value)).toBe("6b7b");
  });

  it("王手をかけたら、相手は盤の「王手」の表示が消えるまで待ってから応じる", async () => {
    replies["R*5e"] = "5a4b";
    store.newGame({ human: Color.BLACK, persona: AI }, "4k4/9/9/9/9/9/9/9/4K4 b R 1");
    await play("R*5e");
    expect(line()).toEqual(["R*5e"]);
    await vi.advanceTimersByTimeAsync(600);
    expect(line()).toEqual(["R*5e", "5a4b"]);
  });

  it("前の版で保存した対局は、Lv に近い段階の相手と続きを指す", async () => {
    await play("7g7f");
    const saved = { id: "old", title: "", createdAt: 0, updatedAt: 0, moves: 2, playing: true, tree: serializeTree(store.record.value) };
    store.openSaved({ ...saved, config: { human: "black", level: 10 } });
    expect(store.config.value?.persona.id).toBe("ai4");
    await play("2g2f");
    expect(line()).toEqual(["7g7f", "3c3d", "2g2f", "8c8d"]);
    // 今はない段階は、いちばん下の段階にする。戦型の好みは残す
    store.openSaved({ ...saved, config: { human: "black", persona: { id: "gone", taste: 0.25 } } });
    expect(store.config.value?.persona).toEqual({ id: "kyu9", taste: 0.25 });
  });

  it("途中の局面から別の対局を始めても、元の本譜は変わらない", async () => {
    await play("7g7f");
    await play("2g2f");
    store.goto(store.record.value.first.next!.next!);
    store.playFromHere({ human: Color.BLACK, persona: AI });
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

describe("解析", () => {
  const nodes = () => pathTo(store.current.value).filter((n) => !store.resultText(n));

  it("対局中の空き時間に、指した局面を解析する", async () => {
    await play("7g7f");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(store.mode.value).toBe("play");
    expect(store.remaining.value).toBe(0);
    for (const n of nodes()) expect(nodeData(n).analysis?.searched).toBe(4_000_000);
  });

  it("時間が余っても、解析済みの局面を読み直さない", async () => {
    await play("7g7f");
    await vi.advanceTimersByTimeAsync(10_000);
    const count = analyzed.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(analyzed.length).toBe(count);
  });

  it("早指しで間に合わなかった局面は、対局後に同じ量だけ読む", async () => {
    await play("7g7f");
    await play("2g2f");
    store.resign();
    expect(store.remaining.value).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(store.remaining.value).toBe(0);
    for (const n of nodes()) expect(nodeData(n).analysis?.searched).toBe(4_000_000);
  });

  it("対局中に手が進んでも、読みかけの解析を打ち切らずに最後まで読む", async () => {
    await vi.advanceTimersByTimeAsync(300);
    const start = store.current.value;
    store.playMove(store.record.value.position.createMoveByUSI("7g7f")!);
    await vi.advanceTimersByTimeAsync(700);
    expect(nodeData(start).analysis?.searched).toBe(4_000_000);
    expect(analyzed.filter((m) => m === "")).toHaveLength(1);
  });

  it("検討中は見ている局面を優先し、打ち切った解析は結果として扱わない", async () => {
    await play("7g7f");
    store.resign();
    await vi.advanceTimersByTimeAsync(10_000);
    store.goto(store.record.value.first);
    store.playMove(store.record.value.position.createMoveByUSI("2g2f")!);
    const left = store.current.value;
    await vi.advanceTimersByTimeAsync(300);
    expect(nodeData(left).live?.lines).toHaveLength(1);
    store.playMove(store.record.value.position.createMoveByUSI("8c8d")!);
    await vi.advanceTimersByTimeAsync(100);
    expect(nodeData(left).analysis).toBeUndefined();
    expect(analyzed.at(-1)).toBe("2g2f 8c8d");
  });

  it("打ち切った解析を読み直すときは、前に読んだ量に追いつくまで、前の途中経過を残す", async () => {
    const start = store.current.value;
    const read = { depth: 9, nodes: 5000, lines: [{ cp: 77, pv: ["2g2f"] }] };
    nodeData(start).live = read;
    await vi.advanceTimersByTimeAsync(300); // 偽エンジンの途中経過は1000ノード
    expect(nodeData(start).live).toBe(read);
    await vi.advanceTimersByTimeAsync(1000);
    expect(nodeData(start).analysis?.lines[0].cp).toBe(30);
    expect(nodeData(start).live).toBeUndefined();
  });

  it("新しい対局を始めたら、前の棋譜の解析はやめる", async () => {
    await vi.advanceTimersByTimeAsync(300);
    store.newGame({ human: Color.WHITE, persona: AI }, InitialPositionSFEN.HANDICAP_ROOK);
    const before = analyzed.length;
    await vi.advanceTimersByTimeAsync(100);
    expect(analyzed.length).toBe(before + 1);
  });

  it("解析を深くすると、浅かった局面を読み直す", async () => {
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.remaining.value).toBe(0);
    store.updateSettings({ analysisNodes: 12_000_000 });
    expect(store.remaining.value).toBe(1);
    store.updateSettings({ analysisNodes: 4_000_000 });
  });
});

describe("端末の速さ", () => {
  afterEach(() => {
    pace = null;
    store.updateSettings({ speed: null });
  });

  it("測っているあいだは相手も解析も待ち、測り終えると速さを残して続ける", async () => {
    pace = 300_000;
    store.newGame({ human: Color.BLACK, persona: AI }, InitialPositionSFEN.STANDARD);
    store.measureSpeed();
    analyzed.length = 0;
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.bench.value).toBeGreaterThan(0);
    expect(analyzed).toEqual([]);
    await vi.advanceTimersByTimeAsync(8000);
    expect(store.bench.value).toBeNull();
    expect(store.settings.value.speed! / 300_000).toBeCloseTo(1, 1);
    expect(analyzed.length).toBeGreaterThan(0);
  });
});

describe("読み筋の追加", () => {
  it("追加した読み筋は、分岐を消すまで追加済みになる", async () => {
    await play("7g7f");
    const base = store.record.value.first;
    const pv = ["2g2f", "8c8d", "2f2e"];
    expect(isPvAdded(base, pv)).toBe(false);

    store.addPvBranch(base, pv);
    expect(line()).toEqual(["7g7f", "3c3d"]);
    expect(isPvAdded(base, pv)).toBe(true);
    // 解析が進んで先の手が変わっても、同じ手からの読み筋は追加済みのまま
    expect(isPvAdded(base, ["2g2f", "3c3d"])).toBe(true);
    // 実戦で指した手でも、その先の読み筋を足していなければ未追加
    expect(isPvAdded(base, ["7g7f", "8c8d"])).toBe(false);

    store.removeBranch(children(base).find((n) => usiOf(n) === "2g2f")!);
    expect(isPvAdded(base, pv)).toBe(false);
  });
});
