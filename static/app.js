/* 単語帳フロント：フレームワークなし、ビューは ホーム / 学習 / 補充待ち / 報告 / 設定 */
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
// 改前端代码时 +1：index.html 里的资源地址和 service worker 注册地址都带版本号，
// 手机上不会拿到缓存里的旧文件。设置页和调试面板会显示它。
const APP_VERSION = 'v7';
const S = { view: 'home', cards: [], i: 0, layer: 0, t0: 0, pendingKind: 'no_dict' };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, opts) {
  busy(true);
  try {
    const r = await fetch(path, {
      headers: { 'content-type': 'application/json' },
      ...opts,
      body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  } finally {
    busy(false);
  }
}

/* ---------- 加载指示（统一）----------
   顶部细条：任何请求在跑都亮。
   页面转圈：视图切换超过 150ms 才出现（快网下不闪）。
   按钮忙：点下去立刻禁用 + 转圈，防连点——公网 500ms 延迟下尤其重要。 */
let busyN = 0, barHide, pageTimer, pageSafety;

function busy(on) {
  busyN = Math.max(0, busyN + (on ? 1 : -1));
  const bar = $('#loadbar');
  if (!bar) return;
  if (busyN > 0) {
    clearTimeout(barHide);
    bar.classList.add('on');
  } else {
    barHide = setTimeout(() => bar.classList.remove('on'), 250);
  }
}

function pageLoading(on) {
  clearTimeout(pageTimer);
  clearTimeout(pageSafety);
  const old = document.querySelector('.pageload');
  if (old) old.remove();
  if (!on) return;
  pageTimer = setTimeout(() => {
    app.insertAdjacentHTML('beforeend', '<div class="pageload"><i class="spin"></i></div>');
    pageSafety = setTimeout(() => pageLoading(false), 10000);   // 请求挂住也不会一直转
  }, 150);
}

async function act(btn, fn) {
  if (btn) { btn.classList.add('busy'); btn.disabled = true; }
  try { return await fn(); }
  finally { if (btn) { btn.classList.remove('busy'); btn.disabled = false; } }
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 1800);
}

/* ---------- 描画パーツ ---------- */
const rubyHTML = segs => segs.map(s =>
  s.r ? `<ruby>${esc(s.t)}<rt>${esc(s.r)}</rt></ruby>` : esc(s.t)).join('');

const tokensHTML = (tokens, text) => tokens
  ? tokens.map(t => t.reading ? `<ruby>${esc(t.text)}<rt>${esc(t.reading)}</rt></ruby>` : esc(t.text)).join('')
  : esc(text);

const MODE_LABEL = { kanji: '漢字', reading: '読み', audio: '聴解' };
const LAYER_LABEL = { word: '表記', examples: '例文', jpn: '日本語の意味', zh: '中国語の意味' };

function exampleHTML(e) {
  let html;
  const m = e.matched;
  const p = m ? e.ja.indexOf(m) : -1;
  html = p >= 0
    ? esc(e.ja.slice(0, p)) + `<mark>${esc(m)}</mark>` + esc(e.ja.slice(p + m.length))
    : esc(e.ja);
  const btn = e.audio ? `<button class="small ghost" data-play="/${e.audio}">🔊</button>` : '';
  return `<div class="example">${html}${btn}</div>`;
}

function sensesHTML(senses) {
  return senses.map((s, i) => `
    <div class="sense"><span class="dim">${i + 1}.</span>
      ${(s.pos || []).map(p => `<span class="pos">${esc(p)}</span>`).join('')}
      ${esc((s.zh || []).join('；'))}
      ${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}
    </div>`).join('');
}

function extrasHTML(e) {
  if (!e) return '';
  const out = [];
  if (e.variant_note) {
    const v = e.variant_note;
    out.push(`<div><span class="k">表記</span> ` +
      (v.forms || []).map(f => `<b>${esc(f.form)}</b>：${esc(f.note)}`).join('<br>') +
      (v.recommend ? `<br><span class="k">推奨</span> ${esc(v.recommend)}` : '') + `</div>`);
  }
  if (e.verb_pairs && e.verb_pairs.length) {
    out.push(e.verb_pairs.map(p => `<div><span class="k">自他</span> ` +
      `${esc(p.vi_display)}（${esc(p.vi_example)}）／${esc(p.vt_display)}（${esc(p.vt_example)}）` +
      (p.note ? `<br>${esc(p.note)}` : '') + `</div>`).join(''));
  }
  if (e.relations && e.relations.items) {
    out.push(`<div><span class="k">類義</span> ` + e.relations.items.map(it =>
      `<b>${esc(it.word)}</b>${it.reading ? `（${esc(it.reading)}）` : ''}` +
      `${it.formality ? `[${esc(it.formality)}]` : ''}：${esc(it.note || '')}`).join('<br>') +
      (e.relations.summary ? `<br><span class="k">まとめ</span> ${esc(e.relations.summary)}` : '') + `</div>`);
  }
  if (e.contrast && e.contrast.length) {
    out.push(e.contrast.map(c => `<div><span class="k">対訳</span> 「${esc(c.cn)}」→ ` +
      `<b>${esc(c.ja)}</b>${c.reading ? `（${esc(c.reading)}）` : ''}` +
      `${c.register ? `[${esc(c.register)}]` : ''}：${esc(c.note || '')}` +
      (c.collocation ? `<br><span class="k">連語</span> ${esc(c.collocation)}` : '') + `</div>`).join(''));
  }
  if (!out.length) return '';
  return `<details><summary>もっと見る（使い分け・自他・対訳）</summary><div class="extra">${out.join('')}</div></details>`;
}

/* ---------- 音声 ---------- */
let audioEl;
function play(src) {
  if (!src) return;
  if (!audioEl) audioEl = new Audio();
  audioEl.src = src;
  audioEl.play().catch(() => {});
}

// 预取当前卡的音频（单词 + 第一条例句），揭示时不用等网络。
// 留几个引用在数组里，否则元素被回收会掐掉预取。
const preloaded = [];
function preloadAudio(c) {
  [c.audio, c.examples[0] && c.examples[0].audio].forEach(a => {
    if (!a) return;
    const el = new Audio();
    el.preload = 'auto';
    el.src = '/' + a;
    preloaded.push(el);
    if (preloaded.length > 8) preloaded.shift();
  });
}

/* ---------- 调试：?debug=1 或在首页连点标题 5 次开启（PWA 里没有地址栏） ---------- */
const debugOn = () => new URLSearchParams(location.search).has('debug')
  || localStorage.getItem('monokakido_debug') === '1';
function debugPanel() {
  if (!debugOn()) return '';
  const p = document.createElement('div');
  p.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:100dvh';
  document.body.appendChild(p);
  const dvh = p.offsetHeight;
  p.style.height = '100vh';
  const vh = p.offsetHeight;
  p.style.height = 'auto';
  p.style.paddingBottom = 'env(safe-area-inset-bottom)';
  const sab = parseFloat(getComputedStyle(p).paddingBottom) || 0;
  p.style.paddingBottom = '0';
  p.style.paddingTop = 'env(safe-area-inset-top)';
  const sat = parseFloat(getComputedStyle(p).paddingTop) || 0;
  p.remove();
  const bar = document.querySelector('.bottombar');
  const r = bar ? bar.getBoundingClientRect() : null;
  const appEl = document.querySelector('#app');
  const lines = [
    `build ${APP_VERSION}`,
    `innerHeight ${window.innerHeight}`,
    `clientHeight ${document.documentElement.clientHeight}`,
    `visualViewport ${window.visualViewport ? Math.round(window.visualViewport.height) : '-'}`,
    `100dvh ${dvh} / 100vh ${vh}`,
    `safe-area top ${sat} / bottom ${sab}`,
    `bar bottom ${r ? Math.round(r.bottom) : '-'} / top ${r ? Math.round(r.top) : '-'}`,
    `app h ${appEl ? Math.round(appEl.getBoundingClientRect().height) : '-'}`,
    `body h ${Math.round(document.body.getBoundingClientRect().height)}`,
    `screen ${screen.height} dpr ${window.devicePixelRatio}`,
    `standalone ${navigator.standalone === true}`,
  ];
  return `<div class="dbg">${lines.join('<br>')}</div>`;
}

/* ---------- 视图切换：学习页锁住整页滚动，其余页面正常滚动 ---------- */
function setMode(study) {
  app.className = study ? 'study' : '';
  document.documentElement.classList.toggle('studymode', study);
  document.body.classList.toggle('studymode', study);
  if (!study) app.onclick = null;   // 学习页的「点空白披露」不能带到别的页面
}

/* ---------- ホーム ---------- */
async function viewHome() {
  S.view = 'home';
  setMode(false);
  pageLoading(true);
  const h = await api('/api/home');
  S.sessionSize = h.settings.session_size;
  const nothing = h.due === 0 && h.new_left === 0;
  app.innerHTML = `
    <h1>単語帳</h1>
    <div class="card startcard">
      <div class="today">
        <div><b>${h.due}</b><span>復習待ち</span></div>
        <div><b>${h.new_left}</b><span>新規の残り</span></div>
      </div>
      <button class="primary" id="start">
        ${nothing ? '上限を無視してもう 1 セット' : `スタート（${h.settings.session_size} 枚）`}
      </button>
      <div class="dim small progress-line">新規 ${h.new_today} / ${h.settings.new_per_day}　・　復習 ${h.reviews_today} / ${h.settings.review_cap}　・　未学習 ${h.new_total} 語　・　学習 ${h.active_days} 日</div>
    </div>
    <div class="nav">
      <button data-go="pending">補充待ち<br><b>${h.pending_total}</b></button>
      <button data-go="feedback">報告<br><b>${h.open_feedback}</b></button>
      <button data-go="words">単語一覧<br><b>${h.total_words}</b></button>
      <button data-go="settings">設定</button>
    </div>`;
  $('#start').onclick = e => act(e.currentTarget, () => startSession());
  app.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
  // 预取下一组：点「スタート」时不用等（弱网下每次请求都要几百毫秒）
  S.prefetch = api(`/api/session?n=${h.settings.session_size}`).catch(() => null);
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
      toast(on ? 'デバッグ表示 OFF' : 'デバッグ表示 ON');
    }
  };
  pageLoading(false);
}

