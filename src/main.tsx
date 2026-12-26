import { render } from "preact";
import { flushSave, restoreLast, startEngine } from "./game/store";
import { ensureIsolation } from "./isolation";
import { App } from "./ui/App";
import "./style.css";

async function main() {
  // 再読み込みが必要な場合はここで止まり、制御下に入った次の読み込みで続きを行う
  if (await ensureIsolation()) return;
  const restored = await restoreLast();
  render(<App restored={restored} />, document.getElementById("app")!);
  void startEngine();
}

// スマホではタブが予告なく破棄されるので、隠れた時点で保存しておく
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushSave();
});

void main();
