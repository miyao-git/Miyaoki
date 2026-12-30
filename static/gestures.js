/* スワイプ手勢：画面縁戻る・フィルタ横滑り・紙片アニメーション。ロード時に app へ touch リスナを登録する（core.js 済みであること）。 */
/* ---------- スワイプ：通常の横滑りと画面左縁の戻るジェスチャーを分ける ----------
   背词页：通常の右滑り＝前の語に巻き戻す（横移動60px以上かつ縦の1.5倍以上だけ拾う）。
   単語一覧・補充待ち：通常の左右滑りで筛选タブを切り替え（入力欄・タブ列上は除く）。
   画面左縁（28px以内）からの右滑りだけが「ホームへ戻る」として扱われる（一覧・設定・記録・学習中すべて共通）。
   子页面の跟手拖拽は左縁起手のときだけ（filter-tabs 自己处理原生横滑，不触发返回）。方向锁定：位移超过 18px 时按当时方向定性，横向占优（dx ≥ |dy|×1.4）
   才进入拖拽，定为纵向后这一次触摸不再拖；松手时还要满足
   dx≥72px / 屏宽 35% / 36px 以上且 220ms 内甩出且 dx≥|dy| 才返回，否则回弹。拖过一段距离松手时把随后的 click 吞掉
   （suppressNextClick），防止按钮/行被顺带点中。 */
function filterOrder() { return S.view === 'words' ? W_TABS.map(([k]) => k) : ['no_dict', 'no_example']; }
function filterTarget(step) {
  const order = filterOrder();
  const cur = S.view === 'words' ? S.wkind : S.pendingKind;
  const idx = order.indexOf(cur);
  return idx >= 0 ? (order[idx + step] || null) : null;
}
/* 筛选切换快照：横滑以 touchstart 那刻、点击以点中页签那刻为准，记下来源页实际渲染的 kind、
   纵向位置与搜索框显隐。落地时来源页进度按快照存入 byKind（动画/取数期间的惯性漂移不入账），
   目标页恢复自己存的进度（没访问过落顶部 0，短页/空页由浏览器 clamp scrollTop），
   搜索框显隐无条件沿用快照，与目标页位置无关。回首页时 viewHome 清掉全部记录。 */