async function startSession() {
  pageLoading(true);
  const n = S.sessionSize || (await api('/api/home')).settings.session_size;
  let r = (S.prefetch && await S.prefetch) || await api(`/api/session?n=${n}`);
  S.prefetch = null;
  // 今天的额度用完了就无视上限再来一组
  if (!r.cards.length) r = await api(`/api/session?n=${n}&extra=1`);
  if (!r.cards.length) { pageLoading(false); return toast('カードがありません'); }
  S.cards = r.cards;
  S.i = 0;
  S.done = [];        // 已评分的卡片，回看用
  S.revIdx = 0;       // 回看游标，等于 S.done.length 时表示不在回看
  S.savedLayer = 0;
  S.dueLeft = r.due_left;
  renderCard();
  pageLoading(false);
}

function go(view) {
  if (view === 'pending') return viewPending(S.pendingKind);
  if (view === 'feedback') return viewFeedback();
  if (view === 'settings') return viewSettings();
  if (view === 'words') return viewWords();
  viewHome();
}

/* ---------- 学習 ---------- */
function layersOf(c) {
  const L = [{ key: 'word' }];
  if (c.examples.length) L.push({ key: 'examples' });
  if (c.jpn_defs.length) L.push({ key: 'jpn' });
  if (c.senses.length) L.push({ key: 'zh' });
  return L;
}

