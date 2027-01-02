// 戦型と囲いの先行きを、指す前に確かめる。
//
//   飛車を振る損   振った後の値を、今の最善手の後の値と比べる
//   囲いの先行き   囲いの手順を指し続け、相手には毎回いちばん厳しい手を指させて、何手か先の値を見る。
//                  仕掛けられたら受け、落ち着いたら囲いに戻る
//
// どちらも「その段位で許せる損か」を決めるための材料で、手を選ぶのは think.ts。
// 囲いの先行きで、自分がどう受けるかは、その場の読みではなく経験と知識で分かることなので、棋力によらず同じにする。
// 棋力で変わるのは、相手の厳しい手を何手先の読みまで見つけられるか（sees）だけ。
import { type Board, type M, type Side, isDrop, moveToUsi, toOf, usiToMove } from "./board.ts";
import { worthOf } from "./sight.ts";
import type { Ranking } from "./think.ts";

type Read = (line: string[], go: string, multipv?: number) => Promise<Ranking>;

/** この手数を過ぎたら、戦型や囲いは選び直さない */
export const OUTLOOK_PLIES = 40;
const SWING = "nodes 40000";
const END = "nodes 25000";
/** 囲いの先行きを、最大で何手先まで進めるか */
const AHEAD = 14;
/** 囲いの先行きで、自分の手を決める読みの深さ。相手の手を見つける読みより浅くはしない */
const OWN_DEPTH = 6;
/** 囲いの手が最善手よりこれ以上悪ければ、後回しにして受ける（勝率） */
const NEEDED = 0.06;
/** 先行きがこれだけ良くなっていれば、囲いが進まなくても、受けに追われたとはみなさない（勝率） */
const GAINING = 0.05;

/** 飛車を振ると、最善手に比べて勝率がどれだけ下がるか */
export async function swingLoss(swings: M[], ranking: Ranking, read: Read): Promise<number> {
  const after = async (usi: string) => {
    const [reply] = await read([usi], SWING);
    return reply ? 1 - worthOf(reply[1]) : 0;
  };
  const best = await after(ranking[0][0]);
  let swung = 0;
  for (const m of swings) swung = Math.max(swung, await after(moveToUsi(m)));
  return best - swung;
}

/**
 * 囲いを見送るべきか。先行きは読むたびにぶれるので、損が limit を超えたときだけ、あと2回まで確かめて多数決で決める。
 */
export async function collapses(start: Board, castling: { type: number; sq: number }[], ranking: Ranking, sees: number, limit: number, read: Read): Promise<boolean> {
  const bad = async () => (await outlook(start, castling, ranking, sees, read)) > limit;
  if (!(await bad())) return false;
  // 2回目も同じなら見送る。割れたら3回目で決める
  return (await bad()) || (await bad());
}

/**
 * 囲いに向かうと、今より勝率がどれだけ下がるか。相手は、sees 手先の読みで見つかるいちばん厳しい手を指す。
 * 囲いの手が最善手より NEEDED 以上悪ければ、その手は後回しにして、いちばん良い手で受ける。
 * 受けに追われて囲いがほとんど進まなければ、見込みがないので 1 を返す。
 */
/**
 * 先行きを比べる基準。いま一手だけ飛び抜けて良い手があるなら、その得は囲いの良し悪しとは別なので、基準に入れない。
 * 入れると、攻めて得をしただけの先行きまで「囲いが進まず、得もしていない」ことになる。
 */
function levelOf(ranking: Ranking): number {
  const [best, next] = ranking.map(([, cp]) => worthOf(cp)).sort((a, b) => b - a);
  return next !== undefined && best - next > NEEDED ? next : best;
}

export async function outlook(start: Board, castling: { type: number; sq: number }[], ranking: Ranking, sees: number, read: Read): Promise<number> {
  const board = start.clone();
  const side = board.side as Side;
  const line: string[] = [];
  let [made, put] = [0, 0];
  const plies = Math.min(AHEAD, castling.length * 2 + 6);
  const own = `depth ${Math.max(OWN_DEPTH, sees)}`;
  const level = levelOf(ranking);
  while (line.length < plies) {
    if (!board.hasLegalMove()) return level - (board.side === side ? 0 : 1);
    const mine = board.side === side;
    const [best] = await read(line, mine ? own : `depth ${sees}`);
    if (!best) break;
    let pick = usiToMove(best[0]);
    if (mine && !board.inCheck(side)) {
      const step = nextStep(board, castling);
      if (step !== undefined && step !== pick) {
        // 読む深さが違うと比べられないので、囲いの手だけを同じ深さで読み直す
        const [same] = await read(line, `${own} searchmoves ${moveToUsi(step)}`);
        if (same?.[0] !== moveToUsi(step) || worthOf(best[1]) - worthOf(same[1]) <= NEEDED) pick = step;
      }
      if (step !== undefined) pick === step ? made++ : put++;
    }
    line.push(moveToUsi(pick));
    board.do(pick);
  }
  const [end] = await read(line, END);
  if (!end) return 0;
  const value = worthOf(end[1]);
  const loss = level - (board.side === side ? value : 1 - value);
  // 自分が得をする戦いで手が回らなかっただけなら、囲いのせいではない
  return put > Math.max(1, 2 * made) && loss > -GAINING ? 1 : loss;
}

/** 囲いの手順のうち、今指せるいちばん早いもの */
function nextStep(board: Board, castling: { type: number; sq: number }[]): M | undefined {
  const side = board.side as Side;
  const legal = board.legalMoves();
  for (const { type, sq } of castling) {
    if (board.cells[sq] === type * side) continue;
    const step = legal.find((m) => !isDrop(m) && toOf(m) === sq && board.cells[sq] === 0 && board.movingType(m) === type);
    if (step !== undefined) return step;
  }
  return undefined;
}
