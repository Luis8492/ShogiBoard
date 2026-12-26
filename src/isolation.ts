/**
 * エンジンは SharedArrayBuffer を使うため、ページを COOP / COEP ヘッダー付きで配信する必要がある。
 * GitHub Pages ではヘッダーを設定できないので、Service Worker が応答にヘッダーを足す。
 * Service Worker が効くのは次の読み込みからなので、初回だけ自動で再読み込みする。
 *
 * @returns 再読み込みを始めたら true
 */
export async function ensureIsolation(): Promise<boolean> {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return false;
  const RELOADED = "isolation-reloaded";
  try {
    const registration = await navigator.serviceWorker.register("sw.js");
    // 登録済みだと register() は更新を確認しない。オフラインで失敗しても支障はない。
    registration.update().catch(() => {});
    if (globalThis.crossOriginIsolated) {
      sessionStorage.removeItem(RELOADED);
      return false;
    }
    // 1度読み込み直しても有効にならない環境では、エンジンなしで続行する
    if (sessionStorage.getItem(RELOADED)) return false;
    await navigator.serviceWorker.ready;
    sessionStorage.setItem(RELOADED, "1");
    location.reload();
    return true;
  } catch (e) {
    console.error("Service Worker を登録できませんでした", e);
    return false;
  }
}
