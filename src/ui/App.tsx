import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Color, Move, reverseColor } from "tsshogi";
import { evalPosition, formatScore, winRate } from "../game/evaluation";
import {
  aiTurn,
  analyzable,
  canTakeBack,
  config,
  current,
  engineState,
  flipped,
  goto,
  liveNode,
  mode,
  movable,
  nodesPerSecond,
  outcome,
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
import { isTerminal, latestReading, nodeData, playerNames } from "../game/tree";
import { Board } from "./Board";
import { BackToMain, BranchBar, NextMoves, atFork, offMain } from "./Branches";
import { Candidates } from "./Candidates";
import { type DialogName, Dialogs } from "./dialogs";
import { EvalGraph } from "./EvalGraph";
import { CHECK_GLYPH, OUTCOME_GLYPHS } from "./glyphs";
import { ForkIcon, MoveList } from "./MoveList";

type Tab = "moves" | "candidates";
const TABS: [Tab, string][] = [
  ["moves", "棋譜"],
  ["candidates", "候補手"],
];

const wide = matchMedia("(min-width: 900px)");

export function App(props: { restored: boolean }) {
  const record = useRecord();
  const [tab, setTab] = useState<Tab>("moves");
  const [open, setOpen] = useState(false);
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
  // 投了や詰みは盤上の手ではないので、その前の手を「直前の手」として見せる
  const shown = isTerminal(node) && node.prev ? node.prev : node;
  const lastShown = useRef(shown);
  const advanced = shown.prev !== null && shown.prev === lastShown.current;
  const arrived = shown !== lastShown.current;
  useLayoutEffect(() => {
    lastShown.current = shown;
  }, [shown]);
  // スマホでは棋譜と候補手を1行に畳み、盤に重ねて開く。グラフは盤の下に並べて別に出し入れし、
  // 棋譜や候補手を開いても隠れないようにする
  const { showGraph } = settings.value;
  const playing = mode.value === "play";
  useEffect(() => {
    // 対局を始めたとき・対局に戻ったときは、指せるように盤を空ける
    if (playing) setOpen(false);
  }, [playing, record]);
  // 検討中は、候補手を畳んでも矢印を残し、隠れていない盤で確かめられるようにする
  const inGame = playing || liveNode.value !== null;
  const showArrows = isWide ? mode.value === "review" : tab === "candidates" && (open || !inGame);
  const arrows = showArrows
    ? ((nodeData(node).analysis ?? nodeData(node).live)?.lines ?? [])
        .slice(0, 3)
        .flatMap((l, order) => (l.pv[0] ? [{ usi: l.pv[0], order }] : []))
    : [];

  const panels = {
    moves: <MoveList />,
    candidates: <Candidates />,
  };

  return (
    <main class={isWide ? "app wide" : showGraph ? "app compact with-graph" : "app compact"}>
      <div class="left">
        <EvalStrip />
        <Board
          position={record.position}
          lastMove={shown.move instanceof Move ? shown.move : null}
          lastMoveId={nodeData(shown).id}
          advanced={advanced}
          flipped={flipped.value}
          movable={movable.value}
          arrows={arrows}
          onMove={playMove}
          names={{ [Color.BLACK]: black, [Color.WHITE]: white }}
          thinking={aiTurn.value && human ? reverseColor(human) : null}
        >
          {playing && record.position.checked && (
            <CheckBanner key={nodeData(shown).id} arrived={arrived} />
          )}
          <OutcomeBanner />
        </Board>
      </div>
      <div class="right">
        {isWide ? (
          <div class="panels">
            <section class="panel panel-graph">
              <Remaining />
              <EvalGraph height={150} />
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
            <section class="panel panel-moves">
              <BranchBar />
              {panels.moves}
              <NextMoves />
            </section>
          </div>
        ) : (
          <>
            {open ? (
              <div class="overlay">
                <Tabs tab={tab} onSelect={setTab} onFold={() => setOpen(false)} />
                <BranchBar />
                <section class="panel" role="tabpanel">
                  {panels[tab]}
                </section>
                <NextMoves />
              </div>
            ) : (
              <Peek
                label={shown.ply ? `${shown.ply} ${shown.displayText}` : "開始局面"}
                onOpen={() => setOpen(true)}
              />
            )}
            {showGraph && (
              <section class="panel dock" aria-label="グラフ">
                <EvalGraph height={92} />
              </section>
            )}
          </>
        )}
      </div>
      <Controls open={setDialog} />
      <Dialogs name={dialog} open={setDialog} />
    </main>
  );
}

/** 棋譜と候補手を畳んだ1行。開かなくても、分かれ目では次の手を選べ、分岐からは本譜へ戻れる。 */
function Peek(props: { label: string; onOpen: () => void }) {
  useRecord();
  const branch = offMain();
  const fork = atFork();
  const plain = !fork && !branch;
  return (
    <div class="peek">
      {fork ? (
        <NextMoves />
      ) : (
        <button type="button" class={branch ? "peek-move in-branch" : "peek-move"} onClick={props.onOpen}>
          {branch && <ForkIcon />}
          {props.label}
        </button>
      )}
      {!fork && branch && <BackToMain start={branch} />}
      <button
        type="button"
        class="peek-open"
        aria-expanded="false"
        aria-label="棋譜・候補手を開く"
        onClick={props.onOpen}
      >
        {plain && "棋譜・候補手"}
        <Icon d="M6 15l6-6 6 6" />
      </button>
      <GraphSwitch />
      <Remaining />
    </div>
  );
}

const SWIPE_TO_FOLD = 40;

/** 開いているときの見出し。下へなぞっても畳める。 */
function Tabs(props: { tab: Tab; onSelect: (tab: Tab) => void; onFold: () => void }) {
  const from = useRef(0);
  return (
    <div
      class="tabs"
      role="tablist"
      onPointerDown={(e) => (from.current = e.clientY)}
      onPointerMove={(e) => {
        if (e.buttons && e.clientY - from.current > SWIPE_TO_FOLD) props.onFold();
      }}
    >
      {TABS.map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={props.tab === id}
          onClick={() => props.onSelect(id)}
        >
          {label}
        </button>
      ))}
      <button type="button" class="fold" aria-label="棋譜・候補手を畳む" onClick={props.onFold}>
        <Icon d="M6 9l6 6 6-6" />
      </button>
      <GraphSwitch />
      <Remaining />
    </div>
  );
}

