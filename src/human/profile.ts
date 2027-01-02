import type { Reading, Sight } from "./sight.ts";

/** 手数で直線に動かす値。[20.5手目での値, 40手目までに増える分]。負になるところは 0 とみなす */
type Line = [middle: number, slope: number];

/**
 * 学んだ序盤（think.ts の opening: "learned"）で、40手目までの手を選ぶときの値。
 * 指したさ = eye 倍した目の行きやすさ − care 倍した損を避ける強さ + habit × log(人がその手を指す割合) + plan × 決めた飛車の筋らしさの増え方
 * 悪手（BLUNDER 以上の損）になる手は、損が BLUNDER を超えた分だけ、出だしでも中盤と同じ強さで避ける。
 */
export interface OpeningMix {
  /** 人がその手を指す割合（対数）を、どれだけ重く見るか */
  habit: Line;
  /** 損を避ける強さ（sight の care、crowd、plain、flat）を、中盤の何倍にするか */
  care: Line;
  /** 目の行きやすさの重み（sight の eye）を、中盤の何倍にするか */
  eye: Line;
  /** 指した後の盤が、決めた飛車の筋の人の盤にどれだけ近づくか（その筋の人の割合の、対数の増え方）を、どれだけ重く見るか。筋を決めていなければ、使わない */
  plan: number;
  /** 人が指す割合がこれより低い手は、くじに入れない（0 なら、どの手も入れる）。残る手のどれよりも BLUNDER 以上良い手は、低くても入れる */
  floor: number;
}

/** ply 手目（1〜40）での、学んだ序盤の値 */
export function mixAt({ habit, care, eye }: Pick<OpeningMix, "habit" | "care" | "eye">, ply: number): { habit: number; care: number; eye: number } {
  const at = ([middle, slope]: Line) => Math.max(0, middle + (slope * (ply - 20.5)) / 19.5);
  return { habit: at(habit), care: at(care), eye: at(eye) };
}

/**
 * 開発中のモデル（人間らしく間違える対局相手）。棋力の差は、検討する手を読みで足切りする度合い（sight.judge）と、指す手を決めるときに損を避ける強さ（sight.care）で付ける。
 * 値は、lishogi.org の対局で人が指した手に合わせて求めた（README の「開発中のモデル」）。
 */
export interface Profile {
  id: string;
  name: string;
  /** 対応する lishogi.org のレート */
  rating: number;
  /** どの手を検討し、その中からどう選ぶか */
  sight: Sight;
  /** 学んだ序盤での、手の選び方。いつもの駒組みでは使わない */
  opening: OpeningMix;
  /** 知っている囲い・戦法・定跡の範囲。0は誰でも知っているものだけ、1は全部 */
  knowledge: number;
  /** 序盤の駒組みや戦型で、どこまでの損を許すか（勝率）。0なら、エンジンの最善手しか許さない */
  allow: number;
  /** 戦型や囲いの先行きを確かめるとき、相手の厳しい手を何手先の読みまで見つけられるか */
  sees: number;
  /** 自分の詰みを、何手先まで読み切れるか */
  mate: Reading;
  /** 相手の詰みを、何手先まで読み切れるか */
  threat: Reading;
  /**
   * AI らしい悪手を外す閾値（blunder.ts の MACHINE_LIKE）を、測るときにだけ変える。Early は足切りの前、Late は読み直した後。
   * 1 にすると、その段階では外さない。どの段階にも入れていない（閾値は、段階によらない）
   */
  machineEarly?: number;
  machineLate?: number;
}

/** 検討する手の数。棋力によらない */
const BREADTH = 15;
/**
 * 検討する手を選ぶときに、読みを当てにする度合い（sight.judge）。レート900で4、300点ごとに3.2ずつ増え、2400で20になる。
 * 学習用の対局で、人が指した手にいちばん合う値を6つの帯ごとに求め（fit-gaze.py の「良い手を選ぶ度合い」。
 * 下から 3.6、6.3、13.2、13.0、20.0、20.8）、直線でならした。
 */
const judgeOf = (rating: number): number => 4 + (16 * (rating - 900)) / 1500;

/**
 * 検討している手から1手を選ぶときの値（sight.ts の desires）。人が指した手がいちばん当てはまる値を、
 * 目の重みや足切りを決めるのに使っていない対局の、中盤の7,229局面から求めた（scripts/fit-seen.py）。
 * 損を避ける強さだけを、レートに沿って変える。評価値で測った損（flat）、駒の損として見える損（plain）、
 * 相手の応手の後に駒を損している手（gives）は、棋力で変えても当てはまりが変わらないので、共通にしてある。
 * 飛車か角への当たりを放置する手（hang）は、当たりができた局面と相手の悪手の直後の局面を足した14,562局面で、上の値に足して求めた。
 * 相手の悪手の直後（slack）は、同じ求め方では 0.32 になるが、中盤の物差しで人と同じ手が減ったので、使っていない（0。docs/other-fields.md）。
 * 相手の損の見込み（press）は、同じ求め方では 0.14 になるが、中盤の物差しでは違いが出ず、読む量が2.3倍になるので、使っていない（0）。
 */
const CHOICE = { eye: 0.74, crowd: 1.64, flat: 0.46, plain: 0.45, gives: 0.32, hang: 0.68, slack: 0, press: 0 };
const careOf = (rating: number): number => 2.89 + (1.42 * (rating - 1650)) / 750;

