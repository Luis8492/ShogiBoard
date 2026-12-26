import { useEffect, useRef } from "preact/hooks";
import type { Node } from "tsshogi";
import { current, goto, mode, useRecord } from "../game/store";
import { branchStart, children, nodeData, siblings } from "../game/tree";
import { ForkIcon, Score } from "./MoveList";

/** 表示中の手順が本譜から外れた最初の手。対局中は指している手順がすべてなので、本譜へは誘わない */
export const offMain = () => (mode.value === "play" ? null : branchStart(current.value));

/** 次の手が分かれ、どれへ進むかを選べる局面か */
export const atFork = () => mode.value !== "play" && children(current.value).length > 1;

export function BackToMain(props: { start: Node }) {
  return (
    <button type="button" class="back-to-main" onClick={() => goto(siblings(props.start)[0])}>
      本譜へ戻る
    </button>
  );
}

/** 本譜から外れているときに、外れた最初の手と戻り方を示す */
export function BranchBar() {
  useRecord();
  const start = offMain();
  if (!start) return null;
  return (
    <div class="branch-bar" role="group" aria-label="分岐を表示中">
      <span>
        <ForkIcon />
        {start.ply} {start.displayText}
      </span>
      <BackToMain start={start} />
    </div>
  );
}

/** 次の手が分かれる局面でだけ出し、どの手へ進むかを選ばせる。本譜を先頭に、いつも同じ順で並べる。 */
export function NextMoves() {
  useRecord();
  const node = current.value;
  const kids = children(node);
  const active = kids.find((k) => k.activeBranch) ?? kids[0];
  const activeId = active && nodeData(active).id;
  const list = useRef<HTMLDivElement>(null);

  // 「進む」で選ばれる手が横に隠れていたら、見えるところまで送る
  useEffect(() => {
    const box = list.current;
    const on = box?.querySelector<HTMLElement>(".on");
    if (!box || !on) return;
    const left = on.offsetLeft - box.offsetLeft;
    if (left < box.scrollLeft || left + on.offsetWidth > box.scrollLeft + box.clientWidth) {
      box.scrollLeft = left - (box.clientWidth - on.offsetWidth) / 2;
    }
  }, [activeId, kids.length]);

  if (!atFork()) return null;
  return (
    <div key={nodeData(node).id} class="next-moves" role="group" aria-label={`${node.ply + 1}手目を選ぶ`} ref={list}>
      {kids.map((k) => {
        const inBranch = branchStart(k) !== null;
        return (
          <button
            key={nodeData(k).id}
            type="button"
            class={`next-move${inBranch ? " in-branch" : ""}${k === active ? " on" : ""}`}
            title={inBranch ? "分岐" : "本譜"}
            onClick={() => goto(k)}
          >
            <span class="move">{k.displayText}</span>
            <Score node={k} />
          </button>
        );
      })}
    </div>
  );
}
