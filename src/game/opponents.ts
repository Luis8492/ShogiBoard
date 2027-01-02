import { OPENING, OPENING_PLIES, type Plan, searchPlan } from "../engine/plan";
import { PROFILES, type Profile, UPPER } from "../human/profile";

/** 段階で選ぶ相手。下から順に強い。AI 中までは自分で手を選び（profile）、その上はエンジンの最善手を指す（nodes） */
export interface Opponent {
  id: string;
  name: string;
  profile?: Profile;
  /** エンジンの最善手を指すときに、読む量 */
  nodes?: number;
}

export const OPPONENTS: Opponent[] = [
  ...[...PROFILES, ...UPPER].map((profile) => ({ id: profile.id, name: profile.name, profile })),
  { id: "ai3", name: "AI 上", nodes: 1_200_000 },
  { id: "ai4", name: "AI 全力", nodes: 2_500_000 },
];

export const getOpponent = (id: string | null | undefined): Opponent | undefined => OPPONENTS.find((o) => o.id === id);

/** 前の版の「Lv1〜10」を、近い段階に読み替える表。Lv1〜3 は、いちばん下の9級より弱かった。Lv9・10 は、エンジンの最善手を40万・250万ノードで指していた */
const FROM_LEVEL = ["kyu9", "kyu9", "kyu9", "kyu5", "kyu1", "dan3", "dan5", "dan7", "ai2", "ai4"];

/** 前の版で保存した対局と設定の Lv にあたる段階。Lv がなければ、いちばん下の段階 */
export const opponentForLevel = (level: number | null | undefined): string => FROM_LEVEL[(level ?? 1) - 1] ?? OPPONENTS[0].id;

/** エンジンの最善手を指す段階が、1手に使ってよい時間（秒） */
export const MAX_SECONDS = 5;
const STEP = 10_000;

/**
 * この端末で実際に読む量。速さ（1秒に読む量）を測ってあれば、MAX_SECONDS で読める量までに抑える。
 * 時間で打ち切らずに量で決めるのは、端末の熱やほかのアプリで、対局の途中に強さが変わらないようにするため。
 */
export const nodesFor = (nodes: number, speed: number | null): number =>
  speed ? Math.min(nodes, Math.max(STEP, Math.floor((speed * MAX_SECONDS) / STEP) * STEP)) : nodes;

/** その手番での手の選び方。自分で選ぶ（profile）か、エンジンに読ませて選ぶ（plan）か */
export function wayOf({ id, profile, nodes }: Opponent, ply: number, speed: number | null): { profile: Profile } | { plan: Plan } {
  if (nodes !== undefined) return { plan: searchPlan({ go: `nodes ${nodesFor(nodes, speed)}`, multipv: 1, temperature: 0 }, ply) };
  // AI 中は、いつもいちばん良い手を指すので、そのままでは毎回ほとんど同じ序盤になる。上の段階と同じく、最初の数手はくじで選ぶ
  if (id === "ai2" && ply < OPENING_PLIES) return { plan: OPENING };
  return { profile: profile! };
}
