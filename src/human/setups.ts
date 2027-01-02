// 駒組みの知識。戦法と囲いを別々に持つ。どれも先手から見た形で書く。
//
// 囲いは枝分かれの図になっていて、1つ組み上がると、その先の形へ発展する（片美濃→美濃→高美濃→銀冠）。
// 順番は、守るべき前後関係だけを決める。戦法や囲いはいくつかの流れ（始、飛、玉、攻…）に分かれ、流れの中は前から順に進む。
// どの流れを先に進めるかは、指す人の性格で変わる（plans.ts の Person）。
//
// 流れの書き方:  「名前>条件 手 手 手 / 別の順番」
//   K4h       玉を4八へ（K玉 R飛 B角 G金 S銀 N桂 L香 P歩。マスは筋の数字と段の a〜i）
//   6i5h      初めから6九にいる駒を5八へ。同じ駒が2枚とも行けるときに使う（途中の駒なら G5h6g のように書く）
//   手>条件   条件がそろうまで、その流れを止めて待つ
//   手@条件   条件がそろっているときだけ指す。そろわなければ飛ばす
//   手!条件   条件がそろったら、順番を待たずに急いで指す
// 条件（, で並べると、全部そろったとき）:
//   居 振     相手が居飛車・振り飛車だと分かった      p8e  相手の歩が8五にいる
//   r5        相手の飛車が5筋にいる                    xB   角を交換した
//   飛        自分の飛車が目当ての筋へ動いた           玉   自分の玉が囲いへ動き始めた
//   K2h       自分の玉が2八へ着いたことがある
//   -条件     その条件を満たさない

/** 居飛車か振り飛車か */
export type Style = "居" | "振";

export interface Castle {
  name: string;
  /** 自分の飛車と、相手の飛車。null はどちらでも */
  style: Style;
  against: Style | null;
  /** この囲いのどれかが組み上がってから作る。空なら最初に作る形 */
  after: string[];
  liked: number;
  level: number;
  when?: string;
  steps: string;
}

/** よく指される度合い liked は1が普通。知るのに要る棋力 level は、0が誰でも、1が最上位だけ */
const castle = (style: Style, against: Style | null, name: string, after: string, steps: string, liked = 1, level = 0.3, when?: string): Castle => ({
  style, against, name, after: after ? after.split(" ") : [], liked, level, when, steps,
});

