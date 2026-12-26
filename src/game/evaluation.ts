import { MATE_CP, type PvLine } from "../engine/usi";

/** 評価値を勝率に直す。600はコンピュータ将棋で慣用的に使われる定数。 */
export const winRate = (cp: number): number => 1 / (1 + Math.exp(-cp / 600));

/** 形勢の表し方。rate: 勝率（%） / score: 評価値 */
export type EvalUnit = "rate" | "score";

/** 評価値で表すときの端。これより大きい差は振り切れる。 */
export const SCORE_LIMIT = 2000;

/** 棒やグラフの中での位置。0が後手勝ち、1が先手勝ち。 */
export const evalPosition = (cp: number, unit: EvalUnit): number =>
  unit === "rate"
    ? winRate(cp)
    : Math.min(1, Math.max(0, (cp + SCORE_LIMIT) / (2 * SCORE_LIMIT)));

export const isMateScore = (cp: number): boolean => Math.abs(cp) > MATE_CP - 1000;

export function formatScore(line: Pick<PvLine, "cp" | "mate">): string {
  if (line.mate !== undefined) {
    const winner = line.cp > 0 ? "先手" : "後手";
    return line.mate === 0 ? `${winner}勝ち` : `${winner}${line.mate}手詰`;
  }
  return line.cp > 0 ? `+${line.cp}` : line.cp < 0 ? `−${-line.cp}` : "0";
}

export type Judgement = "best" | "dubious" | "mistake" | "blunder";

export const JUDGEMENT_LABEL: Record<Judgement, string> = {
  best: "最善",
  dubious: "疑問手",
  mistake: "悪手",
  blunder: "大悪手",
};

/**
 * 指した手を評価する。評価値の差そのものではなく勝率の低下で見るので、
 * 大差がついた後の +3000 → +2000 のような変化は悪手扱いにならない。
 */
export function judgeMove(args: {
  before: PvLine[];
  after: PvLine;
  usi: string;
  moverSign: 1 | -1;
}): { judgement?: Judgement; loss: number } | null {
  const best = args.before[0];
  if (!best) return null;
  const loss = Math.max(
    0,
    winRate(best.cp * args.moverSign) - winRate(args.after.cp * args.moverSign),
  );
  if (best.pv[0] === args.usi) return { judgement: "best", loss: 0 };
  if (loss >= 0.3) return { judgement: "blunder", loss };
  if (loss >= 0.15) return { judgement: "mistake", loss };
  if (loss >= 0.075) return { judgement: "dubious", loss };
  return { loss };
}
