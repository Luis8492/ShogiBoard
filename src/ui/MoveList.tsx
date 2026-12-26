import { useEffect, useRef, useState } from "preact/hooks";
import { Move, type Node } from "tsshogi";
import { JUDGEMENT_LABEL, formatScore } from "../game/evaluation";
import { current, goto, liveNode, promoteToMain, removeBranch, settings, useRecord } from "../game/store";
import { branchStart, leafOf, nodeData, nodeJudgement, pathTo, siblings } from "../game/tree";

/**
 * 表示中の手順だけを縦に並べる。他の手もある手には印を付け、押すと手前の局面に戻って選び直せる。
 */
export function MoveList() {
  useRecord();
  const line = pathTo(leafOf(current.value));
  const list = useRef<HTMLOListElement>(null);
  const [menu, setMenu] = useState<Node | null>(null);

  const currentId = nodeData(current.value).id;
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector('[aria-current="true"]')?.closest("li");
    if (!box || !row) return;
    // scrollIntoView はページ全体まで動かしてしまうので、一覧の中だけをスクロールする
    const height = (li: Element | null) => (li as HTMLElement | null)?.offsetHeight ?? 0;
    const top = row.offsetTop - box.offsetTop;
    const bottom = top + row.offsetHeight + height(row.nextElementSibling);
    if (top >= box.scrollTop && bottom <= box.scrollTop + box.clientHeight) return;
    // 次の手まで見えることを優先し、余れば前の手も見せる
    box.scrollTop = Math.min(top, Math.max(top - height(row.previousElementSibling), bottom - box.clientHeight));
  }, [currentId, line.length]);

  return (
    <ol class="moves" ref={list}>
      {line.map((node) => (
        <li key={nodeData(node).id}>
          <Row node={node} onMenu={() => setMenu(menu === node ? null : node)} />
          {menu === node && node.prev && (
            <div class="row-menu">
              <button
                type="button"
                onClick={() => {
                  promoteToMain(node);
                  setMenu(null);
                }}
              >
                この手順を本譜にする
              </button>
              <button
                type="button"
                class="danger"
                onClick={() => {
                  removeBranch(node);
                  setMenu(null);
                }}
              >
                この手以降を削除
              </button>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

// signals を読むコンポーネントは props が同じだと再描画されない。ノードは破壊的に更新されるので、
// ノードの中身を表示するものはそれぞれ useRecord() で変更を購読する。

export function Score(props: { node: Node }) {
  useRecord();
  const line = nodeData(props.node).analysis?.lines[0];
  if (!settings.value.showEval || !(props.node.move instanceof Move || !props.node.prev)) return null;
  return <span class="score">{line ? formatScore(line) : "…"}</span>;
}

export const ForkIcon = () => (
  <svg class="fork-icon" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4 2v12M4 9c0-3 7-1 7-6" />
  </svg>
);

function Badge(props: { node: Node }) {
  useRecord();
  const judgement = nodeJudgement(props.node)?.judgement;
  if (!settings.value.showEval || !judgement) return null;
  return <span class={`badge ${judgement}`}>{JUDGEMENT_LABEL[judgement]}</span>;
}

function Row(props: { node: Node; onMenu: () => void }) {
  useRecord();
  const { node } = props;
  const count = siblings(node).length;
  return (
    <div class={`row${current.value === node ? " current" : ""}${branchStart(node) ? " in-branch" : ""}`}>
      <button
        type="button"
        class="row-main"
        aria-current={current.value === node ? "true" : undefined}
        onClick={() => goto(node)}
      >
        <span class="ply">{node.ply || ""}</span>
        <span class="move">{node.prev ? node.displayText : "開始局面"}</span>
        {liveNode.value === node && <span class="badge live">対局中</span>}
        <Badge node={node} />
        <Score node={node} />
      </button>
      {node.prev && count > 1 && (
        <button
          type="button"
          class="ways"
          aria-label={`${node.ply}手目は${count}通り。選び直す`}
          onClick={() => goto(node.prev!)}
        >
          <ForkIcon />
          {count}
        </button>
      )}
      {node.prev && (
        <button type="button" class="row-more" aria-label={`${node.displayText}の操作`} onClick={props.onMenu}>
          ⋯
        </button>
      )}
    </div>
  );
}
