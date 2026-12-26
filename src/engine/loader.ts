import type { YaneuraOuModule } from "@mizarjp/yaneuraou.k-p/lib/yaneuraou.module";
import { UsiClient } from "./usi";

declare const __ENGINE_DIR__: string;

type Factory = (opts: {
  locateFile: (file: string) => string;
  wasmMemory: WebAssembly.Memory;
  mainScriptUrlOrBlob: string;
}) => Promise<YaneuraOuModule>;

const INITIAL_PAGES = 1408; // エンジンのビルド時設定（88MiB）と一致させる必要がある

/**
 * iOS Safari は共有メモリの上限を大きく取ると確保に失敗するため、通るまで上限を下げる。
 * エンジンの既定値（4GiB）のままだとiPhoneで起動できない。
 */
function allocateMemory(): WebAssembly.Memory {
  let maximum = 8192; // 512MiB。実際に使うのは1つあたり150MiB前後
  for (;;) {
    try {
      return new WebAssembly.Memory({ initial: INITIAL_PAGES, maximum, shared: true });
    } catch (e) {
      if (maximum <= INITIAL_PAGES) throw e;
      maximum = Math.max(INITIAL_PAGES, Math.ceil(maximum * 0.75));
    }
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`読み込みに失敗しました: ${src}`));
    document.head.append(el);
  });
}

export interface LoadedEngine {
  client: UsiClient;
  terminate: () => void;
}

/** @param hashMb ハッシュの大きさ（MiB） */
export async function loadEngine(hashMb: number): Promise<LoadedEngine> {
  const dir = new URL(__ENGINE_DIR__, document.baseURI).href;
  const script = `${dir}yaneuraou.k-p.js`;
  const globals = globalThis as unknown as { YaneuraOu_K_P?: Factory };
  if (!globals.YaneuraOu_K_P) await loadScript(script);
  const module = await globals.YaneuraOu_K_P!({
    locateFile: (file) => dir + file,
    wasmMemory: allocateMemory(),
    mainScriptUrlOrBlob: script,
  });
  const client = new UsiClient({
    post: (command) => module.postMessage(command),
    onLine: (listener) => module.addMessageListener(listener),
  });
  await client.init({
    USI_Hash: hashMb,
    // 対局用と解析用を同時に動かすので、1つにつき1スレッドにとどめる
    Threads: 1,
    PvInterval: 0,
    USI_OwnBook: "false",
    ConsiderationMode: "true",
  });
  return { client, terminate: () => module.terminate() };
}
