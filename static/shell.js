/* ビュー切替の外殻：setMode / playEnter / snapshotLayer / popOut（studymode/subshellmode のクラス操作）。 */
/* ---------- 视图切换：学习页锁住整页滚动，其余页面正常滚动 ---------- */
function setMode(study, subshell, home) {
  app.className = study ? 'study' : (subshell ? 'subshell' : (home ? 'home' : ''));
  document.documentElement.classList.toggle('studymode', study);
  document.body.classList.toggle('studymode', study);
  document.documentElement.classList.toggle('subshellmode', !!subshell && !study);
  document.body.classList.toggle('subshellmode', !!subshell && !study);
  document.documentElement.classList.toggle('homemode', !!home && !study && !subshell);
  document.body.classList.toggle('homemode', !!home && !study && !subshell);
  if (!study) app.onclick = null;   // 学习页的「点空白披露」不能带到别的页面
}

/* 画面遷移の入場：前進（ホーム→子ページ）は右から、戻る（子ページ→ホーム）は左から。
   方向を直感に合わせるためのもので、内容の取得が終わってから再生する。 */
function playEnter(dir) {
  if (dir === 'fwd') { if (!enterFwd) return; enterFwd = false; }
  const cls = dir === 'fwd' ? 'view-fwd' : 'view-back';
  app.classList.remove('view-fwd', 'view-back');
  void app.offsetWidth;   // 前回のクラスが残っていてもアニメーションを再起動させる
  app.classList.add(cls);
  setTimeout(() => app.classList.remove(cls), animMs(370));
}

/* 子ページ→ホームの戻る遷移：現在のページをそのまま一枚の層にして上に残し、
   下にホームを描いてから層を右へ滑らせる（背景＝ホーム、旧ページが退場する側）。
   層は fixed で pointer-events なし。スクロール位置は marginTop と translateY で再現する。 */
function snapshotLayer() {
  const layer = document.createElement('div');
  layer.className = 'pop-layer';
  const inner = document.createElement('div');
  inner.className = 'pop-inner';
  const r = app.getBoundingClientRect();
  const isStudy = app.classList.contains('study');
  const isSub = app.classList.contains('subshell');
  const scroller = app.querySelector('.scroller, .subscroll');
  const scTop = scroller ? scroller.scrollTop : 0;
  inner.style.marginTop = `${r.top + window.scrollY}px`;
  inner.style.transform = `translateY(${-window.scrollY}px)`;
  inner.append(...app.childNodes);   // 現在のページの中身を層へ移す（#app 自体は空になる）
  if (isStudy) layer.classList.add('pop-study');
  if (isSub) layer.classList.add('pop-sub');
  layer.append(inner);
  document.body.append(layer);
  if (isStudy || isSub) {
    // 外殻のページは専用クラスで再現し、スクロール位置も移し替える。
    // body へ付けてからでないと、detach 中の scrollTop 代入は捨てられて 0 に戻り、層の内容が先頭へ跳ぶ
    const moved = inner.querySelector('.scroller, .subscroll');
    if (moved) moved.scrollTop = scTop;
  }
  setTimeout(() => layer.remove(), 2000);   // 安全网：アニメーション側で消し損ねても残らない
  return layer;
}
function popOut(layer) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return layer.remove();
  void layer.offsetWidth;   // 初始位置先算定，避免和最终 transform 同帧跳变
  requestAnimationFrame(() => {
    layer.style.transition = 'transform .22s var(--ease-in)';   // 子ページ退場：入場.view-* と逆に短く加速して出る
    layer.style.transform = 'translateX(100%)';
  });
  setTimeout(() => layer.remove(), animMs(300));
}