function pagerSwitchSnap() {
  const isWords = S.view === 'words';
  return {
    fromKind: isWords ? (S.wRenderedKind || S.wkind) : (S.pendRenderedKind || S.pendingKind),
    fromY: $('.subscroll')?.scrollTop || 0,
    fromHidden: !!$('.wl-head.has-search')?.classList.contains('search-hidden'),
  };
}
function pagerRestore(byKind, targetKind, append, prevSubScroll, hadHidden) {
  if (!append && S.switchSnap) {
    const snap = S.switchSnap; S.switchSnap = null;
    if (snap.fromKind) byKind[snap.fromKind] = snap.fromY;
    return { y: byKind[targetKind] ?? 0, hidden: !!snap.fromHidden };
  }
  if (append) return { y: prevSubScroll, hidden: !!hadHidden };   // 同页续载：位置与显隐原样保留
  return { y: 0, hidden: false };   // 进页/搜索重绘：回顶部、搜索框显示
}
let tabFillCache = null;
function wireSubScroll() {
  const sc = $('.subscroll');
  if (!sc) return;
  let lastY = sc.scrollTop, accum = 0, lastDir = 0;
  const onScr = () => {
    const y = sc.scrollTop;
    if (document.body.classList.contains('swiping')) syncPeekY();   // 跟手期间竖漂时同步偏移 peek（须在 head 判空前：補充待ち没有搜索栏）
    const head = $('.wl-head.has-search');
    if (!head) return;
    const dy = y - lastY; lastY = y;
    if (Math.abs(dy) < 0.5) return;
    if (document.body.classList.contains('swiping')) return;   // 横滑中（跟手〜落地等待）冻结搜索框显隐：纵漂/惯性滚动不应翻转它（落地保留的是手势开始时的状态）
    const dir = dy > 0 ? 1 : -1;
    if (dir !== lastDir) { lastDir = dir; accum = 0; }
    accum += Math.abs(dy);
    // 拉回阈值原30px比隐藏70px灵敏一倍多（小幅回滚就弹出搜索框）：抬到60px与隐藏基本对称、留10px滞回防边界抖动
    if (y <= 8 || (dir < 0 && accum > 60)) head.classList.remove('search-hidden');
    else if (dir > 0 && accum > 70) head.classList.add('search-hidden');
  };
  sc.addEventListener('scroll', onScr, { passive: true });
  onScr();
}
function paintTabFills(p, curKind, tgtKind, step) {
  // 上色 = 同形胶囊平移与按钮胶囊的交集：两胶囊同向行（滑向下一页向右）——旧胶囊从重合向右滑出（自左侧起退色、残部靠右）、新胶囊自左侧滑入与按钮重合（自左侧起上色、間は涂らない）
  const dir = step > 0 ? -1 : 1;   // 页面行进方向（下一页向左）；胶囊行进方向取反
  const fillBg = S.view === 'words'
    ? 'color-mix(in srgb, var(--wc) 20%, var(--bar-chip-bg))'
    : 'color-mix(in srgb, var(--accent) 16%, var(--bar-chip-bg))';
  const baseBg = S.view === 'words' ? 'color-mix(in srgb, var(--wc) 8%, var(--bar-chip-bg))' : 'var(--bar-chip-bg)';   // 未選択時の浅い底色（退色・着色の途中もこれを表示）
  if (!tabFillCache || !tabFillCache.length || !document.contains(tabFillCache[0].b)) {
    tabFillCache = [...document.querySelectorAll('.filter-tabs.has-ind button[data-kind]')].map(b => ({ b, k: b.dataset.kind, f: b.querySelector('.ht-fill') }));
  }
  /* 跨タブ點擊（1→3）では中間ボタンも塗りが通過する：総進捗 p を「何マス進んだか」q=p×距離 に写像し、
     各ボタンは自分の窗口（入場→退出の2区間）でのみ fill を動かす。距離1では従来の二ボタン画法に一致する。
     コンテンツ側は一步で目標ページへ滑るため、着色だけが中間を走る（落地はしない）。 */
  const order = filterOrder();
  const ci = order.indexOf(curKind), ti = order.indexOf(tgtKind);
  const hasTgt = ti >= 0;
  const dist = hasTgt ? Math.abs(ti - ci) : 1;
  const q = Math.max(0, p * dist);   // 上限で切らない：跨タブ點擊の弹簧过冲では q が dist を超えて目標钮を抜け、戻って落着く
  for (const { b, k, f } of tabFillCache) {
    const ki = order.indexOf(k);
    const i = ki >= 0 && ci >= 0 ? (ki - ci) * step : -1;   // 行く方向を正としたボタン位置（現在地0・目標dist）
    if (i === 0) {
      b.style.background = baseBg;   // 浅い底色に戻し、その上に強い色の fill を残す（退色が見える）
      if (f) {
        f.style.background = fillBg;
        f.style.transform = `translateX(${-dir * q * 100}%)`;
      }
      b.style.color = q < 0.5 ? '' : 'color-mix(in srgb, var(--wc, var(--accent)) 78%, var(--fg))';
    } else if (hasTgt && i > 0 && i <= dist) {
      const s = q - (i - 1);   // このボタンの窗口：0→1 入場、1→2 退出
      if (s <= 0 || s >= 2) { if (f) { f.style.transform = ''; f.style.background = ''; } b.style.color = ''; continue; }
      b.style.background = baseBg;
      if (f) {
        f.style.background = fillBg;
        f.style.transform = `translateX(${s < 1 ? dir * (1 - s) * 100 : -dir * (s - 1) * 100}%)`;
      }
      b.style.color = (s < 1 ? s : 2 - s) < 0.5 ? '' : 'color-mix(in srgb, var(--wc, var(--accent)) 90%, var(--fg))';
    } else if (f) { f.style.transform = ''; f.style.background = ''; b.style.color = ''; }
  }
}
function updateTabPaint() {
  if (!sw) return;
  const cur = S.view === 'words' ? S.wkind : S.pendingKind;
  const strip = $('#pager-strip');
  const p = Math.min(1, Math.abs(sw.dx) / Math.max(1, strip ? strip.clientWidth : innerWidth));
  paintTabFills(p, cur, sw.peekKind, sw.dx < 0 ? 1 : -1);
}
function tweenTabPaint(curKind, tgtKind, fromP, toP, step, durMs = 380, spring = false) {
  return new Promise(res => {
    const t0 = performance.now();
    const stepFn = now => {
      const t = Math.min(1, (now - t0) / animMs(durMs));
      // 跨タブ點擊の着色だけ弹簧にする：easeOutBack（係数1.4≈8%過冲）で速く抜けて目標で行き過ぎ、戻って止まる
      const e = spring ? 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2) : 1 - Math.pow(1 - t, 3);
      paintTabFills(fromP + (toP - fromP) * e, curKind, tgtKind, step);
      if (t < 1) requestAnimationFrame(stepFn); else res();
    };
    requestAnimationFrame(stepFn);
  });
}
function clearTabPaint() {
  document.querySelectorAll('.filter-tabs.has-ind button[data-kind]').forEach(b => {
    b.style.background = ''; b.style.color = '';
    const f = b.querySelector('.ht-fill');
    if (f) { f.style.transform = ''; f.style.background = ''; }
  });
}
function renderPeek(data, step, kind) {
  const peek = $('#pager-peek'); if (!peek || !data) return;
  peek.style.left = step > 0 ? '100%' : '-100%';
  peek.innerHTML = S.view === 'words' ? wordPageHTML(data.items, data.total) : pendPageHTML(data.items, data.total);
  peek.hidden = false;
  peek.dataset.savedKind = kind || '';
  syncPeekY();   // 按目标页签记着的位置纵向偏移（没访问过按顶部 0）：跟手切片与落地恢复位置一致
  // 当前页短而邻页长时，strip 高度（当前页）会把绝对定位的 peek 裁掉（.pager overflow:hidden），落地重渲染时余下条目才长出来闪一下：撑到两页最大高度，回弹时清掉
  const strip = $('#pager-strip');
  if (strip) {
    const h = Math.max(strip.querySelector('#pager-cur')?.offsetHeight || 0, peek.scrollHeight || 0);
    if (h) strip.style.height = `${h}px`;
  }
}
/* peek 的纵向偏移必须跟随实时 scrollTop，而不是渲染时算一次：横滑跟手时手指横移不可避免带竖向漂移，
   .subscroll 会跟着竖滚 Δ，固定 transform 的 peek 就相对屏幕多偏 Δ（顶部内容被推到筛选条下藏起来）。
   同时 .pager 的 overflow:hidden 会裁掉 peek 顶出 strip 上沿的部分：目标页比当前页深时 transform 为负，
   保存位置以上、header 区那几行（标题/读音）落在裁剪上界之外被裁掉，落地换新 DOM 才出现——
   「列表先隐藏再出现」、下面行纹丝不动的那种闪动。把裁剪上界随偏移同步上移：pager 负 margin-top +
   等量 padding-top，strip 的布局位置不变，只是裁剪盒往上扩（peek 顶与裁剪上界齐平，一行都不裁）。 */