function questionHTML(c) {
  // 同音/同字撞车时后端给一句例句提示（目标词换成读音，不露汉字）
  const hint = c.hint ? `<div class="qhint">💡 ${esc(c.hint)}</div>` : '';
  if (c.mode === 'audio') {
    return `<div class="big">🔊</div><div class="sub">発音を聞いて答える</div>
            <button class="small ghost" data-play="/${c.audio}">もう一度</button>${hint}`;
  }
  if (c.mode === 'kanji') return `<div class="big">${esc(c.primary_form)}</div><div class="sub">読みと意味は？</div>${hint}`;
  // 异读合并过的词，提示把两个读音都列出来，答哪个都算对
  const rd = [c.reading, ...(c.alt_readings || []).map(a => a.r)].filter(Boolean).join('／');
  return `<div class="big">${esc(rd)}</div><div class="sub">漢字と意味は？</div>${hint}`;
}

function layerHTML(c, key) {
  if (key === 'word') {
    // open_jtalk 对纯假名的 TTS 文本不给振假名，这时退回「汉字 + 读音」，
    // 否则表记层会只显示假名（くにざかい 而不是 国境）
    const rb = c.ruby || [];
    const body = rb.some(s => s.r) ? rubyHTML(rb)
      : c.has_kanji ? `<ruby>${esc(c.primary_form)}<rt>${esc(c.reading)}</rt></ruby>`
      : esc(c.reading || c.primary_form);
    const alts = (c.alt_readings || []).map(a =>
      `<div class="reading">${esc(a.r)} ${a.audio ? `<button class="small ghost" data-play="/${a.audio}">🔊</button>` : ''}</div>`).join('');
    return `<div class="card layer">
      <div class="wordline">${body}</div>
      <div class="reading">${esc(c.reading)} ${c.audio ? `<button class="small ghost" data-play="/${c.audio}">🔊</button>` : ''}</div>
      ${alts}
      <div class="row wrap" style="justify-content:center;margin-top:6px">
        ${c.jlpt ? `<span class="chip">${esc(c.jlpt)}</span>` : ''}
        ${c.freq_rank ? `<span class="chip">頻度 ${c.freq_rank}</span>` : ''}
        ${c.is_new ? '<span class="chip">新規</span>' : `<span class="chip">学習 ${c.reps} 回</span>`}
      </div></div>`;
  }
  if (key === 'examples') {
    return `<div class="card layer"><h2>例文</h2>${c.examples.map(exampleHTML).join('')}</div>`;
  }
  if (key === 'jpn') {
    return `<div class="card layer"><h2>日本語の意味</h2>` +
      c.jpn_defs.map((d, i) =>
        `<div class="jpn-def"><span class="dim">${i + 1}.</span> ${tokensHTML(d.tokens, d.text)}</div>`).join('') + `</div>`;
  }
  if (key === 'zh') {
    return `<div class="card layer"><h2>中国語の意味</h2>${sensesHTML(c.senses)}${extrasHTML(c.extras)}</div>`;
  }
  return '';
}

