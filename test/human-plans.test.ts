import { describe, expect, it } from "vitest";
import { Board, moveToUsi, usiToMove } from "../src/human/board";
import { shapingFor } from "../src/human/plans";
import { PROFILES, beyondTop } from "../src/human/profile";
import { CASTLES, LINES, STRATEGIES } from "../src/human/setups";

const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
/** 合法手だけを受け付けて、指し手の番号に直す */
const played = (moves: string): number[] => {
  const board = Board.fromSfen(START);
  return moves.split(" ").filter(Boolean).map((usi) => {
    const m = usiToMove(usi);
    if (!board.legalMoves().includes(m)) throw new Error(`指せない手: ${usi}`);
    board.do(m);
    return m;
  });
};
const shaping = (moves: string, taste: number | null = null, known = 1) => shapingFor(Board.fromSfen(START), played(moves), taste, known);
/** 思い浮かぶ手 */
const steps = (moves: string, taste: number | null = null, known = 1) => [...shaping(moves, taste, known).steps.keys()].map(moveToUsi);
/** 思い浮かぶ手の中で、その手が選ばれる割合 */
const share = (moves: string, usi: string, taste: number | null = null): number => {
  const all = shaping(moves, taste).steps;
  return (all.get(usiToMove(usi))?.weight ?? 0) / [...all.values()].reduce((sum, x) => sum + x.weight, 0);
};
const strategyOf = (name: string) => STRATEGIES.find((s) => s.name === name)!;
const castleOf = (name: string) => CASTLES.find((c) => c.name === name)!;
/** いろいろな好みの人 */
const people = Array.from({ length: 60 }, (_, i) => (i + 0.5) / 60);

/** 金矢倉に組み上がった後で、後手が中飛車に振った局面 */
const YAGURA_THEN_SWING = "7g7f 3c3d 6g6f 8c8d 7i6h 1c1d 6h7g 5c5d 2g2f 4a3b 3i4h 3a4b 6i7h 6a5b 4i5h 5a4a 5g5f 7c7d 8h7i 4c4d 5i6i 5b4c 5h6g 4a3a 7i6h 9c9d 6i7i 1d1e 7i8h 8b5b";

describe("戦法と囲いの知識", () => {
  it("使う囲いと、発展の元がすべて定義されている", () => {
    const names = new Set(CASTLES.map((c) => c.name));
    expect(names.size).toBe(CASTLES.length);
    expect(new Set(STRATEGIES.map((s) => s.name)).size).toBe(STRATEGIES.length);
    for (const c of CASTLES) for (const from of c.after) expect(names, c.name).toContain(from);
    for (const s of STRATEGIES) for (const c of s.castles) {
      expect(names, s.name).toContain(c.replace("*", ""));
      expect(castleOf(c.replace("*", "")).style, `${s.name} の ${c}`).toBe(s.style);
    }
    for (const line of LINES) for (const name of line.uses.split(" ")) expect(strategyOf(name), name).toBeTruthy();
  });

  it("囲いは、教わった順に発展する", () => {
    const from = (name: string): string[] => [name, ...castleOf(name).after.flatMap(from)];
    expect(from("銀冠")).toEqual(["銀冠", "高美濃囲い", "美濃囲い", "片美濃囲い"]);
    for (const name of ["金矢倉", "雁木囲い", "ツノ銀雁木"]) expect(from(name)).toContain("カニ囲い");
    for (const name of ["左美濃", "左銀冠", "天守閣美濃", "居飛車穴熊", "elmo囲い", "二枚金の舟囲い（左の金無双）"]) expect(from(name)).toContain("舟囲い");
  });

  it("定跡はすべて合法手でできている", () => {
    for (const { moves } of LINES) expect(() => played(moves)).not.toThrow();
  });
});

describe("相手に合わせる", () => {
  it("相手が飛車を振れば、対振り飛車の戦法を選ぶ", () => {
    for (const taste of people) {
      expect(strategyOf(shaping("2g2f 3c3d 2f2e 2b3c 7g7f 4c4d 3i4h 8b4b 5g5f 5a6b", taste).strategy).against).toBe("振");
      expect(strategyOf(shaping("2g2f 8c8d 2f2e 8d8e 7g7f 3c3d 6i7h 4a3b", taste).strategy).against).toBe("居");
    }
  });

  it("飛車を振っていれば、振り飛車の囲いへ玉を動かす。後手番でも同じ", () => {
    const black = "7g7f 3c3d 6g6f 8c8d 2h6h 7a6b";
    const white = "9g9f 3c3d 2g2f 4c4d 7g7f 8b4b 3i4h";
    expect(strategyOf(shaping(black).strategy).style).toBe("振");
    expect(steps(black)).toContain("5i4h");
    expect(shaping(white).strategy).toBe(shaping(black).strategy);
    expect(steps(white)).toContain("5a6b");
  });

  it("相振り飛車で三間や四間に振ったら、角を7七へ上がるのは、たまにしか考えない", () => {
    // プロと女流の棋譜では、この立場の861人のうち14%が、40手目までに上がっている
    for (const taste of people) for (const rook of ["2h7h", "2h6h"]) {
      expect(share(`7g7f 3c3d 6g6f 4c4d ${rook} 8b3b 5i4h 5a6b`, "8h7g", taste)).toBeLessThan(0.1);
    }
  });

  it("飛車先を受けていなければ、交換を考える", () => {
    for (const taste of people) {
      const s = shaping("2g2f 3c3d 2f2e 4c4d 7g7f 7a6b", taste);
      if (strategyOf(s.strategy).style === "居") expect([...s.steps.keys()].map(moveToUsi)).toContain("2e2d");
    }
  });
});