function resetPagerClip() {
  const pager = $('.pager');
  if (pager) { pager.style.marginTop = ''; pager.style.paddingTop = ''; }
}
function syncPeekY() {
  const peek = $('#pager-peek');
  if (!peek || peek.hidden || !peek.dataset.savedKind) return void resetPagerClip();
  const saved = (S.view === 'words' ? S.scrollByKind : S.pendScrollByKind)?.[peek.dataset.savedKind] ?? 0;
  const curY = $('.subscroll')?.scrollTop || 0;
  peek.style.transform = curY !== saved ? `translateY(${curY - saved}px)` : '';
  const ext = Math.max(0, saved - curY);
  const pager = $('.pager');
  if (pager) { pager.style.marginTop = ext ? `-${ext}px` : ''; pager.style.paddingTop = ext ? `${ext}px` : ''; }
}
function startPeekPrefetch(kindOverride) {
  const touch = sw;
  const step = touch.dx < 0 ? 1 : -1;
  const target = kindOverride || filterTarget(step);   // 点击切换可跨多タブ：隣接でなく指定 kind を直接取る
  touch.peekKind = target; touch.peekData = null;
  const peek = $('#pager-peek'); if (peek) { peek.hidden = true; peek.style.transform = ''; }
  resetPagerClip();
  const strip0 = $('#pager-strip'); if (strip0) strip0.style.height = '';
  if (!target) return;
  // 目標タブがバー外なら最小限だけ入れる（中央揃えはドラッグ中にボタン列を跳ばせる）
  const tabs = $('.filter-tabs.has-ind');
  const btn = tabs && tabs.querySelector(`button[data-kind="${target}"]`);
  if (tabs && btn) {
    const tr = tabs.getBoundingClientRect(), br = btn.getBoundingClientRect();
    let dest = tabs.scrollLeft;
    if (br.right > tr.right - 14) dest += br.right - tr.right + 14;
    else if (br.left < tr.left + 14) dest -= tr.left + 14 - br.left;
    if (dest !== tabs.scrollLeft) tabs.scrollTo({ left: dest, behavior: 'smooth' });   // 即時ジャンプではなく滑らかに（着色中に閃かない）
  }
  touch.peekPromise = (async () => {
    try {
      const data = S.view === 'words'
        ? await api(`/api/words?q=${encodeURIComponent(S.wq)}&kind=${target}&limit=50&offset=0`)
        : await api(`/api/pending?kind=${target}&limit=60&offset=0`);
      touch.peekData = data;
      if (sw === touch && touch.peekKind === target) renderPeek(data, step, target);
    } catch {}
  })();
}
async function finishFilterSwipe(next, step, touch, p0, durMs = 405, spring = false) {
  // 松手即开始收尾：着色 tween 与纸片滑出立刻启动，邻页数据并行等待（不等数据再动，避免中途冻结后又播一次）
  // durMs は将来の調整点として残置（既定 405：strip .38s／tween 380／待ち 405 の相对関係）
  if (S.view !== 'words' && S.view !== 'pending') return;
  const curKind = S.view === 'words' ? S.wkind : S.pendingKind;
  const t0 = performance.now();
  const tweenMs = Math.max(120, durMs - 25);
  const paintDone = tweenTabPaint(curKind, next, p0 || 0, 1, step, tweenMs, spring);
  const strip = $('#pager-strip');
  if (strip) {
    strip.style.transition = `transform ${tweenMs}ms var(--ease-out-strong)`;   // 只換曲線：双時計（.38s+rAF380+405ms）と着地タイミングは不変
    strip.style.transform = `translate3d(${step > 0 ? -100 : 100}%,0,0)`;
  }
  const peekDone = (async () => {
    if (touch && touch.peekPromise) { try { await touch.peekPromise; } catch {} }
    const data = touch && touch.peekKind === next ? touch.peekData : null;
    if (data) renderPeek(data, step, next);
    return data;
  })();
  const [data] = await Promise.all([peekDone, paintDone]);
  const remain = animMs(durMs) - (Date.now() - t0);
  if (remain > 0) await new Promise(res => setTimeout(res, remain));
  // 不先清着色再渲染：旧 DOM 的完成态直接由新 DOM 的选中态接替（清了会闪一下再重着色）
  S.switchSnap = touch && touch.startKind ? { fromKind: touch.startKind, fromY: touch.startY || 0, fromHidden: !!touch.startHidden } : pagerSwitchSnap();   // 落地用横滑开始时的快照记账与显隐基准
  if (S.view === 'words') { S.wkind = next; await viewWords(false, data); }
  else await viewPending(next, false, data);
  document.body.classList.remove('swiping');
}
/* タブ點擊切替：横滑りと同じ finishFilterSwipe に載せる（strip 滑入＋着色 tween＋双時計を共用、
   曲線や「着色後に再描画」の順序を第二の実装にしない）。合成 touch を差し込み起手スナップショットと
   peek 先行取得まで横滑り経路に揃え、p0=0 から仕上げる。連打は filterSwitching で受ける。
   コンテンツは一步で目標ページへ滑り、跨タブ時の着色だけ paintTabFills の仮想進捗で中間ボタンを走る。 */
