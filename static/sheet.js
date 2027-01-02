/* 底部弹层幾何（positionSheets 閉ループ定位）+ 下拉关闭。座標系は凍結区画（PITFALLS 参照）。 */
function sheetFullHeight() {
  const p = document.createElement('div');
  p.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:100vh';
  document.body.appendChild(p);
  const vh = p.offsetHeight;
  p.remove();
  const scr = window.innerWidth < window.innerHeight && window.screen ? window.screen.height : 0;
  return Math.max(vh, scr);
}
/* 键盘弹起后的可视高：实测本机 495，缓存之。聚焦前先按它把弹层缩好，iOS 就不会为了露输入框去平移文档
   （平移后我们的 freeze 只能事后拉回，就是「上滑一下再回弹」）；没缓存时按屏高比例估，键盘真弹起后由实时 vv 校正。 */
function kbPredictedHeight() {
  if (!('ontouchstart' in window)) return null;
  const cached = parseInt(localStorage.getItem('mk_kb_vvh') || '', 10);
  if (cached > 200 && cached < window.innerHeight) return cached;
  return window.innerWidth < window.innerHeight && window.screen ? Math.round(window.screen.height * 0.52) : null;
}
/* 对话区渐进模糊按边切换：上/下哪侧内容被切断就糊哪侧，滚到顶/底不糊首尾 */
function updLogFade(lg) {
  lg.classList.toggle('f-top', lg.scrollTop > 4);
  lg.classList.toggle('f-bot', lg.scrollTop + lg.clientHeight < lg.scrollHeight - 4);
}
let sheetMetricsCache = null;
let sheetPrediction = null;
function sheetMetrics() {
  if (!sheetMetricsCache) {
    const sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
    sheetMetricsCache = { fullH: sheetFullHeight(), sat };
  }
  return sheetMetricsCache;
}
function positionSheets(predictedVvh) {
  if (!document.documentElement.classList.contains('standalone')) return;
  const sheets = document.querySelectorAll('.sheet');
  if (!sheets.length) return;
  const vv = window.visualViewport;
  const { fullH, sat } = sheetMetrics();
  if (!vv) {
    sheets.forEach(el => { el.style.top = window.scrollY + 'px'; el.style.height = fullH + 'px'; });
    return;
  }
  // 聚焦前预测值保留到真实键盘事件到达；期间 window.scroll 不能把刚缩好的层重新撑开。
  const explicitPrediction = typeof predictedVvh === 'number' && predictedVvh > 0;
  if (explicitPrediction) {
    sheetPrediction = { height: predictedVvh, until: performance.now() + 900, sheet: sheets[sheets.length - 1] };
    setTimeout(scheduleSheetPosition, 950);
  }
  // 目标底边（client 坐标）= 状态栏高 + 可视高。260px 余量沉到键盘后面，
  // 同时加大卡片底部内边距托高输入框，盖住系统附件栏缝隙和收键盘动画的追赶帧。
  const realKb = vv.height < fullH - sat - 80;
  if (realKb) {
    sheetPrediction = null;
    const h = String(Math.round(vv.height));
    if (localStorage.getItem('mk_kb_vvh') !== h) localStorage.setItem('mk_kb_vvh', h);
  }
  const prediction = sheetPrediction && sheetPrediction.until > performance.now() && sheetPrediction.sheet === sheets[sheets.length - 1]
    ? sheetPrediction.height : null;
  const effVvh = prediction && !realKb ? prediction : vv.height;
  sheets.forEach((el, idx) => {
    const isTop = idx === sheets.length - 1;
    // kbK 连续渐变，避免键盘收尾阶段输入框和消息区二值跳变。
    const kbK = isTop ? Math.min(1, Math.max(0, (fullH - effVvh) / 80)) : 0;
    const targetH = isTop ? effVvh - sat + (260 + sat) * kbK : fullH - sat;
    const lg = el.querySelector('.ask-log');
    // 输入框主动聚焦时，之前的惯性滚动不再算数，必须让键盘重锚生效。
    if (lg && explicitPrediction) { lg._askScrollGesture = false; lg._askScrollUntil = 0; }
    const heightChanged = Number.isFinite(el._sheetTargetH) && Math.abs(el._sheetTargetH - targetH) > .5;
    const firstPlace = !Number.isFinite(el._sheetTargetH);
    const userScrolling = lg && (lg._askScrollGesture || performance.now() < (lg._askScrollUntil || 0));
    let anchorBottom = null;
    // 只有高度真的变化才重锚；重复定位/视口横移和用户普通滚动都不能回写 scrollTop。
    if (lg && lg.clientHeight && heightChanged && !userScrolling) {
      // 上限用 scrollHeight 而不是末子元素底边：贴底时跨键盘开合保持贴底（含底部 padding）；
      // 按末子元素底边封顶会把 padding 吃掉、内容贴住视口底边并被 f-bot 淡出压住（短内容时两者等价，都被 maxTop 钳为 0）。
      anchorBottom = Math.min(lg.scrollTop + lg.clientHeight, lg.scrollHeight);
    }
    el._sheetTargetH = targetH;
    el.style.height = (targetH + sat) + 'px';   // 上缘多伸一个状态栏高，底边不变
    const under = el.querySelector(':scope > .sheet-underlay');
    if (under) under.style.height = Math.max(0, fullH - targetH) + 'px';   // 键盘打开时层底边高于物理屏底：衬底向下补满到屏底，遮住下层弹层透出
    el.style.top = window.scrollY + 'px';
    if (el.firstElementChild) {
      el.firstElementChild.style.paddingBottom = kbK > 0 ? `calc(18px + var(--sab) + ${Math.round(280 * kbK)}px)` : '';
      // iOS flex 的百分比 max-height 不可靠，聊天卡必须实设像素。
      el.firstElementChild.style.maxHeight = el.firstElementChild.classList.contains('chat-sheet') ? (targetH + sat) + 'px' : '';
    }
    // 底边校正只在高度变化/首次落位/预测聚焦时做：纯滚动跟随若再校正，会和视口平移互相放大成抽搐（scrollY 被顶到千余px的反馈环）
    const delta = sat + targetH - el.getBoundingClientRect().bottom;
    if ((heightChanged || firstPlace || explicitPrediction) && Math.abs(delta) >= 1) el.style.top = (parseFloat(el.style.top) + delta) + 'px';
    if (lg) {
      if (anchorBottom !== null && lg.clientHeight) {
        const maxTop = Math.max(0, lg.scrollHeight - lg.clientHeight);
        lg.scrollTop = Math.min(Math.max(anchorBottom - lg.clientHeight, 0), maxTop);
      }
      updLogFade(lg);
    }
  });
}
let sheetPositionFrame = 0;
function scheduleSheetPosition() {
  if (sheetPositionFrame) return;
  sheetPositionFrame = requestAnimationFrame(() => {
    sheetPositionFrame = 0;
    positionSheets();
  });
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', scheduleSheetPosition);
  window.visualViewport.addEventListener('scroll', scheduleSheetPosition);
}
window.addEventListener('resize', () => { sheetMetricsCache = null; scheduleSheetPosition(); });
window.addEventListener('scroll', scheduleSheetPosition, { passive: true });
// 点弹层里的输入框：touchstart 就按预估键盘高缩弹层会把输入框移出手指的命中区，
// 松手时点不到它、键盘唤不醒，只剩弹层弹上去又弹回来。所以 touchstart 只记下目标，
// 到 touchend（仍在手势内、可同步 focus 弹键盘）先缩好弹层再聚焦。
let sheetTapInput = null, sheetTapXY = null, sheetTapT = 0;
document.addEventListener('touchstart', e => {
  sheetTapInput = (e.target.closest && e.target.closest('.sheet') && e.target.closest('input, textarea')) || null;
  sheetTapXY = [e.clientX, e.clientY]; sheetTapT = Date.now();
}, { passive: true });
document.addEventListener('touchend', e => {
  const inp = sheetTapInput; sheetTapInput = null;
  if (!inp || document.activeElement === inp) return;
  const t = e.changedTouches && e.changedTouches[0];
  if (!t || !sheetTapXY || Math.hypot(t.clientX - sheetTapXY[0], t.clientY - sheetTapXY[1]) > 10 || Date.now() - sheetTapT > 600) return;
  // 缩层后手指落点已离开输入框，这次 tap 的尾随 click 会落到遮罩(关掉对话)、
  // 甚至在关掉后被连点成背词页底部的评分按钮——拦掉默认行为并吞掉这次 click。
  try { e.preventDefault(); } catch {}
  positionSheets(kbPredictedHeight());
  inp.focus();
  suppressNextClick();
}, { passive: false });
document.addEventListener('pointercancel', () => { sheetTapInput = null; }, { passive: true });
// visualViewport 事件负责逐帧跟随；焦点后的两次校正只兜底 WebKit 延迟派发的情况。
document.addEventListener('focusin', e => {
  if (!e.target.closest || !e.target.closest('.sheet')) return;
  setTimeout(scheduleSheetPosition, 80);
  setTimeout(scheduleSheetPosition, 350);
});
document.addEventListener('focusout', e => {
  if (!e.target.closest || !e.target.closest('.sheet')) return;
  const sheets = document.querySelectorAll('.sheet');
  const lg = sheets.length && sheets[sheets.length - 1].querySelector('.ask-log');
  if (lg) { lg._askScrollGesture = false; lg._askScrollUntil = 0; }
  scheduleSheetPosition();
  setTimeout(scheduleSheetPosition, 80);
  setTimeout(scheduleSheetPosition, 350);
});