/** 盤の下のグラフの出し入れ。棋譜・候補手の開閉によらず、同じ場所に置く。 */
function GraphSwitch() {
  const { showGraph } = settings.value;
  return (
    <button
      type="button"
      class="graph-switch"
      aria-label="グラフ"
      aria-pressed={showGraph}
      onClick={() => updateSettings({ showGraph: !showGraph })}
    >
      <Icon d="M4 4v16h16M8 15l3.5-5 3.5 3 5-7" />
    </button>
  );
}

/** 未解析の局面数。0になれば全局面が設定どおりの深さで読めている。 */
function Remaining() {
  const count = remaining.value;
  // 対局中は1手ごとに出たり消えたりする。隣のボタンが動かないよう、場所はいつも空けておく
  return (
    <div class="remaining">
      {count > 0 && engineState.value.kind === "ready" && <RemainingBadge count={count} />}
    </div>
  );
}

/** ふだんは数だけを出し、押すと内訳と所要時間の目安を見せる */
function RemainingBadge(props: { count: number }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Element)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  return (
    <div ref={root}>
      <button
        type="button"
        aria-label={`解析が終わっていない局面 ${props.count}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>{props.count}</span>
      </button>
      {open && <Progress count={props.count} />}
    </div>
  );
}

function Progress(props: { count: number }) {
  const total = analyzable.value;
  const speed = nodesPerSecond.value;
  const seconds = speed && (props.count * settings.value.analysisNodes) / speed;
  return (
    <p class="progress" role="status">
      解析済み局面数 {total - props.count}/{total}
      {seconds !== null && `（あと${seconds < 60 ? `${Math.ceil(seconds)}秒` : `${Math.round(seconds / 60)}分`}）`}
    </p>
  );
}

/** 対局中、王手のかかった局面になったときに、少しの間だけ出す。出ている間も盤は操作できる。 */
function CheckBanner(props: { arrived: boolean }) {
  // 解析が進むなどの再描画では出し直さないよう、現れたときの値だけを使う
  const [visible, setVisible] = useState(props.arrived);
  if (!visible) return null;
  return (
    <div class="check-banner" onAnimationEnd={() => setVisible(false)}>
      <svg viewBox="-115 -52 230 104" role="status" aria-label="王手">
        <path d={CHECK_GLYPH} />
      </svg>
    </div>
  );
}

const OUTCOME_LABEL = { win: "勝利", lose: "敗北", draw: "引き分け" };

function OutcomeBanner() {
  const o = outcome.value;
  if (!o) return null;
  return (
    <button type="button" class={`outcome ${o.kind}`} onClick={() => (outcome.value = null)}>
      <span class="outcome-band" role="status">
        <svg viewBox="-115 -52 230 104" role="img" aria-label={OUTCOME_LABEL[o.kind]}>
          <path d={OUTCOME_GLYPHS[o.kind]} />
        </svg>
        <span>{o.reason}</span>
      </span>
    </button>
  );
}

/**
 * 解析の途中の評価を、前の局面の評価に代えて棒に出し始める、読んだ量の割合。
 * 人の対局の80局面で測ると、読み終えた評価との勝率の差は、9割の局面で、1割読んだときが3ポイント、前の局面の評価が12ポイントに収まる
 */
const TRUSTED_SHARE = 0.1;

function EvalStrip() {
  useRecord();
  const node = current.value;
  const state = engineState.value;
  const result = resultText(node);
  const target = result && node.prev ? node.prev : node;
  const { analysis, live } = nodeData(target);
  const { showEval: show, evalUnit: unit, analysisNodes } = settings.value;
  // 対局中は、ある程度読むまで前の局面の評価を出しておく。1手ごとに互角へ戻ると、形勢が動いたように見えるため
  const reading = mode.value === "play" ? latestReading(target, analysisNodes * TRUSTED_SHARE) : analysis;
  const line = (reading ?? live)?.lines[0];
  // 前の局面の評価や途中経過は、確定した評価と見分けがつくように薄く出す
  const provisional = !analysis;
  const position = line ? evalPosition(line.cp, unit) : 0.5;
  const percent = line ? Math.round(winRate(line.cp) * 100) : 50;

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
      {result && <b class="result">{result}</b>}
      {!result && (
        <button
          type="button"
          class="eye"
          aria-label={show ? "評価値を隠す" : "評価値を表示"}
          onClick={() => updateSettings({ showEval: !show })}
        >
          <Icon
            d={`M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5${show ? "" : "M4 20 20 4"}`}
          />
        </button>
      )}
      {show ? (
        <button
          type="button"
          class={provisional ? "bar provisional" : "bar"}
          aria-label={`${line ? `先手勝率 ${percent}%、評価値 ${formatScore(line)}` : "解析中"}。${unit === "rate" ? "評価値" : "勝率"}の表示に切り替える`}
          onClick={() => updateSettings({ evalUnit: unit === "rate" ? "score" : "rate" })}
        >
          <span class="black" style={{ width: `${position * 100}%` }} />
          <span class="label black-label">☗{line && ` ${unit === "rate" ? `${percent}%` : formatScore(line)}`}</span>
          {!line && (
            <span class="label center-label">{state.kind === "loading" ? "エンジン準備中" : "解析中"}</span>
          )}
          <span class="label white-label">{line && unit === "rate" && `${100 - percent}% `}☖</span>
        </button>
      ) : (
        <span class="hidden-eval">評価値は非表示</span>
      )}
    </div>
  );
}

function Controls(props: { open: (name: DialogName) => void }) {
  const record = useRecord();
  const node = current.value;
  const playing = mode.value === "play";
  const reviewing = !playing && !liveNode.value;
  const last = record.moves.at(-1)!;
  return (
    <nav class="controls">
      <button type="button" class="icon" aria-label="メニュー" onClick={() => props.open("menu")}>
        <Icon d="M4 7h16M4 12h16M4 17h16" />
      </button>
      <div class="steps">
        {reviewing && (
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
        <button type="button" class="icon step" aria-label="1手戻る" disabled={!node.prev} onClick={() => step(-1)}>
          <Icon d="M15 6l-7 6 7 6" />
        </button>
        <button type="button" class="icon step" aria-label="1手進む" disabled={!node.next} onClick={() => step(1)}>
          <Icon d="M9 6l7 6-7 6" />
        </button>
        {reviewing && (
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
      </div>
      {playing && (
        <button type="button" class="action" disabled={!canTakeBack.value} onClick={takeBack}>
          待った
        </button>
      )}
      {reviewing && (
        <button type="button" class="action resume" onClick={() => props.open("resume")}>
          ここから
          <wbr />
          対局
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