let filterSwitching = false;
function clickFilterSwitch(next) {
  const cur = S.view === 'words' ? S.wkind : S.pendingKind;
  if (!next || next === cur || filterSwitching) return Promise.resolve();
  const order = filterOrder();
  const step = order.indexOf(next) > order.indexOf(cur) ? 1 : -1;
  const dist = Math.abs(order.indexOf(next) - order.indexOf(cur));
  const durMs = Math.min(685, 405 + Math.max(0, dist - 1) * 80);   // 跨タブほど着色の走行に間を与える（1→3 で485ms、長跳は685止まり）
  const snap = pagerSwitchSnap();
  filterSwitching = true;
  sw = { dx: step > 0 ? -1 : 1, dy: 0, following: true, peekKind: null, peekData: null,
         startKind: snap.fromKind, startY: snap.fromY, startHidden: snap.fromHidden };
  document.body.classList.add('swiping');   // 着色 tween 中は背景ぼかしを止める（横滑りと同条件）
  startPeekPrefetch(next);
  const touch = sw;
  return finishFilterSwipe(next, step, touch, 0, durMs, dist > 1).finally(() => {
    filterSwitching = false;
    if (sw === touch) sw = null;
    document.body.classList.remove('swiping');
  });
}

const SUB_VIEWS = ['pending', 'words', 'settings', 'activity'];
let sw = null;
app.addEventListener('touchstart', e => {
  if (S.view !== 'study' && S.view !== 'done' && !SUB_VIEWS.includes(S.view)) return void (sw = null);
  const t = e.changedTouches[0];
  const snap = (S.view === 'words' || S.view === 'pending') ? pagerSwitchSnap() : null;   // 横滑基准在起手那刻定格（此后惯性竖滚不改账、不改搜索框显隐）
  sw = { x: t.clientX, y: t.clientY, t: Date.now(), dx: 0, dy: 0, dragging: false, following: false, dir: null,
         edge: t.clientX <= 28, startKind: snap?.fromKind || null, startY: snap?.fromY || 0, startHidden: !!snap?.fromHidden,
         allowDrag: !e.target.closest('input, textarea, select, .filter-tabs') };
}, { passive: true });
app.addEventListener('touchmove', e => {
  if (!sw) return;
  const t = e.changedTouches[0];
  sw.dx = t.clientX - sw.x;
  sw.dy = t.clientY - sw.y;
  // 学習中/完了画面の「前の語に戻る」右滑りは指に 1:1 追従（左縁の下層ホームと違い、戻る対象がある時だけ・右方向のみ）
  if ((S.view === 'study' || S.view === 'done') && sw.allowDrag && !swipingBack && !sw.edge) {
    if (!sw.dir && Math.hypot(sw.dx, sw.dy) > 18) sw.dir = Math.abs(sw.dx) >= Math.abs(sw.dy) * 1.4 ? 'h' : 'v';
    if (sw.dir === 'h' && sw.dx > 0 && S.done && S.done.length) {
      const el = $('#scroller') || $('.done-main');
      if (el) {
        if (!sw.followEl) { sw.followEl = el; el.style.transition = 'none'; }
        el.style.transform = `translate3d(${sw.dx}px,0,0)`;
        sw.following = true;
      }
    } else if (sw.followEl) {
      sw.followEl.style.transform = '';
      sw.followEl.style.transition = '';
      sw.followEl = null;
      sw.following = false;
    }
    return;
  }
  if (!SUB_VIEWS.includes(S.view) || !sw.allowDrag || swipingBack) return;
  if (!sw.dir && Math.hypot(sw.dx, sw.dy) > 18) {
    sw.dir = (Math.abs(sw.dx) >= Math.abs(sw.dy) * 1.4) ? 'h' : 'v';   // 方向判定は両方向（筛选の左滑りも横として拾う。戻るは dx>0 側だけ別途絞る）
  }
  if (sw.dir !== 'h') return;
  if (!sw.edge && (S.view === 'words' || S.view === 'pending')) {
    // 筛选分页跟手：列表区横移、邻页在侧边跟随（搜索框以上不动）
    const strip = $('#pager-strip');
    if (strip) {
      if (!sw.peekPromise || sw.peekKind !== filterTarget(sw.dx < 0 ? 1 : -1)) startPeekPrefetch();
      strip.style.transition = 'none';
      strip.style.transform = `translate3d(${sw.dx}px,0,0)`;
      syncPeekY();   // 本次横移可能已带起竖滚（scroll 事件还没到时先同步）
      sw.following = true;
      document.body.classList.add('swiping');   // 滑り中は背景ぼかしを止める（每帧の再ぼかしが卡の主因）
      updateTabPaint();
    }
    return;
  }
  if (sw.edge && sw.dx > 0 && sw.dx > Math.abs(sw.dy)) {
    const w = app.clientWidth || innerWidth;
    dragStyles(Math.min(sw.dx, w), w);
    sw.dragging = true;
  } else if (sw.dragging) {
    dragStyles(Math.max(0, sw.dx), app.clientWidth || innerWidth);
  }
}, { passive: true });
app.addEventListener('touchcancel', () => {
  if (swipingBack) { sw = null; return; }   // 返回途中の cancel は回弹しない（収起→弾回の競態防止）
  if (sw && sw.dragging) resetAppDrag();
  else if (sw && sw.followEl) snapStudyFollowBack(sw);
  else if (sw && sw.following) snapFollowBack(sw);
  sw = null;
});
app.addEventListener('touchend', e => {
  if (!sw) return;
  const swRef = sw;
  const { dx, dy, t, dragging, following, dir, edge } = sw;
  sw = null;
  if (SUB_VIEWS.includes(S.view)) {
    const w = app.clientWidth || innerWidth;
    const commit = dir === 'h' && dx > 0 && dx >= Math.abs(dy)
      && !e.target.closest('input, textarea, select')
      && (dx >= 72 || dx > w * 0.35 || (dx >= 36 && Date.now() - t <= 220 && dx >= Math.abs(dy) * 1.5));
    if (edge && commit) {
      S.swiped = true;
      setTimeout(() => { S.swiped = false; }, 400);
      suppressNextClick();
      swipeBackHome();
    } else if (dragging) {
      if (dx > 12) suppressNextClick();
      resetAppDrag();
    } else if (!edge && (S.view === 'words' || S.view === 'pending') && following) {
      // 通常の左右滑り＝筛选切换（右＝前、左＝次、端では回弹のみ）
      const order = filterOrder();
      const cur = S.view === 'words' ? S.wkind : S.pendingKind;
      const step = dx < 0 ? 1 : -1;
      const next = order[order.indexOf(cur) + step];
      const commitF = dir === 'h' && Math.abs(dx) >= 60 && Math.abs(dx) >= Math.abs(dy) * 1.5
        && !e.target.closest('input, textarea, select, .filter-tabs');
      if (commitF && next && next !== cur) {
        S.swiped = true;
        setTimeout(() => { S.swiped = false; }, 400);
        suppressNextClick();
        const stripW = ($('#pager-strip') || app).clientWidth || innerWidth;
        finishFilterSwipe(next, step, swRef, Math.min(1, Math.abs(dx) / Math.max(1, stripW)), 405, true);   // 着色收尾同點擊跨タブの弹簧（跟手中は1:1のまま、松手後の残り区間だけ過冲して落着く）
      } else snapFollowBack(swRef);
    } else if (following) snapFollowBack(swRef);
    return;
  }
  // 左縁からの右滑りはカードを巻き戻さずホームへ（戻るボタン上の起手でも拾う。tap は従来通り）
  if (edge && dx > 0 && dx >= Math.abs(dy)) {
    const w = app.clientWidth || innerWidth;
    if (dx >= 72 || dx > w * 0.35 || (dx >= 36 && Date.now() - t <= 220 && dx >= Math.abs(dy) * 1.5)) {
      S.swiped = true;
      setTimeout(() => { S.swiped = false; }, 400);
      suppressNextClick();
      swipeBackHome();
      return;
    }
  }
  // 追従中だったら、戻る確定でない限りここで弾回（確定時は back() が現在位置から引き継ぐ）
  const backCommit = dx > 0 && S.done && S.done.length && Date.now() - t <= 700
    && Math.abs(dx) >= 60 && Math.abs(dx) >= Math.abs(dy) * 1.5
    && !e.target.closest('button, a, summary, details, input, textarea, select');
  if (swRef.followEl && !backCommit) snapStudyFollowBack(swRef);
  if (Date.now() - t > 700) return;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  if (e.target.closest('button, a, summary, details, input, textarea, select')) return;
  S.swiped = true;
  setTimeout(() => { S.swiped = false; }, 400);
  if (dx > 0) {
    if (S.done && S.done.length) back();   // 右スワイプ＝前の語に巻き戻す
    else viewHome();   // 第一枚なら右スワイプでホームへ（子ページの右滑返回に合わせる）
  }
}, { passive: true });