/* 顶栏：学習中と見直し中で表示する位置だけ違う */
function topbarHTML(c, idx, total, pct, modeLabel) {
  return `
    <div class="topbar">
      <button class="small ghost" id="quit">‹ ホーム</button>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <span class="dim small">${idx + 1}/${total}</span>
      <span class="chip mode">${modeLabel}</span>
      <button class="small ghost" id="flag">⚑</button>
      <button class="small ghost" id="more">⋯</button>
    </div>`;
}

function hintText(c) {
  const layers = layersOf(c);
  return S.layer >= layers.length
    ? 'すべて表示済み'
    : `画面をタップで次へ：${LAYER_LABEL[layers[S.layer].key]}`;
}

function bindCard(c) {
  $('#quit').onclick = () => viewHome();
  $('#flag').onclick = e => { e.stopPropagation(); openFeedback(c); };
  $('#more').onclick = e => { e.stopPropagation(); openMore(c); };
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = e => {
    e.stopPropagation(); play(b.dataset.play);
  });
  app.querySelectorAll('[data-rate]').forEach(b => b.onclick = e => {
    e.stopPropagation(); act(b, () => rate(+b.dataset.rate));
  });
  // 空白でもカードでも、次の層を出す（ボタン・リンク・details・顶栏・底栏は除く）
  app.onclick = e => {
    if (S.swiped) return;   // スワイプ直後のクリックはタップ扱いしない
    if (e.target.closest('button, a, summary, details, input, textarea, select, .topbar, .bottombar')) return;
    nextLayer();
  };
}

function renderCard(resume) {
  S.view = 'study';
  setMode(true);
  const c = S.cards[S.i];
  S.layer = resume ? (S.savedLayer || 0) : 0;
  if (!resume) S.t0 = Date.now();
  const layers = layersOf(c);
  app.innerHTML = `
    ${topbarHTML(c, S.i, S.cards.length, Math.round((S.i / S.cards.length) * 100), MODE_LABEL[c.mode] || c.mode)}
    <div class="scroller" id="scroller">
      <div class="question card">${questionHTML(c)}</div>
      ${layers.slice(0, S.layer).map(l => layerHTML(c, l.key)).join('')}
    </div>
    <div class="bottombar">
      <div class="hint" id="hint">${hintText(c)}</div>
      <div class="rates">
        <button class="r1" data-rate="1">忘れた</button>
        <button class="r2" data-rate="2">むずかしい</button>
        <button class="r3" data-rate="3">できた</button>
        <button class="r4" data-rate="4">かんたん</button>
      </div>
    </div>`;
  bindCard(c);
  if (debugOn()) app.insertAdjacentHTML('beforeend', debugPanel());
  const sc = $('#scroller');
  if (sc) sc.scrollTop = resume ? sc.scrollHeight : 0;
  if (!resume) {
    preloadAudio(c);
    if (c.mode === 'audio' && c.audio) play('/' + c.audio);
  }
}

/* 層は足すだけ。全部描き直すと、既に出た層まで fade が再生されてチラつく。 */
function nextLayer() {
  if (S.view !== 'study') return;
  const c = S.cards[S.i];
  const layers = layersOf(c);
  if (S.layer >= layers.length) return;
  const key = layers[S.layer].key;
  S.layer++;
  const sc = $('#scroller');
  sc.insertAdjacentHTML('beforeend', layerHTML(c, key));
  const el = sc.lastElementChild;
  if (el) {
    el.querySelectorAll('[data-play]').forEach(b => b.onclick = e => {
      e.stopPropagation(); play(b.dataset.play);
    });
    el.scrollIntoView({ block: 'nearest' });
  }
  const hint = $('#hint');
  if (hint) hint.textContent = hintText(c);
  if (key === 'word' && c.audio) play('/' + c.audio);
  if (key === 'examples' && c.examples[0] && c.examples[0].audio) play('/' + c.examples[0].audio);
}

async function rate(rating) {
  if (S.rating) return;   // 请求还没回来就不再记第二次
  const c = S.cards[S.i];
  S.rating = true;
  try {
    await api('/api/review', {
      method: 'POST',
      body: { identifier: c.identifier, rating, mode: c.mode, duration_ms: Date.now() - S.t0 },
    });
  } catch (e) {
    S.rating = false;
    return toast('保存に失敗：' + e.message);
  }
  S.rating = false;
  S.done.push({ card: c, rating });
  S.revIdx = S.done.length;
  S.i++;
  if (S.i >= S.cards.length) return viewDone();
  renderCard();
  if (S.done.length === 1) toast('右スワイプで前の語に戻れます');
}

