// USIプロトコルの解釈。DOMにもWASMにも依存しない純粋な部分。

/** 読み筋1本。評価値は常に「先手から見た値」で持つ。 */
export interface PvLine {
  /** 先手から見た評価値。詰みは ±(MATE_CP - 手数) に畳み込んである。 */
  cp: number;
  /** 詰みのときだけ入る、詰みまでの手数。どちらの勝ちかは cp の符号で分かる。 */
  mate?: number;
  /** USI形式の指し手 */
  pv: string[];
}

export interface SearchSnapshot {
  depth: number;
  nodes: number;
  lines: PvLine[];
}

export interface SearchResult extends SearchSnapshot {
  bestmove: string;
}

export const MATE_CP = 30000;
/**
 * 詰み以外の評価値の上限。これを超える値は詰みとして扱う。
 * やねうら王は千日手がらみの局面に cp 31111 のような特別な値を返すので、詰みより上に来ないよう、ここで抑える。
 */
export const MAX_CP = MATE_CP - 1000;

export interface ParsedInfo {
  depth: number;
  nodes: number;
  multipv: number;
  line: PvLine;
}

/**
 * info 行を解釈する。読み筋として使えない行（string、fail high/low の途中経過など）は null。
 * @param sideSign 手番側が先手なら 1、後手なら -1
 */
export function parseInfo(text: string, sideSign: 1 | -1): ParsedInfo | null {
  const t = text.split(" ");
  if (t[0] !== "info" || t[1] === "string") return null;
  let depth = 0;
  let nodes = 0;
  let multipv = 1;
  let cp: number | undefined;
  let mate: number | undefined;
  let pv: string[] = [];
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case "depth":
        depth = Number(t[++i]);
        break;
      case "nodes":
        nodes = Number(t[++i]);
        break;
      case "multipv":
        multipv = Number(t[++i]);
        break;
      case "lowerbound":
      case "upperbound":
        return null;
      case "score": {
        const kind = t[++i];
        const raw = t[++i];
        if (kind === "cp") {
          cp = Math.max(-MAX_CP, Math.min(MAX_CP, Number(raw)));
        } else if (kind === "mate") {
          // 手番側が既に詰んでいる局面では "mate -0" が返るので、符号は文字列で見る
          const losing = raw.startsWith("-");
          mate = Math.abs(Number(raw)) || 0;
          cp = (losing ? -1 : 1) * (MATE_CP - mate);
        }
        break;
      }
      case "pv":
        pv = t.slice(i + 1).filter((m) => /^([1-9][a-i]|[PLNSGBR]\*)[1-9][a-i]\+?$/.test(m));
        i = t.length;
        break;
    }
  }
  if (cp === undefined || Number.isNaN(cp)) return null;
  const line: PvLine = { cp: cp * sideSign, pv };
  if (mate !== undefined && !Number.isNaN(mate)) line.mate = mate;
  return { depth, nodes, multipv, line };
}

/** 送受信できるエンジンの最小インターフェース（ブラウザ版とテスト用のNode版で共通） */
export interface EnginePort {
  post(command: string): void;
  onLine(listener: (line: string) => void): void;
}

export interface SearchRequest {
  /** position コマンドの引数（"startpos moves ..." や "sfen ..."） */
  position: string;
  sideSign: 1 | -1;
  multipv: number;
  /** go コマンドの引数（"nodes 100000" など） */
  go: string;
  /** 直前までの探索の記憶（ハッシュ）を消してから始める */
  clearHash?: boolean;
  onUpdate?: (snapshot: SearchSnapshot) => void;
}

/** 1度に1つだけ探索を走らせるUSIクライアント */
export class UsiClient {
  private waiters: { prefix: string; resolve: (line: string) => void }[] = [];
  private onInfo: ((line: string) => void) | null = null;
  private searching = false;
  private stopRequested = false;

  private port: EnginePort;

  constructor(port: EnginePort) {
    this.port = port;
    port.onLine((line) => {
      if (line.startsWith("info")) {
        this.onInfo?.(line);
        return;
      }
      const i = this.waiters.findIndex((w) => line.startsWith(w.prefix));
      if (i >= 0) this.waiters.splice(i, 1)[0].resolve(line);
    });
  }

  private request(command: string, prefix: string): Promise<string> {
    return new Promise((resolve) => {
      this.waiters.push({ prefix, resolve });
      this.port.post(command);
    });
  }

  async init(options: Record<string, string | number>): Promise<void> {
    await this.request("usi", "usiok");
    for (const [name, value] of Object.entries(options)) {
      this.port.post(`setoption name ${name} value ${value}`);
    }
    await this.request("isready", "readyok");
  }

  async search(req: SearchRequest): Promise<SearchResult> {
    if (this.searching) throw new Error("search is already running");
    this.searching = true;
    this.stopRequested = false;
    try {
      this.port.post(`setoption name MultiPV value ${req.multipv}`);
      if (req.clearHash) await this.request("isready", "readyok");
      const lines: PvLine[] = [];
      let depth = 0;
      let nodes = 0;
      const snapshot = (): SearchSnapshot => ({ depth, nodes, lines: dedupe(lines) });
      this.onInfo = (text) => {
        const info = parseInfo(text, req.sideSign);
        if (!info) return;
        lines[info.multipv - 1] = info.line;
        depth = info.depth;
        nodes = info.nodes;
        req.onUpdate?.(snapshot());
      };
      this.port.post(`position ${req.position}`);
      const done = this.request(`go ${req.go}`, "bestmove");
      // isready を待っている間に stop() が呼ばれていた場合
      if (this.stopRequested) this.port.post("stop");
      const best = await done;
      return { ...snapshot(), bestmove: best.split(" ")[1] ?? "resign" };
    } finally {
      this.onInfo = null;
      this.searching = false;
    }
  }

  /** 局面を読んで、良い順に手と評価値（手番側から見た値）を返す。 */
  async rank(position: string, multipv: number, go: string): Promise<[usi: string, cp: number][]> {
    const { lines } = await this.search({ position, sideSign: 1, multipv, go });
    return lines.filter((l) => l.pv.length).map((l) => [l.pv[0], l.cp]);
  }

  stop(): void {
    if (!this.searching) return;
    this.stopRequested = true;
    this.port.post("stop");
  }
}

/** 反復の途中では順位の入れ替わりで同じ初手が2行に出ることがあるので、上位だけ残す */
function dedupe(lines: PvLine[]): PvLine[] {
  const seen = new Set<string>();
  const out: PvLine[] = [];
  for (const line of lines) {
    if (!line) continue;
    const key = line.pv[0] ?? "";
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}
