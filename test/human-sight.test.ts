import { describe, expect, it } from "vitest";
import { PROFILES, UPPER, beyondTop } from "../src/human/profile";
import { Board, usiToMove } from "../src/human/board";
import { type Seen, desires, glanceOf, hopeOf, oddsOf, reachOf, readsMate, shortlist, slipOf, worthOf } from "../src/human/sight";

describe("検討する手の足切り", () => {
  // 目を引くが損な手、目立たない好手、どちらもほどほどの手、どちらも悪い手
  const gaze = [3, -1, 1, 0];
  const worth = [0.2, 0.7, 0.5, 0.1];

  it("目の行きやすさと読みを足した順に、決めた数だけ残す", () => {
    expect(shortlist(gaze, worth, { breadth: 2, judge: 5 })).toEqual([0, 2]);
    expect(shortlist(gaze, worth, { breadth: 3, judge: 5 })).toEqual([0, 2, 1]);
    // 合法手のほうが少なければ、全部を検討する
    expect(shortlist(gaze, worth, { breadth: 15, judge: 5 })).toHaveLength(4);
    expect(shortlist(gaze, worth, { breadth: Infinity, judge: 5 })).toHaveLength(4);
  });

  it("読みを当てにする人ほど、見た目に引かれず、好手を残す", () => {
    expect(shortlist(gaze, worth, { breadth: 1, judge: 0 })).toEqual([0]);
    expect(shortlist(gaze, worth, { breadth: 1, judge: 20 })).toEqual([1]);
  });

  it("検討する手の数は棋力によらず、強い人ほど読みを当てにする。上端では、読みだけで残す", () => {
    PROFILES.slice(1).forEach((p, i) => {
      expect(p.sight.breadth).toBe(PROFILES[i].sight.breadth);
      expect(p.sight.judge).toBeGreaterThan(PROFILES[i].sight.judge);
    });
    const last = PROFILES.at(-1)!.sight;
    expect(beyondTop(0).sight).toEqual(last);
    expect(beyondTop(0.5).sight).toMatchObject({ breadth: last.breadth, judge: 2 * last.judge });
    // どんなに目立たなくても、いちばん良い手は残る
    expect(shortlist([9, 9, -9], [0.5, 0.5, 0.501], { ...beyondTop(1).sight, breadth: 1 })).toEqual([2]);
  });
});