export const CASTLES: readonly Castle[] = [
  // ---- 振り飛車 ----
  // 片美濃 → 美濃 → 高美濃 → 銀冠 → 銀冠穴熊。同じ片美濃でも、玉から動く人と銀から上がる人がいる
  castle("振", null, "片美濃囲い", "", "K4h>飛 K3h K2h S3h / K4h>飛 S3h K3i K2h / S3h>飛 K4h K3i K2h", 4, 0),
  castle("振", null, "美濃囲い", "片美濃囲い", "6i5h P1f", 6, 0),
  castle("振", null, "高美濃囲い", "美濃囲い", "P4f G4g P3f", 3, 0.1),
  castle("振", null, "ダイヤモンド美濃", "美濃囲い", "P4f S5f S4g P3f", 0.8, 0.5, "S5g"),
  castle("振", null, "銀冠", "高美濃囲い", "P2f S2g 4i3h", 3, 0.3),
  castle("振", null, "銀冠穴熊", "銀冠", "L1h K1i", 0.5, 0.7),
  castle("振", "振", "右矢倉", "片美濃囲い", "P3f S3g 4i3h P4f 6i5h G4g", 1.5, 0.5),
  castle("振", null, "振り飛車穴熊", "", "K4h>飛 K3h K2h L1h K1i S2h 4i3i 6i5h G4h / K4h>飛 K3h K2h L1h K1i S2h 6i5h 4i3i G4h", 1, 0.1),
  castle("振", null, "木村美濃", "", "K4h>飛 K3h K2h S4h P4f S4g 4i3h P3f", 0.4, 0.4),
  castle("振", "振", "金無双", "", "K4h>飛 K3h S2h 6i5h 4i4h / K4h>飛 K3h 6i5h S2h 4i4h", 2, 0.2),

  // ---- 居飛車で、相手が振り飛車 ----
  // 舟囲いが出発点。ここで仕掛ける人も、固めていく人もいる
  castle("居", "振", "舟囲い", "", "K6i@S6h K6h@-S6h K7h 4i5h / K6i@S6h K6h@-S6h 4i5h K7h", 4, 0),
  castle("居", "振", "箱入り娘", "舟囲い", "6i6h", 0.5, 0.3),
  castle("居", "振", "二枚金の舟囲い（左の金無双）", "箱入り娘", "S8h@-S6h", 0.5, 0.4, "-B7g"),
  castle("居", "振", "elmo囲い", "舟囲い", "S6h 6i7i", 1, 0.4),
  castle("居", "振", "左美濃", "舟囲い", "B7g K8h S7h", 1.4, 0.2, "-S6h"),
  castle("居", "振", "左銀冠", "左美濃", "P6f G5h6g P8f S8g 6i7h", 2, 0.3),
  castle("居", "振", "左銀冠穴熊", "左銀冠", "L9h K9i", 0.4, 0.7),
  castle("居", "振", "天守閣美濃", "舟囲い", "P8f K8g S7h", 0.5, 0.4, "-S6h,-p8e"),
  castle("居", "振", "四枚美濃", "天守閣美濃", "P6f G5h6g S5g S6h S7g", 1, 0.6),
  castle("居", "振", "居飛車穴熊", "舟囲い", "B7g K8h L9h K9i S8h 6i7i", 2.2, 0.15, "-S6h"),
  castle("居", "振", "居飛車穴熊（金寄せ）", "居飛車穴熊", "G5h6h / P6f G5h6g", 3, 0.2),
  castle("居", "振", "松尾流穴熊", "居飛車穴熊（金寄せ）", "G7i7h S6h S7i", 0.8, 0.6, "S5g"),
  // 金を7八へ上がった後に飛車を振られたら、玉の行き先がふさがっているので、金の隣に収める
  // 中住まいに組んだ後で飛車を振られても、玉は戻さない
  castle("居", "振", "中住まい（対振り）", "", "4i3h S4h", 8, 0, "G7h,K5h"),
  castle("居", "振", "カニ囲い（対振り）", "", "K6i 4i5h S6h / 4i5h K6i S6h", 8, 0, "G7h"),

  // ---- 居飛車どうし ----
  // カニ囲いが出発点。銀の行き先で、矢倉と雁木に分かれる
  castle("居", "居", "カニ囲い", "", "6i7h>居 K6i 4i5h / 6i7h>居 4i5h K6i", 4, 0),
  castle("居", "居", "金矢倉", "カニ囲い", "P6f G5h6g B7i P3f B6h K7i K8h", 4, 0.05, "S7g"),
  castle("居", "居", "銀矢倉", "カニ囲い", "P6f S5g S6g B7i B6h K7i K8h", 0.4, 0.5, "S7g"),
  castle("居", "居", "総矢倉", "金矢倉", "S5g", 1, 0.3),
  castle("居", "居", "矢倉穴熊", "金矢倉", "L9h K9i S8h", 0.5, 0.5),
  castle("居", "居", "雁木囲い", "カニ囲い", "P5f S5g", 1, 0.2, "S6g,-S4g"),
  castle("居", "居", "ツノ銀雁木", "カニ囲い", "P4f S4g", 1.4, 0.2, "S6g,-S5g"),
  castle("居", "居", "右玉", "ツノ銀雁木", "P3f N3g R2i K4h", 0.3, 0.6),
  castle("居", "居", "兜矢倉", "", "K6h>S7g 4i5h K7i / 4i5h>S7g K6h K7i", 4, 0.1),
  castle("居", "居", "兜矢倉（入城）", "兜矢倉", "K8h>S5f", 1, 0.3),
  castle("居", "居", "中住まい", "", "K5h>G7h 4i3h S4h / K5h>G7h S4h 4i3h", 3, 0.2),
  castle("居", "居", "中原囲い", "", "K6i>G7h 4i5i S4h", 0.6, 0.5),
  castle("居", "居", "左美濃（居飛車どうし）", "", "S7h>居 K6h K7i 4i5h", 1, 0.5),
  castle("居", "居", "舟囲い（居飛車どうし）", "", "K6h K7h 6i5h", 1, 0),
];

export interface Strategy {
  name: string;
  style: Style;
  against: Style;
  /** 組んでよい囲い。発展の途中の形も書く。* はその先を全部 */
  castles: string[];
  liked: number;
  level: number;
  when?: string;
  /** 飛車を振る先 */
  rook?: string;
  lanes: string[];
}

