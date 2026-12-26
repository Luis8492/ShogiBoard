// レベル同士を対局させて、強さの順序と間隔を確かめる開発用スクリプト。
//   node scripts/selfplay.ts <A> <B> [制限秒数]
// A, B はレベル番号、または "skill0" のようにやねうら王標準の SkillLevel。
// "depth1" のように書くと、読みの深さだけを絞って最善手を指す。
import { createRequire } from "node:module";
import { Position } from "tsshogi";
import { LEVELS, OPENING_PLIES, type Level, pickMove, searchPlan } from "../src/engine/levels.ts";
import { UsiClient } from "../src/engine/usi.ts";

const require = createRequire(import.meta.url);
const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";

type Player = { name: string; skill: number; plan: (ply: number) => Omit<Level, "id"> };

function player(spec: string): Player {
  const opening = searchPlan(LEVELS[7], 0);
  const custom = /^(skill|depth)(\d+)$/.exec(spec);
  if (custom) {
    const n = Number(custom[2]);
    const go = custom[1] === "depth" ? `depth ${n}` : "nodes 60000";
    const plan = { go, multipv: 1, temperature: 0 };
    return {
      name: spec,
      skill: custom[1] === "skill" ? n : 20,
      plan: (ply) => (ply < OPENING_PLIES ? opening : plan),
    };
  }
  const level = LEVELS[Number(spec) - 1];
  return { name: `Lv${spec}`, skill: 20, plan: (ply) => searchPlan(level, ply) };
}

const [a, b] = [player(process.argv[2]), player(process.argv[3])];
const limitMs = Number(process.argv[4] ?? 45) * 1000;

const engine = await require("@mizarjp/yaneuraou.k-p")();
const client = new UsiClient({
  post: (c) => engine.postMessage(c),
  onLine: (l) => engine.addMessageListener(l),
});
await client.init({ USI_Hash: 16, Threads: 1, PvInterval: 0, USI_OwnBook: "false" });

/** 1局指して、先手から見た結果（1 / 0.5 / 0）を返す */
async function play(black: Player, white: Player): Promise<number> {
  const position = Position.newBySFEN(START)!;
  const moves: string[] = [];
  for (let ply = 0; ply < 256; ply++) {
    const sideSign = ply % 2 === 0 ? 1 : -1;
    const side = sideSign === 1 ? black : white;
    const plan = side.plan(ply);
    const pos = moves.length ? `startpos moves ${moves.join(" ")}` : "startpos";
    engine.postMessage(`setoption name SkillLevel value ${side.skill}`);
    const r = await client.search({ position: pos, sideSign, ...plan, clearHash: true });
    const usi = pickMove(r, plan.temperature, sideSign);
    if (usi === "win") return sideSign === 1 ? 1 : 0;
    const move = position.createMoveByUSI(usi);
    if (!move || !position.doMove(move)) return sideSign === 1 ? 0 : 1;
    moves.push(usi);
    // 大差がついたら打ち切る（審判はどちらの対局者でもない固定の読み）
    if (ply > 30 && ply % 8 === 0) {
      engine.postMessage("setoption name SkillLevel value 20");
      const judge = await client.search({
        position: `startpos moves ${moves.join(" ")}`,
        sideSign: sideSign === 1 ? -1 : 1,
        multipv: 1,
        go: "nodes 20000",
        clearHash: true,
      });
      const cp = judge.lines[0]?.cp ?? 0;
      if (Math.abs(cp) > 4000) return cp > 0 ? 1 : 0;
    }
  }
  return 0.5;
}

let score = 0;
let games = 0;
const started = Date.now();
while (Date.now() - started < limitMs) {
  score += games % 2 === 0 ? await play(a, b) : 1 - (await play(b, a));
  games++;
}
const rate = score / games;
const error = Math.sqrt(Math.max(rate * (1 - rate), 0.25 / games) / games);
console.log(`${a.name} vs ${b.name}: ${score}/${games} = ${(rate * 100).toFixed(0)}% (±${(error * 196).toFixed(0)})`);
process.exit(0);
