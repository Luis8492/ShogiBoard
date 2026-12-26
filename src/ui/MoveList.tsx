import { useEffect, useRef, useState } from "preact/hooks";
import { Move, type Node } from "tsshogi";
import { JUDGEMENT_LABEL, formatScore } from "../game/evaluation";
import { current, goto, liveNode, promoteToMain, removeBranch, settings, useRecord } from "../game/store";
import { lengthAfter, leafOf, nodeData, nodeJudgement, pathTo, siblings } from "../game/tree";

/**
 * 表示中の手順を縦に並べ、分岐のある手ではその下に他の候補を並べる。
 * 待ったで戻した手もここに残り、評価値を見比べたりタップで切り替えたりできる。
 */
export function MoveList() {
  useRecord();
  const line = pathTo(leafOf(current.value));
  const list = useRef<HTMLOListElement>(null);
  const [menu, setMenu] = useState<Node | null>(null);

  const currentId = nodeData(current.value).id;
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!box || !row) return;
    // scrollIntoView はページ全体まで動かしてしまうので、一覧の中だけをスクロールする
    const top = row.offsetTop - box.offsetTop;
    if (top < box.scrollTop + 40 || top > box.scrollTop + box.clientHeight - 80) {
      box.scrollTop = top - box.clientHeight / 2;
    }
  }, [currentId, line.length]);

  return (
    <ol class="moves" ref={list}>
      {line.map((node) => {
        const others = siblings(node).filter((n) => n !== node);
        return (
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
            {others.length > 0 && (
              <ul class="variations" aria-label={`${node.ply}手目の分岐`}>
                {others.map((n) => (
                  <li key={nodeData(n).id}>
                    <Variation node={n} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// signals を読むコンポーネントは props が同じだと再描画されない。ノードは破壊的に更新されるので、
// ノードの中身を表示するものはそれぞれ useRecord() で変更を購読する。

function Score(props: { node: Node }) {
  useRecord();
  const line = nodeData(props.node).analysis?.lines[0];
  if (!settings.value.showEval || !(props.node.move instanceof Move || !props.node.prev)) return null;
  return <span class="score">{line ? formatScore(line) : "…"}</span>;
}

function Badge(props: { node: Node }) {
  useRecord();
  const judgement = nodeJudgement(props.node)?.judgement;
  if (!settings.value.showEval || !judgement) return null;
  return <span class={`badge ${judgement}`}>{JUDGEMENT_LABEL[judgement]}</span>;
}

function Row(props: { node: Node; onMenu: () => void }) {
  useRecord();
  const { node } = props;
  return (
    <div class={current.value === node ? "row current" : "row"}>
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
      {node.prev && (
        <button type="button" class="row-more" aria-label={`${node.displayText}の操作`} onClick={props.onMenu}>
          ⋯
        </button>
      )}
    </div>
  );
}

function Variation(props: { node: Node }) {
  useRecord();
  const { node } = props;
  const rest = lengthAfter(node);
  return (
    <button type="button" class="row-main variation" onClick={() => goto(node)}>
      <span class="fork" aria-hidden="true" />
      <span class="move">{node.displayText}</span>
      {rest > 0 && <span class="rest">他{rest}手</span>}
      {liveNode.value && pathTo(liveNode.value).includes(node) && <span class="badge live">対局中</span>}
      <Badge node={node} />
      <Score node={node} />
    </button>
  );
}