describe("検討した手から1手を選ぶ確率", () => {
  /** 互角の局面で、評価値の差が drops の手を、棋力 sight の人が選ぶ確率 */
  const odds = (sight: (typeof PROFILES)[number]["sight"], drops: number[], gaze = drops.map(() => 0), blunders = 0, seen: Partial<Seen>[] = []) =>
    oddsOf(desires(gaze, drops.map((d) => worthOf(0) - worthOf(-d)), blunders, sight, drops.map((drop, i) => ({ drop, plain: 0, gives: false, ...seen[i] }))));

  it("目につく手ほど、損の小さい手ほど、選ばれやすい", () => {
    for (const { sight } of PROFILES) {
      const byDrop = odds(sight, [0, 100, 300, 600, 1500]);
      for (let i = 1; i < byDrop.length; i++) expect(byDrop[i]).toBeLessThan(byDrop[i - 1]);
      const byGaze = odds(sight, [200, 200, 200], [2, 1, -1]);
      expect(byGaze[0]).toBeGreaterThan(byGaze[1]);
      expect(byGaze[1]).toBeGreaterThan(byGaze[2]);
      expect(byDrop.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    }
  });

  it("強い人ほど悪手を選ばず、その違いは、損が大きいほど開く", () => {
    const ratio = (drop: number) => PROFILES.map(({ sight }) => { const [best, bad] = odds(sight, [0, drop]); return bad / best; });
    const [small, large] = [ratio(100), ratio(800)];
    for (const list of [small, large]) for (let i = 1; i < list.length; i++) expect(list[i]).toBeLessThan(list[i - 1]);
    expect(large[0] / large.at(-1)!).toBeGreaterThan(2 * (small[0] / small.at(-1)!));
  });

  it("悪手ばかりの局面では、悪手を選びやすくなる。それでも、良い手のほうが選ばれやすい", () => {
    for (const { sight } of PROFILES) {
      const [easy, hard] = [0, 1].map((blunders) => odds(sight, [0, 600], [0, 0], blunders)[1]);
      expect(hard).toBeGreaterThan(easy);
      expect(hard).toBeLessThan(0.5);
    }
  });

  it("同じ損でも、駒の損として見える手は選ばれにくい。相手の応手の後に駒を損している手は、良い手でも選ばれにくい", () => {
    for (const { sight } of PROFILES) {
      const [hidden, plain] = [0, 1].map((share) => odds(sight, [0, 400], [0, 0], 0, [{}, { plain: share }])[1]);
      expect(plain).toBeLessThan(hidden);
      const [keeps, gives] = [false, true].map((given) => odds(sight, [0, 0], [0, 0], 0, [{}, { gives: given }])[1]);
      expect(keeps).toBeCloseTo(0.5);
      expect(gives).toBeLessThan(0.45);
      const hangs = odds(sight, [0, 0], [0, 0], 0, [{}, { hangs: true }])[1];
      expect(hangs).toBeLessThan(0.4);
    }
  });

  it("相手の損の見込みが大きい手は、優勢なほど選ばれやすい。劣勢では、ほとんど変わらない", () => {
    const sight = { ...PROFILES[2].sight, press: 0.2 };
    const share = (best: number) => odds(sight, [0, 0], [0, 0], 0, [{ hope: hopeOf(100, best) }, { hope: hopeOf(600, best) }])[1];
    expect(share(600)).toBeGreaterThan(share(0));
    expect(share(0)).toBeGreaterThan(share(-600));
    expect(share(-1500)).toBeCloseTo(0.5, 1);
    expect(hopeOf(5000, 600)).toBe(hopeOf(1000, 600));
  });

  it("相手の損の見込みは、目につく応手の損が大きいほど大きい", () => {
    const { sight } = PROFILES[2];
    const cp = [0, -800, -100];
    const worth = cp.map((x) => worthOf(x));
    // 正しい応手（1つ目）が目につくとき、悪い応手（2つ目）が目につくとき
    const [found, hidden] = [[3, 0, 0], [0, 3, 0]].map((gaze) => slipOf(gaze, worth, cp, sight));
    expect(hidden).toBeGreaterThan(found);
    expect(found).toBeGreaterThanOrEqual(0);
    expect(slipOf([0], [worthOf(50)], [50], sight)).toBe(0);
  });

  it("損の見え方を渡さなければ、勝率で測った損と目の行きやすさだけで決まる", () => {
    const { sight } = PROFILES[2];
    const loss = worthOf(0) - worthOf(-300);
    const [best, bad] = oddsOf(desires([0, 0], [0, loss], 0, sight));
    expect(bad / best).toBeCloseTo(Math.exp(-sight.care * Math.log1p(loss / 0.12)));
  });

  it("七段より上の段階は、七段より強く、上ほど悪手も小さな損も選ばない", () => {
    const line = [PROFILES.at(-1)!, ...UPPER];
    for (const drop of [30, 200]) {
      const bad = line.map(({ sight }) => odds(sight, [0, drop], [0, 1])[1]);
      for (let i = 1; i < bad.length; i++) expect(bad[i]).toBeLessThan(bad[i - 1]);
      expect(bad.at(-1)).toBeCloseTo(0);
    }
  });

  it("上端に近づくほど、目を引く悪手を選ばなくなり、上端では最善手だけを選ぶ", () => {
    const blunder = [0, 0.3, 0.6, 0.9, 1].map((t) => odds(beyondTop(t).sight, [0, 200], [0, 3])[1]);
    for (let i = 1; i < blunder.length; i++) expect(blunder[i]).toBeLessThan(blunder[i - 1]);
    expect(odds(beyondTop(1).sight, [0, 1], [0, 5])[0]).toBeCloseTo(1);
    expect(odds(beyondTop(0).sight, [0, 200], [0, 3])).toEqual(odds(PROFILES.at(-1)!.sight, [0, 200], [0, 3]));
  });
});

describe("今動いたばかりの駒にかかわる手", () => {
  // 先手が 5五に銀を出たところ
  const board = Board.fromSfen("4r3b/9/5n3/4p4/4S4/9/9/9/K7k w - 60");
  const at = (usi: string, beforeLast: string | null = null) => glanceOf(board, usiToMove(usi), usiToMove("5f5e"), beforeLast === null ? null : usiToMove(beforeLast));

  it("今動いた駒を取る手と、自分が直前に動かした駒で続けて取る手を見分ける", () => {
    expect(at("5d5e")).toBe("retakes");
    expect(at("4c5e", "3a4c")).toBe("retakes");
    expect(at("1a2b", "3a4c")).toBeNull();
    const other = Board.fromSfen("4k4/9/9/4r4/9/4R4/9/9/K8 b - 60");
    expect(glanceOf(other, usiToMove("5f5d"), usiToMove("5a5b"), usiToMove("5i5f"))).toBe("follows");
    expect(glanceOf(other, usiToMove("5f5d"), usiToMove("5a5b"), usiToMove("9h9i"))).toBeNull();
  });
});

describe("詰みを読み切れる手数", () => {
  it("長い詰みほど読み切りにくく、棋力が上がるほど読み切りやすい", () => {
    for (const curve of PROFILES.flatMap((p) => [p.mate, p.threat])) for (const n of [1, 3, 5, 7, 9]) expect(readsMate(n + 2, curve)).toBeLessThan(readsMate(n, curve));
    for (const n of [3, 7, 11, 15]) {
      PROFILES.slice(1).forEach((p, i) => {
        expect(readsMate(n, p.mate)).toBeGreaterThan(readsMate(n, PROFILES[i].mate));
        expect(readsMate(n, p.threat)).toBeGreaterThan(readsMate(n, PROFILES[i].threat));
      });
    }
  });

  it("一手ごとに決める手数は、確率の曲線どおりにばらつく", () => {
    const { mate } = PROFILES[0];
    const lucks = Array.from({ length: 999 }, (_, i) => (i + 1) / 1000);
    for (const n of [1, 3, 5, 7]) {
      const share = lucks.filter((u) => reachOf(mate, u) >= n).length / lucks.length;
      expect(share).toBeCloseTo(readsMate(n, mate), 2);
    }
  });

  it("上端では、どんな詰みも読み切る", () => {
    expect(reachOf(beyondTop(1).mate, 0.999)).toBe(Infinity);
    expect(reachOf(beyondTop(1).threat, 0.999)).toBe(Infinity);
    expect(reachOf(beyondTop(0.5).mate, 0.5)).toBeCloseTo(2 * reachOf(PROFILES.at(-1)!.mate, 0.5));
  });
});
