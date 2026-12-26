import { useEffect, useState } from "preact/hooks";
import { Color, Move, reverseColor } from "tsshogi";
import { formatScore, winRate } from "../game/evaluation";
import {
  aiTurn,
  canTakeBack,
  config,
  current,
  engineState,
  flipped,
  goto,
  liveNode,
  mode,
  nodesPerSecond,
  playMove,
  remaining,
  resultText,
  returnToLive,
  settings,
  startEngine,
  step,
  takeBack,
  updateSettings,
  useRecord,
} from "../game/store";
import { nodeData, playerNames } from "../game/tree";
import { Board } from "./Board";
import { Candidates } from "./Candidates";
import { type DialogName, Dialogs } from "./dialogs";
import { EvalGraph } from "./EvalGraph";
import { MoveList } from "./MoveList";

type Tab = "moves" | "candidates" | "graph";
const TABS: [Tab, string][] = [
  ["moves", "棋譜"],
  ["candidates", "候補手"],
  ["graph", "グラフ"],
];

const wide = matchMedia("(min-width: 900px)");

export function App(props: { restored: boolean }) {
  const record = useRecord();
  const [tab, setTab] = useState<Tab>("moves");
  const [dialog, setDialog] = useState<DialogName>(props.restored ? null : "new");
  const [isWide, setWide] = useState(wide.matches);

  useEffect(() => {
    const onChange = () => setWide(wide.matches);
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || e.target instanceof HTMLInputElement) return;
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    };
    wide.addEventListener("change", onChange);
    document.addEventListener("keydown", onKey);
    return () => {
      wide.removeEventListener("change", onChange);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const node = current.value;
  const [black, white] = playerNames(record);
  const human = config.value?.human ?? null;
  const movable = mode.value === "play" ? (aiTurn.value ? null : human) : node.nextColor;
  const showArrows = isWide ? mode.value === "review" : tab === "candidates";
  const arrows = showArrows
    ? ((nodeData(node).analysis ?? nodeData(node).live)?.lines ?? [])
        .slice(0, 3)
        .flatMap((l, order) => (l.pv[0] ? [{ usi: l.pv[0], order }] : []))
    : [];

  const panels = {
    moves: <MoveList />,
    candidates: <Candidates />,
    graph: <EvalGraph height={isWide ? 150 : 108} />,
  };

  return (
    <main class={isWide ? "app wide" : "app"}>
      <div class="left">
        <EvalStrip />
        <Board
          position={record.position}
          lastMove={node.move instanceof Move ? node.move : null}
          flipped={flipped.value}
          movable={movable}
          arrows={arrows}
          onMove={playMove}
          names={{ [Color.BLACK]: black, [Color.WHITE]: white }}
          thinking={aiTurn.value && human ? reverseColor(human) : null}
        />
      </div>
      <div class="right">
        {isWide ? (
          <div class="panels">
            <section class="panel panel-graph">
              <Remaining />
              {panels.graph}
            </section>
            <section class="panel panel-candidates">
              {mode.value === "play" ? (
                <details>
                  <summary>候補手を見る</summary>
                  {panels.candidates}
                </details>
              ) : (
                panels.candidates
              )}
            </section>
            <section class="panel panel-moves">{panels.moves}</section>
          </div>
        ) : (
          <>
            <div class="tabs" role="tablist">
              {TABS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
              <Remaining />
            </div>
            <section class="panel" role="tabpanel">
              {panels[tab]}
            </section>
          </>
        )}
      </div>
      <Controls open={setDialog} />
      <Dialogs name={dialog} open={setDialog} />
    </main>
  );
}

/** 未解析の局面数。0になれば全局面が設定どおりの深さで読めている。 */
function Remaining() {
  const count = remaining.value;
  if (!count || engineState.value.kind !== "ready") return null;
  const speed = nodesPerSecond.value;
  const seconds = speed && (count * settings.value.analysisNodes) / speed;
  return (
    <span class="remaining" title="解析が終わっていない局面の数">
      残り{count}局面
      {seconds !== null && (seconds < 60 ? `・${Math.ceil(seconds)}秒` : `・${Math.round(seconds / 60)}分`)}
    </span>
  );
}

function EvalStrip() {
  useRecord();
  const node = current.value;
  const state = engineState.value;
  const result = resultText(node);
  const { analysis, live } = nodeData(result && node.prev ? node.prev : node);
  const line = (analysis ?? live)?.lines[0];
  // 途中経過は確定した評価と見分けがつくように薄く出す
  const provisional = !analysis;
  const show = settings.value.showEval;
  const rate = line ? winRate(line.cp) : 0.5;

  if (state.kind === "error") {
    return (
      <div class="strip error" role="alert">
        <span>{state.message}</span>
        <button type="button" onClick={() => void startEngine()}>
          再試行
        </button>
      </div>
    );
  }
  return (
    <div class="strip">
      {result ? (
        <b class="result">{result}</b>
      ) : (
        <button
          type="button"
          class={provisional ? "eval provisional" : "eval"}
          aria-label={show ? "評価値を隠す" : "評価値を表示"}
          onClick={() => updateSettings({ showEval: !show })}
        >
          {!show ? "評価値を表示" : state.kind === "loading" ? "エンジン準備中" : line ? formatScore(line) : "解析中"}
        </button>
      )}
      {show && (
        <div
          class={provisional ? "bar provisional" : "bar"}
          role="img"
          aria-label={`先手勝率 ${Math.round(rate * 100)}%`}
        >
          <span class="black" style={{ width: `${rate * 100}%` }} />
          <span class="label black-label">☗{Math.round(rate * 100)}%</span>
          <span class="label white-label">{100 - Math.round(rate * 100)}%☖</span>
        </div>
      )}
    </div>
  );
}

function Controls(props: { open: (name: DialogName) => void }) {
  const record = useRecord();
  const node = current.value;
  const playing = mode.value === "play";
  const last = record.moves.at(-1)!;
  return (
    <nav class="controls">
      <button type="button" class="icon" aria-label="メニュー" onClick={() => props.open("menu")}>
        <Icon d="M4 7h16M4 12h16M4 17h16" />
      </button>
      {!liveNode.value && !playing && (
        <button
          type="button"
          class="icon"
          aria-label="最初へ"
          disabled={!node.prev}
          onClick={() => goto(record.first)}
        >
          <Icon d="M7 6v12M18 6l-7 6 7 6" />
        </button>
      )}
      <button type="button" class="icon" aria-label="1手戻る" disabled={!node.prev} onClick={() => step(-1)}>
        <Icon d="M15 6l-7 6 7 6" />
      </button>
      <button type="button" class="icon" aria-label="1手進む" disabled={!node.next} onClick={() => step(1)}>
        <Icon d="M9 6l7 6-7 6" />
      </button>
      {!liveNode.value && !playing && (
        <button
          type="button"
          class="icon"
          aria-label="最後へ"
          disabled={!node.next}
          onClick={() => goto(last)}
        >
          <Icon d="M6 6l7 6-7 6M17 6v12" />
        </button>
      )}
      <span class="spacer" />
      {playing && (
        <button type="button" class="action" disabled={!canTakeBack.value} onClick={takeBack}>
          待った
        </button>
      )}
      {!playing && (
        <button type="button" class="action" onClick={() => props.open("resume")}>
          ここから対局
        </button>
      )}
      {liveNode.value && (
        <button type="button" class="action primary" onClick={returnToLive}>
          対局に戻る
        </button>
      )}
    </nav>
  );
}

function Icon(props: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={props.d} />
    </svg>
  );
}