let sheetTitleSeq = 0;
function sheet(html) {
  const el = document.createElement('div');
  el.className = 'sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `<div>${html}</div><div class="sheet-underlay" aria-hidden="true"></div>`;
  const titleEl = el.querySelector('.sheet-title, .chat-heading h2');
  if (titleEl) {
    if (!titleEl.id) titleEl.id = 'mk-sheet-title-' + (++sheetTitleSeq);
    el.setAttribute('aria-labelledby', titleEl.id);
  }
  el.firstElementChild.setAttribute('tabindex', '-1');   // 無操作部品の彈層でもフォーカス落下点を持たせる
  const returnFocus = document.activeElement;   // 閉じたら開いた元の要素へ戻す（下の finishRemove）
  document.body.appendChild(el);
  positionSheets();
  document.body.classList.add('sheet-open');
  const origRemove = el.remove.bind(el);
  let exiting = false;
  const finishRemove = () => {
    if (el._exitTimer) { clearTimeout(el._exitTimer); el._exitTimer = null; }
    origRemove();
    if (!document.querySelector('.sheet')) document.body.classList.remove('sheet-open');
    if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function'
        && (document.activeElement === document.body || !document.activeElement || !document.contains(document.activeElement))) {
      try { returnFocus.focus({ preventScroll: true }); } catch { returnFocus.focus(); }
    }
  };
  /* 退場も入場と対になる：下滑＋遮罩淡出。.22s ease-in は下拉关闭的同一退場曲線。
     真正に直ちに消したい呼び出し（退場済みの層の二重 remove、別弹层へ链式に開く場合）は remove(true)。 */
  el.remove = immediate => {
    if (!el.isConnected) return;
    if (immediate || matchMedia('(prefers-reduced-motion: reduce)').matches) { exiting = true; finishRemove(); return; }
    if (exiting) return;
    exiting = true;
    const card = el.firstElementChild;
    card.style.animation = 'none';
    el.style.animation = 'none';
    card.style.transition = 'transform .22s var(--ease-in)';
    el.style.transition = 'opacity .22s var(--ease-in)';
    void card.offsetWidth;
    card.style.transform = `translateY(${card.clientHeight || el.clientHeight}px)`;
    el.style.opacity = '0';
    el._exitTimer = setTimeout(finishRemove, animMs(260));
  };
  el._cancelExit = () => {
    if (!exiting) return;
    exiting = false;
    if (el._exitTimer) { clearTimeout(el._exitTimer); el._exitTimer = null; }
    const card = el.firstElementChild;
    if (card) { card.style.transition = ''; card.style.transform = ''; }
    el.style.transition = '';
    el.style.opacity = '';
  };
  el.onclick = e => { if (e.target === el) el.remove(); };
  return el;
}

