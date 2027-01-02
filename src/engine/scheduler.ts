import type { SearchResult, SearchSnapshot, UsiClient } from "./usi";

export interface Job {
  /** 同じ仕事かどうかの判定に使う。局面と目的が同じなら同じキーにする。 */
  key: string;
  position: string;
  sideSign: 1 | -1;
  multipv: number;
  go: string;
  clearHash?: boolean;
  onStart?: () => void;
  onUpdate?: (snapshot: SearchSnapshot) => void;
  /** @param aborted 途中で打ち切られたとき true */
  onDone: (result: SearchResult, aborted: boolean) => void;
}

/** 1回の探索では済まない仕事。エンジンを何度か使い、終わるまで占有する。 */
export interface Task {
  key: string;
  run: (client: UsiClient, isAborted: () => boolean) => Promise<void>;
}

/**
 * エンジン1つに仕事を割り当てるスケジューラ。
 *
 * 「いま最優先でやるべき仕事」を返す関数を毎回呼び直すだけで、キューは持たない。
 * 状態が変わったら poke() を呼ぶと、実行中の仕事が最優先でなくなっていれば打ち切って乗り換える。
 */
export class Scheduler {
  private running: { key: string; aborted: boolean } | null = null;
  private wake: (() => void) | null = null;
  private closed = false;

  constructor(
    private client: UsiClient,
    private nextJob: () => Job | Task | null,
    private onError: (error: unknown) => void,
  ) {
    void this.loop();
  }

  poke(): void {
    if (this.wake) {
      this.wake();
    } else if (this.running && !this.running.aborted && this.nextJob()?.key !== this.running.key) {
      this.running.aborted = true;
      this.client.stop();
    }
  }

  close(): void {
    this.closed = true;
    this.client.stop();
    this.wake?.();
  }

  private async loop(): Promise<void> {
    try {
      while (!this.closed) {
        const job = this.nextJob();
        if (!job) {
          await new Promise<void>((resolve) => (this.wake = resolve));
          this.wake = null;
          continue;
        }
        const running = { key: job.key, aborted: false };
        this.running = running;
        if ("run" in job) {
          await job.run(this.client, () => running.aborted || this.closed);
          this.running = null;
          continue;
        }
        job.onStart?.();
        const result = await this.client.search(job);
        this.running = null;
        if (!this.closed) job.onDone(result, running.aborted);
      }
    } catch (e) {
      this.running = null;
      this.onError(e);
    }
  }
}