function suppressNextClick() {
  const kill = e => { e.stopPropagation(); e.preventDefault(); document.removeEventListener('click', kill, true); };
  document.addEventListener('click', kill, true);
  setTimeout(() => document.removeEventListener('click', kill, true), 500);
}

/* 右滑返回的双层结构：下层是主页快照（全屏垫底），上层是当前子页面全屏平移覆盖。
   两层都是满屏卡片、只做横向位移（下层带一点视差），不缩放、不圆角。
   下層は最後に描画したホームの HTML を使い回す：数字は少々古くても、落点で新渲染に替わる。 */
let bgLayer = null;
function showHomeBehind() {
  if (bgLayer || !S.homeHTML) return;
  bgLayer = document.createElement('div');
  bgLayer.className = 'pop-bg';
  bgLayer.innerHTML = `<div class="pop-inner">${S.homeHTML}</div>`;
  const inner = bgLayer.firstElementChild;
  inner.style.marginTop = 'var(--sat)';   // 外壳では body padding が 0 のため、実ホームとの段差を安全区で直接そろえる
  document.body.insertBefore(bgLayer, app);
  app.style.position = 'relative';   // #app を下層より上に（同格の位置要素は DOM 順で上）
}
function hideHomeBehind() {
  if (!bgLayer) return;
  bgLayer.remove();
  bgLayer = null;
  app.style.position = '';
}
/* 拖拽时把上层背景延长到屏幕上下之外：#app 顶边被 body 的安全区内边距推到状态栏下面、
   底边又常够不到屏底（standalone 的 vh 坑），阴影溢出顶/底边就成两条分界线。
   向上的部分用 paddingTop 补回，内容位置不变；向下多垫 50vh，边缘直接出屏被裁掉。 */