interface More {
  liked?: number;
  level?: number;
  when?: string;
}

const all: Strategy[] = [];
const furi = (against: Style, name: string, rook: string, castles: string, lanes: string[], { liked = 1, level = 0, when }: More = {}) =>
  all.push({ name, style: "振", against, rook, castles: castles.split(" "), lanes, liked, level, when });
const ibi = (against: Style, name: string, castles: string, lanes: string[], { liked = 1, level = 0, when }: More = {}) =>
  all.push({ name, style: "居", against, castles: castles.split(" "), lanes, liked, level, when });

// ==== 振り飛車で、相手が居飛車 ====
const MINO = "片美濃囲い 美濃囲い 高美濃囲い 銀冠 銀冠穴熊 ダイヤモンド美濃 振り飛車穴熊 木村美濃";
furi("居", "四間飛車", "R6h", MINO, ["始 P7f P6f", "飛>P6f R6h", "左>P6f S7h B7g!p8e S6g P5f"], { liked: 4 });
furi("居", "三間飛車", "R7h", MINO, ["始 P7f P6f", "飛>P6f R7h", "左>飛 S6h B7g!p8e S6g P5f"], { liked: 1.6 });
furi("居", "三間飛車（5七銀型）", "R7h", MINO, ["始 P7f P6f", "飛>P6f R7h", "左>飛 S6h B7g!p8e P5f S5g"], { liked: 0.8, level: 0.2 });
furi("居", "石田流", "R7h", MINO, ["始 P7f P6f P7e@-p8e", "飛>P6f R7h", "左>飛 R7f@P7e P9f B9g@-B7g N7g@B9g", "左>飛 S6h B7g!p8e"], { liked: 0.8, level: 0.2 });
furi("居", "早石田", "R7h", MINO, ["始 P7f P7e", "飛>P7e R7h", "左>K3h P6f R7f P9f B9g N7g", "左>R7f S6h"], { liked: 1.2, level: 0.15 });
furi("居", "中飛車（5筋位取り）", "R5h", MINO, ["始 P5f P7f / P7f P5f", "飛>P5f R5h", "攻>飛 P5e", "左>飛 S6h B7g!p8e S5g S5f@P5e 6i7h"], { liked: 2.4 });
furi("居", "ツノ銀中飛車", "R5h", "木村美濃", ["始 P7f P6f P5f", "飛>P5f,P6f R5h", "左>飛 S6h B7g!p8e S6g 6i7h"], { liked: 0.4, level: 0.5 });
furi("居", "向かい飛車", "R8h", MINO, ["始 P7f P6f B7g", "飛>B7g R8h", "左>飛 S7h S6g", "攻>K2h P8f"], { liked: 1.2, level: 0.2, when: "p8e" });
furi("居", "角交換四間飛車", "R6h", MINO, ["始 P7f", "飛>P7f R6h", "左 S8h@xB S7g@xB P8f@xB"], { liked: 0.8, level: 0.4, when: "-P6f" });

// ==== 相振り飛車 ====
// 飛車を7筋・6筋へ振ったら、角は8八のまま使う。8筋を受ける必要がないので7七へは上がらない
const AIBURI = "片美濃囲い 美濃囲い 高美濃囲い 銀冠 右矢倉 振り飛車穴熊 金無双";
furi("振", "相振り三間飛車", "R7h", AIBURI, ["始 P7f P6f / P7f P7e", "飛 R7h>P7f", "攻>飛 P7e R7f", "左>飛 P6f S6h S6g"], { liked: 2 });
furi("振", "相振り四間飛車", "R6h", AIBURI, ["始 P7f P6f", "飛>P6f R6h", "攻>飛,S6g P6e", "左>P6f S7h S6g"]);
furi("振", "相振り向かい飛車", "R8h", AIBURI, ["始 P7f P6f B7g", "飛>B7g R8h", "攻>飛 P8f P8e", "左>飛 S6h S6g"], { liked: 1.8, level: 0.1 });
furi("振", "相振り中飛車", "R5h", "片美濃囲い 美濃囲い 高美濃囲い 振り飛車穴熊", ["始 P5f P7f / P7f P5f", "飛>P5f R5h", "攻>飛 P5e", "左>飛 S6h S5g S5f@P5e"]);

