import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSettings, readStored, storeSettings, writeStored } from "../src/game/storage";

/** localStorage の代わり。中身を Map で持つ */
function fakeStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe("localStorage に保存する値", () => {
  let storage: ReturnType<typeof fakeStorage>;
  const use = (initial?: Record<string, string>) => {
    storage = fakeStorage(initial);
    vi.stubGlobal("localStorage", storage);
  };
  beforeEach(() => use());
  afterEach(() => vi.unstubAllGlobals());

  it("キーの頭にアプリの名前を付けて保存する", () => {
    writeStored("lastGame", "abc");
    expect([...storage.items]).toEqual([["shogiboard:lastGame", "abc"]]);
    expect(readStored("lastGame")).toBe("abc");
  });

  it("前の版が保存した値を引き継ぎ、前の版のキーは消さない", () => {
    use({ persona: "dan3" });
    expect(readStored("persona")).toBe("dan3");
    expect(storage.items.get("shogiboard:persona")).toBe("dan3");
    expect(storage.items.get("persona")).toBe("dan3");
  });

  it("今の名前で保存した値があれば、前の版のキーは見ない", () => {
    use({ persona: "dan3", "shogiboard:persona": "kyu5" });
    expect(readStored("persona")).toBe("kyu5");
  });

  it("保存していなければ null", () => {
    expect(readStored("persona")).toBeNull();
  });

  it("localStorage が使えなくても、落ちない", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });
    expect(readStored("persona")).toBeNull();
    expect(() => writeStored("persona", "dan3")).not.toThrow();
  });

  it("設定は、前の版の値を引き継いで読み、今の名前で保存する", () => {
    const defaults = { analysisNodes: 4_000_000, showEval: true, evalUnit: "rate" as const, showGraph: false, aiResigns: true, speed: null };
    use({ settings: JSON.stringify({ showEval: false }) });
    const loaded = loadSettings(defaults);
    expect(loaded).toEqual({ ...defaults, showEval: false });
    storeSettings({ ...loaded, showGraph: true });
    expect(JSON.parse(storage.items.get("shogiboard:settings")!)).toEqual({ ...defaults, showEval: false, showGraph: true });
    expect(JSON.parse(storage.items.get("settings")!)).toEqual({ showEval: false });
  });
});