let dragCover = null;
function applyDragCover() {
  if (dragCover) return;
  if (app.classList.contains('study') || app.classList.contains('subshell')) return;   // 外壳は元々全屏で安全区込みのため上拉補償が二重になる
  dragCover = {marginTop: app.style.marginTop, paddingTop: app.style.paddingTop, paddingBottom: app.style.paddingBottom};
  app.style.marginTop = 'calc(var(--sat) * -1)';
  app.style.paddingTop = 'calc(14px + var(--sat))';
  app.style.paddingBottom = 'calc(40px + var(--sat) + 50vh)';
}
function clearDragCover() {
  if (!dragCover) return;
  app.style.marginTop = dragCover.marginTop;
  app.style.paddingTop = dragCover.paddingTop;
  app.style.paddingBottom = dragCover.paddingBottom;
  dragCover = null;
}
let dragScTop = 0;
function undragSubScroll() {
  document.body.classList.remove('dragback');
  const sc = document.querySelector('.subscroll');
  if (sc) { sc.style.transform = ''; sc.style.overflow = ''; sc.scrollTop = dragScTop; }
  const bar = document.querySelector('.s-savebar');
  if (bar) { bar.style.position = ''; bar.style.left = ''; bar.style.right = ''; bar.style.bottom = ''; }   // 保存バーの絶対配置もここで戻す（頻度は undrag と同タイミング）
}
function dragStyles(x, w) {
  const p = w ? x / w : 0;
  if (!document.body.classList.contains('dragback')) {
    // 縁ドラッグ中は .subscroll を溢出可視にし全体を上へずらす（transform 配下の滚动區は下部が白抜けるため）
    document.body.classList.add('dragback');
    const sc = document.querySelector('.subscroll');
    if (sc) { dragScTop = sc.scrollTop; sc.style.overflow = 'visible'; sc.style.transform = `translateY(${-dragScTop}px)`; }
    // 保存バーはドラッグ中だけ絶対配置にする：底辺を scrollTop 分補正すれば、滚动区が -scrollTop へ移っても画面下端に正確に留まる（sticky は transform 下で scrollTop 分ずれて飛ぶ）
    const bar = document.querySelector('.s-savebar');
    if (bar) { bar.style.position = 'absolute'; bar.style.left = '20px'; bar.style.right = '20px'; bar.style.bottom = `calc(10px + env(safe-area-inset-bottom, 0px) - ${dragScTop}px)`; }   // 底辺は補正込みで scrollTop を引く（滚动区の見かけ底辺は -scrollTop へ移っているため）
  }
  applyDragCover();
  showHomeBehind();
  if (bgLayer) bgLayer.style.transform = `translateX(${-24 * (1 - p)}px)`;   // 下層の軽い視差
  app.style.transition = 'none';
  app.style.background = 'var(--bg)';   // 上層を不透明にして下層が透けないようにする
  app.style.borderRadius = '0px';
  // 不要在这里设 overflow:hidden：会让 #app 变成 sticky 顶栏的滚动容器，标题从吸顶位跳回静态位（实测下滑一截）
  app.style.transform = `translate3d(${x}px,0,0)`;
  app.style.opacity = '1';
  app.style.boxShadow = '-8px 0 24px rgba(0,0,0,.35)';   // 左縁の陰影だけ残して「覆う」感覚を作る
}
function clearDragStyles() {
  app.style.transform = '';
  app.style.opacity = '';
  app.style.boxShadow = '';
  app.style.background = '';
  app.style.borderRadius = '';
  app.style.overflow = '';
}
function resetAppDrag() {
  app.style.transition = 'transform .28s var(--ease-overshoot), opacity .28s var(--ease-out), box-shadow .28s var(--ease-out), border-radius .28s var(--ease-out)';   // 回弹过冲用 overshoot 小峰值（spring token 1.2 按拖动距离20%对整页过量）
  void app.offsetWidth;
  const bg = app.style.background;
  clearDragStyles();
  app.style.background = bg;   // 回弹动画期间保持上层不透明（动画结束再清），否则下层主页会从上层透出来
  setTimeout(() => { if (!sw || !sw.dragging) { app.style.transition = ''; app.style.background = ''; undragSubScroll(); hideHomeBehind(); clearDragCover(); } }, animMs(300));
}
/* 学習カード追従の弾回：松手で未満なら元の位置へ弹簧で戻す（確定時は back() が transform を引き継いで続行） */
function snapStudyFollowBack(touch) {
  const el = touch && touch.followEl;
  if (!el) return;
  el.style.transition = 'transform .28s var(--ease-overshoot), opacity .28s var(--ease-out)';
  void el.offsetWidth;
  el.style.transform = '';
  el.style.opacity = '';
  setTimeout(() => { if (!sw || sw.followEl !== el) el.style.transition = ''; }, animMs(310));
}
function snapFollowBack(touch) {
  // 分页条回弹（过冲）＋着色退回原ボタン；端では目標が無くても着色だけ戻す
  const strip = $('#pager-strip');
  if (strip) {
    strip.style.transition = 'transform .38s var(--ease-overshoot)';
    strip.style.transform = '';
    setTimeout(() => {
      strip.style.transition = '';
      strip.style.height = '';
      document.body.classList.remove('swiping');
      const pk = $('#pager-peek');
      if (pk && (!sw || !sw.following)) { pk.hidden = true; resetPagerClip(); }
    }, animMs(400));
  }
  const curKind = S.view === 'words' ? S.wkind : S.pendingKind;
  const stripW = strip ? strip.clientWidth : innerWidth;
  const p0 = touch ? Math.min(1, Math.abs(touch.dx) / Math.max(1, stripW)) : 0;
  if (p0 > 0) tweenTabPaint(curKind, touch ? touch.peekKind : null, p0, 0, touch && touch.dx < 0 ? 1 : -1).then(clearTabPaint);
  else document.body.classList.remove('swiping');
}
function swipeBackHome() {
  if (swipingBack) return;
  swipingBack = true;
  showHomeBehind();   // 学習中からの縁スワイプでは下層がまだ無いためここで用意する（子ページでは拖拽時に作成済み）
  const w = app.clientWidth || innerWidth;
  app.style.transition = 'transform .22s var(--ease-in), box-shadow .22s var(--ease-out)';   // 淡出しない：半透明の重なりが「弾回」ように見えるため不透明のまま滑らせる。退場は ease-in で加速
  void app.offsetWidth;
  app.style.transform = `translate3d(${document.documentElement.clientWidth || innerWidth}px,0,0)`;
  if (bgLayer) {   // 下層の視差（左へのずれ）を、上層が滑り出る間に同じ時間で戻しておく。戻さないと新ホームへの置き換えで右へ跳ねる
    bgLayer.style.transition = 'transform .22s var(--ease-in)';
    bgLayer.style.transform = 'translateX(0px)';
  }
  setTimeout(() => {
    // 不冻结 transition：到点时过渡可能还没跑完（慢动作缩放/掉帧），冻结会把子页面半截留在右缘，
    // 请求等待期间可见、落地时又被清掉——即「消失后弹回残影再闪一下」的根源。让它自己跑完停在屏外，
    // viewHome 落地渲染的同一任务里才清 transform 原子替换。
    app.style.transitionProperty = 'transform';   // 阴影立即消失（保留 transform 过渡不冻结）；不清则 boxShadow 淡出会在右缘闪一条
    app.style.boxShadow = '';
    undragSubScroll();
    clearDragCover();
    viewHome().catch(() => {
      swipingBack = false;
      app.style.opacity = '';
      clearDragStyles();
      clearDragCover();
      hideHomeBehind();
    });
  }, animMs(230));
}
