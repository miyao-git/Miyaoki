/* ホーム・学習記録・セッション開始（viewHome / viewActivity / startSession / go）。 */
/* ---------- ホーム ---------- */
/* GitHub 式热力图：直近26週，每天格子深浅表示当天学过的单词数（distinct 词数） */
function heatmapHTML(activity, endStr, activeDays) {
  if (!endStr) return '';
  const byDay = new Map((activity || []).map(a => [a.d, a.n]));
  const [ey, em, ed] = endStr.split('-').map(Number);
  const end = new Date(Date.UTC(ey, em - 1, ed));
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - end.getUTCDay() - 25 * 7);
  const weeks = [];
  let total = 0, prevMonth = -1, lastLabelW = -10;
  for (let w = 0; w < 26; w++) {
    const cells = [];
    let monthLabel = '';
    for (let d = 0; d < 7; d++) {
      const date = new Date(start);
      date.setUTCDate(start.getUTCDate() + w * 7 + d);
      const ds = date.toISOString().slice(0, 10);
      if (d === 0) {
        const m = date.getUTCMonth();
        // 月标签至少隔 3 周再放：月初正好落在首周时两个标签会叠在一起
        if (m !== prevMonth && w - lastLabelW >= 3) { monthLabel = `${m + 1}月`; lastLabelW = w; }
        prevMonth = m;
      }
      if (date > end) { cells.push(`<i class="fut" style="grid-column:${w + 2};grid-row:${d + 1}"></i>`); continue; }
      const n = byDay.get(ds) || 0;
      total += n;
      const lv = n === 0 ? 0 : n < 10 ? 1 : n < 25 ? 2 : n < 45 ? 3 : 4;
      cells.push(`<i class="l${lv}${ds === endStr ? ' today' : ''}" style="grid-column:${w + 2};grid-row:${d + 1}" title="${ds}: ${n}語"></i>`);
    }
    weeks.push({ cells: cells.join(''), monthLabel });
  }
  const wd = ['', '月', '', '水', '', '金', ''];
  // 最大連続は熱力図の範囲（直近182日）の中で数える。累計はサーバの全期間分（active_days）
  let streak = 0, run = 0, prevT = null;
  for (const a of activity || []) {
    const t = Date.parse(`${a.d}T00:00:00Z`);
    run = prevT !== null && t - prevT === 86400000 ? run + 1 : 1;
    streak = Math.max(streak, run);
    prevT = t;
  }
  return `
    <div class="heat-head"><span>学習記録</span><span class="dim small">直近26週・${total}語${ic('back')}</span></div>
    <div class="heat-inner">
      <div class="heat-months">${weeks.map(w => `<span>${w.monthLabel}</span>`).join('')}</div>
      <div class="heat-body" role="img" aria-label="直近26週で${total}語を学習">
        ${wd.map((d, i) => `<span style="grid-row:${i + 1}">${d}</span>`).join('')}
        ${weeks.map(w => w.cells).join('')}
      </div>
    </div>
    <div class="heat-subrow">
      ${activeDays != null ? `<span class="dim small">累計 ${activeDays}日 ・ 最大連続 ${streak}日</span>` : '<span></span>'}
      <span class="heat-legend"><span>少ない</span><i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><span>多い</span></span>
    </div>`;
}

function sessionCounts(h, resumable) {
  // ボタンの枚数は実際に組まれる見込み枚数（session() と同じ切り方）：到期の復習を上限分入れ、
  // 残りを今日の新規名額で埋める。固定の session_size を出すと「15枚やらないと」と誤解する。
  const nothing = h.due === 0 && h.new_left === 0 && !resumable;
  const revN = Math.min(h.due, h.settings.session_size, h.review_left ?? h.settings.session_size);
  let nextN = revN + Math.min(h.settings.session_size - revN, h.new_left);
  if (!nextN && h.due) nextN = h.settings.session_size;  // 復習上限で0枚になる場合は extra（上限無視）で組み直す
  return { nothing, nextN };
}

function fitHeatmap() {
  // 図例のセルを熱力図の実際のセルと同サイズにする（セル幅は画面幅で変わるため描画後に測る）
  const sync = () => {
    const heatCell = document.querySelector('.heat-card .heat-body i');
    if (!heatCell) return;
    const cs = heatCell.getBoundingClientRect().width;
    document.querySelectorAll('.heat-legend i').forEach(el => { el.style.width = `${cs}px`; el.style.height = `${cs}px`; });
  };
  sync();
  requestAnimationFrame(sync);   // フォント適用で幅が変わる場合に備え、次フレームでもう一度合わせる
}
addEventListener('resize', () => { if (S.view === 'home') fitHeatmap(); });

