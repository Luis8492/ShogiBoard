import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  Color,
  type ImmutablePosition,
  Move,
  type PieceType,
  Square,
  handPieceTypes,
  reverseColor,
  unpromotedPieceType,
} from "tsshogi";
import type { ComponentChildren } from "preact";
import { GLYPHS } from "./glyphs";
import { pieceStyle, playMotion, shadowStyle } from "./motion";

const CELL = 100;
const TOP = 34;
const LEFT = 26;
const RIGHT = 36;
const BOTTOM = 16;
const ROW = 108;
const WIDTH = LEFT + CELL * 9 + RIGHT;
const HEIGHT = TOP + ROW * 9 + BOTTOM;
const RANKS = "一二三四五六七八九";

const PIECE_PATH = "M0-46L31-35L42 43L-42 43L-31-35Z";

export interface Arrow {
  usi: string;
  /** 0が最善 */
  order: number;
}

/**
 * 駒の大きさと、駒の中の字の大きさ。実物の駒と同じく、歩は小さく玉は大きくする。
 * 全部同じ大きさにすると、マスが均一に埋まって盤が窮屈に見える。
 */
const SIZE: Record<string, { piece: number; glyph: number }> = {
  king: { piece: 1.05, glyph: 0.56 },
  // 画数の多い字は同じ寸法でも大きく見えるので、控えめにする
  rook: { piece: 1.03, glyph: 0.55 },
  bishop: { piece: 1.03, glyph: 0.568 },
  gold: { piece: 0.98, glyph: 0.545 },
  silver: { piece: 0.98, glyph: 0.535 },
  knight: { piece: 0.94, glyph: 0.55 },
  lance: { piece: 0.92, glyph: 0.55 },
  pawn: { piece: 0.86, glyph: 0.58 },
};
const sizeOf = (type: PieceType) => SIZE[unpromotedPieceType(type)];

function PieceShape(props: { type: PieceType; color: Color; opposite: boolean }) {
  const promoted = /^prom|dragon|horse/.test(props.type);
  const glyph = props.type === "king" && props.color === Color.WHITE ? "king2" : props.type;
  const size = sizeOf(props.type);
  const pose = `scale(${size.piece})${props.opposite ? " rotate(180)" : ""}`;
  return (
    <>
      {/* 厚み。どちら向きの駒でも画面の下側に見える */}
      <path class="piece-edge" d={PIECE_PATH} transform={`translate(2.5 5) ${pose}`} />
      <g transform={pose}>
        <path class="piece-body" d={PIECE_PATH} />
        <path
          class={promoted ? "piece-glyph promoted" : "piece-glyph"}
          d={GLYPHS[glyph]}
          transform={`translate(0 5) scale(${size.glyph})`}
        />
      </g>
    </>
  );
}

/** 浮いている駒が盤に落とす影 */
function PieceShadow(props: { type: PieceType; style?: ReturnType<typeof shadowStyle> }) {
  return (
    <g transform={`scale(${sizeOf(props.type).piece})`}>
      <path class="piece-shadow" d={PIECE_PATH} style={props.style} />
    </g>
  );
}

/** 盤や駒台に置かれた駒。手に持つと浮き上がる。 */
function RestingPiece(props: { type: PieceType; color: Color; opposite: boolean; held: boolean }) {
  return (
    <>
      <PieceShadow type={props.type} style={props.held ? shadowStyle(1) : undefined} />
      <g class="liftable" style={props.held ? pieceStyle(1) : undefined}>
        <PieceShape type={props.type} color={props.color} opposite={props.opposite} />
      </g>
    </>
  );
}

export type Selection = { from: Square } | { drop: PieceType } | null;