/* 見直し：評価済みの語を全部開いた状態で見る（再評価はしない） */
function renderReview() {
  const entry = S.done[S.revIdx];
  if (!entry) return;
  const c = entry.card;
  S.view = 'review';
  setMode(true);
  app.classList.add('review');
  const layers = layersOf(c);
  const pct = Math.round(((S.revIdx + 1) / S.done.length) * 100);
  app.innerHTML = `
    ${topbarHTML(c, S.revIdx, S.done.length, pct, '見直し')}
    <div class="scroller" id="scroller">
      <div class="question card">${questionHTML(c)}</div>
      ${layers.map(l => layerHTML(c, l.key)).join('')}
    </div>
    <div class="bottombar">
      <div class="hint">評価済み：${RATING_LABEL[entry.rating] || '—'}</div>
      <div class="row">
        <button class="grow" id="prev" ${S.revIdx === 0 ? 'disabled' : ''}>‹ 前の語</button>
        <button class="grow primary" id="next">${S.revIdx + 1 < S.done.length ? '次の語 ›' : '学習に戻る'}</button>
      </div>
    </div>`;
  bindCard(c);
  $('#prev').onclick = e => { e.stopPropagation(); back(); };
  $('#next').onclick = e => { e.stopPropagation(); forward(); };
  const sc = $('#scroller');
  if (sc) sc.scrollTop = 0;
}

function back() {
  if (!['study', 'review', 'done'].includes(S.view)) return;
  if (S.view === 'study') S.savedLayer = S.layer;   // 戻った先の層を保つ
  if (S.revIdx <= 0) return;
  S.revIdx--;
  renderReview();
}

function forward() {
  if (S.view !== 'review') return;
  S.revIdx++;
  if (S.revIdx < S.done.length) return renderReview();
  S.revIdx = S.done.length;
  if (S.i >= S.cards.length) return viewDone();
  renderCard(true);
}

/* ⋯ メニュー：報告とアーカイブ */
function openMore(c) {
  const el = sheet(`
    <h2>${esc(c.headline)}</h2>
    <div class="dim small">${esc(c.reading)}</div>
    <button class="ghost" id="m-report" style="width:100%;margin-top:12px">⚑ 問題を報告</button>
    <button class="ghost" id="m-arch" style="width:100%;margin-top:8px">✕ アーカイブ（学習対象から外す）</button>
    <div class="dim small" style="margin-top:8px">アーカイブした語は「単語一覧 › アーカイブ」から復元できます。学習記録は残ります。</div>
    <button class="primary" id="m-cancel" style="width:100%;margin-top:12px">閉じる</button>`);
  $('#m-cancel', el).onclick = () => el.remove();
  $('#m-report', el).onclick = () => { el.remove(); openFeedback(c); };
  $('#m-arch', el).onclick = e => act(e.currentTarget, async () => {
    try {
      await api(`/api/word/${encodeURIComponent(c.identifier)}/archive`,
        { method: 'POST', body: { archived: true } });
    } catch (err) {
      return toast('失敗：' + err.message);
    }
    el.remove();
    toast('アーカイブしました');
    if (S.view === 'study') {   // 復習には数えずに次の語へ
      S.i++;
      S.revIdx = S.done.length;
      if (S.i >= S.cards.length) return viewDone();
      renderCard();
    } else {
      renderReview();
    }
  });
}

function viewDone() {
  S.view = 'done';
  setMode(false);
  const news = S.cards.filter(c => c.is_new).length;
  app.innerHTML = `
    <h1>セット完了</h1>
    <div class="card">
      <div>全 ${S.cards.length} 枚（新規 ${news} 枚）</div>
      <div class="dim small" style="margin-top:6px">残り ${S.dueLeft} 枚が復習待ち</div>
      <div class="row" style="margin-top:14px">
        <button class="grow" id="home">ホーム</button>
        <button class="grow primary" id="again">もう 1 セット</button>
      </div>
      ${S.done.length ? '<button class="ghost" id="last" style="width:100%;margin-top:10px">‹ 直前の語を見直す</button>' : ''}
    </div>`;
  $('#home').onclick = () => viewHome();
  $('#again').onclick = () => startSession();
  const last = $('#last');
  if (last) last.onclick = () => back();
}

/* ---------- 報告 ---------- */
function sheet(html) {
  const el = document.createElement('div');
  el.className = 'sheet';
  el.innerHTML = `<div>${html}</div>`;
  document.body.appendChild(el);
  el.onclick = e => { if (e.target === el) el.remove(); };
  return el;
}