let actObserver = null, actLoading = false;

async function viewActivity() {
  S.view = 'activity';
  setMode(false, true);
  if (actObserver) { actObserver.disconnect(); actObserver = null; }
  const skel = `<div class="set-skel" aria-hidden="true"><div class="skel"></div><div class="skel short"></div><div class="skel"></div><div class="skel"></div><div class="skel short"></div></div><div class="pageload"><i class="spin"></i></div>`;
  app.innerHTML = `${subTopbar('学習記録')}<div class="subscroll">${skel}</div>`;
  app.querySelector('[data-go]').onclick = () => viewHome();
  playEnter('fwd');
  let r;
  try { r = await api('/api/activity?offset=0&limit=30'); }
  catch (e) {
    if (S.view !== 'activity') return;
    app.innerHTML = `${subTopbar('学習記録')}<div class="subscroll"><div class="empty-state">読み込みに失敗しました</div></div>`;
    app.querySelector('[data-go]').onclick = () => viewHome();
    return;
  }
  if (S.view !== 'activity') return;   // 加载中に戻った場合は描き直さない
  let nextOffset = r.next_offset;
  // cloze（穴埋め）仅用于显示背词记录里的旧数据
  const modeLabels = { kanji: '漢字', reading: '読み', audio: '聴解', cloze: '穴埋め' };
  const modeOrder = ['kanji', 'reading', 'audio'];
  const itemHTML = d => {
    const [y, m, dd] = d.date.split('-').map(Number);
    const wd = ['日', '月', '火', '水', '木', '金', '土'][new Date(Date.UTC(y, m - 1, dd)).getUTCDay()];
    const mins = Math.round((d.duration_ms || 0) / 60000);
    const dur = d.duration_n ? (mins >= 1 ? `学習時間 約 ${mins} 分` : '学習時間 1 分未満') : null;
    const modeText = [...modeOrder.filter(k => d.by_mode[k]), ...Object.keys(d.by_mode).filter(k => !modeOrder.includes(k))]
      .map(k => `${modeLabels[k] || k} ${d.by_mode[k]}`).join('・');
    const rates = [[1, '忘れた', 'r1'], [2, 'むずかしい', 'r2'], [3, 'できた', 'r3'], [4, 'かんたん', 'r4']]
      .map(([k, label, cls]) => `<span><i class="rate-dot ${cls}"></i>${label} ${d.by_rating[k] || 0}</span>`).join('');
    return `<section class="tl-day">
      <div class="tl-rail"><i class="tl-dot"></i></div>
      <div class="tl-body">
        <div class="tl-date">${y}年${m}月${dd}日（${wd}）${d.date === studyDayKey() ? '<span class="tl-today">今日</span>' : ''}</div>
        <div class="tl-stats">
          <div class="tl-stat"><b>${d.distinct_words}</b><span>学習した単語</span></div>
          <div class="tl-stat"><b>${d.new_words}</b><span>新規</span></div>
          <div class="tl-stat"><b>${d.existing_words || 0}</b><span>復習</span></div>
        </div>
        <div class="tl-sub">${rates}</div>
        <div class="tl-sub"><span>${modeText}</span>${dur ? `<span>${dur}</span>` : ''}</div>
      </div>
    </section>`;
  };
  app.innerHTML = `
    ${subTopbar('学習記録')}
    <div class="subscroll"><div class="dim small tl-summary">記録のある日 ${r.total} 日</div>
    ${r.days.length ? `<div class="tl" id="tl-list">${r.days.map(itemHTML).join('')}</div>${nextOffset < r.total ? '<div id="tl-sentinel" class="pageload" style="padding:16px 0"><i class="spin"></i></div>' : ''}` : '<div class="empty-state">まだ記録がありません</div>'}</div>`;
  app.classList.add('content-in');   // 骨架屏からの落着き（容器のみ淡入）
  app.querySelector('[data-go]').onclick = () => viewHome();
  wireSubScroll();
  // 下滑渐进式加载：sentinel 接近视口时拉下一批追加（同単語一覧的节奏）
  const sentinel = $('#tl-sentinel');
  if (sentinel) {
    actObserver = new IntersectionObserver(entries => {
      if (!entries[0].isIntersecting || actLoading) return;
      actLoading = true;
      (async () => {
        try {
          const nr = await api(`/api/activity?offset=${nextOffset}&limit=30`);
          if (S.view !== 'activity') return;
          nextOffset = nr.next_offset;
          $('#tl-list').insertAdjacentHTML('beforeend', nr.days.map(itemHTML).join(''));
          if (nextOffset >= nr.total) { sentinel.remove(); actObserver.disconnect(); }
        } catch {}
        finally { actLoading = false; }
      })();
    }, { root: sentinel.closest('.subscroll'), rootMargin: '800px' });
    actObserver.observe(sentinel);
  }
}

