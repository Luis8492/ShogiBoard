import { useRef, useState } from "preact/hooks";
import { Move, type Node } from "tsshogi";
import {
  type EvalUnit,
  JUDGEMENT_LABEL,
  SCORE_LIMIT,
  evalPosition,
  formatScore,
  winRate,
} from "../game/evaluation";
import { goto, settings, updateSettings, useRecord } from "../game/store";
import { children, leafOf, nodeData, nodeJudgement, pathTo } from "../game/tree";

const PAD = { top: 10, right: 12, bottom: 20, left: 42 };

/** 縦軸の目盛り。[位置, ラベル] */
const SCALE: Record<EvalUnit, [number, string][]> = {
  rate: [
    [1, "100%"],
    [0.5, "50%"],
    [0, "0%"],
  ],
  score: [
    [1, `+${SCORE_LIMIT}`],
    [0.75, `+${SCORE_LIMIT / 2}`],
    [0.5, "0"],
    [0.25, `−${SCORE_LIMIT / 2}`],
    [0, `−${SCORE_LIMIT}`],
  ],
};

/** 形勢の推移。勝率なら大差の局面でも潰れず、評価値なら互角に近い局面の差が見やすい。 */
export function EvalGraph(props: { height: number }) {
  const H = props.height;
  const record = useRecord();
  const unit = settings.value.evalUnit;
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  const [hover, setHover] = useState<number | null>(null);

  const measure = (el: HTMLDivElement | null) => {
    ref.current = el;
    if (el && el.clientWidth && el.clientWidth !== width) setWidth(el.clientWidth);
  };

  const current = record.current;
  const line = pathTo(leafOf(current)).filter((n) => n.move instanceof Move || !n.prev);
  const onLine = new Set(line);
  const branches = collectBranches(record.first, onLine);
  const forks: Node[] = [];
  record.forEach((n) => {
    if (children(n).length > 1) forks.push(n);
  });
  const maxPly = Math.max(20, line.at(-1)!.ply, ...branches.map((b) => b.at(-1)!.ply));

  const x = (ply: number) => PAD.left + (ply / maxPly) * (width - PAD.left - PAD.right);
  const y = (rate: number) => PAD.top + (1 - rate) * (H - PAD.top - PAD.bottom);
  const value = (n: Node) => {
    const l = nodeData(n).analysis?.lines[0];
    return l ? evalPosition(l.cp, unit) : null;
  };
  /** 丸を打つほど悪い手 */
  const badMove = (n: Node) => {
    const j = nodeJudgement(n)?.judgement;
    return j === "mistake" || j === "blunder" ? j : null;
  };

  const toPath = (nodes: Node[]) => {
    let d = "";
    let pen = false;
    for (const n of nodes) {
      const v = value(n);
      if (v === null) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${x(n.ply).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
    }
    return d;
  };

  const plyAt = (e: PointerEvent | MouseEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    const ply = Math.round(((e.clientX - rect.left - PAD.left) / (width - PAD.left - PAD.right)) * maxPly);
    return Math.max(0, Math.min(line.length - 1, ply));
  };

  const shown = hover !== null ? line[Math.min(hover, line.length - 1)] : null;
  const shownLine = shown && nodeData(shown).analysis?.lines[0];
  const currentIndex = line.indexOf(current);
  const marker = line[currentIndex >= 0 ? currentIndex : line.length - 1];
  const markerValue = value(marker);
  const ticks = Array.from({ length: Math.floor(maxPly / 20) + 1 }, (_, i) => i * 20);

  return (
    <div class="graph" ref={measure}>
      <svg
        width={width}
        height={H}
        role="img"
        aria-label={unit === "rate" ? "先手勝率の推移" : "評価値の推移"}
        onPointerMove={(e) => setHover(plyAt(e))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => goto(line[plyAt(e)])}
      >
        {SCALE[unit].map(([r, label]) => (
          <g key={r}>
            <line class={r === 0.5 ? "axis" : "gridline"} x1={PAD.left} x2={width - PAD.right} y1={y(r)} y2={y(r)} />
            <text class="tick" x={PAD.left - 6} y={y(r) + 4} text-anchor="end">
              {label}
            </text>
          </g>
        ))}
        {ticks.map((t) => (
          <text key={t} class="tick" x={x(t)} y={H - 5} text-anchor="middle">
            {t}
          </text>
        ))}
        <line class="current-line" x1={x(marker.ply)} x2={x(marker.ply)} y1={PAD.top} y2={H - PAD.bottom} />
        {branches.map((b) => (
          <path key={nodeData(b[1]).id} class="branch-line" d={toPath(b)} />
        ))}
        <path class="main-line" d={toPath(line)} />
        {forks.map((n) => {
          const v = value(n);
          if (v === null) return null;
          // 現在の局面や悪手の丸と重なるときは、その外側に輪として見せる
          const covered = n === marker || (onLine.has(n) && badMove(n) !== null);
          return <circle key={nodeData(n).id} class="dot fork" cx={x(n.ply)} cy={y(v)} r={covered ? 8.5 : 4} />;
        })}
        {line.map((n) => {
          const j = badMove(n);
          const v = value(n);
          if (v === null || !j) return null;
          return <circle key={n.ply} class={`dot ${j}`} cx={x(n.ply)} cy={y(v)} r="4" />;
        })}
        {shown && <line class="crosshair" x1={x(shown.ply)} x2={x(shown.ply)} y1={PAD.top} y2={H - PAD.bottom} />}
        {markerValue !== null && (
          <circle class="current-dot" cx={x(marker.ply)} cy={y(markerValue)} r="5" />
        )}
      </svg>
      {shown && (
        <div class="tooltip" style={{ left: `${Math.min(width - 90, Math.max(70, x(shown.ply)))}px` }}>
          <b>{shown.ply ? `${shown.ply} ${shown.displayText}` : "開始局面"}</b>
          <span>{shownLine ? `${formatScore(shownLine)}（先手${Math.round(winRate(shownLine.cp) * 100)}%）` : "未解析"}</span>
        </div>
      )}
      <Summary line={line} hasBranches={branches.length > 0} hasForks={forks.length > 0} />
    </div>
  );
}

/** 表示中の手順から外れた分岐。つながりが見えるよう、分かれ目の局面から始める。 */
function collectBranches(first: Node, onLine: Set<Node>): Node[][] {
  const out: Node[][] = [];
  const stack: Node[] = [first];
  while (stack.length) {
    const node = stack.pop()!;
    for (const child of children(node)) {
      if (!(child.move instanceof Move)) continue;
      if (onLine.has(child)) {
        stack.push(child);
        continue;
      }
      // 分岐の中の分岐も、それぞれ1本の線として拾う
      const line = [node, child];
      let tail = child;
      for (;;) {
        const kids = children(tail).filter((k) => k.move instanceof Move);
        if (!kids.length) break;
        for (const k of kids.slice(1)) out.push(...collectFrom(tail, k));
        tail = kids[0];
        line.push(tail);
      }
      out.push(line);
    }
  }
  return out;
}

function collectFrom(parent: Node, child: Node): Node[][] {
  const line = [parent, child];
  const out = [line];
  let tail = child;
  for (;;) {
    const kids = children(tail).filter((k) => k.move instanceof Move);
    if (!kids.length) return out;
    for (const k of kids.slice(1)) out.push(...collectFrom(tail, k));
    tail = kids[0];
    line.push(tail);
  }
}

function UnitSwitch() {
  const unit = settings.value.evalUnit;
  const option = (value: EvalUnit, label: string) => (
    <button type="button" aria-pressed={unit === value} onClick={() => updateSettings({ evalUnit: value })}>
      {label}
    </button>
  );
  return (
    <span class="unit-switch" role="group" aria-label="縦軸">
      {option("rate", "勝率")}
      {option("score", "評価値")}
    </span>
  );
}

function Summary(props: { line: Node[]; hasBranches: boolean; hasForks: boolean }) {
  const rows = (["black", "white"] as const).map((color) => {
    const counts = { best: 0, dubious: 0, mistake: 0, blunder: 0 };
    let total = 0;
    for (const n of props.line) {
      if (!(n.move instanceof Move) || n.move.color !== color) continue;
      const j = nodeJudgement(n);
      if (!j) continue;
      total++;
      if (j.judgement) counts[j.judgement]++;
    }
    return { color, counts, total };
  });
  return (
    <>
      <p class="legend">
        <UnitSwitch />
        <span>
          <i class="key main" />
          表示中の手順
        </span>
        {props.hasBranches && (
          <span>
            <i class="key branch" />
            他の分岐
          </span>
        )}
        {props.hasForks && (
          <span>
            <i class="key fork" />
            分岐点
          </span>
        )}
      </p>
      <table class="summary">
        <thead>
          <tr>
            <th />
            <th>最善一致</th>
            <th>{JUDGEMENT_LABEL.dubious}</th>
            <th>{JUDGEMENT_LABEL.mistake}</th>
            <th>{JUDGEMENT_LABEL.blunder}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.color}>
              <th>{r.color === "black" ? "☗先手" : "☖後手"}</th>
              <td>{r.total ? `${Math.round((r.counts.best / r.total) * 100)}%` : "–"}</td>
              <td>{r.counts.dubious}</td>
              <td>{r.counts.mistake}</td>
              <td>{r.counts.blunder}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
