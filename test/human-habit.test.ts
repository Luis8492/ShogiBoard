import { beforeAll, describe, expect, it, vi } from "vitest";
import { Board, moveToUsi, usiToMove } from "../src/human/board";
import { type Aim, type Habits, ROOKS, bandOf, nextAim, nextRook, readHabits, rookOf } from "../src/human/habit";
import { PROFILES, type Profile, beyondTop, mixAt } from "../src/human/profile";
import { type Part, type Ranking, type ThinkRequest, think } from "../src/human/think";

/** 学んだ序盤のモデルを、読み込んだ回数 */
const loads = vi.hoisted(() => ({ hand: 0, aim: 0 }));
vi.mock("../src/human/habit-model.json", async (original) => {
  loads.hand++;
  return await original<object>();
});
vi.mock("../src/human/aim-model.json", async (original) => {
  loads.aim++;
  return await original<object>();
});

const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
function seeded(seed: number): () => number {
  let s = seed * 7919;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}
const boardAfter = (line: string[]): Board => {
  const board = Board.fromSfen(START);
  for (const usi of line) board.do(usiToMove(usi));
  return board;
};
/** エンジンの代わり。指した後の駒の損得だけを見る */
const search = async (position: string, multipv: number): Promise<Ranking> => {
  const board = boardAfter(position.split(" moves ")[1]?.split(" ") ?? []);
  const ranking = board.legalMoves().map((m): [string, number] => {
    const after = board.clone();
    after.do(m);
    return [moveToUsi(m), after.material() * board.side - after.worstCapture(board.side)];
  });
  return ranking.sort((a, b) => b[1] - a[1]).slice(0, multipv);
};
const ask = (line: string, more: Partial<ThinkRequest> = {}) =>
  think({ start: START, moves: line.split(" ").filter(Boolean), profile: PROFILES[2], taste: 0.3, search, random: seeded(1), opening: "learned", ...more });