/* ホームのモジュール標題を子ページのトップバー標題へ引き継ぐ浮層クローン。
   クリック同期フレームで標題を捕まえ、遷移先の h1 が現れて整頁滑入が落着いてからそこへ FLIP する。
   データ取得が遅い間もホームの位置に留まるので、画面が空に替わっても標題の所在が途切れない。 */
function carryTitle(titleEl, view) {
  if (!titleEl || matchMedia('(prefers-reduced-motion: reduce)').matches) { go(view); return; }
  const rect = titleEl.getBoundingClientRect();
  const cs = getComputedStyle(titleEl);
  const clone = document.createElement('div');
  clone.className = 'title-carry';
  clone.textContent = titleEl.textContent;
  clone.style.cssText = `position:fixed;z-index:60;pointer-events:none;left:${rect.left}px;top:${rect.top}px;margin:0;padding:0;white-space:nowrap;transform-origin:top left;font-size:${cs.fontSize};font-weight:${cs.fontWeight};line-height:${cs.lineHeight};color:${cs.color};letter-spacing:${cs.letterSpacing};`;
  document.body.appendChild(clone);
  go(view);
  const t0 = performance.now();
  const wait = () => {
    if (!clone.isConnected) return;
    const h1 = document.querySelector('.topbar h1');
    if (!h1) {
      if (performance.now() - t0 < 2500) requestAnimationFrame(wait);
      else clone.remove();
      return;
    }
    setTimeout(() => {
      if (!clone.isConnected) return;
      const tr = h1.getBoundingClientRect();
      const s = parseFloat(getComputedStyle(h1).fontSize) / parseFloat(cs.fontSize);
      clone.style.transition = 'transform .28s var(--ease-out-strong)';
      clone.style.transform = `translate(${tr.left - rect.left}px,${tr.top - rect.top}px) scale(${s})`;
      setTimeout(() => { clone.style.transition = 'opacity .1s var(--ease-out)'; clone.style.opacity = '0'; }, animMs(200));
      setTimeout(() => clone.remove(), animMs(320));
    }, animMs(360));
  };
  requestAnimationFrame(wait);
}

