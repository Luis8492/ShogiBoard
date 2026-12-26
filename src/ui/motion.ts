/** 駒の動きの設計。時刻は 0〜1、高さは 1 が標準的に持ち上げた状態で、0 が盤の上。 */
export interface Motion {
  ms: number;
  /** [時刻, 移動の進み具合 0〜1, 次までの緩急] */
  travel: [number, number, string?][];
  /** [時刻, 高さ, 次までの緩急]。打つ手では、いちばん高いところから後ろだけを使う。 */
  height: [number, number, string?][];
}

/** 少し浮き上がって運ばれ、盤に打ちつけられる */
export const LIFT_AND_SNAP: Motion = {
  ms: 340,
  travel: [
    [0, 0],
    [0.12, 0, "cubic-bezier(.45,0,.2,1)"],
    [0.74, 1],
    [1, 1],
  ],
  height: [
    [0, 0, "ease-out"],
    [0.24, 1],
    [0.7, 1, "cubic-bezier(.6,0,1,.6)"],
    [0.86, -0.25, "ease-out"],
    [1, 0],
  ],
};

export interface MotionParts {
  /** 駒と影をまとめて運ぶ */
  carrier: Element;
  /** 高さに応じて拡大する */
  piece: Element;
  shadow: Element;
  /** 着地の瞬間に消すもの（取られる駒、成る前の駒） */
  untilLanding: Element[];
}

/**
 * 駒を動かす。offset は移動元から見た着地点までのずれ（SVGの座標）で、打つ手なら null。
 * 要素は着地後の姿で描いておき、そこに至るまでだけを上書きする。
 */
export function playMotion(motion: Motion, parts: MotionParts, offset: [number, number] | null): void {
  let { ms, height } = motion;
  if (!offset) {
    const peak = Math.max(...height.map(([, h]) => h));
    const start = height.findLastIndex(([, h]) => h === peak);
    const t0 = height[start][0];
    ms = Math.max(160, ms * (1 - t0));
    height = height.slice(start).map(([t, h, e]) => [(t - t0) / (1 - t0), h * 1.6, e]);
  }
  const run = (el: Element, frames: Keyframe[]) => el.animate(frames, { duration: ms });

  if (offset) {
    const [dx, dy] = offset;
    run(
      parts.carrier,
      motion.travel.map(([t, p, easing = "linear"]) => ({
        offset: t,
        easing,
        transform: `translate(${dx * (p - 1)}px, ${dy * (p - 1)}px)`,
      })),
    );
  } else {
    run(parts.carrier, [{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 1 }]);
  }
  run(
    parts.piece,
    height.map(([t, h, easing = "linear"]) => ({
      offset: t,
      easing,
      transform: `translate(0px, ${-9 * Math.max(0, h)}px) scale(${1 + 0.17 * h})`,
    })),
  );
  run(
    parts.shadow,
    height.map(([t, h, easing = "linear"]) => {
      const up = Math.max(0, h);
      return {
        offset: t,
        easing,
        opacity: up ? 0.34 : 0,
        transform: `translate(${10 * up}px, ${15 * up}px) scale(${1 + 0.1 * up})`,
      };
    }),
  );

  const peakAt = height.findIndex(([, h]) => h > 0);
  const landing = peakAt < 0 ? 0.8 : (height.slice(peakAt).find(([, h]) => h <= 0)?.[0] ?? 1);
  for (const el of parts.untilLanding) {
    run(el, [
      { opacity: 1, offset: 0 },
      { opacity: 1, offset: landing },
      { opacity: 0, offset: landing },
      { opacity: 0, offset: 1 },
    ]);
  }
}