/** 盤と両者の駒台。駒の選択と成りの確認まで受け持ち、確定した手だけを親に渡す。 */
export function Board(props: {
  position: ImmutablePosition;
  lastMove: Move | null;
  /** lastMove を指した局面の識別子 */
  lastMoveId: number;
  /** 直前の表示から1手進んだところか。そのときだけ駒の動きを見せる。 */
  advanced: boolean;
  flipped: boolean;
  /** 操作できる手番。null なら操作不可 */
  movable: Color | null;
  arrows: Arrow[];
  onMove: (move: Move) => void;
  names: Record<Color, string>;
  thinking: Color | null;
  /** 盤に重ねて出すもの */
  children?: ComponentChildren;
}) {
  const { position, flipped, movable, lastMove } = props;
  const [selection, setSelection] = useState<Selection>(null);
  const [promotion, setPromotion] = useState<Move | null>(null);
  /** 手に持った駒を指したところか。浮いた状態から動きをつなげるために使う。 */
  const heldMove = useRef(false);

  // 局面が変わったら選択を解除する
  const sfen = position.sfen;
  useEffect(() => {
    heldMove.current = false;
    setSelection(null);
    setPromotion(null);
  }, [sfen, movable]);

  const center = (sq: Square): [number, number] => {
    const x = flipped ? 8 - sq.x : sq.x;
    const y = flipped ? 8 - sq.y : sq.y;
    return [LEFT + CELL * (x + 0.5), TOP + ROW * (y + 0.5)];
  };

  const targets = movable && selection ? legalTargets(position, selection) : [];

  const play = (move: Move) => {
    heldMove.current = true;
    props.onMove(move);
  };

  const tapSquare = (sq: Square) => {
    if (!movable) return;
    if (selection && targets.some((t) => t.equals(sq))) {
      const move = position.createMove("from" in selection ? selection.from : selection.drop, sq)!;
      const plain = position.isValidMove(move);
      const promoted = move.withPromote();
      const canPromote = move.from instanceof Square && position.isValidMove(promoted);
      if (plain && canPromote) setPromotion(move);
      else play(canPromote ? promoted : move);
      return;
    }
    const piece = position.board.at(sq);
    const same = selection && "from" in selection && selection.from.equals(sq);
    setSelection(!same && piece?.color === movable ? { from: sq } : null);
  };

  const onTap = (e: MouseEvent) => {
    const svg = e.currentTarget as SVGSVGElement;
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * WIDTH;
    const py = ((e.clientY - rect.top) / rect.height) * HEIGHT;
    const x = Math.floor((px - LEFT) / CELL);
    const y = Math.floor((py - TOP) / ROW);
    if (x < 0 || x > 8 || y < 0 || y > 8) return;
    tapSquare(flipped ? Square.newByXY(8 - x, 8 - y) : Square.newByXY(x, y));
  };

  const highlight = (sq: Square, cls: string) => {
    const [cx, cy] = center(sq);
    return <rect class={cls} x={cx - CELL / 2} y={cy - ROW / 2} width={CELL} height={ROW} />;
  };

  const hand = (color: Color) => (
    <Hand
      position={position}
      color={color}
      name={props.names[color]}
      thinking={props.thinking === color}
      active={position.color === color}
      movable={movable === color}
      selected={selection && "drop" in selection && movable === color ? selection.drop : null}
      onSelect={(type) =>
        setSelection(selection && "drop" in selection && selection.drop === type ? null : { drop: type })
      }
    />
  );

  const top = flipped ? Color.BLACK : Color.WHITE;
  const bottom = flipped ? Color.WHITE : Color.BLACK;

  return (
    <div class="board-area">
      {hand(top)}
      <div class="board-wrap">
        <svg
          class="board"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          onClick={onTap}
          role="img"
          aria-label={`将棋盤 ${position.color === Color.BLACK ? "先手番" : "後手番"}`}
        >
          <rect class="board-wood" width={WIDTH} height={HEIGHT} rx="6" />
          {lastMove && highlight(lastMove.to, "hl-last")}
          {lastMove?.from instanceof Square && highlight(lastMove.from, "hl-from")}
          {selection && "from" in selection && highlight(selection.from, "hl-selected")}
          <Grid />
          {Array.from({ length: 9 }, (_, i) => {
            const file = flipped ? i + 1 : 9 - i;
            const rank = flipped ? 8 - i : i;
            return (
              <g key={i} class="coord">
                <text x={LEFT + CELL * (i + 0.5)} y={TOP - 8}>
                  {file}
                </text>
                <text x={LEFT + CELL * 9 + 17} y={TOP + ROW * (i + 0.5) + 10}>
                  {RANKS[rank]}
                </text>
              </g>
            );
          })}
          {position.board.listNonEmptySquares().map((sq) => {
            if (lastMove?.to.equals(sq)) return null;
            const piece = position.board.at(sq)!;
            const [cx, cy] = center(sq);
            return (
              <g key={sq.index} transform={`translate(${cx} ${cy})`}>
                <RestingPiece
                  type={piece.type}
                  color={piece.color}
                  opposite={piece.color === top}
                  held={selection !== null && "from" in selection && selection.from.equals(sq)}
                />
              </g>
            );
          })}
          {/* 直前に動いた駒は、他の駒の上を通るように最後に描く */}
          {lastMove && (
            <MovedPiece
              key={props.lastMoveId}
              move={lastMove}
              top={top}
              center={center}
              animate={props.advanced}
              held={heldMove.current}
            />
          )}
          {targets.map((sq) => {
            const [cx, cy] = center(sq);
            return position.board.at(sq) ? (
              <circle key={sq.index} class="target-capture" cx={cx} cy={cy} r="44" />
            ) : (
              <circle key={sq.index} class="target" cx={cx} cy={cy} r="15" />
            );
          })}
          {!selection &&
            [...props.arrows]
              .reverse()
              .map((a) => <ArrowShape key={a.usi} arrow={a} position={position} center={center} />)}
        </svg>
        {promotion && (
          <PromotionPrompt
            move={promotion}
            center={center(promotion.to)}
            opposite={promotion.color === top}
            onChoose={play}
            onCancel={() => setPromotion(null)}
          />
        )}
        {props.children}
      </div>
      {hand(bottom)}
    </div>
  );
}