async function viewHome(playDoneMark) {
  document.querySelectorAll('.title-carry').forEach(el => el.remove());   // 標題クローンの残骸をホームへ持ち越さない
  const prev = S.view;
  const back = prev !== 'home';   // 他の画面から戻る場合は左から入ってくる
  S.view = 'home';
  S.wq = ''; S.wkind = 'all'; S.witems = []; S.wsel = null;   // 离开单词一覧时清掉搜索与筛选
  S.scrollByKind = {}; S.pendScrollByKind = {}; S.wRenderedKind = null; S.pendRenderedKind = null; S.switchSnap = null;   // 子页面内的滚动进度记忆只活在本页内，回主页即清
  app.onclick = null;   // 外壳的类名要等渲染首页时才拆（见下方 setMode）：先拆的话，接口返回前学习页会塌成半屏状态闪一下
  const hadBg = !!bgLayer;   // 右滑中に下へ敷いた旧ホーム（スワイプ帰り）。transform 維持の分岐に使うため fetch 前に判定する
  if (!hadBg) { app.style.transform = ''; app.style.transition = ''; }   // 筛选跟手滑动中断时残った変形を持ち越さない（スワイプ帰りは画面外に維持し落地で戻す）
  const h = await api('/api/home');
  S.sessionSize = h.settings.session_size;
  S.dayStartHour = h.settings.day_start_hour;
  applyTheme(h.settings.theme || '', true);
  S.activityEnd = h.activity_end;   // 服务端按 day_start_hour 切好的学习日，续学有效期以它为准（不用客户端自然日）
  const resumable = loadSessionSnapshot();
  const { nothing, nextN } = sessionCounts(h, resumable);
  // 单词模块数据条：分母只取学習済み，用最后评分 1-4 分段（色は --heat1-4 の主题色階調）
  const rc = h.rating_counts || {};
  const learnedN = h.learned ?? [1,2,3,4].reduce((a, r) => a + (rc[r] || 0), 0);
  const ratingSegs = [[1, '忘れた'], [2, 'むずかしい'], [3, 'できた'], [4, 'かんたん']].filter(([r]) => rc[r] > 0);
  // 子ページから戻るときは旧ページを層として残し、ホームを下に敷いてから層を右へ滑らせる。
  // 右滑帰りは既に旧ページが滑り出た後なので層は作らず、ホーム側の入場で足りる。
  if (hadBg) hideHomeBehind();   // 新ホームを描く前に外す（下層の複製とIDが重なり #start を取り違えるため）
  const popLayer = back && !swipingBack && (SUB_VIEWS.includes(prev) || prev === 'study' || prev === 'done') ? snapshotLayer() : null;
  setMode(false, false, true);
  app.innerHTML = `
    <div class="home-head">
      <h1>Miyaoki</h1>
      <div class="head-btns">
        <button class="gear-btn head-pending" data-go="pending" aria-label="補充待ち" title="補充待ち">${ic('inbox')}</button>
        <button class="gear-btn" data-go="settings" aria-label="設定" title="設定">${ic('gear')}</button>
      </div>
    </div>
    <div class="home-main">
    <section class="startcard">
      ${nothing ? `<div class="done-box">
        <div class="done-line">${doneMarkHTML(!!playDoneMark)}<span>今日の学習は完了</span></div>
        <div class="dim done-sub">新規 ${h.new_today}・復習 ${h.reviews_today}</div>
      </div>` : `<div class="today">
        <div><b>${h.due}</b><span>復習待ち</span></div>
        <div><b>${h.new_left}</b><span>新規の残り</span></div>
      </div>`}
      <button class="primary" id="start">
        ${resumable ? `続きから（あと ${resumable.cards.length - resumable.i} 枚）`
                    : nothing ? 'もう 1 セット' : `スタート（${nextN} 枚）`}
      </button>
      ${resumable ? '<button class="ghost" id="start-fresh" style="display:block;width:min(76%,300px);margin:8px auto 0">新しいセットを始める</button>' : ''}
      ${nothing ? '' : `<div class="dim progress-line"><span>新規 ${h.new_today} / ${h.settings.new_per_day}</span><span>復習 ${h.reviews_today} / ${h.settings.review_cap}</span></div>`}
    </section>
    <div class="heat-card" role="button" tabindex="0" aria-label="学習記録を開く">${heatmapHTML(h.activity, h.activity_end, h.active_days)}</div>
    <section class="words-module" role="button" tabindex="0" aria-label="単語一覧を開く">
      <div class="words-head"><span class="words-title">単語一覧</span><span class="dim small">全 ${h.total_words} 語${ic('back')}</span></div>
      ${learnedN ? `<div class="dim small learned-sub">学習済み ${learnedN} 語の内訳</div>
      <div class="learned-bar">${ratingSegs.map(([r]) => `<i style="flex:${rc[r]};background:var(--heat${r})"></i>`).join('')}</div>
      <div class="learned-legend">${ratingSegs.map(([r, label]) => `<span><i style="background:var(--heat${r})"></i>${label} ${rc[r]}</span>`).join('')}</div>` : ''}
    </section>
    </div>`;
  clearDragStyles(); app.style.transition = '';   // 落地の瞬間に旧ページの位移と拖拽残留スタイルを戻す（描画と同一タスクで原子的に）
  $('#start').onclick = e => act(e.currentTarget, () => resumable ? resumeSession(resumable) : startSession());
  const freshBtn = $('#start-fresh');
  if (freshBtn) freshBtn.onclick = e => act(e.currentTarget, async () => {
    localStorage.removeItem(SESSION_KEY);
    await startSession();
  });
  app.querySelectorAll('[data-go]').forEach(b => {   // 待补充图标不走 act() 忙碌态：点击直接进骨架页（图标旁转圈很怪）
    b.onclick = b.classList.contains('head-pending') ? () => go('pending') : e => act(e.currentTarget, () => go(b.dataset.go));
  });
  const heatCard = $('.heat-card');
  const openHeat = () => carryTitle(heatCard.querySelector('.heat-head span'), 'activity');
  heatCard.onclick = openHeat;
  heatCard.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openHeat(); } };
  const wordsModule = $('.words-module');
  const openWords = () => carryTitle(wordsModule.querySelector('.words-title'), 'words');
  wordsModule.onclick = openWords;
  wordsModule.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openWords(); } };
  fitHeatmap();
  // 右滑返回の背景用にここで複製する（図例・曜日列の実寸調整が済んだ状態をキャッシュしないと、
  // 落地時に新ホームへ替わった瞬間だけ図例が大きくなったり曜日が動いたりする）
  S.homeHTML = app.innerHTML;
  // 预取下一组：点「スタート」时不用等（弱网下每次请求都要几百毫秒）。有未完成的组时不用预取。
  S.prefetch = resumable ? null : api(`/api/session?n=${h.settings.session_size}`).catch(() => null);
  // 连点标题 5 次开关调试面板
  let taps = 0, tapTimer;
  $('h1').onclick = () => {
    taps++;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => { taps = 0; }, 1500);
    if (taps >= 5) {
      taps = 0;
      const on = debugOn();
      localStorage.setItem('monokakido_debug', on ? '0' : '1');
      if (!on) ensureDbgOverlay();
      toast(on ? 'デバッグ表示 OFF' : 'デバッグ表示 ON');
    }
  };
  if (swipingBack) { swipingBack = false; app.style.opacity = ''; }   // 右滑返回の待ち時間中は不可見だった分を戻す
  if (popLayer) popOut(popLayer); else if (back && !hadBg) playEnter('back');   // 下に旧ホームが見えていた帰りは、新ホームが同じ位置に置き換わるだけ
}