describe("決まった受け答え", () => {
  it("飛車先の歩を交換されたら、駒がぶつかっていても歩を受ける", () => {
    const s = shaping("7g7f 8c8d 2g2f 8d8e 6i7h 8e8f 8g8f 8b8f");
    expect(s.steps.get(usiToMove("P*8g"))?.why).toBe("飛車先に歩を受ける");
    // ▲2五歩と攻め合う手も棋譜には多いが、まず受ける手が浮かぶ
    expect(Math.max(...[...s.steps.values()].map((x) => x.weight))).toBe(s.steps.get(usiToMove("P*8g"))!.weight);
    expect(s.clash).toBe(false);
  });

  it("歩がぶつかれば、予定の駒組みより読みを優先する", () => {
    expect(shaping("7g7f 3c3d 6g6f 8c8d 2h6h 8d8e 8h7g 7a6b").clash).toBe(false);
    expect(shaping("7g7f 3c3d 6g6f 8c8d 2h6h 8d8e 8h7g 7c7d 6f6e 7d7e").clash).toBe(true);
  });
});

describe("囲いを崩さない", () => {
  it("矢倉に組んだ後で飛車を振られても、玉も金銀も戻さない", () => {
    const board = Board.fromSfen(START);
    for (const m of played(YAGURA_THEN_SWING)) board.do(m);
    for (const taste of people) {
      const s = shaping(YAGURA_THEN_SWING, taste);
      expect(strategyOf(s.strategy).against).toBe("振");
      // 囲いを作っている 8八玉・7八金・6七金・7七銀 は、どの人も動かそうとしない
      for (const m of s.steps.keys()) expect(["8h", "7h", "6g", "7g"]).not.toContain(moveToUsi(m).slice(0, 2));
      for (const usi of ["6g5g", "8h9h"]) expect(s.breaks.has(usiToMove(usi)), usi).toBe(true);
    }
  });

  it("7八に金がいるときに飛車を振られたら、玉は6八より6九へ行く", () => {
    // 実戦で、行き先が金でふさがっているのに ▲6八玉 と指した局面。棋譜でこの形から玉を動かした362人は、6九が76%、6八が19%
    const swung = "2g2f 3c3d 7g7f 4c4d 2f2e 2b3c 6i7h 8b2b";
    for (const taste of people) {
      expect(share(swung, "5i6h", taste)).toBeLessThan(0.2);
      const later = `${swung} 3i4h 3a4b`;
      if (strategyOf(shaping(later, taste).strategy).style === "居") expect(share(later, "5i6h", taste)).toBeLessThan(share(later, "5i6i", taste) / 2);
    }
  });

  it("できあがった囲いを理由なく崩す手や、元いたマスへ戻る手を避ける", () => {
    const built = shaping("7g7f 3c3d 6g6f 8c8d 2h6h 7a6b 5i4h 5a4b 4h3h 4b3b 3h2h 5c5d 3i3h 6a5b 6i5h 1c1d");
    for (const usi of ["2h1h", "5h4h"]) expect(built.breaks.has(usiToMove(usi)), usi).toBe(true);
    // 7七へ上がって8八へ引いた角。もう一度7七へ上がるのは、駒組みではない
    const again = shaping("7g7f 3c3d 2g2f 4c4d 3i4h 8b4b 5i6h 5a6b 8h7g 6b7b 7g8h 7b8b");
    expect([...again.steps.keys()].map(moveToUsi)).not.toContain("8h7g");
    expect(again.breaks.has(usiToMove("8h7g"))).toBe(true);
  });

  it("41手目からは駒組みの手を勧めない。囲いを崩す手は、その先も避ける", () => {
    // 相穴熊の、駒がぶつかっていない局面
    const quiet = "2g2f 3c3d 7g7f 4c4d 3i4h 3a3b 5i6h 8b4b 6h7h 5a6b 5g5f 6b7b 4i5h 7b8b 8h7g 2b3c 7h8h 9a9b 9i9h 8b9a 8h9i 7a8b 7i8h 6a7a 4h5g 4a5a 6i7i 5a6a 2f2e 6a7b 5h6h 3b4c 6h7h 4c5d 7g8f 7a6b 6g6f 4b3b";
    expect(shaping(quiet, 0.3).steps.size).toBeGreaterThan(0);
    const later = shaping(`${quiet} 9g9f 3c4b`, 0.3);
    expect(later.steps.size).toBe(0);
    expect(later.breaks.size).toBeGreaterThan(0);
  });
});