/** 直前に動いた駒。画面に現れたときに一度だけ、移動元からの動きを見せる。 */
function MovedPiece(props: {
  move: Move;
  top: Color;
  center: (sq: Square) => [number, number];
  animate: boolean;
  held: boolean;
}) {
  const { move, top, center } = props;
  const carrier = useRef<SVGGElement>(null);
  const [x, y] = center(move.to);

  useLayoutEffect(() => {
    const el = carrier.current;
    if (!props.animate || !el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let offset: [number, number] | null = null;
    if (move.from instanceof Square) {
      const [x0, y0] = center(move.from);
      offset = [x - x0, y - y0];
    }
    playMotion(
      {
        carrier: el,
        shadow: el.querySelector(".piece-shadow")!,
        piece: el.querySelector(".moved-piece")!,
        untilLanding: [...el.parentElement!.querySelectorAll(".until-landing")],
      },
      offset,
      props.held,
    );
  }, []);

  const opposite = move.color === top;
  return (
    <g transform={`translate(${x} ${y})`}>
      {move.capturedPieceType && (
        <g class="until-landing">
          <PieceShape type={move.capturedPieceType} color={reverseColor(move.color)} opposite={!opposite} />
        </g>
      )}
      <g ref={carrier}>
        <PieceShadow type={move.pieceType} />
        <g class="moved-piece">
          <PieceShape
            type={move.promote ? promotedType(move.pieceType) : move.pieceType}
            color={move.color}
            opposite={opposite}
          />
          {move.promote && (
            <g class="until-landing">
              <PieceShape type={move.pieceType} color={move.color} opposite={opposite} />
            </g>
          )}
        </g>
      </g>
    </g>
  );
}

function Grid() {
  const x1 = LEFT + CELL * 9;
  const y1 = TOP + ROW * 9;
  let d = "";
  for (let i = 0; i <= 9; i++) {
    d += `M${LEFT + CELL * i} ${TOP}V${y1}M${LEFT} ${TOP + ROW * i}H${x1}`;
  }
  return (
    <>
      <path class="grid" d={d} />
      <rect class="grid-frame" x={LEFT} y={TOP} width={CELL * 9} height={ROW * 9} />
      {[3, 6].flatMap((x) =>
        [3, 6].map((y) => (
          <circle key={`${x}${y}`} class="star" cx={LEFT + CELL * x} cy={TOP + ROW * y} r="6" />
        )),
      )}
    </>
  );
}

function ArrowShape(props: {
  arrow: Arrow;
  position: ImmutablePosition;
  center: (sq: Square) => [number, number];
}) {
  const move = props.position.createMoveByUSI(props.arrow.usi);
  if (!move) return null;
  const [x2, y2] = props.center(move.to);
  const cls = `arrow arrow-${props.arrow.order}`;
  if (!(move.from instanceof Square)) {
    // 打つ手は矢印の起点がないので、打つ駒そのものを薄く見せる
    return (
      <g class={cls} transform={`translate(${x2} ${y2})`}>
        <circle r="42" />
        <path class="arrow-glyph" d={GLYPHS[move.pieceType]} transform="scale(.5)" />
      </g>
    );
  }
  const [x1, y1] = props.center(move.from);
  const len = Math.hypot(x2 - x1, y2 - y1);
  const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  const w = [11, 7, 5][props.arrow.order] ?? 5;
  const head = w * 2.6;
  const tip = len - 14;
  return (
    <path
      class={cls}
      transform={`translate(${x1} ${y1}) rotate(${angle})`}
      d={`M12 ${-w}H${tip - head}V${-head}L${tip} 0L${tip - head} ${head}V${w}H12Z`}
    />
  );
}

function PromotionPrompt(props: {
  move: Move;
  center: [number, number];
  opposite: boolean;
  onChoose: (move: Move) => void;
  onCancel: () => void;
}) {
  const { move } = props;
  const promoted = move.withPromote();
  // 盤の端で切れないよう、中心を内側に寄せる
  const left = Math.min(80, Math.max(20, (props.center[0] / WIDTH) * 100));
  const top = (props.center[1] / HEIGHT) * 100;
  const option = (m: Move, label: string, type: PieceType) => (
    <button type="button" onClick={() => props.onChoose(m)}>
      <svg viewBox="-50 -52 100 104" aria-hidden="true">
        <PieceShape type={type} color={move.color} opposite={props.opposite} />
      </svg>
      {label}
    </button>
  );
  return (
    <div class="promotion-backdrop" onClick={props.onCancel}>
      <div
        class="promotion"
        style={{ left: `${left}%`, top: `${top}%` }}
        onClick={(e) => e.stopPropagation()}
      >
        {option(promoted, "成る", promotedType(move.pieceType))}
        {option(move, "不成", move.pieceType)}
      </div>
    </div>
  );
}

const PROMOTED: Partial<Record<PieceType, string>> = {
  pawn: "promPawn",
  lance: "promLance",
  knight: "promKnight",
  silver: "promSilver",
  bishop: "horse",
  rook: "dragon",
};
const promotedType = (type: PieceType): PieceType => (PROMOTED[type] ?? type) as PieceType;

function legalTargets(position: ImmutablePosition, selection: NonNullable<Selection>): Square[] {
  const from = "from" in selection ? selection.from : selection.drop;
  return Square.all.filter((to) => {
    const move = position.createMove(from, to);
    if (!move) return false;
    return (
      position.isValidMove(move) ||
      (move.from instanceof Square && position.isValidMove(move.withPromote()))
    );
  });
}

function Hand(props: {
  position: ImmutablePosition;
  color: Color;
  name: string;
  thinking: boolean;
  active: boolean;
  movable: boolean;
  selected: PieceType | null;
  onSelect: (type: PieceType) => void;
}) {
  const hand = props.position.hand(props.color);
  const mark = props.color === Color.BLACK ? "☗" : "☖";
  // 持ち駒の種類が多いと名前の幅が足りなくなるので、小さくして2行に収める
  const crowded = handPieceTypes.filter((type) => hand.count(type)).length >= 6;
  return (
    <div class={`hand${props.active ? " active" : ""}${crowded ? " crowded" : ""}`}>
      <div class="player">
        <span class="mark">{mark}</span>
        <span class="player-name">{props.name}</span>
        {props.thinking && <span class="thinking" role="status" aria-label="考え中" />}
      </div>
      <div class="hand-pieces">
        {[...handPieceTypes].reverse().map((type) => {
          const n = hand.count(type);
          if (!n) return null;
          return (
            <button
              key={type}
              type="button"
              class={props.selected === type ? "hand-piece selected" : "hand-piece"}
              disabled={!props.movable}
              onClick={() => props.onSelect(type)}
            >
              <svg viewBox="-50 -52 100 104" aria-hidden="true">
                <RestingPiece
                  type={type}
                  color={props.color}
                  opposite={false}
                  held={props.selected === type}
                />
              </svg>
              {n > 1 && <span class="count">{n}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
