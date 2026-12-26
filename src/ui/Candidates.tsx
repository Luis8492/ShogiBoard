import { formatScore } from "../game/evaluation";
import { formatPv } from "../game/formats";
import { addPvBranch, current, engineState, useRecord } from "../game/store";
import { isPvAdded, isTerminal, nodeData } from "../game/tree";

/** 分岐に追加する読み筋の手数 */
const BRANCH_LENGTH = 12;

export function Candidates() {
  useRecord();
  const node = current.value;
  const { analysis: done, live } = nodeData(node);
  const analysis = done ?? live;
  const state = engineState.value;
  if (isTerminal(node)) return <p class="empty">終局しています。前の局面に戻ると候補手を表示します。</p>;
  if (state.kind === "error" && !analysis) return <p class="empty">エンジンが動いていないため解析できません。</p>;
  if (!analysis?.lines.length) return <p class="empty">解析しています…</p>;
  if (!analysis.lines[0].pv.length) return <p class="empty">合法手がありません（詰み）。</p>;
  return (
    <div class="candidates">
      <ol>
        {analysis.lines.map((line, i) => {
          const pv = formatPv(node, line.pv);
          const branch = line.pv.slice(0, BRANCH_LENGTH);
          const added = isPvAdded(node, branch);
          return (
            <li key={line.pv[0]}>
              <span class={`rank rank-${i}`}>{i + 1}</span>
              <div class="candidate">
                <div class="candidate-head">
                  <b>{pv[0]}</b>
                  <span class="score">{formatScore(line)}</span>
                </div>
                <p class="pv">{pv.slice(1).join(" ")}</p>
              </div>
              <button
                type="button"
                class={added ? "add-pv added" : "add-pv"}
                disabled={added}
                aria-label={`${pv[0]}からの読み筋${added ? "は追加済み" : "を分岐に追加"}`}
                onClick={() => addPvBranch(node, branch)}
              >
                {added ? "✓ 追加済み" : "分岐に追加"}
              </button>
            </li>
          );
        })}
      </ol>
      <p class="depth">
        深さ {analysis.depth}・{formatNodes(analysis.nodes)}局面{done ? "" : "（解析の途中）"}
      </p>
    </div>
  );
}

function formatNodes(n: number): string {
  return n >= 10000 ? `${Math.round(n / 10000).toLocaleString()}万` : n.toLocaleString();
}