function openFeedback(c) {
  const el = sheet(`
    <h2>問題を報告</h2>
    <div class="dim small">${esc(c.headline)}</div>
    <label>どの部分
      <select id="fb-layer">
        <option value="word">表記・読み</option>
        <option value="examples">例文</option>
        <option value="jpn">日本語の意味</option>
        <option value="zh">中国語の意味</option>
        <option value="audio">発音</option>
        <option value="other">その他</option>
      </select>
    </label>
    <label>メモ（任意）<textarea id="fb-note" placeholder="例：読みが違う／例文が別の語"></textarea></label>
    <div class="row" style="margin-top:14px">
      <button class="grow ghost" id="fb-cancel">キャンセル</button>
      <button class="grow primary" id="fb-save">記録</button>
    </div>`);
  $('#fb-cancel', el).onclick = () => el.remove();
  $('#fb-save', el).onclick = e => act(e.currentTarget, async () => {
    await api('/api/feedback', {
      method: 'POST',
      body: { identifier: c.identifier, layer: $('#fb-layer', el).value, note: $('#fb-note', el).value.trim() || null },
    });
    el.remove();
    toast('記録しました');
  });
}

async function viewFeedback() {
  S.view = 'feedback';
  setMode(false);
  pageLoading(true);
  const r = await api('/api/feedback?resolved=0');
  app.innerHTML = `
    <div class="topbar"><button class="small ghost" data-go="home">‹ ホーム</button><h1 style="margin:0">報告</h1></div>
    <div class="card">${r.items.length ? r.items.map(it => `
      <div class="item">
        <div class="hl">${esc(it.headline || it.identifier)}</div>
        <div class="dim small">${esc(it.layer || '')} · ${esc((it.created_at || '').slice(0, 16).replace('T', ' '))}</div>
        ${it.note ? `<div>${esc(it.note)}</div>` : ''}
        <div class="row" style="margin-top:8px">
          <a class="btn small" href="mkdictionaries:///?text=${encodeURIComponent(it.headline || '')}">物書堂で調べる</a>
          <button class="small" data-resolve="${it.id}">解決済み</button>
        </div>
      </div>`).join('') : '<div class="dim">未処理の報告はありません</div>'}
    </div>`;
  app.querySelector('[data-go]').onclick = () => viewHome();
  app.querySelectorAll('[data-resolve]').forEach(b => b.onclick = e => act(e.currentTarget, async () => {
    await api(`/api/feedback/${b.dataset.resolve}/resolve`, { method: 'POST' });
    viewFeedback();
  }));
  pageLoading(false);
}

/* ---------- 補充待ち ---------- */
async function viewPending(kind) {
  S.view = 'pending';
  setMode(false);
  S.pendingKind = kind;
  pageLoading(true);
  const r = await api(`/api/pending?kind=${kind}&limit=60`);
  app.innerHTML = `
    <div class="topbar"><button class="small ghost" id="back">‹ ホーム</button><h1 style="margin:0">補充待ち</h1></div>
    <div class="tabs">
      <button data-kind="no_dict" class="${kind === 'no_dict' ? 'on' : ''}">辞書なし</button>
      <button data-kind="no_example" class="${kind === 'no_example' ? 'on' : ''}">例文なし</button>
    </div>
    <div class="dim small" style="margin-bottom:8px">全 ${r.total} 件</div>
    <div class="card">${r.items.map(it => `
      <div class="item">
        <div class="hl" data-open="${it.identifier}">${esc(it.headline)}</div>
        <div class="dim small">${esc(it.reading)} ${it.fb ? `· 報告 ${it.fb} 件` : ''}</div>
        <div class="row wrap" style="margin-top:8px">
          ${it.audio ? `<button class="small ghost" data-play="/${it.audio}">🔊</button>` : ''}
          <a class="btn small" href="${esc(it.monokakido)}">物書堂で調べる</a>
          <button class="small" data-edit="${it.identifier}">内容を追加</button>
        </div>
      </div>`).join('') || '<div class="dim">なし</div>'}
    </div>`;
  $('#back').onclick = () => viewHome();
  app.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => viewPending(b.dataset.kind));
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = () => play(b.dataset.play));
  app.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openWord(b.dataset.open));
  app.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    openManual(r.items.find(x => x.identifier === b.dataset.edit));
  });
  pageLoading(false);
}

function openManual(it) {
  const m = it.manual || {};
  const join = k => (m[k] || []).map(x => x.zh ? x.zh.join('；') : (x.text || x.ja || '')).join('\n');
  const el = sheet(`
    <h2>内容を追加</h2>
    <div class="dim small">${esc(it.headline)}</div>
    <label>中国語の意味（1 行 1 件）<textarea id="m-zh">${esc(join('senses'))}</textarea></label>
    <label>日本語の意味（1 行 1 件）<textarea id="m-jpn">${esc(join('jpn_defs'))}</textarea></label>
    <label>例文（1 行 1 件）<textarea id="m-ex">${esc(join('examples'))}</textarea></label>
    <div class="row" style="margin-top:14px">
      <button class="grow ghost" id="m-cancel">キャンセル</button>
      <button class="grow primary" id="m-save">保存</button>
    </div>`);
  const lines = v => v.split('\n').map(s => s.trim()).filter(Boolean);
  $('#m-cancel', el).onclick = () => el.remove();
  $('#m-save', el).onclick = e => act(e.currentTarget, async () => {
    await api('/api/manual', {
      method: 'POST',
      body: {
        identifier: it.identifier,
        senses: lines($('#m-zh', el).value),
        jpn_defs: lines($('#m-jpn', el).value),
        examples: lines($('#m-ex', el).value),
      },
    });
    el.remove();
    toast('保存しました');
    viewPending(S.pendingKind);
  });
}

