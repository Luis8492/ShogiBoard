import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Plugin, defineConfig } from "vite";

const ENGINE = "node_modules/@mizarjp/yaneuraou.k-p";
const ENGINE_VERSION = JSON.parse(readFileSync(`${ENGINE}/package.json`, "utf8")).version;
const ENGINE_DIR = `engine/${ENGINE_VERSION}/`;
const ENGINE_FILES: Record<string, string> = {
  "yaneuraou.k-p.js": "text/javascript",
  "yaneuraou.k-p.worker.js": "text/javascript",
  "yaneuraou.k-p.wasm": "application/wasm",
};
const PUBLIC_FILES = ["manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];

/** エンジンはバンドルせず、npmパッケージのファイルをそのまま配信する */
function engine(): Plugin {
  return {
    name: "engine",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0] ?? "";
        const file = path.split(ENGINE_DIR)[1];
        if (!file || !(file in ENGINE_FILES)) return next();
        res.setHeader("Content-Type", ENGINE_FILES[file]);
        res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
        res.end(readFileSync(`${ENGINE}/lib/${file}`));
      });
    },
    generateBundle() {
      for (const file of Object.keys(ENGINE_FILES)) {
        this.emitFile({ type: "asset", fileName: ENGINE_DIR + file, source: readFileSync(`${ENGINE}/lib/${file}`) });
      }
      // GPL-3.0 の配布条件として、ライセンス文を同梱する
      this.emitFile({ type: "asset", fileName: `${ENGINE_DIR}LICENSE.md`, source: readFileSync(`${ENGINE}/LICENSE.md`) });
    },
  };
}

/** 事前キャッシュの一覧と、内容から決まるバージョンを埋め込んで sw.js を出力する */
function serviceWorker(): Plugin {
  return {
    name: "service-worker",
    enforce: "post",
    generateBundle(_, bundle) {
      const hash = createHash("sha256");
      const source = readFileSync("src/sw.js", "utf8");
      hash.update(source);
      const assets = ["./"];
      for (const [name, item] of Object.entries(bundle).sort(([a], [b]) => (a < b ? -1 : 1))) {
        hash.update(name).update(item.type === "chunk" ? item.code : item.source);
        // 後から読むもの（人間風の相手の序盤のモデル）も、オフラインで指せるように入れる
        if (name !== "index.html" && !name.endsWith("LICENSE.md")) assets.push(name);
      }
      for (const name of PUBLIC_FILES) {
        hash.update(readFileSync(`public/${name}`));
        assets.push(name);
      }
      const version = hash.digest("hex").slice(0, 12);
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: source
          .replaceAll("__VERSION__", () => version)
          .replaceAll("__ASSETS__", () => JSON.stringify(assets)),
      });
    },
  };
}

export default defineConfig({
  // https://<user>.github.io/<repo>/ のどこに置いても動くよう、相対パスにする
  base: "./",
  plugins: [engine(), serviceWorker()],
  define: { __ENGINE_DIR__: JSON.stringify(ENGINE_DIR) },
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
});
