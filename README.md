# ShogiBoard

対局しながら解析でき、待ったも分岐として残る将棋Webアプリ。

- **対局中も解析する** — 相手の強さとは関係なく、指した局面を決まった深さまで読む。間に合わなかった分は対局後に続ける
- **待ったを分岐として残す** — 戻した手順は消えず、指し直した手と評価値を見比べられる
- **途中の局面からいつでも対局** — 検討で動かした局面から、そのままAIと指し直せる
- 棋譜は自動保存。分岐つきKIFで書き出し、KIF / KI2 / CSA / SFEN / USI を読み込める
- 一度開けばオフラインでも動く。ホーム画面に追加するとアプリとして使える

対局も解析も、ブラウザの中で動くやねうら王（WebAssembly版）が行う。サーバーは不要。

## 公開のしかた

`main` に push すると GitHub Actions がテストして GitHub Pages に公開する。
初回だけ、リポジトリの Settings → Pages → Source を「GitHub Actions」にしておく。

## 開発

```
npm install
npm run dev      # 開発サーバー
npm test         # 単体テスト
npm run build    # dist/ に出力
```

| 場所 | 内容 |
| --- | --- |
| `src/engine/` | USIの通信、エンジンに仕事を割り当てるスケジューラ、強さの段階 |
| `src/game/` | 棋譜ツリー、対局の進行、保存、棋譜の入出力 |
| `src/ui/` | 画面 |
| `src/sw.js` | Service Worker（下記） |
| `scripts/selfplay.ts` | レベル同士を対局させて強さの順を確かめる |

### Service Worker の役割

エンジンが使う `SharedArrayBuffer` には COOP / COEP ヘッダーが必要だが、GitHub Pages では設定できない。
そのため Service Worker が応答にヘッダーを足している。初回アクセス時に1度だけ自動で再読み込みするのはこのため。

### 解析の進め方

どの局面も設定した量だけ読み、時間が余ってもそれ以上は読まない。間に合わなかった分は対局後に続ける。
「軽い」は、5分切れ負けくらいのペースで指しても終局とほぼ同時に解析が終わる量を目安にしている。

解析用と対局用のエンジンは別々に動かす。1つを使い回すと、指すたびに解析が打ち切られて進まないため。
2つ目を確保できない端末では、1つで両方をこなす。

解析では、直前の局面の読み（ハッシュ）を引き継ぐ。そのため、同じ局面でも解析した順番によって評価値は多少変わる。

### 相手の強さ

やねうら王の設定ではなく、このアプリ独自の仮の段階（`src/engine/levels.ts`）。
Lv1〜7 は候補手を浅く評価して確率的に選び、Lv8〜10 は最善手を指して読む量だけを変える。

## 利用しているもの

- [やねうら王 WASM版](https://github.com/mizar/YaneuraOu.wasm)（`@mizarjp/yaneuraou.k-p`、GPL-3.0）。評価関数は同梱の SuishoPetite（たややん氏）
- [tsshogi](https://github.com/sunfish-shogi/tsshogi)（MIT）— 将棋のルールと棋譜形式
- [しっぽり明朝](https://github.com/fontdasu/ShipporiMincho)（OFL-1.1）— 駒の字形
