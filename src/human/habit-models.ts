// 学んだ序盤の2つのモデルを、1つにまとめて出す。habit.ts が、アプリの本体とは分けて、後から読む。
// モデル（JSON）を直に後から読むと、開発用のサーバー（vite）では読めない。後から読むのはこのファイルにして、JSON はここで普通に読む。
import aim from "./aim-model.json" with { type: "json" };
import hand from "./habit-model.json" with { type: "json" };

export { aim, hand };
