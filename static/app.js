/* 単語帳フロント起動（本体は md/core/lookup/audio/debug/parts/shell/home/study/sheet/chat/pending/words/settings/gestures に分割済み、
   index.html のロード順がそのまま依存順）。本ファイルは起動処理のみ残す。 */
/* ---------- 起動 ---------- */
if (navigator.standalone === true
    || window.matchMedia('(display-mode: standalone)').matches
    || new URLSearchParams(location.search).has('standalone')) {
  document.documentElement.classList.add('standalone');
}
applyTheme(localStorage.getItem('mk_theme') || '');
if ('serviceWorker' in navigator) {
  // scope 必须显式给 '/'：脚本在 /static/ 下，默认作用域只有 /static/，首页不受控
  navigator.serviceWorker.register('/static/sw.js?v=' + APP_VERSION, { scope: '/' }).catch(() => {});
}
viewHome(true).catch(e => { app.innerHTML = `<div class="boot">エラー：${esc(e.message)}</div>`; });
