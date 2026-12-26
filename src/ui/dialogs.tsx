import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Color, InitialPositionSFEN } from "tsshogi";
import { LEVELS } from "../engine/levels";
import { maxThreads } from "../engine/loader";
import { decodeKifFile, importText, toKif } from "../game/formats";
import { type SavedGame, deleteGame, listGames } from "../game/storage";
import {
  type MatchConfig,
  aiTurn,
  canDeclareWin,
  config,
  current,
  declareWin,
  flipped,
  flushSave,
  forgetIfCurrent,
  mode,
  newGame,
  openRecord,
  openSaved,
  playFromHere,
  record,
  resign,
  settings,
  updateSettings,
} from "../game/store";

export type DialogName = "menu" | "new" | "resume" | "kif" | "games" | "settings" | null;

function Sheet(props: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    // 既定では先頭のボタン（閉じる）にフォーカスが移ってしまう
    ref.current?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      class="sheet"
      onClose={props.onClose}
      onClick={(e) => e.target === ref.current && props.onClose()}
    >
      <div class="sheet-body">
        <header>
          <h2>{props.title}</h2>
          <button type="button" class="close" aria-label="閉じる" onClick={props.onClose}>
            ×
          </button>
        </header>
        {props.children}
      </div>
    </dialog>
  );
}

export function Dialogs(props: { name: DialogName; open: (name: DialogName) => void }) {
  const close = () => props.open(null);
  switch (props.name) {
    case "menu":
      return <MenuDialog open={props.open} />;
    case "new":
      return <MatchDialog fromHere={false} onClose={close} />;
    case "resume":
      return <MatchDialog fromHere onClose={close} />;
    case "kif":
      return <KifDialog onClose={close} />;
    case "games":
      return <GamesDialog onClose={close} />;
    case "settings":
      return <SettingsDialog onClose={close} />;
    default:
      return null;
  }
}

function MenuDialog(props: { open: (name: DialogName) => void }) {
  const close = () => props.open(null);
  const act = (fn: () => void) => () => {
    fn();
    close();
  };
  return (
    <Sheet title="メニュー" onClose={close}>
      <div class="menu">
        {mode.value === "play" && (
          <button type="button" class="danger" disabled={aiTurn.value} onClick={act(resign)}>
            投了する
          </button>
        )}
        {canDeclareWin() && (
          <button type="button" onClick={act(declareWin)}>
            入玉宣言で勝つ
          </button>
        )}
        <button type="button" onClick={() => props.open("new")}>
          新しい対局
        </button>
        <button type="button" onClick={() => props.open("kif")}>
          棋譜の書き出し・読み込み
        </button>
        <button type="button" onClick={() => props.open("games")}>
          保存した棋譜
        </button>
        <button type="button" onClick={act(() => (flipped.value = !flipped.value))}>
          盤を反転
        </button>
        <button type="button" onClick={() => props.open("settings")}>
          設定
        </button>
      </div>
    </Sheet>
  );
}

const HANDICAPS: [string, InitialPositionSFEN][] = [
  ["平手", InitialPositionSFEN.STANDARD],
  ["香落ち", InitialPositionSFEN.HANDICAP_LANCE],
  ["角落ち", InitialPositionSFEN.HANDICAP_BISHOP],
  ["飛車落ち", InitialPositionSFEN.HANDICAP_ROOK],
  ["飛香落ち", InitialPositionSFEN.HANDICAP_ROOK_LANCE],
  ["二枚落ち", InitialPositionSFEN.HANDICAP_2PIECES],
  ["四枚落ち", InitialPositionSFEN.HANDICAP_4PIECES],
  ["六枚落ち", InitialPositionSFEN.HANDICAP_6PIECES],
  ["八枚落ち", InitialPositionSFEN.HANDICAP_8PIECES],
];