// ==== 居飛車で、相手が振り飛車 ====
const RIGHT = "始 P7f P2f S4h / P2f P7f S4h";
const QUICK = "舟囲い 箱入り娘 elmo囲い カニ囲い（対振り） 中住まい（対振り）";
ibi("振", "斜め棒銀", QUICK, [RIGHT, "攻>玉 P5f P3f S3g S4f P3e", "伸>S4h P2e", "守>K7h,G5h S6h@-G6h", "端>玉 P9f"], { liked: 1.4, level: 0.2 });
ibi("振", "対振り棒銀", QUICK, [RIGHT, "攻>玉 P2e P3f S3g S2f P3e", "伸>玉 P5f", "守>K7h,G5h S6h@-G6h", "端>玉 P9f"], { liked: 1.4 });
ibi("振", "4五歩早仕掛け", QUICK, [RIGHT, "攻>玉 P5f P3f P4f N3g P4e", "伸>玉 P2e", "守>K7h,G5h S6h@-G6h", "端>玉 P9f"], { liked: 0.8, level: 0.3 });
ibi("振", "5七銀左急戦", "舟囲い 箱入り娘", [RIGHT, "攻>K7h,G5h P5f S6h S5g P3f", "伸>玉 P2e", "端>玉 P9f"], { liked: 0.6, level: 0.3, when: "-G7h" });
ibi("振", "対振り持久戦", "舟囲い* カニ囲い（対振り） 中住まい（対振り）", [RIGHT, "攻>玉 P5f S5g", "伸>玉 P2e", "端>玉 P9f@p9d"], { liked: 3, level: 0.1 });
ibi("振", "超速▲3七銀", "舟囲い カニ囲い（対振り） 中住まい（対振り）", [RIGHT, "攻 P2e P3f S3g S4f", "端>玉 P9f"], { liked: 3, level: 0.4, when: "r5,-p4d" });
ibi("振", "右四間飛車", "舟囲い 左美濃 左銀冠 カニ囲い（対振り） 中住まい（対振り）", ["始 P7f P4f S4h S4g", "飛>S4g R4h", "攻>S4g,玉 S5f P3f N3g", "攻>S5f,R4h,K7h P4e", "端>玉 P9f"], { liked: 0.6, level: 0.15 });
ibi("振", "玉頭位取り", "舟囲い", [RIGHT, "攻>K7h P5f S6h P7e S7g S7f"], { liked: 0.2, level: 0.6, when: "-G7h" });