/* ---------- 単語一覧 ---------- */
const W_TABS = [['all', 'すべて'], ['new', '未学習'], ['r1', '忘れた'], ['r2', 'むずかしい'],
                ['r3', 'できた'], ['r4', 'かんたん'], ['archived', 'アーカイブ']];
const RATING_LABEL = { 1: '忘れた', 2: 'むずかしい', 3: 'できた', 4: 'かんたん' };

async function viewWords(append) {
  S.view = 'words';
  setMode(false);
  if (S.wq === undefined) { S.wq = ''; S.wkind = 'all'; S.witems = []; }
  const keepFocus = document.activeElement && document.activeElement.id === 'wq';
  const offset = append ? S.witems.length : 0;
  pageLoading(true);
  const r = await api(`/api/words?q=${encodeURIComponent(S.wq)}&kind=${S.wkind}&limit=50&offset=${offset}`);
  S.witems = append ? S.witems.concat(r.items) : r.items;
  app.innerHTML = `
    <div class="topbar"><button class="small ghost" id="back">‹ ホーム</button><h1 style="margin:0">単語一覧</h1></div>
    <div class="search"><input id="wq" type="search" placeholder="漢字・かなで検索" value="${esc(S.wq)}"></div>
    <div class="tabs">${W_TABS.map(([k, label]) =>
      `<button data-kind="${k}" class="${k === S.wkind ? 'on' : ''}">${label}<br><span class="dim">${r.counts[k]}</span></button>`).join('')}</div>
    <div class="dim small" style="margin-bottom:8px">${r.total} 件</div>
    <div class="card">${S.witems.map(it => `
      <div class="wl" data-id="${it.identifier}">
        <div class="main">
          <div class="hl">${esc(it.headline)}</div>
          <div class="rd">${esc(it.reading)}</div>
          <div class="chips">
            ${it.jlpt ? `<span class="chip">${esc(it.jlpt)}</span>` : ''}
            ${it.freq_rank ? `<span class="chip">頻度 ${it.freq_rank}</span>` : ''}
            ${it.last_rating
              ? `<span class="chip rated r${it.last_rating}">${RATING_LABEL[it.last_rating]}・${it.reps} 回</span>`
              : '<span class="chip">未学習</span>'}
            ${it.has_example ? '' : '<span class="chip">例文なし</span>'}
            ${it.status === 'no_dict' ? '<span class="chip">辞書なし</span>' : ''}
            ${it.archived ? '<span class="chip">アーカイブ済み</span>' : ''}
          </div>
        </div>
        ${it.audio ? `<button class="small ghost" data-play="/${it.audio}">🔊</button>` : ''}
      </div>`).join('') || '<div class="dim">該当なし</div>'}
    </div>
    ${S.witems.length < r.total ? '<button id="more" style="width:100%">もっと表示</button>' : ''}`;

  $('#back').onclick = () => viewHome();
  app.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { S.wkind = b.dataset.kind; viewWords(); });
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = e => { e.stopPropagation(); play(b.dataset.play); });
  app.querySelectorAll('.wl').forEach(row => row.onclick = () => openWord(row.dataset.id));
  const more = $('#more');
  if (more) more.onclick = e => act(e.currentTarget, () => viewWords(true));
  const input = $('#wq');
  let timer;
  input.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { S.wq = input.value; viewWords(); }, 300);
  };
  if (keepFocus) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  pageLoading(false);
}

async function openWord(identifier) {
  // 先把弹层打开转圈，请求回来再填内容（公网 500ms 延迟下不用干等）
  const el = sheet('<div class="pageload" style="padding:30px 0"><i class="spin"></i></div>');
  let c;
  try {
    c = await api('/api/word/' + encodeURIComponent(identifier));
  } catch (e) {
    el.remove();
    return toast('読み込みに失敗：' + e.message);
  }
  const keys = ['word', 'examples', 'jpn', 'zh'].filter(k =>
    k === 'word' ||
    (k === 'examples' && c.examples.length) ||
    (k === 'jpn' && c.jpn_defs.length) ||
    (k === 'zh' && c.senses.length));
  el.firstElementChild.innerHTML = `
    <div class="row" style="margin-bottom:12px">
      <div class="grow"><b>${esc(c.headline)}</b></div>
      <button class="small ghost" id="w-flag">⚑</button>
    </div>
    ${keys.map(k => layerHTML(c, k)).join('')}
    <div class="row" style="margin-top:6px">
      <a class="btn small grow" href="mkdictionaries:///?text=${encodeURIComponent(c.primary_form)}">物書堂で調べる</a>
      <button class="small grow" id="w-arch">${c.archived ? '復元' : 'アーカイブ'}</button>
      <button class="small grow" id="w-close">閉じる</button>
    </div>`;
  el.querySelectorAll('[data-play]').forEach(b => b.onclick = () => play(b.dataset.play));
  $('#w-close', el).onclick = () => el.remove();
  $('#w-flag', el).onclick = () => { el.remove(); openFeedback(c); };
  $('#w-arch', el).onclick = e => act(e.currentTarget, async () => {
    try {
      await api(`/api/word/${encodeURIComponent(c.identifier)}/archive`,
        { method: 'POST', body: { archived: !c.archived } });
    } catch (err) {
      return toast('失敗：' + err.message);
    }
    el.remove();
    toast(c.archived ? '復元しました' : 'アーカイブしました');
    if (S.view === 'pending') viewPending(S.pendingKind);
    else viewWords();
  });
}