/* 鍵盤操作は最上層の彈層の中に閉じ込める：Tab が背景へ漏れると見えないまま操作が進む（実測で8站背景を巡った）。
   Escape で最上層を閉じる。座標系・スワイプ閉じには触らない。 */
document.addEventListener('keydown', e => {
  const sheets = document.querySelectorAll('.sheet');
  if (!sheets.length) return;
  const top = sheets[sheets.length - 1];
  if (!top.hasAttribute('aria-labelledby')) {   // 詳細は描画後に標題が差し替わるため、初回キー操作時に補う
    const t = top.querySelector('.sheet-title, .chat-heading h2');
    if (t) { if (!t.id) t.id = 'mk-sheet-title-' + (++sheetTitleSeq); top.setAttribute('aria-labelledby', t.id); }
  }
  if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); top.remove(); return; }
  if (e.key !== 'Tab') return;
  const f = [...top.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')]
    .filter(elm => elm.offsetParent !== null || elm === document.activeElement);
  if (!f.length) { e.preventDefault(); top.firstElementChild.focus(); return; }
  const first = f[0], last = f[f.length - 1];
  if (!top.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

// 弹层开着时，触摸点在弹层卡片之外（遮罩区）的滑动不许滚背景；iOS 上 overflow:hidden
// 锁不住背景滚动，只能在 touchmove 源头拦。卡片内部的滑动放行，由卡片自己滚。
document.addEventListener('touchmove', e => {
  if (!document.body.classList.contains('sheet-open')) return;
  if (!(e.target.closest && e.target.closest('.sheet > div'))) e.preventDefault();
}, { passive: false });

/* 弹层下拉关闭：卡片滚到顶时从页眉往下拉，卡片跟手走，过 110px 松手就关掉整层，
   不够则回弹。滚到中间时下拉照常滚内容，不接管。 */
let sheetDrag = null;
document.addEventListener('touchstart', e => {
  const card = e.target.closest && e.target.closest('.sheet > div');
  // 全屏对话页里滚动的是消息区而不是卡片本身：消息区不在顶部时下拉交给它原生滚，不接管关闭手势
  const sc = card && e.target.closest && e.target.closest('.ask-log, .ask-histlist');
  if (!card || (sc ? sc.scrollTop > 0 : card.scrollTop > 0)) return;
  if (e.target.closest('input, textarea, select')) return;   // 入力中はカードを動かさない（タップでのカーソル位置決めがずれるため。入力欄内のスクロールもブラウザに任せる）
  card.parentElement._cancelExit?.();   // 退場中の引っ張り直しは即座に引き継ぐ（removal timer は cancel 側で止める）
  sheetDrag = { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY, dy: 0, axis: null, card, sheet: card.parentElement };
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!sheetDrag) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - sheetDrag.x;
  sheetDrag.dy = t.clientY - sheetDrag.y;
  // 表格等内部横向滚动不触发下拉关闭；先判方向，再决定是否接管手势。
  if (!sheetDrag.axis && Math.hypot(dx, sheetDrag.dy) > 7) sheetDrag.axis = Math.abs(dx) > Math.abs(sheetDrag.dy) ? 'x' : 'y';
  if (sheetDrag.axis === 'x') { sheetDrag = null; return; }
  if (sheetDrag.dy > 0 && sheetDrag.axis === 'y') {
    e.preventDefault();   // 接管下拉关闭时拦掉消息区原生滚动/橡皮筋，两个手势只走一个
    sheetDrag.card.style.transition = 'none';
    sheetDrag.card.style.transform = `translateY(${sheetDrag.dy}px)`;
  } else if (sheetDrag.card.style.transform) sheetDrag.card.style.transform = '';
}, { passive: false });
function sheetDragEnd(commit) {
  if (!sheetDrag) return;
  const { card, sheet, dy } = sheetDrag;
  sheetDrag = null;
  if (commit && dy > 110) {
    card.style.transition = 'transform .18s var(--ease-in)';   // 退場は短く加速して出ていく（入場は sheetUp の strong ease-out）
    sheet.style.transition = 'opacity .18s var(--ease-in)';
    void card.offsetWidth;
    card.style.transform = `translateY(${card.clientHeight}px)`;
    sheet.style.opacity = '0';
    setTimeout(() => sheet.remove(true), animMs(230));
  } else if (dy > 0) {
    card.style.transition = 'transform .38s var(--ease-spring)';   // 松手回弹：Q弾一回（过冲20%だけ超えて落定），清除定时器须覆盖时长
    void card.offsetWidth;
    card.style.transform = '';
    setTimeout(() => { card.style.transition = ''; }, animMs(410));
  }
}
document.addEventListener('touchend', () => sheetDragEnd(true), { passive: true });
document.addEventListener('touchcancel', () => sheetDragEnd(false), { passive: true });
