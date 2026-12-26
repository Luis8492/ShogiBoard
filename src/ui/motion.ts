/** [時刻 0〜1, 値, 次までの緩急] */
type Track = [number, number, string?][];

/** 少し浮き上がって運ばれ、盤に打ちつけられる。全体の時間（ミリ秒） */
const DURATION = 300;
/** 移動の進み具合 0〜1 */
const TRAVEL: Track = [
  [0, 0],
  [0.12, 0, "cubic-bezier(.45,0,.2,1)"],
  [0.74, 1],
  [1, 1],
];
/** 高さ。0が盤の上で、1が手に持った高さ */
const HEIGHT: Track = [
  [0, 0, "ease-out"],
  [0.24, 1],
  [0.7, 1, "cubic-bezier(.6,0,1,.6)"],
  [0.86, -0.25, "ease-out"],
  [1, 0],
];
/** 運び始める時刻と、打ちおろし始める時刻 */
const CARRY_AT = 0.12;
const STRIKE_AT = 0.7;

/** 途中の時刻から始めた軌道 */
const startingAt = (track: Track, t0: number): Track =>
  track.filter(([t]) => t >= t0).map(([t, v, easing]) => [(t - t0) / (1 - t0), v, easing]);

/** 高さに応じた駒と影の姿 */
export const pieceStyle = (height: number) => ({
  transform: `translate(0px, ${-9 * Math.max(0, height)}px) scale(${1 + 0.17 * height})`,
});
export const shadowStyle = (height: number) => {
  const up = Math.max(0, height);
  return {
    opacity: up ? 0.34 : 0,
    transform: `translate(${10 * up}px, ${15 * up}px) scale(${1 + 0.1 * up})`,
  };
};

export interface MotionParts {
  /** 駒と影をまとめて運ぶ */
  carrier: Element;
  piece: Element;
  shadow: Element;
  /** 着地の瞬間に消すもの（取られる駒、成る前の駒） */
  untilLanding: Element[];
}

/**
 * 駒が着地するまでの動きを見せる。要素は着地後の姿で描いておき、途中だけを上書きする。
 *
 * offset は移動元から着地点までのずれ（SVGの座標）。打つ手では null にし、真上から打ちおろす。
 * held は、すでに手に持って浮いている駒を動かすとき。浮き上がる部分を省く。
 */
export function playMotion(parts: MotionParts, offset: [number, number] | null, held: boolean): void {
  let duration = DURATION;
  let travel = TRAVEL;
  let height = HEIGHT;
  if (!offset) {
    duration = 160;
    height = startingAt(HEIGHT, STRIKE_AT).map(([t, h, easing]) => [t, h * 1.6, easing]);
  } else if (held) {
    duration = DURATION * (1 - CARRY_AT);
    travel = startingAt(TRAVEL, CARRY_AT);
    height = [[0, 1], ...startingAt(HEIGHT, CARRY_AT)];
  }

  const run = (el: Element, frames: Keyframe[]) => el.animate(frames, { duration });
  const along = (track: Track, style: (value: number) => Keyframe): Keyframe[] =>
    track.map(([t, v, easing = "linear"]) => ({ ...style(v), offset: t, easing }));

  if (offset) {
    const [dx, dy] = offset;
    run(
      parts.carrier,
      along(travel, (p) => ({ transform: `translate(${dx * (p - 1)}px, ${dy * (p - 1)}px)` })),
    );
  } else {
    run(parts.carrier, [{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 1 }]);
  }
  run(parts.piece, along(height, pieceStyle));
  run(parts.shadow, along(height, shadowStyle));

  const landing = height.find(([t, h]) => t > 0 && h <= 0)![0];
  for (const el of parts.untilLanding) {
    run(el, [
      { opacity: 1, offset: 0 },
      { opacity: 1, offset: landing },
      { opacity: 0, offset: landing },
      { opacity: 0, offset: 1 },
    ]);
  }
}
