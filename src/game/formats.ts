import {
  Move,
  type Node,
  Position,
  Record as ShogiRecord,
  RecordFormatType,
  detectRecordFormat,
  exportKIF,
  formatMove,
  importCSA,
  importJKFString,
  importKI2,
  importKIF,
} from "tsshogi";
import { formatScore, JUDGEMENT_LABEL } from "./evaluation";
import { nodeData, nodeJudgement, positionAt } from "./tree";

/** 棋譜や局面のテキストを、形式を自動判別して読み込む */
export function importText(text: string): ShogiRecord | Error {
  const data = text.trim();
  if (!data) return new Error("棋譜が空です");
  switch (detectRecordFormat(data)) {
    case RecordFormatType.USI:
      return ShogiRecord.newByUSI(data);
    case RecordFormatType.SFEN: {
      const position = Position.newBySFEN(data.replace(/^sfen\s+/, ""));
      return position ? new ShogiRecord(position) : new Error("SFENを読み取れませんでした");
    }
    case RecordFormatType.KI2:
      return importKI2(data);
    case RecordFormatType.CSA:
      return importCSA(data);
    case RecordFormatType.JKF:
      return importJKFString(data);
    default:
      return importKIF(data);
  }
}

/** .kif は Shift_JIS、.kifu は UTF-8 が慣例だが守られないことも多いので、中身で判断する */
export function decodeKifFile(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("shift_jis").decode(bytes);
  }
}

/** 読み筋を「☗７六歩 ☖３四歩 …」の形にする */
export function formatPv(node: Node, pv: string[], limit = 12): string[] {
  const position = positionAt(node);
  const out: string[] = [];
  let lastMove = node.move instanceof Move ? node.move : undefined;
  for (const usi of pv.slice(0, limit)) {
    const move = position.createMoveByUSI(usi);
    if (!move) break;
    out.push(formatMove(position, move, { lastMove }));
    if (!position.doMove(move, { ignoreValidation: true })) break;
    lastMove = move;
  }
  return out;
}

export function toKif(record: ShogiRecord, withAnalysis: boolean): string {
  if (!withAnalysis) return exportKIF(record);
  const originals: [Node, string][] = [];
  record.forEach((node) => {
    const line = nodeData(node).analysis?.lines[0];
    if (!line) return;
    originals.push([node, node.comment]);
    const judgement = nodeJudgement(node)?.judgement;
    const parts = [
      `評価値 ${formatScore(line)}`,
      judgement && judgement !== "best" ? `【${JUDGEMENT_LABEL[judgement]}】` : "",
      line.pv.length ? `読み筋 ${formatPv(node, line.pv, 8).join("")}` : "",
    ].filter(Boolean);
    node.comment = [parts.join(" "), node.comment].filter(Boolean).join("\n");
  });
  try {
    return exportKIF(record);
  } finally {
    for (const [node, comment] of originals) node.comment = comment;
  }
}
