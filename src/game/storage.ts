import type { EvalUnit } from "./evaluation";
import type { SavedTree } from "./tree";

export interface SavedGame {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** 一覧表示用 */
  moves: number;
  /** level は、前の版で保存した対局にだけある（Lv1〜10）。今は persona に相手の段階を入れる */
  config: { human: "black" | "white"; level?: number; persona?: { id: string; taste: number } } | null;
  /** 対局の途中か（開き直したときに続きから指せるようにする） */
  playing: boolean;
  tree: SavedTree;
}

const STORE = "games";
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("shogiboard", 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

let askedToKeep = false;

/**
 * 保存した棋譜を、ブラウザが自分の判断で消さないように頼む。頼まないと、端末の容量が足りなくなったときなどに、消されることがある。
 * 聞き入れるかはブラウザが決める（Firefox は利用者に尋ねる）ので、起動時ではなく、初めて棋譜を保存するときに頼む。
 * 断られても、これまでどおり保存はできる。
 */
function keepStored(): void {
  if (askedToKeep) return;
  askedToKeep = true;
  void globalThis.navigator?.storage?.persist?.().catch(() => {});
}

export const saveGame = (game: SavedGame) => {
  keepStored();
  return run("readwrite", (s) => s.put(game));
};
export const deleteGame = (id: string) => run("readwrite", (s) => s.delete(id));
export const loadGame = (id: string) =>
  run<SavedGame | undefined>("readonly", (s) => s.get(id) as IDBRequest<SavedGame | undefined>);

export async function listGames(): Promise<SavedGame[]> {
  const games = await run<SavedGame[]>("readonly", (s) => s.getAll() as IDBRequest<SavedGame[]>);
  return games.sort((a, b) => b.updatedAt - a.updatedAt);
}

// ---- 設定など（小さいので localStorage） ----

/**
 * localStorage は、同じ場所（https://<user>.github.io/）に置いたほかのサイトと共用になる。
 * 名前がぶつからないよう、キーの頭にアプリの名前を付ける。
 */
const PREFIX = "shogiboard:";

/**
 * 保存しておいた値。前の版は頭に何も付けずに保存していたので、なければそちらを読み、今の名前で保存し直す。
 * 前の版のキーは消さない（ほかのサイトのものかもしれない）。保存されていないか、読めなければ null
 */
export function readStored(key: string): string | null {
  try {
    const value = localStorage.getItem(PREFIX + key);
    if (value !== null) return value;
    const old = localStorage.getItem(key);
    if (old !== null) localStorage.setItem(PREFIX + key, old);
    return old;
  } catch {
    return null;
  }
}

/** プライベートブラウズなどで保存できなくても、動作には支障がないので、失敗は無視する */
export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {
    // 保存できなくても続行する
  }
}

export interface Settings {
  /** 1局面あたりの解析量（ノード数）。どの局面も必ずこの量だけ読む。 */
  analysisNodes: number;
  showEval: boolean;
  evalUnit: EvalUnit;
  /** スマホで、盤の下にグラフを出しておくか（広い画面では常に出す） */
  showGraph: boolean;
  aiResigns: boolean;
  /** この端末で、対局用のエンジンが1秒に読む量（ノード数）。測っていなければ null */
  speed: number | null;
}

export function loadSettings(defaults: Settings): Settings {
  try {
    return { ...defaults, ...JSON.parse(readStored("settings") ?? "{}") };
  } catch {
    return defaults;
  }
}

export function storeSettings(settings: Settings): void {
  writeStored("settings", JSON.stringify(settings));
}