// ==== 居飛車どうし ====
// 相手が飛車をどうするか分からないうちは、どちらにもなる形で待つ
ibi("居", "居飛車（様子見）", "カニ囲い", ["始 P7f P2f / P2f P7f", "攻 S4h P5f P3f", "伸 P2e", "守 6i7h!p8e,-B7g"], { liked: 1.5 });
ibi("居", "矢倉", "カニ囲い 金矢倉 銀矢倉 総矢倉 矢倉穴熊", ["始 P7f S6h S7g!p3d / P7f P6f S6h S7g", "攻>S7g P2f S4h", "守>S7g P5f", "伸>P3f,K6i S3g P2e"], { liked: 2.4, level: 0.05, when: "-P2e" });
ibi("居", "矢倉棒銀", "カニ囲い 金矢倉 矢倉穴熊", ["始 P7f S6h S7g!p3d / P7f P6f S6h S7g", "攻>S7g P2f P2e S3h S2g S2f P1f"], { liked: 0.8, level: 0.15 });
ibi("居", "左美濃急戦", "左美濃（居飛車どうし）", ["始 P7f P2f S4h", "攻>S4h P4f S4g P3f N3g", "伸>S4g P2e"], { liked: 0.6, level: 0.5, when: "-xB,-P2e" });
const KAKUGAWARI = ["始 P7f P2f / P2f P7f", "守 B7g!p8e S8h@B7g S7g@xB 6i7h!居,p3d 6i7h>居", "伸>G7h P2e"];
const KAWARI = "兜矢倉 兜矢倉（入城）";
const OPEN = "p8d,-p4d,-P6f";
ibi("居", "角換わり腰掛け銀", KAWARI, [...KAKUGAWARI, "攻>S7g S3h P4f S4g P3f N3g S5f", "端 P9f P1f>S4g"], { liked: 1.8, level: 0.3, when: OPEN });
ibi("居", "角換わり棒銀", KAWARI, [...KAKUGAWARI, "攻>S7g P2e S3h S2g S2f P1f"], { liked: 1.4, level: 0.1, when: OPEN });
ibi("居", "角換わり早繰り銀", KAWARI, [...KAKUGAWARI, "攻>S7g S3h P3f S3g S4f P2e"], { liked: 0.9, level: 0.3, when: OPEN });
const AIGAKARI = ["始 P2f P2e", "守 6i7h!p8e", "攻>P2e,G7h P2d@-b3c", "角>R2d P7f"];
ibi("居", "相掛かり", "中住まい 中原囲い", [...AIGAKARI, "攻>R2d S3h P9f P3f N3g"], { liked: 1.4, level: 0.2, when: "-P7f,-p4d" });
ibi("居", "相掛かり棒銀", "カニ囲い", [...AIGAKARI, "攻>R2d S3h S2g S2f P1f"], { liked: 1, level: 0.1, when: "-P7f,-p4d" });
ibi("居", "横歩取り", "中住まい 中原囲い", ["始 P7f P2f P2e / P2f P7f P2e", "守 6i7h!p8e 6i7h>居", "攻>P2e,G7h P2d@-b3c", "左>R2d S6h", "攻>R2f P3f N3g", "端 P9f>K5h P1f"], { liked: 1.2, level: 0.3, when: "-B7g,-p4d,-P6f" });
ibi("居", "原始棒銀", "カニ囲い", ["始 P2f P2e P7f / P7f P2f P2e", "守 B7g!p8e 6i7h>居 S8h", "攻>P2e S3h S2g S2f P1f"], { liked: 1.2 });
const GANGI = ["始 P7f P6f S6h S6g", "守>S6g 6i7h!p8e B7g@p8e"];
ibi("居", "雁木", "カニ囲い 雁木囲い ツノ銀雁木 右玉", [...GANGI, "攻>S6g S4h P2f", "攻>S4g,K6i P3f N3g"], { liked: 2, level: 0.2, when: "-P2e" });
ibi("居", "右四間飛車（居飛車どうし）", "舟囲い（居飛車どうし）", ["始 P7f P4f S4h S4g", "飛>S4g R4h", "攻>S4g S5f P3f N3g", "守>K7h B7g!p8e S6h", "攻>S5f,R4h,K7h P4e"], { liked: 0.8, level: 0.15 });
ibi("居", "袖飛車", "カニ囲い", ["始 P7f P2f / P2f P7f", "守 B7g!p8e 6i7h>居", "攻 P3f S4h R3h P3e"], { liked: 0.2, level: 0.4 });
ibi("居", "嬉野流", "カニ囲い", ["始 S6h B7i P2f", "守 6i7h!p8e", "攻>B7i S4h P5f P3f S5g P2e"], { liked: 0.15, level: 0.6 });

export const STRATEGIES: readonly Strategy[] = all;

/** 駒組みが済んで、ほかに予定の手がないときに指す、形を整える手 */
export const SPARE: Record<Style, string> = {
  居: "P5f P3f P1f P9f P4f P6f N3g P2e",
  振: "P1f P9f P4f P3f P5f P6f P2f N7g",
};

/** 定跡の手順。両者の手を平手の初手から書く。手順違いで同じ局面になっても使える。uses はその定跡を使う戦法。 */
export const LINES: { name: string; uses: string; moves: string }[] = [
  { name: "横歩取り", uses: "横歩取り", moves: "7g7f 3c3d 2g2f 8c8d 2f2e 8d8e 6i7h 4a3b 2e2d 2c2d 2h2d 8e8f 8g8f 8b8f 2d3d 2b3c 3d3f 3a2b P*8g 8f8d 3f2f" },
  { name: "相掛かり", uses: "相掛かり 相掛かり棒銀", moves: "2g2f 8c8d 2f2e 8d8e 6i7h 4a3b 2e2d 2c2d 2h2d P*2c 2d2h 8e8f 8g8f 8b8f P*8g 8f8b" },
  { name: "角換わり", uses: "角換わり腰掛け銀 角換わり棒銀 角換わり早繰り銀", moves: "7g7f 8c8d 2g2f 8d8e 8h7g 3c3d 7i8h 4a3b 6i7h 2b7g+ 8h7g 3a4b 3i3h 4b3c" },
  { name: "一手損角換わり", uses: "角換わり腰掛け銀 角換わり棒銀 角換わり早繰り銀", moves: "7g7f 3c3d 2g2f 4a3b 2f2e 2b8h+ 7i8h 3a2b" },
];