/* 学習セットの途中状態を localStorage に保存し、アプリを閉じても／ホームに戻っても続きから再開できる。
   有効なのは保存した学习日当日まで：跨天后额度与到期状态都重置了，旧组直接作废、重新开一组。 */
function studyDayKey(d = new Date()) {
  const x = new Date(d);
  x.setHours(x.getHours() - (S.dayStartHour ?? 4));
  const p = n => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}
function saveSession() {
  if (!S.cards || S.i >= S.cards.length) { localStorage.removeItem(SESSION_KEY); return; }
  if (!S.i) { localStorage.removeItem(SESSION_KEY); return; }   // まだ1枚も進んでいない組は記録しない（巻き戻して0枚に戻った場合も残快照を消す）
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      v: 1, at: Date.now(), day: S.activityEnd || studyDayKey(), view: S.view, cards: S.cards, i: S.i,
      done: S.done || [], revIdx: S.revIdx || 0, layer: S.layer || 0, skipped: [...(S.skipped || [])],
      savedLayer: S.savedLayer || 0, dueLeft: S.dueLeft || 0,
    }));
  } catch {}
}
function loadSessionSnapshot() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || !Array.isArray(s.cards) || !s.cards.length || s.i <= 0 || s.i >= s.cards.length) throw 0;   // 零進度の旧快照も作废
    if (s.day !== (S.activityEnd || studyDayKey())) throw 0;   // 跨学习日作废（切分点以设置与服务端为准）
    return s;
  } catch { localStorage.removeItem(SESSION_KEY); return null; }
}
function resumeSession(snap) {
  S.cards = snap.cards;
  S.i = snap.i;
  S.done = snap.done || [];
  S.revIdx = S.done.length;
  S.skipped = new Set(snap.skipped || []);
  S.savedLayer = snap.layer || 0;
  S.dueLeft = snap.dueLeft || 0;
  renderCard(true);   // 旧版の review 表示で保存された快照も、現在のカードから再開する
  S.t0 = Date.now();
}
document.addEventListener('pagehide', saveSession);

async function startSession() {
  if (!S.sessionSize) {
    const h0 = await api('/api/home');
    S.sessionSize = h0.settings.session_size;
    S.dayStartHour = h0.settings.day_start_hour;
  }
  const n = S.sessionSize;
  let r = (S.prefetch && await S.prefetch) || await api(`/api/session?n=${n}`);
  S.prefetch = null;
  // 今天的额度用完了就无视上限再来一组
  if (!r.cards.length) r = await api(`/api/session?n=${n}&extra=1`);
  if (!r.cards.length) return toast('カードがありません');
  S.cards = r.cards;
  S.i = 0;
  S.done = [];        // 已评分的卡片（返回时按此回退进度）
  S.skipped = new Set();   // 操作中にアーカイブして飛ばしたカードの位置
  S.revIdx = 0;
  S.savedLayer = 0;
  S.dueLeft = r.due_left;
  S._lastPct = null;   // 進捗バーは旧組の残量を持ち越さない
  enterFwd = true;
  renderCard(false, false, 2);
  playEnter('fwd');   // ホーム→学習の入場（カード側は card-in-first が遅れて落着く）
}

function go(view) {
  enterFwd = view !== 'home';   // 子ページへ進むときだけ右からの入場を予約する
  if (view === 'pending') return viewPending(S.pendingKind);
  if (view === 'activity') return viewActivity();
  if (view === 'settings') return viewSettings();
  if (view === 'words') return viewWords();
  viewHome();
}