function MatchDialog(props: { fromHere: boolean; onClose: () => void }) {
  const last = config.value;
  const [side, setSide] = useState<Color | "random">(
    props.fromHere ? (last?.human ?? current.value.nextColor) : (last?.human ?? "random"),
  );
  const [level, setLevel] = useState(last?.level ?? loadLevel());
  const [sfen, setSfen] = useState<string>(InitialPositionSFEN.STANDARD);
  const handicap = !props.fromHere && sfen !== InitialPositionSFEN.STANDARD;

  const start = () => {
    const human =
      side !== "random" ? side : handicap || Math.random() < 0.5 ? Color.BLACK : Color.WHITE;
    const match: MatchConfig = { human, level };
    try {
      localStorage.setItem("level", String(level));
    } catch {
      // 保存できなくても続行する
    }
    if (props.fromHere) playFromHere(match);
    else newGame(match, sfen);
    props.onClose();
  };

  const sides: [Color | "random", string][] = handicap
    ? [
        [Color.BLACK, "下手"],
        [Color.WHITE, "上手"],
      ]
    : [
        [Color.BLACK, "先手"],
        [Color.WHITE, "後手"],
        ...(props.fromHere ? [] : ([["random", "ランダム"]] as [Color | "random", string][])),
      ];

  return (
    <Sheet title={props.fromHere ? "この局面から対局" : "新しい対局"} onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        {!props.fromHere && (
          <label class="field">
            手合割
            <select
              value={sfen}
              onChange={(e) => {
                setSfen(e.currentTarget.value);
                if (e.currentTarget.value !== InitialPositionSFEN.STANDARD && side === "random") {
                  setSide(Color.BLACK);
                }
              }}
            >
              {HANDICAPS.map(([label, value]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <fieldset class="field">
          <legend>あなたの手番</legend>
          <div class="segmented">
            {sides.map(([value, label]) => (
              <label key={value}>
                <input type="radio" name="side" checked={side === value} onChange={() => setSide(value)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label class="field">
          <span class="field-row">
            相手の強さ <b>Lv{level}</b>
          </span>
          <input
            type="range"
            min="1"
            max={LEVELS.length}
            value={level}
            onInput={(e) => setLevel(Number(e.currentTarget.value))}
          />
        </label>
        <button type="submit" class="primary">
          対局を始める
        </button>
      </form>
    </Sheet>
  );
}

function loadLevel(): number {
  try {
    return Number(localStorage.getItem("level")) || 3;
  } catch {
    return 3;
  }
}

function KifDialog(props: { onClose: () => void }) {
  const [withAnalysis, setWithAnalysis] = useState(false);
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");

  const copy = async (value: string, done: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(done);
    } catch {
      setMessage("コピーできませんでした。ファイルに保存してください。");
    }
  };

  const save = () => {
    const url = URL.createObjectURL(new Blob([toKif(record.value, withAnalysis)], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `shogi-${new Date().toISOString().slice(0, 10)}.kifu`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const load = (data: string) => {
    const result = importText(data);
    if (result instanceof Error) {
      setMessage(`読み込めませんでした: ${result.message}`);
      return;
    }
    openRecord(result);
    props.onClose();
  };

  return (
    <Sheet title="棋譜の書き出し・読み込み" onClose={props.onClose}>
      <section>
        <h3>書き出し</h3>
        <p class="hint">分岐もすべて含むKIF形式です。KIFに対応した他の将棋アプリで開けます。</p>
        <label class="check">
          <input
            type="checkbox"
            checked={withAnalysis}
            onChange={(e) => setWithAnalysis(e.currentTarget.checked)}
          />
          評価値と読み筋をコメントに含める
        </label>
        <div class="buttons">
          <button type="button" onClick={() => copy(toKif(record.value, withAnalysis), "棋譜をコピーしました")}>
            棋譜をコピー
          </button>
          <button type="button" onClick={save}>
            ファイルに保存
          </button>
          <button type="button" onClick={() => copy(record.value.sfen, "局面（SFEN）をコピーしました")}>
            局面をコピー
          </button>
        </div>
      </section>
      <section>
        <h3>読み込み</h3>
        <textarea
          rows={5}
          value={text}
          placeholder="KIF / KI2 / CSA / SFEN / USI を貼り付け"
          onInput={(e) => setText(e.currentTarget.value)}
        />
        <div class="buttons">
          <button type="button" disabled={!text.trim()} onClick={() => load(text)}>
            貼り付けた棋譜を開く
          </button>
          <label class="file">
            ファイルを開く
            <input
              type="file"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                if (file) load(decodeKifFile(await file.arrayBuffer()));
              }}
            />
          </label>
        </div>
      </section>
      <p class="message" role="status">
        {message}
      </p>
    </Sheet>
  );
}

function GamesDialog(props: { onClose: () => void }) {
  const [games, setGames] = useState<SavedGame[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState("");
  const refresh = () =>
    listGames().then(setGames, (e) => setError(`読み込めませんでした: ${String(e)}`));
  useEffect(() => {
    flushSave();
    void refresh();
  }, []);

  return (
    <Sheet title="保存した棋譜" onClose={props.onClose}>
      <p class="hint">対局は自動で保存されます。保存先はこの端末のブラウザの中だけです。</p>
      {error && <p class="message">{error}</p>}
      {games?.length === 0 && <p class="empty">まだ棋譜がありません。</p>}
      <ul class="games">
        {games?.map((g) => (
          <li key={g.id}>
            <button
              type="button"
              class="game"
              onClick={() => {
                openSaved(g);
                props.onClose();
              }}
            >
              <b>{g.title}</b>
              <span>
                {new Date(g.createdAt).toLocaleString("ja-JP", {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                ・{g.moves}手{g.playing ? "・対局中" : ""}
              </span>
            </button>
            <button
              type="button"
              class={confirming === g.id ? "danger" : "quiet"}
              onClick={async () => {
                if (confirming !== g.id) return setConfirming(g.id);
                forgetIfCurrent(g.id);
                await deleteGame(g.id);
                setConfirming(null);
                await refresh();
              }}
            >
              {confirming === g.id ? "本当に削除" : "削除"}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

const DEPTHS: [number, string][] = [
  [300_000, "軽い"],
  [1_000_000, "標準"],
  [4_000_000, "深い"],
];

function SettingsDialog(props: { onClose: () => void }) {
  const s = settings.value;
  return (
    <Sheet title="設定" onClose={props.onClose}>
      <fieldset class="field">
        <legend>解析の深さ</legend>
        <div class="segmented">
          {DEPTHS.map(([nodes, label]) => (
            <label key={nodes}>
              <input
                type="radio"
                name="depth"
                checked={s.analysisNodes === nodes}
                onChange={() => updateSettings({ analysisNodes: nodes })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <p class="hint">
          1局面あたり{(s.analysisNodes / 10000).toLocaleString()}万局面を読みます。表示中の局面はその10倍まで読み続けます。
        </p>
      </fieldset>
      <label class="field">
        <span class="field-row">
          使用するCPUスレッド <b>{s.threads}</b>
        </span>
        <input
          type="range"
          min="1"
          max={maxThreads()}
          value={s.threads}
          onChange={(e) => updateSettings({ threads: Number(e.currentTarget.value) })}
        />
        <p class="hint">増やすと速くなりますが、発熱と電池の減りも増えます。</p>
      </label>
      <label class="check">
        <input
          type="checkbox"
          checked={s.showEval}
          onChange={(e) => updateSettings({ showEval: e.currentTarget.checked })}
        />
        評価値を表示する
      </label>
      <label class="check">
        <input
          type="checkbox"
          checked={s.aiResigns}
          onChange={(e) => updateSettings({ aiResigns: e.currentTarget.checked })}
        />
        相手は詰みが見えたら投了する
      </label>
      <p class="credits">
        エンジン: <a href="https://github.com/mizar/YaneuraOu.wasm">やねうら王 WASM版</a>（GPL-3.0）／評価関数:
        SuishoPetite（たややん氏）／駒の字形: しっぽり明朝（OFL-1.1）
      </p>
    </Sheet>
  );
}