describe("学んだ序盤", { timeout: 20_000 }, () => {
  // ほかのテストが読み込む前に確かめるので、いちばん初めに置く
  it("いつもの駒組みでは、モデルを読み込まない。学んだ序盤では、1度だけ読む", async () => {
    await ask("7g7f 3c3d", { opening: "usual" });
    expect(loads).toEqual({ hand: 0, aim: 0 });
    await ask("7g7f 3c3d");
    await ask("7g7f 3c3d 2g2f 8c8d");
    expect(loads).toEqual({ hand: 1, aim: 1 });
  });

  it("合法手を、戦法や囲いの名前なしで返す", async () => {
    for (const line of ["", "7g7f", "7g7f 3c3d 2g2f 4c4d", "7g7f 8c8d 2g2f 8d8e 8h7g 3c3d 7i8h 4a3b"]) {
      const t = await ask(line);
      expect(boardAfter(line.split(" ").filter(Boolean)).legalMoves().map(moveToUsi)).toContain(t.usi);
      expect([t.strategy, t.castle]).toEqual(["", ""]);
      expect(t.candidates.reduce((sum, c) => sum + c.chance, 0)).toBeCloseTo(1);
      expect(t.candidates.flatMap((c) => c.ideas).filter((x) => /^(駒組み|定跡)/.test(x))).toEqual([]);
    }
  });

  it("玉の行き先を次の手番へ持ち越す。手順が食い違えば、引き直す", async () => {
    const first = await ask("");
    const { aim } = first.memory!;
    expect(aim!.odds.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    // 割合を変えずに、持っている行き先だけを差し替えた記憶。割合の低いマスでも、増えていれば手放さない
    const line = `${first.usi} 3c3d`;
    const held = { king: 0, odds: aim!.odds.map((p, i) => (i === 0 ? 1e-12 : p)) };
    for (let seed = 1; seed <= 5; seed++) {
      expect((await ask(line, { random: seeded(seed), memory: { ...first.memory!, aim: held } })).memory!.aim!.king).toBe(0);
      expect((await ask(line, { random: seeded(seed), memory: { ...first.memory!, line: "2g2f 8c8d", aim: held } })).memory!.aim!.king).not.toBe(0);
    }
  });

  it("決まった受け答えは、必ず検討する", async () => {
    // 飛車先の歩を交換されたところ
    const t = await ask("7g7f 8c8d 2g2f 8d8e 6i7h 8e8f 8g8f 8b8f");
    expect(t.candidates.find((c) => c.usi === "P*8g")?.ideas).toContain("飛車先に歩を受ける");
    // 角を取られたところ
    expect((await ask("7g7f 3c3d 2g2f 2b8h+")).candidates.find((c) => c.usi === "7i8h")?.ideas).toContain("取られたら取り返す");
  });

  it("式の部品から、同じ確率を作れる", async () => {
    let parts: Part[] = [];
    const profile = { ...PROFILES[2], opening: { habit: [0.7, 0], care: [0.5, 0], eye: [0.3, 0], plan: 0.4, floor: 0 } } satisfies Profile;
    // 角を取られたところ。取り返さない手は、大きな損
    await ask("7g7f 3c3d 2g2f 2b8h+", { profile, aim: 70, rook: 6, inspect: (all) => (parts = all) });
    expect(parts.some((p) => p.seen.drop > 300)).toBe(true);
    const { eye, care, crowd, flat, plain, gives, hang } = profile.sight;
    const pull = parts.map(({ gaze, loss, blunders, seen, habit, toward }) => {
      const avoid = (cut: number) => (care - crowd * blunders + plain * seen.plain) * Math.log1p((loss * cut) / 0.12) + flat * Math.log1p((seen.drop * cut) / 240);
      // 300点までの損は、中盤の半分だけ避け、それを超えた分は、中盤と同じだけ避ける
      const small = avoid(Math.min(1, 300 / Math.max(1, seen.drop)));
      return Math.exp(0.3 * eye * gaze - 0.5 * small - (avoid(1) - small) - (seen.gives ? gives : 0) - (seen.hangs ? hang : 0) + 0.4 * toward!) * habit! ** 0.7;
    });
    const total = pull.reduce((a, b) => a + b, 0);
    for (const [k, { chance }] of parts.entries()) expect(chance).toBeCloseTo(pull[k] / total);
  });

  it("人がほとんど指さない手は、くじに入れない。ほかの手よりはっきり良ければ、入れる", async () => {
    const pool = async (line: string, floor: number) => {
      let parts: Part[] = [];
      await ask(line, { profile: { ...PROFILES[2], opening: { ...PROFILES[2].opening, floor } }, aim: 70, inspect: (all) => (parts = all) });
      return parts;
    };
    const [all, cut] = [await pool("7g7f 3c3d 2g2f 8c8d", 0), await pool("7g7f 3c3d 2g2f 8c8d", 0.05)];
    expect(all.some((p) => p.habit! < 0.05)).toBe(true);
    expect(cut.map((p) => p.usi)).toEqual(all.filter((p) => p.habit! >= 0.05).map((p) => p.usi));
    // 角を取られたところ。どの手も外れる高さにしても、取り返す手は残る
    expect((await pool("7g7f 3c3d 2g2f 2b8h+", 0.99)).map((p) => p.usi)).toContain("7i8h");
  });

  it("決めた飛車の筋へ振る手は、その筋の人の盤に近づく。飛車先を突く手は、遠ざかる", async () => {
    const [habits, line] = [await readHabits(), "7g7f 3c3d 6g6f 8c8d".split(" ")];
    const [board, moves] = [boardAfter(line), line.map(usiToMove)];
    const before = board.legalMoves().map(moveToUsi);
    const toward = (usi: string, rook: number) => habits.toward(board, moves, usiToMove(usi), 2, rook);
    expect(toward("2h6h", 6)).toBeGreaterThan(0);
    expect(toward("2h6h", 0)).toBeLessThan(0);
    expect(toward("2g2f", 6)).toBeLessThan(toward("2g2f", 0));
    // 盤は変えない
    expect(board.legalMoves().map(moveToUsi)).toEqual(before);
  });

  it("手が進むほど、人の割合より損を重く見る。負にはならない", () => {
    const [first, middle, last] = [1, 20.5, 40].map((ply) => mixAt({ habit: [0.8, -0.3], care: [0.6, 0.5], eye: [0.2, 0.3] }, ply));
    expect([first.habit, first.care, first.eye].map((v) => +v.toFixed(6))).toEqual([1.1, 0.1, 0]);
    expect(middle).toEqual({ habit: 0.8, care: 0.6, eye: 0.2 });
    expect([last.habit, last.care, last.eye].map((v) => +v.toFixed(6))).toEqual([0.5, 1.1, 0.5]);
  });

  it("上端では、人の指し方に引かれずに、いちばん良い手を指す", async () => {
    expect(beyondTop(1).opening).toMatchObject({ habit: [0, 0], plan: 0 });
    const line = "7g7f 3c3d 2g2f 2b8h+";
    expect((await ask(line, { profile: beyondTop(1) })).usi).toBe((await search(`x moves ${line}`, 1))[0][0]);
  });

  it("飛車の筋を初めに決めると、その筋へ振る手の割合が上がる", async () => {
    const shareOf = async (more: Partial<ThinkRequest>) => {
      let parts: Part[] = [];
      await ask("7g7f 3c3d 6g6f 8c8d", { aim: 1 * 9 + 7, inspect: (all) => (parts = all), ...more });
      return parts.find((p) => p.usi === "2h6h")?.habit ?? 0;
    };
    // 1級の人の割合では、好み 0.3 は振らない人、0.8 は6筋へ振る人になる
    const [stay, swing] = [await shareOf({ opening: "learned-rook" }), await shareOf({ opening: "learned-rook", taste: 0.8 })];
    expect(swing).toBeGreaterThan(2 * stay);
    expect(await shareOf({ rook: 6 })).toBe(swing);
  });

  it("飛車のつもりを見直すと、次の手番へ持ち越す。振り終えたら、見直さない", async () => {
    const opening = "learned-rook-review" as const;
    const first = await ask("", { opening, taste: 0.8 });
    expect(first.memory!.rook!.file).toBe(6);
    const line = `${first.usi} 8c8d`;
    // 今の割合がどうであっても、手放すしかない記憶（前は必ず6筋へ振ると見ていた）
    const sure = { file: 6, odds: ROOKS.map((r) => (r === 6 ? 1e9 : 0)) };
    expect((await ask(line, { opening, memory: { ...first.memory!, rook: sure } })).memory!.rook!.file).not.toBe(6);
    const swung = "7g7f 3c3d 2h6h 8c8d";
    expect((await ask(swung, { opening, memory: { line: "7g7f 3c3d 2h6h", plans: {}, rook: sure } })).memory!.rook).toEqual(sure);
  });

  it("指定がなければ、飛車の筋を初めに決める学んだ序盤で指す", async () => {
    for (const line of ["", "7g7f 3c3d 6g6f 8c8d"]) expect(await ask(line, { opening: undefined, taste: 0.8 })).toEqual(await ask(line, { opening: "learned-rook", taste: 0.8 }));
  });

  it("41手目からは、いつもの駒組みと同じ手を指す。目指していない型の名前は出さない。平手でない対局では、すべて同じ", async () => {
    // 金を上げ下げして、41手目にする
    const line = Array.from({ length: 10 }, () => "6i7h 4a3b 7h6i 3b4a").join(" ");
    const [with_, without] = [await ask(line), await ask(line, { opening: "usual" })];
    expect(without.strategy).not.toBe("");
    expect(with_).toEqual({ ...without, strategy: "", castle: "" });
    expect(with_.memory!.aim).toBeUndefined();
    const start = START.replace("1r5b1", "7b1").replace(" b ", " w ");
    const handicap = async (position: string, multipv: number): Promise<Ranking> => {
      const board = Board.fromSfen(start);
      for (const usi of position.split(" moves ")[1]?.split(" ") ?? []) board.do(usiToMove(usi));
      return board.legalMoves().slice(0, multipv).map((m, i) => [moveToUsi(m), -i]);
    };
    expect(await ask("", { start, search: handicap })).toEqual(await ask("", { start, search: handicap, opening: "usual" }));
  });
});

describe("学んだ序盤のモデル", () => {
  let habits: Habits;
  beforeAll(async () => void (habits = await readHabits()));

  it("レートを、6つの帯に当てはめる。範囲の外は、端の帯にする", () => {
    expect([100, 750, 1049, 1050, 2249, 2250, 3000].map(bandOf)).toEqual([0, 0, 0, 1, 4, 5, 5]);
    expect(PROFILES.map((p) => bandOf(p.rating))).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("好みを均等に動かすと、飛車の筋は人の割合のとおりに分かれる", () => {
    for (let band = 0; band < 6; band++) {
      const rooks = Array.from({ length: 1000 }, (_, i) => rookOf(band, (i + 0.5) / 1000));
      expect(rooks[0]).toBe(0);
      expect(ROOKS.every((r) => rooks.includes(r))).toBe(true);
      const swing = rooks.filter((r) => r > 0).length / rooks.length;
      expect(swing).toBeGreaterThan(0.37);
      expect(swing).toBeLessThan(0.47);
    }
  });

  it("初手は角道か飛車先を突く。玉の行き先で、手の割合が変わる", () => {
    const share = (line: string[], king: number, usi: string) => {
      const board = boardAfter(line);
      const legal = board.legalMoves();
      return habits.moves(board, line.map(usiToMove), legal, 4, { king })[legal.map(moveToUsi).indexOf(usi)];
    };
    const [home, right] = [4 * 9 + 8, 1 * 9 + 7];
    expect(share([], right, "7g7f") + share([], right, "2g2f")).toBeGreaterThan(0.7);
    const line = ["7g7f", "3c3d", "6g6f", "8c8d", "2h6h", "7a6b"];
    expect(share(line, right, "5i4h")).toBeGreaterThan(2 * share(line, home, "5i4h"));
  });

  it("飛車のつもりは、その筋の割合が下がった分だけ、あきらめる", () => {
    const random = seeded(5);
    const files = Array.from({ length: 2000 }, () => nextRook({ file: 7, odds: [0.5, 0.1, 0.1, 0.2, 0.1, 0] }, [0.7, 0.05, 0.1, 0.05, 0.1, 0], random).file);
    expect(new Set(files)).toEqual(new Set([0, 7]));
    expect(files.filter((f) => f === 7).length / files.length).toBeCloseTo(0.25, 1);
  });

  it("行き先は、割合が増えたマスへだけ移る", () => {
    const held: Aim = { king: 1, odds: [0.2, 0.6, 0.2] };
    const now = [0.2, 0.3, 0.5];
    const random = seeded(3);
    const kings = Array.from({ length: 2000 }, () => nextAim(held, now, random).king);
    expect(kings).not.toContain(0);
    // 0.6 から 0.3 に下がったので、半分の確率で手放す
    expect(kings.filter((k) => k === 1).length / kings.length).toBeCloseTo(0.5, 1);
  });
});
