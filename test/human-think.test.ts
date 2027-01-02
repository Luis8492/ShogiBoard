import { describe, expect, it } from "vitest";
import { Board, type M, moveToUsi, usiToMove } from "../src/human/board";
import { PROFILES, type Profile, beyondTop } from "../src/human/profile";
import { MATE, type Sight } from "../src/human/sight";
import { type Ranking, think } from "../src/human/think";

/** 線形合同法の乱数。テストを毎回同じ結果にする。 */
function seeded(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

/** エンジンの代わり。駒の損得だけを見て、取り返しまで読む。 */
async function search(position: string, multipv: number): Promise<Ranking> {
  const known = searched.get(position);
  if (known) return known.slice(0, multipv);
  const [start, moves] = position.replace(/^sfen /, "").split(" moves ");
  const board = Board.fromSfen(start);
  for (const usi of moves?.split(" ") ?? []) board.do(usiToMove(usi));
  const best = (depth: number): number => {
    const legal = board.legalMoves();
    if (!legal.length) return -MATE;
    if (!depth) return board.material() * board.side;
    return Math.max(...legal.map((m) => value(m, depth)));
  };
  const value = (m: M, depth: number): number => {
    const captured = board.do(m);
    const v = -best(depth - 1);
    board.undo(m, captured);
    return v;
  };
  const ranking: Ranking = board.legalMoves().map((m) => [moveToUsi(m), value(m, 2)]);
  ranking.sort((a, b) => b[1] - a[1]);
  searched.set(position, ranking);
  return ranking.slice(0, multipv);
}
const searched = new Map<string, Ranking>();

const weakest = PROFILES[0];
const seeing = (sight: Partial<Sight>): Profile => ({ ...weakest, sight: { ...weakest.sight, ...sight } });
const always = { reach: Infinity, spread: 1 };
const upTo = (n: number) => ({ reach: n, spread: 0.01 });
/** わずかな損も避ける人の、手の選び方 */
const strict: Partial<Sight> = { eye: 0, care: 1e9, crowd: 0 };
/** どの手も検討し、どんな詰みも読み切り、いちばん良い手だけを指す人 */
const perfect: Profile = { ...seeing({ breadth: Infinity, ...strict }), mate: always, threat: always };
/** 最善手だけを指すが、自分の詰みは n 手までしか読み切れない人 */
const reading = (n: number): Profile => ({ ...perfect, mate: upTo(n) });
/** 最善手だけを指すが、相手の詰みは n 手までしか読み切れない人 */
const guarding = (n: number): Profile => ({ ...perfect, threat: upTo(n) });

const ask = (start: string, opts: { moves?: string[]; profile?: Profile; seed?: number; taste?: number } = {}) =>
  think({
    start,
    moves: opts.moves ?? [],
    profile: opts.profile ?? perfect,
    taste: opts.taste ?? 0,
    search,
    random: seeded((opts.seed ?? 1) * 7919),
  });

describe("think", { timeout: 20_000 }, () => {
  it("詰みがあれば詰ます。合法手がなければ投了する。", async () => {
    expect((await ask("4k4/9/4P4/9/9/9/9/9/4K4 b G 1")).usi).toBe("G*5b");
    expect((await ask("4k4/4G4/4P4/9/9/9/9/9/4K4 w - 1")).usi).toBe("resign");
  });

  it("ただの飛車は取り、守られた歩を飛車で取りはしない", async () => {
    expect((await ask("4k4/9/9/9/4r4/9/4L4/9/4K4 b - 60")).usi).toBe("5g5e");
    expect((await ask("4k4/9/9/4p4/4p4/9/9/9/K3R4 b - 60")).usi).not.toBe("5i5e");
  });

  it("歩で飛車を取れるなら取る。取られる側なら飛車を逃げる。", async () => {
    expect((await ask("4k4/9/9/9/9/9/7p1/7R1/K6S1 w - 60")).usi.slice(0, 4)).toBe("2g2h");
    // 2八の飛車で 2七の歩を取れないよう、桂で守ってある
    const escape = await ask("4k4/9/9/9/7n1/6p2/7p1/7R1/K6S1 b - 60");
    expect(escape.usi.slice(0, 2)).toBe("2h");
  });

  // 5四の歩は飛車で取れるが、5三の歩で取り返される
  const trap = "3gkg3/9/p3p3p/4p4/9/9/9/9/K3R4 b - 60";

  it("検討した手から、書き出した確率のとおりに選ぶ。目を引く悪手も、ときどき指す", async () => {
    const counts = new Map<string, number>();
    let chances: Map<string, number> | undefined;
    const runs = 400;
    for (let seed = 1; seed <= runs; seed++) {
      const t = await ask(trap, { profile: { ...weakest, mate: always, threat: always }, seed });
      counts.set(t.usi, (counts.get(t.usi) ?? 0) + 1);
      const now = new Map(t.candidates.map((c) => [c.usi, c.chance]));
      // 同じ局面なら、検討する手も確率も、いつも同じ
      if (chances) expect([...now].sort()).toEqual([...chances].sort());
      chances = now;
      expect(t.candidates[0].usi).toBe(t.usi);
    }
    expect([...chances!.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    for (const [usi, p] of chances!) expect(Math.abs((counts.get(usi) ?? 0) / runs - p)).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / runs) + 0.005);
    // 歩を取る手は、取り返されて飛車を損する。めったに選ばないが、選ばないわけではない
    expect(chances!.get("5i5d")!).toBeGreaterThan(0);
    expect(chances!.get("5i5d")!).toBeLessThan(0.05);
    expect((await ask(trap)).usi).not.toBe("5i5d");
  });

  it("相手の悪手の直後は、損を避ける強さが下がり、悪い手を選びやすくなる。前の手番の読みより形勢が良くなっていれば、悪手だったとみる", async () => {
    const profile = { ...weakest, mate: always, threat: always, sight: { ...weakest.sight, slack: 0.32 } };
    const chance = async (more: { swing?: number; value?: number }) => {
      const memory = more.value === undefined ? undefined : { line: "", plans: {}, value: more.value };
      const t = await think({ start: trap, moves: [], profile, taste: 0, search, random: seeded(7919), swing: more.swing, memory });
      return t.candidates.find((c) => c.usi === "5i5d")!.chance;
    };
    const usual = await chance({});
    expect(await chance({ swing: 500 })).toBeGreaterThan(usual);
    expect(await chance({ swing: 100 })).toBe(usual);
    expect(await chance({ value: -3000 })).toBeGreaterThan(usual);
    expect(await chance({ value: 3000 })).toBe(usual);
    expect((await think({ start: trap, moves: [], profile, taste: 0, search, random: seeded(7919) })).memory?.value).toBeTypeOf("number");
  });

  it("相手の損の見込みを当てにする人は、検討する手ごとに相手の応手を読む。当てにしない人や、劣勢のときは読まない", async () => {
    const asked = (press: number, start = trap) => {
      const lines: string[] = [];
      const run = think({ start, moves: [], profile: { ...seeing({ press }), mate: always, threat: always }, taste: 0, random: seeded(7919), search: (at, multipv, go) => {
        if (go === "nodes 40000") lines.push(at);
        return search(at, multipv);
      } });
      return run.then((t) => ({ t, lines }));
    };
    const off = await asked(0);
    expect(off.lines).toHaveLength(0);
    const on = await asked(0.14);
    // 検討する手それぞれの後の局面を、1度ずつ
    expect(on.lines).toHaveLength(on.t.candidates.length);
    expect(new Set(on.lines).size).toBe(on.lines.length);
    expect(on.t.candidates.reduce((sum, c) => sum + c.chance, 0)).toBeCloseTo(1);
    expect(on.t.candidates.map((c) => c.usi).sort()).toEqual(off.t.candidates.map((c) => c.usi).sort());
    // 飛車を取られていて、どう指しても大きく悪い局面では、読まない
    const behind = await asked(0.14, "3gkg3/9/p3p3p/4p4/9/9/9/9/K8 b r 60");
    expect(behind.lines).toHaveLength(0);
  });

  it("先を読まないように頼んでも、選ぶ手と確率は変わらない", async () => {
    const [full, short] = [await ask(trap), await think({ start: trap, moves: [], profile: perfect, taste: 0, search, foresee: false, random: seeded(7919) })];
    expect(short.usi).toBe(full.usi);
    expect(short.candidates.map((c) => [c.usi, c.chance])).toEqual(full.candidates.map((c) => [c.usi, c.chance]));
    expect(short.candidates[0].expects).toBeUndefined();
    expect(short.memory!.plans).toEqual({});
  });

  it("指した手には、相手の応手の予想を付ける", async () => {
    const t = await ask(trap);
    const { expects } = t.candidates[0];
    // 損のない応手が、いくつかあれば、そのどれか
    const replies = await search(`sfen ${trap} moves ${t.usi}`, 99);
    expect(replies.filter(([, cp]) => cp === replies[0][1]).map(([usi]) => usi)).toContain(expects);
    expect(t.memory!.plans[expects!]).toBeDefined();
    expect(t.candidates.slice(1).some((c) => c.expects)).toBe(false);
  });

  it("足切りで残った手だけを検討し、くじは引かない", async () => {
    // 飛車を成る王手があるが、目の前の歩を取る手のほうが目を引く
    const start = "4k4/9/9/9/9/9/9/p8/GK6R b - 60";
    const considered = async (sight: Partial<Sight>, seed = 1) => (await ask(start, { profile: seeing(sight), seed })).candidates.map((c) => c.usi).sort();
    const few = await considered({ breadth: 3 });
    expect(few).toHaveLength(3);
    for (let seed = 2; seed <= 5; seed++) expect(await considered({ breadth: 3 }, seed)).toEqual(few);
    // 手を増やせば、前に残った手はそのまま残る
    expect(await considered({ breadth: 6 })).toEqual(expect.arrayContaining(few));
    const all = Board.fromSfen(start).legalMoves().map(moveToUsi).sort();
    expect(await considered({ breadth: Infinity })).toEqual(all);
  });

  describe("つもりの記憶", () => {
    it("前の手番で読んだとおりに相手が応じたら、指すつもりだった手を覚えている", async () => {
      const first = await ask(trap, { seed: 3 });
      const [reply, plan] = Object.entries(first.memory!.plans)[0];
      const moves = [first.usi, reply];
      // いちばん目に付く手しか検討しない人
      const dull = seeing({ breadth: 1, judge: 0 });
      const next = async (memory: typeof first.memory) => think({ start: trap, moves, profile: dull, taste: 0, memory, search, random: seeded(7919) });
      const reminded = await next(first.memory);
      expect(reminded.remembers).toBe(plan);
      expect(reminded.candidates.find((c) => c.usi === plan)?.seenBy).toBe("前の手番からのつもり");
      // 手順が食い違えば、思い出さない
      expect((await next({ ...first.memory!, line: "7g7f" })).remembers).toBeUndefined();
      expect((await next(undefined)).remembers).toBeUndefined();
    });
  });

  it("途中で読みが打ち切られても、落ちずに終わる", async () => {
    let left = 5;
    const search = async (): Promise<Ranking> => (left-- > 0 ? [["5i5d", 0]] : []);
    await expect(think({ start: trap, moves: [], profile: weakest, taste: 0, search })).resolves.toBeDefined();
  });

  it("検討する手が減るほど、手の損が途切れず大きくなる", async () => {
    // 手の値打ちを局面ごとに適当に決めた、読みのいらないエンジン
    const dice = async (position: string, multipv: number): Promise<Ranking> => {
      const [start, moves] = position.replace(/^sfen /, "").split(" moves ");
      const board = Board.fromSfen(start);
      for (const usi of moves?.split(" ") ?? []) board.do(usiToMove(usi));
      const ranking: Ranking = board.legalMoves().map((m) => {
        let h = 7;
        for (const c of position + moveToUsi(m)) h = (h * 31 + c.charCodeAt(0)) % 1000003;
        return [moveToUsi(m), (h % 1600) - 800];
      });
      return ranking.sort((a, b) => b[1] - a[1]).slice(0, multipv);
    };
    const loss = async (breadth: number) => {
      const think1 = (sight: Partial<Sight>, seed: number) =>
        think({ start: trap, moves: [], profile: seeing({ ...strict, ...sight }), taste: 0, search: dice, random: seeded(seed * 7919) });
      const best = (await think1({ breadth: Infinity }, 1)).candidates[0].truth;
      let total = 0;
      for (let seed = 1; seed <= 100; seed++) {
        const t = await think1({ breadth, judge: 0 }, seed);
        total += best - t.candidates.find((c) => c.usi === t.usi)!.truth;
      }
      return total / 100;
    };
    const losses = [await loss(Infinity), await loss(8), await loss(4), await loss(2)];
    expect(losses[0]).toBeCloseTo(0);
    for (let i = 1; i < losses.length; i++) expect(losses[i]).toBeGreaterThan(losses[i - 1] + 0.005);
  });

  it("検討しなかったもっと良い手を、記録しておく", async () => {
    const start = "r3k4/9/9/9/9/9/9/9/K7B b - 60";
    for (let seed = 1; seed <= 20; seed++) {
      const t = await ask(start, { profile: seeing({ breadth: 2, judge: 0 }), seed });
      const took = t.usi.startsWith("1i9a");
      expect(t.missed.length > 0 || took || t.candidates.some((c) => c.usi.startsWith("1i9a"))).toBe(true);
      expect(t.candidates.some((c) => t.missed.includes(c.usi))).toBe(false);
    }
  });

  it("上端では、駒組みの手や見た目に引かれず、エンジンの最善手だけを指す", async () => {
    const start = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
    // 最初の手だけで値打ちが決まるエンジン。最善手は、誰も指さない ▲3八飛 で、差は小さい
    const odd = "2h3h";
    const worth = (usi: string) => (usi === odd ? 60 : usi.charCodeAt(0) % 5 * -10);
    const search = async (position: string, multipv: number): Promise<Ranking> => {
      const line = position.split(" moves ")[1]?.split(" ") ?? [];
      const board = Board.fromSfen(start);
      for (const usi of line) board.do(usiToMove(usi));
      const all = board.legalMoves().map(moveToUsi);
      const value = (usi: string, i: number) => (line.length ? worth(line[0]) * (line.length % 2 ? -1 : 1) - i * 5 : worth(usi));
      return all.map((usi, i): Ranking[number] => [usi, value(usi, i)]).sort((a, b) => b[1] - a[1]).slice(0, multipv);
    };
    const picks = async (profile: Profile) => {
      let n = 0;
      for (let seed = 1; seed <= 6; seed++) n += +((await think({ start, moves: [], profile, taste: seed / 7, search, random: seeded(seed * 7919) })).usi === odd);
      return n;
    };
    expect(await picks(beyondTop(1))).toBe(6);
    expect(await picks(weakest)).toBeLessThan(3);
  });

  describe("詰みを読み切れる手数", () => {
    // 手が少なく、どの手もエンジンの候補に並ぶ局面
    const start = "4k4/9/4P4/9/9/9/9/9/4K4 b - 60";
    const [quiet, sharp] = ["5i5h", "5c5b+"];
    /**
     * 値を決め打ちしたエンジン。book は「そこまでの手順 → その局面での手の値」で、* は書いていない手すべて、… は書いていない手順すべて。
     * 浅い読み（depth 3）には calm のほうを返す。どちらにも書いていない局面では、どの手も0点。
     */
    const scripted = (book: Record<string, Record<string, number>>, calm: Record<string, Record<string, number>>) =>
      async (position: string, multipv: number, go: string): Promise<Ranking> => {
        const line = position.split(" moves ")[1] ?? "";
        const board = Board.fromSfen(start);
        for (const usi of line ? line.split(" ") : []) board.do(usiToMove(usi));
        const table = go === "depth 3" ? calm : book;
        const known = table[line] ?? table["…"] ?? {};
        const ranking = board.legalMoves().map(moveToUsi).map((usi): Ranking[number] => [usi, known[usi] ?? known["*"] ?? 0]);
        return ranking.sort((a, b) => b[1] - a[1]).slice(0, multipv);
      };
    const play = (profile: Profile, search: ReturnType<typeof scripted>) => think({ start, moves: [], profile, taste: 0, search, random: seeded(7919) });

    it("読み切れない長い詰みは、捨て駒にしか見えないので指さない", async () => {
      // ▲5二歩成は7手詰の初手だが、浅く読むと、取られて損をするだけに見える
      const search = scripted(
        { "": { [sharp]: MATE - 7, [quiet]: 300, "*": -200 }, [sharp]: { "*": -(MATE - 6) }, [quiet]: { "*": -300 } },
        { [sharp]: { "*": 800 } },
      );
      const short = await play(reading(5), search);
      expect(short.usi).toBe(quiet);
      const missed = short.candidates.find((c) => c.usi === sharp)!;
      expect(missed.truth).toBeGreaterThan(1);
      expect(missed.seems).toBeLessThan(0.5);
      expect((await play(reading(9), search)).usi).toBe(sharp);
      // 相手の詰みを読み切れる手数とは、別に決まる
      expect((await play({ ...reading(9), threat: upTo(1) }, search)).usi).toBe(sharp);
      expect((await play({ ...reading(5), threat: always }, search)).usi).toBe(quiet);
    });

    it("手を並べる読みでは見つからない長い詰みも、詰みだけを探す読みで見つける", async () => {
      // 40手を並べる読みでは、▲5二歩成は少し得な手にしか見えない。最善手だけを読むと、9手詰だと分かる
      const listed = scripted({ "": { [sharp]: 500, [quiet]: 600, "*": -200 }, [sharp]: { "*": -(MATE - 8) }, [quiet]: { "*": -600 } }, {});
      const search = async (position: string, multipv: number, go: string): Promise<Ranking> =>
        go === "nodes 60000" && !position.includes(" moves ") ? [[sharp, MATE - 9]] : listed(position, multipv, go);
      expect((await play(perfect, search)).usi).toBe(sharp);
      expect((await play(reading(7), search)).usi).toBe(quiet);
    });

    it("読み切れる詰みは、目立たない手から始まっても見落とさない", async () => {
      // 歩を成らずに進める手は目に入りにくい。1手しか検討しない人でも、3手詰なら見つける
      const dull = "5c5b";
      const search = scripted({ "": { [dull]: MATE - 3, "*": 0 }, [dull]: { "*": -(MATE - 2) } }, {});
      const hasty = (n: number): Profile => ({ ...seeing({ breadth: 1, judge: 0 }), mate: upTo(n), threat: always });
      let [found, lost] = [0, 0];
      for (let seed = 1; seed <= 20; seed++) {
        const ask = (profile: Profile) => think({ start, moves: [], profile, taste: 0, search, random: seeded(seed * 7919) });
        found += +((await ask(hasty(5))).usi === dull);
        lost += +((await ask(hasty(1))).usi !== dull);
      }
      expect(found).toBe(20);
      expect(lost).toBeGreaterThan(10);
    });

    it("詰みを探していなければ、1手詰でも、検討しないと逃す", async () => {
      // 頭金の1手詰。ただで取れる飛車のほうが目を引くので、見た目だけで1手に絞ると、詰みは残らない
      const mate = "4k4/9/4P4/9/9/r8/P8/9/4K4 b G 60";
      const hasty = (n: number, breadth: number): Profile => ({ ...seeing({ breadth, judge: 0 }), mate: upTo(n), threat: always });
      expect((await ask(mate, { profile: hasty(1, 1) })).usi).toBe("G*5b");
      expect((await ask(mate, { profile: hasty(-5, 1) })).usi).not.toBe("G*5b");
      // 検討すれば、詰みだと分かる
      expect((await ask(mate, { profile: hasty(-5, Infinity) })).usi).toBe("G*5b");
    });

    it("読み切った詰みがあれば、ほかの手がどんなに良く見えても、いちばん短い詰みを指す", async () => {
      // ▲5八玉は目を引き、値も大きい。▲5二歩不成は9手詰、▲5二歩成は3手詰
      const [long, short] = ["5c5b", sharp];
      const search = scripted(
        { "": { [long]: MATE - 9, [short]: MATE - 3, [quiet]: 2000, "*": 0 }, [long]: { "*": -(MATE - 8) }, [short]: { "*": -(MATE - 2) }, [quiet]: { "*": -2000 } },
        {},
      );
      const thought = await play({ ...seeing({ breadth: Infinity, eye: 5, care: 0, crowd: 0 }), mate: always, threat: always }, search);
      expect(thought.usi).toBe(short);
      expect(thought.candidates[0].chance).toBe(1);
    });

    it("検討する手を1手ずつ読み直して、詰まされると分かれば指さない", async () => {
      // 手を並べる読みでは良く見える ▲5八玉の後に、相手の3手詰がある
      const search = scripted({ "": { [quiet]: 300, [sharp]: 100, "*": -200 }, [quiet]: { "5a4b": MATE - 3, "*": -300 }, [sharp]: { "*": -100 } }, {});
      expect((await play(guarding(3), search)).usi).toBe(quiet);
      expect((await play(guarding(5), search)).usi).toBe(sharp);
    });

    it("相手の詰みを読み切れなければ、詰まされる手を指してしまう", async () => {
      // ▲5八玉の後、相手に3手詰がある（今の局面から数えて4手）。浅く読むと、得をしたままに見える
      const search = scripted(
        { "": { [quiet]: -(MATE - 4), [sharp]: 100, "*": -200 }, [quiet]: { "5a4b": MATE - 3, "*": -300 }, [sharp]: { "*": -100 } },
        { [quiet]: { "5a4b": MATE - 3, "*": -300 } },
      );
      expect((await play(guarding(3), search)).usi).toBe(quiet);
      expect((await play(guarding(5), search)).usi).toBe(sharp);
    });

    it("どう指しても詰まされると読み切るまでは、投了しない", async () => {
      // どの手の後も、相手に7手詰がある
      const search = scripted({ "": { "*": -(MATE - 8) }, "…": { "*": MATE - 7 } }, {});
      expect((await play(guarding(5), search)).hopeless).toBe(false);
      expect((await play(guarding(9), search)).hopeless).toBe(true);
    });
  });

  describe("AI らしい悪手", () => {
    const hirate = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
    // 後手が、9三の桂を跳ねて 8五の歩を取った局面（51手目）。7七の桂でただで取れる
    const line = (
      "7g7f 2c2d 8h7g 7c7d 2h8h 7a7b 7i6h 7b7c 6g6f 7c8d 6h6g 3a3b 8g8f 3b2c 8f8e 8d7c 1g1f 1c1d 9g9f 9c9d 5i4h 5a4b 6i7h 3c3d 4i5h 6a5b " +
      "7g6h 2a1c 5g5f 4b3a 3i3h 2d2e 4g4f 5b4b 3g3f 4b3b 3h4g 8a9c 8i7g 6c6d 6h5g 5c5d 9f9e 9d9e 9i9e P*9d 9e9d 4c4d 8h9h 9c8e"
    ).split(" ");

    it("41手目からは、検討する前に外す。駒組みの手でも、くじでも、戻らない", async () => {
      const t = await ask(hirate, { moves: line, profile: weakest });
      const barred = t.barred!.map((b) => b.usi);
      // 桂を取らずに、金を寄る手
      expect(barred).toContain("7h6h");
      expect(t.barred!.every((b) => b.like > 0.8)).toBe(true);
      expect(t.candidates.some((c) => barred.includes(c.usi))).toBe(false);
      expect(t.missed.some((usi) => barred.includes(usi))).toBe(false);
      // 残った手から、足切りの数まで選ぶ（このエンジン代わりの読みでは、桂を取られる手がどれも悪手になり、残る手のほうが少ない）
      const board = Board.fromSfen(hirate);
      for (const usi of line) board.do(usiToMove(usi));
      expect(t.candidates).toHaveLength(Math.min(weakest.sight.breadth, board.legalMoves().length - barred.length));
      for (let seed = 2; seed <= 6; seed++) expect(barred).not.toContain((await ask(hirate, { moves: line, profile: weakest, seed })).usi);
    });

    it("読み直して悪手と分かった手も、くじの前に外す", async () => {
      // 並べた読みでは、金を寄る手が最善手と大差なく見える。1手ずつ読み直すと、桂を取られると分かる
      const shallow: typeof search = async (position, multipv) => {
        const ranking = await search(position, 999);
        if (!position.endsWith(line.join(" "))) return ranking.slice(0, multipv);
        const rosy = ranking.map(([usi, cp]): [string, number] => [usi, usi === "7h6h" ? ranking[0][1] - 100 : cp]);
        return rosy.sort((a, b) => b[1] - a[1]).slice(0, multipv);
      };
      const t = await think({ start: hirate, moves: line, profile: weakest, taste: 0, search: shallow, random: seeded(7919) });
      expect(t.barred!.find((b) => b.usi === "7h6h")).toMatchObject({ late: true });
      expect(t.candidates.map((c) => c.usi)).not.toContain("7h6h");
      expect(t.missed).not.toContain("7h6h");
      // 足切りの前に外した手には、印が付かない
      expect(t.barred!.filter((b) => !b.late).length).toBeGreaterThan(20);
      expect(t.candidates.reduce((sum, c) => sum + c.chance, 0)).toBeCloseTo(1);
    });

    it("測るときは、段階ごとに閾値を変えたり、外すのをやめたりできる", async () => {
      const off = await ask(hirate, { moves: line, profile: { ...weakest, machineEarly: 1, machineLate: 1 } });
      expect(off.barred).toEqual([]);
      expect(off.candidates.length).toBeGreaterThanOrEqual(weakest.sight.breadth);
      const strict = await ask(hirate, { moves: line, profile: { ...weakest, machineEarly: 0.95 } });
      const usual = await ask(hirate, { moves: line, profile: weakest });
      expect(strict.barred!.filter((b) => !b.late).length).toBeLessThan(usual.barred!.filter((b) => !b.late).length);
      expect(strict.barred!.filter((b) => !b.late).every((b) => b.like > 0.95)).toBe(true);
    });

    it("悪手でなければ、静かな手でも外さない。40手目までは、何も外さない", async () => {
      const t = await ask(hirate, { moves: line, profile: weakest });
      // 桂を取る手は、最善手
      expect(t.barred!.map((b) => b.usi)).not.toContain("7g8e");
      expect((await ask(hirate, { moves: line.slice(0, 30), profile: weakest })).barred).toEqual([]);
    });
  });

  it("大きな駒を取れる局面では、駒組みより優先する", async () => {
    // 角で 1一の香をただで取れる
    const thought = await ask("lnsgkgsnl/1r7/pppppp1pp/6p2/9/2b6/PP1PPPPPP/1B5R1/LNSGKGSNL b Pp 7");
    expect(thought.usi).toBe("8h1a+");
  });
});