/**
 * 学んだ序盤での、手の選び方。人が指した手がいちばん当てはまる値を、手の予想の学習に使っていない対局の、1〜40手目の6,000局面から求めた（scripts/opening-weigh.py）。
 * 出だしの人は、いつもの手を、損をほとんど気にせずに指す。手が進むほど、損の見方が中盤に近づく。
 * 棋力で変えても当てはまりが変わらないので、どの段階も同じにしてある。棋力の差は、手の予想に入れる帯と、上の値（care など）から出る。
 * floor だけは、当てはまりではなく、対局させて、玉のまわりの形の崩れ方が人に近い値を選んだ（docs/opening-likeness.md）。
 */
const OPENING: OpeningMix = { habit: [0.77, -0.29], care: [0.61, 0.55], eye: [0.22, 0.25], plan: 0.23, floor: 0.03 };

type Curve = [reach: number, spread: number];
const person = (id: string, name: string, rating: number, knowledge: number, allow: number, sees: number, mate: Curve, threat: Curve): Profile => ({
  id,
  name,
  rating,
  sight: { ...CHOICE, breadth: BREADTH, judge: judgeOf(rating), care: careOf(rating) },
  opening: OPENING,
  knowledge,
  allow,
  sees,
  mate: { reach: mate[0], spread: mate[1] },
  threat: { reach: threat[0], spread: threat[1] },
});

/**
 * 6段階は、lishogi.org のレート900、1200、1500、1800、2100、2400に対応する。
 * 名前は、そのレートに lishogi が付けている段級位（9級・5級・1級・三段・五段・七段）で、ほかの道場の段級位とは違う。
 * 自分の詰みの曲線は、そのレートの人が詰みを続けた割合に合わせた（scripts/fit-mate.ts）。
 * 知識の範囲、序盤に許す損、先行きを確かめる深さ、相手の詰みの曲線は、仮の値で、棋譜には合わせていない。
 * 最後の2つは、詰みを読み切れる手数の曲線（半分の確率で読み切る手数と、なだらかさ）。自分の詰み、相手の詰みの順。
 */
export const PROFILES: Profile[] = [
  person("kyu9", "人間風 9級", 900, 0.1, 0.2, 3, [-10, 13.8], [3.5, 1.2]),
  person("kyu5", "人間風 5級", 1200, 0.2, 0.17, 4, [-10, 18.3], [4.5, 1.2]),
  person("kyu1", "人間風 1級", 1500, 0.4, 0.13, 5, [2.8, 19.9], [6.5, 1.4]),
  person("dan3", "人間風 三段", 1800, 0.7, 0.09, 7, [9.8, 10.1], [9.5, 1.8]),
  person("dan5", "人間風 五段", 2100, 0.9, 0.06, 9, [11.9, 7.2], [12.5, 2.3]),
  person("dan7", "人間風 七段", 2400, 1, 0.045, 10, [13.4, 5.1], [15, 2.7]),
];

/** 上端の、手の選び方以外の値。どんな詰みも読み切り、損を許さない */
const TOP = { rating: 3000, knowledge: 1, allow: 0, sees: 14 };

/**
 * 七段から上端までを、t（0〜1）でつなぐ。k = 1 / (1 − t) として、損を避ける強さ、足切りで読みを当てにする度合い、詰みを読み切れる手数を k 倍し、
 * 序盤で人の指し方に引かれる度合いと、許す損を 1/k にする。強さは、t にほぼ比例して上がる（docs/beyond-dan7.md）。
 * 上端は、自分の読みでいちばん良い手だけを指す。検討する手の数と目の行きやすさは、上端では手を選ぶのに効かなくなるので、変えない。
 */
export function beyondTop(t: number, id = `top${t}`, name = `七段より上（${t}）`): Profile {
  const last = PROFILES[PROFILES.length - 1];
  const mix = (a: number, b: number) => a + (b - a) * t;
  // 上端でも計算できる大きさに留める。最善手と見分けのつく手は、これで選ばれなくなる
  const grow = 1 / Math.max(1e-9, 1 - t);
  const { judge, care, crowd, flat } = last.sight;
  const sight: Sight = { ...last.sight, judge: judge * grow, care: care * grow, crowd: crowd * grow, flat: flat * grow };
  const { habit, plan, floor } = last.opening;
  const opening: OpeningMix = { ...last.opening, habit: [mix(habit[0], 0), mix(habit[1], 0)], plan: mix(plan, 0), floor: mix(floor, 0) };
  const longer = ({ reach, spread }: Reading): Reading => ({ reach: reach / (1 - t), spread });
  return { id, name, rating: mix(last.rating, TOP.rating), knowledge: TOP.knowledge, allow: mix(last.allow, TOP.allow), sees: Math.round(mix(last.sees, TOP.sees)), mate: longer(last.mate), threat: longer(last.threat), sight, opening };
}

/** 七段より上の段階のうち、手の選び方で強くするもの（k = 1.5、2、3、上端）。人の対局には合わせていない。この上は、エンジンの最善手を指す（game/opponents.ts） */
export const UPPER: Profile[] = [
  beyondTop(1 / 3, "dan8", "人間風 八段"),
  beyondTop(1 / 2, "dan9", "人間風 九段"),
  beyondTop(2 / 3, "ai1", "AI 初"),
  beyondTop(1, "ai2", "AI 中"),
];

export const getProfile = (id: string): Profile | undefined => [...PROFILES, ...UPPER].find((p) => p.id === id);