/* ---------- 設定 ---------- */
async function viewSettings() {
  S.view = 'settings';
  setMode(false);
  pageLoading(true);
  const s = (await api('/api/home')).settings;
  app.innerHTML = `
    <div class="topbar"><button class="small ghost" id="back">‹ ホーム</button><h1 style="margin:0">設定</h1></div>
    <div class="card">
      <label>1 日の新規の上限<input id="s-new" type="number" min="0" max="500" value="${s.new_per_day}"></label>
      <label>1 日の復習の上限<input id="s-rev" type="number" min="0" max="2000" value="${s.review_cap}"></label>
      <label>1 セットの枚数<input id="s-size" type="number" min="1" max="100" value="${s.session_size}"></label>
      <label>目標記憶率（0.7–0.98）<input id="s-ret" type="number" step="0.01" min="0.7" max="0.98" value="${s.desired_retention}"></label>
      <label>1 日の切り替わり（0–23 時）<input id="s-day" type="number" min="0" max="23" value="${s.day_start_hour}"></label>
      <button class="primary" id="save" style="width:100%;margin-top:16px">保存</button>
      <div class="dim small" style="margin-top:10px">上限は保護のための仕組みです。新規カードは最初の数回の間隔が短いので、
      上限がないと初回に全 3580 枚が期限切れになります。いつでも変更できます。<br>
      「1 日の切り替わり」より前に学習した分は前日扱いになります（既定は朝 4 時）。<br>
      ビルド ${APP_VERSION}</div>
    </div>`;
  $('#back').onclick = () => viewHome();
  $('#save').onclick = e => act(e.currentTarget, async () => {
    await api('/api/settings', {
      method: 'POST',
      body: {
        new_per_day: +$('#s-new').value,
        review_cap: +$('#s-rev').value,
        session_size: +$('#s-size').value,
        desired_retention: +$('#s-ret').value,
        day_start_hour: +$('#s-day').value,
      },
    });
    toast('保存しました');
    viewHome();
  });
  pageLoading(false);
}

/* ---------- スワイプ：右で前の語、左で次の語 ----------
   縦スクロールと誤爆しないよう、横移動が 60px 以上かつ縦の 1.5 倍以上だけ拾う。
   ボタン・リンク・入力欄から始まった操作は対象外。 */
let sw = null;
app.addEventListener('touchstart', e => {
  if (S.view !== 'study' && S.view !== 'review') return void (sw = null);
  const t = e.changedTouches[0];
  sw = { x: t.clientX, y: t.clientY, t: Date.now(), dx: 0, dy: 0 };
}, { passive: true });
app.addEventListener('touchmove', e => {
  if (!sw) return;
  const t = e.changedTouches[0];
  sw.dx = t.clientX - sw.x;
  sw.dy = t.clientY - sw.y;
}, { passive: true });
app.addEventListener('touchend', e => {
  if (!sw) return;
  const { dx, dy, t } = sw;
  sw = null;
  if (Date.now() - t > 700) return;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  if (e.target.closest('button, a, summary, details, input, textarea, select')) return;
  S.swiped = true;
  setTimeout(() => { S.swiped = false; }, 400);
  if (dx > 0) back(); else forward();
}, { passive: true });

/* ---------- 起動 ---------- */
if (navigator.standalone === true
    || window.matchMedia('(display-mode: standalone)').matches
    || new URLSearchParams(location.search).has('standalone')) {
  document.documentElement.classList.add('standalone');
}
if ('serviceWorker' in navigator) {
  // scope 必须显式给 '/'：脚本在 /static/ 下，默认作用域只有 /static/，首页不受控
  navigator.serviceWorker.register('/static/sw.js?v=' + APP_VERSION, { scope: '/' }).catch(() => {});
}
viewHome().catch(e => { app.innerHTML = `<div class="boot">エラー：${esc(e.message)}</div>`; });