describe("戦法を替えすぎない", () => {
  it("石田流の相手が玉頭の歩を突いても、居飛車とは見誤らない", () => {
    const ishida = "7g7f 3c3d 7f7e 4c4d 2h7h 8c8d 5i4h 7a6b 4h3h 5a4b 6g6f 4b3b 7h7f 6a5b 3h2h 1c1d 3i3h 9c9d 2g2f";
    for (const taste of people) expect(strategyOf(shaping(ishida, taste).strategy).against).toBe("振");
  });

  it("どの人も、20手目までの同じ駒組みの途中で何度も目標を変えない", () => {
    const moves = "7g7f 3c3d 2g2f 4c4d 3i4h 8b4b 5i6h 5a6b 6h7h 6b7b 4i5h 7b8b 5g5f 7a7b 9g9f 9c9d 2f2e 2b3c 1g1f 1c1d".split(" ");
    for (const taste of people) {
      const names = Array.from({ length: 10 }, (_, i) => shaping(moves.slice(0, i * 2).join(" "), taste).strategy);
      const changes = names.filter((n, i) => i > 0 && n !== names[i - 1]);
      expect(changes.length, names.join("→")).toBeLessThanOrEqual(3);
      expect(new Set(names.slice(6)).size, names.join("→")).toBe(1);
    }
  });
});

describe("人による違い", () => {
  it("好みは1局の間変わらず、人によって違う", () => {
    expect(new Set(people.map((t) => shaping("", t).strategy)).size).toBeGreaterThan(6);
    expect(shaping("", 0.3)).toEqual(shaping("", 0.3));
  });

  it("飛車を先に振る人も、相手の出方を見てから振る人もいる", () => {
    const first = (taste: number) => {
      const s = shaping("7g7f 3c3d 6g6f 1c1d", taste);
      if (strategyOf(s.strategy).style !== "振") return null;
      return moveToUsi([...s.steps].sort((a, b) => b[1].weight - a[1].weight)[0][0]).startsWith("2h");
    };
    const all = people.map(first);
    expect(all).toContain(true);
    expect(all).toContain(false);
  });

  it("知らない戦法や囲いは選ばない", () => {
    for (const taste of people) {
      const { strategy, castle } = shaping("7g7f 3c3d 6g6f 8c8d 2h6h 7a6b", taste, 0.05);
      expect(strategyOf(strategy).level).toBeLessThanOrEqual(0.05);
      if (castle) expect(castleOf(castle).level).toBeLessThanOrEqual(0.05);
    }
  });
});

describe("定跡", () => {
  it("手順が違っても、同じ局面なら続きを思い出す", () => {
    const why = (moves: string) => people.flatMap((t) => [...shaping(moves, t).steps].map(([m, s]) => `${moveToUsi(m)} ${s.why}`));
    expect(why("7g7f 3c3d 2g2f 8c8d 2f2e 8d8e")).toContain("6i7h 定跡: 横歩取り");
    expect(why("2g2f 8c8d 7g7f 3c3d 2f2e 8d8e")).toContain("6i7h 定跡: 横歩取り");
    expect(why("9g9f 9c9d").filter((w) => w.includes("定跡"))).toEqual([]);
  });
});

describe("読んで確かめた結果で、戦型と囲いを選び直す", () => {
  const vetoed = (moves: string, taste: number, ...names: string[]) => shapingFor(Board.fromSfen(START), played(moves), taste, 1, undefined, new Set(names));

  it("見送った筋には飛車を振らない", () => {
    const swinging = people.filter((t) => shaping("7g7f 3c3d", t).swing?.to === "R6h");
    expect(swinging.length).toBeGreaterThan(0);
    for (const t of swinging) expect(vetoed("7g7f 3c3d", t, "R6h").swing?.to).not.toBe("R6h");
  });

  it("どの筋も見送れば、居飛車を選ぶ", () => {
    for (const t of people) expect(vetoed("7g7f 3c3d", t, "R5h", "R6h", "R7h", "R8h", "R2h").swing).toBeUndefined();
  });

  it("見送った囲いは目指さない", () => {
    const moves = "7g7f 3c3d 6g6f 8c8d 2h6h 6a5b";
    const castles = new Set(people.map((t) => shaping(moves, t).castle));
    for (const castle of castles) for (const t of people) expect(vetoed(moves, t, castle).castle).not.toBe(castle);
  });
});

describe("棋力ごとの、許す損の幅", () => {
  const line = [...PROFILES, beyondTop(0.5), beyondTop(1)];

  it("棋力が上がるほど狭くなり、上端では0になる", () => {
    for (let i = 1; i < line.length; i++) expect(line[i].allow, line[i].name).toBeLessThan(line[i - 1].allow);
    expect(line.at(-1)!.allow).toBe(0);
  });

  it("棋力が上がるほど、先の厳しい手まで見える", () => {
    for (let i = 1; i < line.length; i++) expect(line[i].sees, line[i].name).toBeGreaterThanOrEqual(line[i - 1].sees);
  });
});
