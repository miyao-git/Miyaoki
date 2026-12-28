/* 単語帳フロント：フレームワークなし、ビューは ホーム / 学習 / 補充待ち / 設定 */
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
// 改前端代码时 +1：index.html 里的资源地址和 service worker 注册地址都带版本号，
// 手机上不会拿到缓存里的旧文件。设置页和调试面板会显示它。
const APP_VERSION = 'v164';
const S = { view: 'home', cards: [], i: 0, layer: 0, t0: 0, pendingKind: 'no_dict', homeHTML: '', skipped: new Set(), undoing: false };
const SESSION_KEY = 'mk_session_v1';   // 学習セットの途中状態（続きから用、localStorage）
let swipingBack = false;   // 子页面右滑返回中（见 swipeBackHome）
let enterFwd = false;      // go() 経由で開いた子ページは右から入ってくる（前進）。一度で消費され、タブ切替・検索の再描画では再生しない

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* SF 风格内联图标（描边 currentColor，跟主题色走；不用 emoji——彩色且各端渲染不一） */
const IC = {
  speaker: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19.2 5.8a9 9 0 0 1 0 12.4"/></svg>',
  back: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/></svg>',
  book: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5v-16zM20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5v-16z"/></svg>',
  sliders: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h8M16 7h4M4 17h3M11 17h9"/><circle cx="14" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>',
  gear: '<svg class="ic" viewBox="4.962890625 13.3203125 57.62109375 57.642578125" fill="currentColor" aria-hidden="true"><g transform="scale(1,-1) translate(0,-84.283203125)"><path d="M 31.173828125,13.3203125 Q 30.056640625,13.3203125 29.3154296875,13.9326171875 Q 28.57421875,14.544921875 28.31640625,15.662109375 L 26.8984375,21.65625 Q 26.146484375,21.9140625 25.4267578125,22.2041015625 Q 24.70703125,22.494140625 24.041015625,22.794921875 L 18.798828125,19.55078125 Q 17.853515625,18.94921875 16.88671875,19.0458984375 Q 15.919921875,19.142578125 15.16796875,19.916015625 L 11.515625,23.546875 Q 10.7421875,24.3203125 10.6455078125,25.30859375 Q 10.548828125,26.296875 11.171875,27.2421875 L 14.39453125,32.44140625 Q 14.09375,33.12890625 13.814453125,33.837890625 Q 13.53515625,34.546875 13.298828125,35.255859375 L 7.26171875,36.673828125 Q 6.166015625,36.931640625 5.564453125,37.6728515625 Q 4.962890625,38.4140625 4.962890625,39.53125 L 4.962890625,44.666015625 Q 4.962890625,45.76171875 5.564453125,46.4921875 Q 6.166015625,47.22265625 7.26171875,47.501953125 L 13.255859375,48.94140625 Q 13.513671875,49.71484375 13.8037109375,50.423828125 Q 14.09375,51.1328125 14.3515625,51.755859375 L 11.12890625,57.041015625 Q 10.52734375,57.986328125 10.6025390625,58.931640625 Q 10.677734375,59.876953125 11.47265625,60.671875 L 15.16796875,64.32421875 Q 15.919921875,65.09765625 16.8544921875,65.205078125 Q 17.7890625,65.3125 18.734375,64.7109375 L 24.01953125,61.4453125 Q 24.685546875,61.7890625 25.416015625,62.068359375 Q 26.146484375,62.34765625 26.8984375,62.60546875 L 28.31640625,68.62109375 Q 28.57421875,69.73828125 29.3154296875,70.3505859375 Q 30.056640625,70.962890625 31.173828125,70.962890625 L 36.373046875,70.962890625 Q 37.490234375,70.962890625 38.2314453125,70.3505859375 Q 38.97265625,69.73828125 39.23046875,68.62109375 L 40.6484375,62.5625 Q 41.421875,62.3046875 42.1416015625,62.025390625 Q 42.861328125,61.74609375 43.505859375,61.423828125 L 48.8125,64.7109375 Q 49.736328125,65.3125 50.6708984375,65.18359375 Q 51.60546875,65.0546875 52.37890625,64.32421875 L 56.07421875,60.671875 Q 56.869140625,59.876953125 56.93359375,58.931640625 Q 56.998046875,57.986328125 56.41796875,57.041015625 L 53.1953125,51.755859375 Q 53.453125,51.1328125 53.7431640625,50.423828125 Q 54.033203125,49.71484375 54.291015625,48.94140625 L 60.28515625,47.501953125 Q 61.40234375,47.22265625 61.9931640625,46.4921875 Q 62.583984375,45.76171875 62.583984375,44.666015625 L 62.583984375,39.53125 Q 62.583984375,38.4140625 61.9931640625,37.6728515625 Q 61.40234375,36.931640625 60.28515625,36.673828125 L 54.248046875,35.255859375 Q 54.01171875,34.546875 53.732421875,33.837890625 Q 53.453125,33.12890625 53.15234375,32.44140625 L 56.375,27.2421875 Q 56.998046875,26.296875 56.9013671875,25.30859375 Q 56.8046875,24.3203125 56.03125,23.546875 L 52.37890625,19.916015625 Q 51.60546875,19.142578125 50.638671875,19.0458984375 Q 49.671875,18.94921875 48.748046875,19.55078125 L 43.505859375,22.794921875 Q 42.83984375,22.494140625 42.1201171875,22.2041015625 Q 41.400390625,21.9140625 40.6484375,21.65625 L 39.23046875,15.662109375 Q 38.97265625,14.544921875 38.2314453125,13.9326171875 Q 37.490234375,13.3203125 36.373046875,13.3203125 Z M 33.7734375,32.291015625 Q 36.501953125,32.291015625 38.736328125,33.623046875 Q 40.970703125,34.955078125 42.302734375,37.2001953125 Q 43.634765625,39.4453125 43.634765625,42.15234375 Q 43.634765625,44.880859375 42.302734375,47.115234375 Q 40.970703125,49.349609375 38.736328125,50.681640625 Q 36.501953125,52.013671875 33.7734375,52.013671875 Q 31.06640625,52.013671875 28.8212890625,50.681640625 Q 26.576171875,49.349609375 25.244140625,47.115234375 Q 23.912109375,44.880859375 23.912109375,42.15234375 Q 23.912109375,39.4453125 25.244140625,37.2001953125 Q 26.576171875,34.955078125 28.8212890625,33.623046875 Q 31.06640625,32.291015625 33.7734375,32.291015625 Z"/></g></svg>',
  checkc: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.4 2.4 2.4 4.7-5.1"/></svg>',
  plus: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  chat: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4H6a2 2 0 0 1-2-2V5z"/><circle cx="8" cy="9" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="9" r="1.2" fill="currentColor" stroke="none"/><circle cx="16" cy="9" r="1.2" fill="currentColor" stroke="none"/></svg>',
  archive: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v9.5A1.5 1.5 0 0 0 6.5 19h11A1.5 1.5 0 0 0 19 17.5V8"/><path d="M10 12.5h4"/></svg>',
  history: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><path d="M12 8.5V12l2.3 1.6"/></svg>',
  newchat: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h8"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5z"/></svg>',
  send: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6.5 10.5 12 5l5.5 5.5"/></svg>',
  trash: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg>',
  hint: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 1 3.5 10.9c-.3.2-.5.6-.5 1.1h-6c0-.5-.2-.9-.5-1.1A6 6 0 0 1 12 3z"/></svg>',
  x: '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};
const ic = n => IC[n] || '';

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

/* ---------- 加载指示 ----------
   页面转圈已废止（旧页面下方会出现转圈块）：入口按钮靠 act() 的按钮忙，
   设置／学习记录用骨架屏，单词详情用弹层内转圈。
   busy() 留空实现，api() 的调用点不用动。 */
function busy() {}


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

function exampleHTML(e) {
  let html;
  const m = e.matched;
  const p = m ? e.ja.indexOf(m) : -1;
  html = p >= 0
    ? esc(e.ja.slice(0, p)) + `<mark>${esc(m)}</mark>` + esc(e.ja.slice(p + m.length))
    : esc(e.ja);
  const btn = e.audio ? `<button class="small ghost" data-play="/${e.audio}">${ic('speaker')}</button>` : '';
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
      `<span class="lk" data-lookup="${esc(it.word)}" data-reading="${esc(it.reading || '')}"><b>${esc(it.word)}</b></span>${it.reading ? `（${esc(it.reading)}）` : ''}` +
      `${it.formality ? `[${esc(it.formality)}]` : ''}：${esc(it.note || '')}`).join('<br>') +
      (e.relations.summary ? `<br><span class="k">まとめ</span> ${esc(e.relations.summary)}` : '') + `</div>`);
  }
  if (e.contrast && e.contrast.length) {
    out.push(e.contrast.map(c => `<div><span class="k">対訳</span> 「${esc(c.cn)}」→ ` +
      `<span class="lk" data-lookup="${esc(c.ja)}" data-reading="${esc(c.reading || '')}"><b>${esc(c.ja)}</b></span>${c.reading ? `（${esc(c.reading)}）` : ''}` +
      `${c.register ? `[${esc(c.register)}]` : ''}：${esc(c.note || '')}` +
      (c.collocation ? `<br><span class="k">連語</span> ${esc(c.collocation)}` : '') + `</div>`).join(''));
  }
  if (!out.length) return '';
  return `<details><summary>もっと見る（使い分け・自他・対訳）</summary><div class="extra">${out.join('')}</div></details>`;
}

/* ---------- 音声 ---------- */
let audioEl, seqN = 0;
function play(src) {
  if (!src) return;
  if (!audioEl) audioEl = new Audio();
  seqN++;   // 手动播放会打断正在播的读音序列
  audioEl.onended = null;
  audioEl.onerror = null;
  audioEl.ontimeupdate = null;
  audioEl.onloadedmetadata = null;
  audioEl.src = src;
  audioEl.play().catch(() => {});
}

/* 依次播放一串音频（异读词的主读音 + 每个 alt_reading 各一遍）。
   在尾音结束前 0.22s 就切下一条（timeupdate），把每条 mp3 尾部的静音省掉，间隔不再发闷；
   每步只许推进一次（ended/timeupdate/error/catch 哪个先到算哪个）。
   中途任何手动播放都会让序号对不上而停下，不会接着播错位。 */
function playSequence(srcs) {
  const list = srcs.filter(Boolean);
  if (!list.length) return;
  if (!audioEl) audioEl = new Audio();
  const my = ++seqN;
  let i = 0;
  const step = () => {
    if (my !== seqN) return;
    if (i >= list.length) { audioEl.onended = null; audioEl.onerror = null; audioEl.ontimeupdate = null; audioEl.onloadedmetadata = null; return; }
    audioEl.src = list[i++];
    let advanced = false;
    const adv = () => {
      if (advanced || my !== seqN) return;
      advanced = true;
      audioEl.ontimeupdate = null;
      audioEl.onloadedmetadata = null;
      step();
    };
    audioEl.onended = adv;
    audioEl.onerror = adv;
    audioEl.ontimeupdate = () => {
      if (audioEl.duration && audioEl.currentTime >= audioEl.duration - 0.22) adv();
    };
    // timeupdate 在某些环境下不准时触发：用元数据里的总时长再排一个定时提前切换，双保险
    audioEl.onloadedmetadata = () => {
      if (audioEl.duration) setTimeout(adv, Math.max(0, (audioEl.duration - 0.22) * 1000));
    };
    audioEl.play().catch(() => adv());
  };
  step();
}

/* 主读音 + 每个异读读音的音频路径（自动连播用，主读音在前） */
function wordAudioSeq(c) {
  return [c.audio, ...(c.alt_readings || []).map(a => a.audio)].map(a => a && '/' + a);
}

// 预取当前卡的音频（单词 + 例句），揭示时不用等网络。
// 留几个引用在数组里，否则元素被回收会掐掉预取。
const preloaded = [];
function preloadAudio(c) {
  [c.audio, ...(c.alt_readings || []).map(a => a.audio), ...(c.examples || []).map(e => e.audio)].forEach(a => {
    if (!a) return;
    const el = new Audio();
    el.preload = 'auto';
    el.src = '/' + a;
    preloaded.push(el);
    if (preloaded.length > 16) preloaded.shift();
  });
}

/* ---------- 调试：?debug=1 或在首页连点标题 5 次开启（PWA 里没有地址栏） ---------- */
const debugOn = () => new URLSearchParams(location.search).has('debug')
  || localStorage.getItem('monokakido_debug') === '1';
/* 主题色：空=默认蓝（跟随系统深浅），其余值对应 style.css 里的 :root[data-theme=...] 两套配色。
   localStorage 镜像只为首屏先套上（设置以服务端为准，首页加载后覆盖镜像）。 */
function applyTheme(v, mirror) {
  if (v) document.documentElement.dataset.theme = v;
  else document.documentElement.removeAttribute('data-theme');
  if (mirror) { try { localStorage.setItem('mk_theme', v || ''); } catch {} }
}
function debugPanel() {
  if (!debugOn()) return '';
  ensureDbgOverlay();
  return '';   // 静态面板已并入实时浮层（背词页原来两个浮层叠着显示），只保留这一处入口
}

/* 调试浮层（仅 debugOn 时存在）：实时显示可视视口/弹层 rect，键盘弹起时截图看数值定位用 */
let dbgOverlayTimer = null;
function ensureDbgOverlay() {
  if (document.getElementById('dbg-live')) return;
  const d = document.createElement('div');
  d.id = 'dbg-live';
  d.className = 'dbg';
  d.style.top = '170px';
  document.body.appendChild(d);
  // 原静态面板的一次性探针（dvh/vh/safe-area）并进来，浮层里一并显示
  const pr = document.createElement('div');
  pr.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:100dvh';
  document.body.appendChild(pr);
  const dvh = pr.offsetHeight;
  pr.style.height = '100vh';
  const vh = pr.offsetHeight;
  pr.style.height = 'auto';
  pr.style.paddingBottom = 'env(safe-area-inset-bottom)';
  const sab = Math.round(parseFloat(getComputedStyle(pr).paddingBottom) || 0);
  pr.style.paddingBottom = '0';
  pr.style.paddingTop = 'env(safe-area-inset-top)';
  const satP = Math.round(parseFloat(getComputedStyle(pr).paddingTop) || 0);
  pr.remove();
  const upd = () => {
    if (!debugOn()) { d.remove(); clearInterval(dbgOverlayTimer); return; }
    const vv = window.visualViewport;
    d.style.top = ((vv ? vv.offsetTop : 62) + 190) + 'px';   // 键盘弹起时 fixed 会被顶飞，每次刷新重锚到可视视口顶边下方
    const sheets = document.querySelectorAll('.sheet');
    const r = sheets.length ? sheets[sheets.length - 1].getBoundingClientRect() : null;
    const barEl = document.querySelector('.bottombar');
    const br = barEl ? barEl.getBoundingClientRect() : null;
    d.innerHTML = [
      `build ${APP_VERSION.slice(1)}`,
      `vv ${vv ? Math.round(vv.height) : '-'} offY ${vv ? Math.round(vv.offsetTop) : '-'} scale ${vv ? vv.scale : '-'}`,
      `innerH ${window.innerHeight} clientH ${document.documentElement.clientHeight}`,
      `dvh ${dvh} vh ${vh} sat ${satP} sab ${sab}`,
      `bar ${br ? Math.round(br.top) + '..' + Math.round(br.bottom) : '-'} screen ${screen.height}`,
      `scrollY ${Math.round(window.scrollY)}`,
      `sheets ${sheets.length} rect ${r ? Math.round(r.top) + '..' + Math.round(r.bottom) + ' h' + Math.round(r.height) : '-'}`,
      `active ${document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : '-'}`,
    ].join('<br>');
  };
  upd();
  dbgOverlayTimer = setInterval(upd, 250);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', upd);
    window.visualViewport.addEventListener('scroll', upd);
  }
}
// debugPanel() 只在背词页被调用，在首页/列表页开调试时浮层不会被创建——这里自检兜底
setInterval(() => { if (debugOn() && !document.getElementById('dbg-live')) ensureDbgOverlay(); }, 1000);

/* ---------- 视图切换：学习页锁住整页滚动，其余页面正常滚动 ---------- */
function setMode(study, subshell) {
  app.className = study ? 'study' : (subshell ? 'subshell' : '');
  document.documentElement.classList.toggle('studymode', study);
  document.body.classList.toggle('studymode', study);
  document.documentElement.classList.toggle('subshellmode', !!subshell && !study);
  document.body.classList.toggle('subshellmode', !!subshell && !study);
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
  setTimeout(() => app.classList.remove(cls), 300);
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
  if (isStudy || isSub) {
    // 外殻のページは専用クラスで再現し、スクロール位置も移し替える
    const moved = inner.querySelector('.scroller, .subscroll');
    if (moved) moved.scrollTop = scTop;
  }
  layer.append(inner);
  document.body.append(layer);
  setTimeout(() => layer.remove(), 2000);   // 安全网：アニメーション側で消し損ねても残らない
  return layer;
}
function popOut(layer) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return layer.remove();
  void layer.offsetWidth;   // 初始位置先算定，避免和最终 transform 同帧跳变
  requestAnimationFrame(() => {
    layer.style.transition = 'transform .26s cubic-bezier(.2,.8,.25,1)';
    layer.style.transform = 'translateX(100%)';
  });
  setTimeout(() => layer.remove(), 300);
}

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
  // 先進骨架ページ（首页下方不再显示转圈），數據回来再填时间线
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
  const modeLabels = { kanji: '漢字', reading: '読み', audio: '聴解', cloze: '穴埋め' };
  const modeOrder = ['kanji', 'reading', 'audio', 'cloze'];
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

async function viewHome() {
  const prev = S.view;
  const back = prev !== 'home';   // 他の画面から戻る場合は左から入ってくる
  S.view = 'home';
  S.wq = ''; S.wkind = 'all'; S.witems = []; S.wsel = null;   // 离开单词一覧时清掉搜索与筛选
  app.onclick = null;   // 外壳的类名要等渲染首页时才拆（见下方 setMode）：先拆的话，接口返回前学习页会塌成半屏状态闪一下
  app.style.transform = ''; app.style.transition = '';   // 筛选跟手滑动中断时残った変形を持ち越さない
  const h = await api('/api/home');
  S.sessionSize = h.settings.session_size;
  S.dayStartHour = h.settings.day_start_hour;
  applyTheme(h.settings.theme || '', true);
  S.activityEnd = h.activity_end;   // 服务端按 day_start_hour 切好的学习日，续学有效期以它为准（不用客户端自然日）
  const resumable = loadSessionSnapshot();
  const { nothing, nextN } = sessionCounts(h, resumable);
  // 子ページから戻るときは旧ページを層として残し、ホームを下に敷いてから層を右へ滑らせる。
  // 右滑帰りは既に旧ページが滑り出た後なので層は作らず、ホーム側の入場で足りる。
  const hadBg = !!bgLayer;   // 右滑中に下へ敷いた旧ホーム（スワイプ帰り）
  if (hadBg) hideHomeBehind();   // 新ホームを描く前に外す（下層の複製とIDが重なり #start を取り違えるため）
  const popLayer = back && !swipingBack && (SUB_VIEWS.includes(prev) || prev === 'study' || prev === 'done') ? snapshotLayer() : null;
  setMode(false);
  app.innerHTML = `
    <div class="home-head">
      <h1>単語帳</h1>
      <button class="gear-btn" data-go="settings" aria-label="設定" title="設定">${ic('gear')}</button>
    </div>
    <section class="startcard">
      ${nothing ? `<div class="done-box">
        <div class="done-line">${ic('checkc')}<span>今日の学習は完了</span></div>
        <div class="dim done-sub">新規 ${h.new_today}・復習 ${h.reviews_today}</div>
      </div>` : `<div class="today">
        <div><b>${h.due}</b><span>復習待ち</span></div>
        <div><b>${h.new_left}</b><span>新規の残り</span></div>
      </div>`}
      <button class="primary" id="start">
        ${resumable ? `続きから（あと ${resumable.cards.length - resumable.i} 枚）`
                    : nothing ? 'もう 1 セット' : `スタート（${nextN} 枚）`}
      </button>
      ${resumable ? '<button class="ghost" id="start-fresh" style="width:100%;margin-top:8px">新しいセットを始める</button>' : ''}
      ${nothing ? '' : `<div class="dim progress-line"><span>新規 ${h.new_today} / ${h.settings.new_per_day}</span><span>復習 ${h.reviews_today} / ${h.settings.review_cap}</span><span>未学習 ${h.new_total} 語</span></div>`}
    </section>
    <div class="card heat-card" role="button" tabindex="0" aria-label="学習記録を開く">${heatmapHTML(h.activity, h.activity_end, h.active_days)}</div>
    <div class="entry-cards">
      <button class="entry-card" data-go="words">
        <span class="entry-title">単語一覧</span>
        <span class="entry-sub">全 ${h.total_words} 語</span>
      </button>
      <button class="entry-card" data-go="pending">
        <span class="entry-title">補充待ち</span>
        <span class="entry-sub">${h.pending_total ? `あと ${h.pending_total} 件を補充中` : '不足はありません'}</span>
      </button>
    </div>`;
  $('#start').onclick = e => act(e.currentTarget, () => resumable ? resumeSession(resumable) : startSession());
  const freshBtn = $('#start-fresh');
  if (freshBtn) freshBtn.onclick = e => act(e.currentTarget, async () => {
    localStorage.removeItem(SESSION_KEY);
    await startSession();
  });
  app.querySelectorAll('[data-go]').forEach(b => b.onclick = e => act(e.currentTarget, () => go(b.dataset.go)));
  const heatCard = $('.heat-card');
  heatCard.onclick = () => go('activity');
  heatCard.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go('activity'); } };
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
  // 页面转圈不显示：调用方的按钮 busy 转圈够了（act 包裹）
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
  renderCard();
}

function go(view) {
  enterFwd = view !== 'home';   // 子ページへ進むときだけ右からの入場を予約する
  if (view === 'pending') return viewPending(S.pendingKind);
  if (view === 'activity') return viewActivity();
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
  const hint = c.hint ? `<div class="qhint">${ic('hint')} ${esc(c.hint)}</div>` : '';
  if (c.mode === 'audio') {
    return `<div class="big audio">${ic('speaker')}</div><div class="sub">発音を聞いて答える</div>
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
    // ruby は TTS 用に選ばれた表記（variant）の trace のこともある（例: 雄 は単独だと ゆう と読まれるため牡 が選ばれる）。
    // そのまま使うと表記層が primary_form と食い違うので、拼合が primary_form と一致するときだけ ruby を使う。
    const useRuby = rb.some(s => s.r) && rb.map(s => s.t).join('') === c.primary_form;
    const baseBody = useRuby ? rubyHTML(rb)
      : c.has_kanji ? `<ruby>${esc(c.primary_form)}<rt>${esc(c.reading)}</rt></ruby>`
      : esc(c.reading || c.primary_form);
    const alts = (c.alt_readings || []).map(a =>
      `<div class="reading">${esc(a.r)} ${a.audio ? `<button class="small ghost" data-play="/${a.audio}">${ic('speaker')}</button>` : ''}</div>`).join('');
    // 同じ読みの異表記も主表記と同じ大きさで並べる（雄・牡）。題干には出さず、揭示後の表記層だけ。
    const variants = (c.forms || []).filter(f => f && f !== c.primary_form);
    const body = baseBody + (variants.length
      ? '・' + variants.map(f => /[\u3400-\u9fff]/.test(f)
          ? `<ruby>${esc(f)}<rt>${esc(c.reading)}</rt></ruby>` : esc(f)).join('・')
      : '');
    return `<div class="card layer">
      <div class="wordline">${body}</div>
      <div class="reading">${esc(c.reading)} ${c.audio ? `<button class="small ghost" data-play="/${c.audio}">${ic('speaker')}</button>` : ''}</div>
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

/* 子页面顶栏：返回 + 标题。返回按钮统一 data-go="home"。
   背词页顶栏结构不同（进度/枚数/⋯），仍用 topbarHTML，两者不合并。 */
function subTopbar(title) {
  return `<div class="topbar"><button class="nav-back" data-go="home">${ic('back')}<span>ホーム</span></button><h1 style="margin:0">${title}</h1></div>`;
}

/* 顶栏：学習中と見直し中で表示する位置だけ違う */
function topbarHTML(c, idx, total, pct, modeLabel) {
  return `
    <div class="topbar">
      <button class="nav-back" id="quit">${ic('back')}<span>ホーム</span></button>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <span class="dim small">${idx + 1}/${total}</span>
      <span class="chip mode">${modeLabel}</span>
      <button class="small ghost" id="more">⋯</button>
    </div>`;
}

function bindCard(c) {
  $('#quit').onclick = () => viewHome();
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
  saveSession();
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
  if (key === 'word') playSequence(wordAudioSeq(c));
  if (key === 'examples') playSequence(c.examples.map(e => e.audio && '/' + e.audio));
  if (key === 'examples' || key === 'jpn' || key === 'zh') maybeLookupHint();
  saveSession();
}

/* 次のカードへ進む。操作中にアーカイブして飛ばしたカードは除く */
function nextCard() {
  while (S.i < S.cards.length && S.skipped.has(S.i)) S.i++;
  if (S.i >= S.cards.length) { viewDone(); return false; }
  renderCard();
  return true;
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
  if (nextCard() && S.done.length === 1) toast('右スワイプで前の語に戻れます');
}

/* 前の語に戻る＝進度を巻き戻す。サーバで直前の評定を取り消してから、その語を当前カードとして出し直す。
   取り消しに失敗したら本地の進度は変えない。 */
async function back() {
  if (S.rating || S.undoing) return;
  if (!['study', 'done'].includes(S.view)) return;
  const entry = S.done[S.done.length - 1];
  if (!entry) return;
  S.undoing = true;
  try {
    await api('/api/undo-review', {method: 'POST', body: {identifier: entry.card.identifier}});
  } catch (e) {
    S.undoing = false;
    return toast('巻き戻しに失敗：' + e.message);
  }
  S.undoing = false;
  S.done.pop();
  S.i = S.cards.indexOf(entry.card);
  if (S.i < 0) S.i = S.done.length;
  S.revIdx = S.done.length;
  S.savedLayer = 0;
  renderCard();
}

function chatHeaderHTML(c, withArchive) {
  return `<header class="chat-header">
    <div class="chat-heading">
      <div class="chat-eyebrow">AIアシスタント</div>
      <h2>${esc(c.headline || c.identifier)}</h2>
    </div>
    <div class="chat-actions">
      <div class="ask-tools" id="ask-tools" hidden></div>
      ${withArchive ? `<button class="chat-icon" id="m-arch" type="button" aria-label="アーカイブ" title="アーカイブ">${ic('archive')}</button>` : ''}
      <button class="chat-icon" id="ask-close" type="button" aria-label="閉じる" title="閉じる">${ic('x')}</button>
    </div>
  </header>`;
}

/* ⋯ メニュー：アーカイブ + AI チャット直埋め */
function openMore(c) {
  const el = sheet(`${chatHeaderHTML(c, true)}${askChatHTML()}`);
  el.firstElementChild.classList.add('chat-sheet', 'chat-full');
  wireAsk(el, c);
  positionSheets(kbPredictedHeight());
  $('#ask-in', el).focus();   // 背词页 ⋯ 点开即问，键盘直接弹出来（同步在点击手势里调，iOS 才放行）
  $('#m-arch', el).onclick = e => act(e.currentTarget, async () => {
    try {
      await api(`/api/word/${encodeURIComponent(c.identifier)}/archive`,
        { method: 'POST', body: { archived: true } });
    } catch (err) {
      return toast('失敗：' + err.message);
    }
    el.remove();
    toast('アーカイブしました');
    if (S.view === 'study') {   // 復習には数えずに次の語へ（巻き戻しでもこのカードは飛ばす）
      S.skipped.add(S.i);
      S.i++;
      nextCard();
    }
  });
}

function viewDone() {
  localStorage.removeItem(SESSION_KEY);
  S.view = 'done';
  setMode(false);
  const news = S.cards.filter(c => c.is_new).length;
  app.innerHTML = `
    <h1>セット完了</h1>
    <div class="done-summary">
      <div class="done-count">全 ${S.cards.length} 枚（新規 ${news} 枚）</div>
      <div class="dim small done-rest">残り ${S.dueLeft} 枚が復習待ち</div>
    </div>
    <div class="done-actions">
      <button id="again" class="done-again">もう 1 セット</button>
      <button class="primary done-home" id="home">ホーム</button>
      ${S.done.length ? '<button id="last" class="done-back">‹ 直前の語に戻る</button>' : ''}
    </div>`;
  $('#home').onclick = () => viewHome();
  $('#again').onclick = e => act(e.currentTarget, () => startSession());
  const last = $('#last');
  if (last) last.onclick = () => back();
}

/* standalone 下弹层走绝对定位 + 文档坐标落位（理由见 style.css 里 .sheet 的注释）。
   先按可视视口粗定位，再实测底边差值闭环修正；非 standalone 交给 CSS fixed inset:0。 */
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
    const userScrolling = lg && (lg._askScrollGesture || performance.now() < (lg._askScrollUntil || 0));
    let anchorBottom = null;
    // 只有高度真的变化才重锚；重复定位/视口横移和用户普通滚动都不能回写 scrollTop。
    if (lg && lg.clientHeight && heightChanged && !userScrolling) {
      const last = lg.lastElementChild;
      const contentBottom = last
        ? last.getBoundingClientRect().bottom - lg.getBoundingClientRect().top + lg.scrollTop
        : lg.scrollHeight;
      anchorBottom = Math.min(lg.scrollTop + lg.clientHeight, contentBottom);
    }
    el._sheetTargetH = targetH;
    el.style.height = (targetH + sat) + 'px';   // 上缘多伸一个状态栏高，底边不变
    el.style.top = window.scrollY + 'px';
    if (el.firstElementChild) {
      el.firstElementChild.style.paddingBottom = kbK > 0 ? `calc(18px + var(--sab) + ${Math.round(280 * kbK)}px)` : '';
      // iOS flex 的百分比 max-height 不可靠，聊天卡必须实设像素。
      el.firstElementChild.style.maxHeight = el.firstElementChild.classList.contains('chat-sheet') ? (targetH + sat) + 'px' : '';
    }
    const delta = sat + targetH - el.getBoundingClientRect().bottom;
    if (Math.abs(delta) >= 1) el.style.top = (parseFloat(el.style.top) + delta) + 'px';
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

function sheet(html) {
  const el = document.createElement('div');
  el.className = 'sheet';
  el.innerHTML = `<div>${html}</div>`;
  document.body.appendChild(el);
  positionSheets();
  document.body.classList.add('sheet-open');
  const origRemove = el.remove.bind(el);
  el.remove = () => {
    origRemove();
    if (!document.querySelector('.sheet')) document.body.classList.remove('sheet-open');
  };
  el.onclick = e => { if (e.target === el) el.remove(); };
  return el;
}

// 弹层开着时，触摸点在弹层卡片之外（遮罩区）的滑动不许滚背景；iOS 上 overflow:hidden
// 锁不住背景滚动，只能在 touchmove 源头拦。卡片内部的滑动放行，由卡片自己滚。
document.addEventListener('touchmove', e => {
  if (!document.body.classList.contains('sheet-open')) return;
  if (!(e.target.closest && e.target.closest('.sheet > div'))) e.preventDefault();
}, { passive: false });

/* ---------- AI チャット ----------
   全画面の会話ビュー。本文だけがスクロールし、ヘッダーと入力欄は固定。
   履歴はメッセージを押しのけるインラインリストではなく、本文領域に重ねる。 */
function askChatHTML() {
  return `<div class="ask-body" id="ask-body">
      <div class="ask-empty" id="ask-empty">
        <div class="ask-empty-mark">${ic('chat')}</div>
        <h3>この単語について聞く</h3>
        <p>意味の違い、使い方、覚え方はもちろん、<br>内容の修正もここから指示できます。</p>
        <div class="ask-suggestions">
          <button type="button" data-prompt="この単語の意味のニュアンスを教えてください。">意味のニュアンス</button>
          <button type="button" data-prompt="この単語を使った自然な例文をいくつか作ってください。">例文を作って</button>
          <button type="button" data-prompt="この単語の覚え方を教えてください。">覚え方を教えて</button>
        </div>
      </div>
      <div class="ask-log" id="ask-log" hidden></div>
      <section class="ask-history" id="ask-history" aria-label="会話履歴" hidden>
        <div class="ask-history-head">
          <div><h3>会話履歴</h3><p>この端末に保存された過去の会話</p></div>
          <button class="chat-icon" id="ask-hist-close" type="button" aria-label="履歴を閉じる">${ic('x')}</button>
        </div>
        <div class="ask-histlist" id="ask-histlist"></div>
      </section>
    </div>
    <div class="ask-box">
      <input id="ask-in" placeholder="質問や修正の指示を入力" autocomplete="off" enterkeyhint="send">
      <button class="ask-send" id="ask-send" type="button" aria-label="送信">${ic('send')}</button>
    </div>`;
}

/* AI 回复的迷你 markdown：模型常输出 **粗体**、列表、链接，纯文本上屏会把标记原样露出来。
   先整体转义再做变换（esc 在 mdHTML 里），只认 http(s) 链接，所以拼出来的 HTML 不可注入。
   流式时 ** 等标记可能还没闭合：正则只配对闭合的，未闭合部分保持原文，闭合后下一次增量自动生效。 */
function mdInlineLite(s) {
  return s
    .replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\s](?:[^*]*[^*\s])?)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_([^_\s](?:[^_]*[^_\s])?)_(?![\w])/g, '$1<em>$2</em>')
    .replace(/~~([^~]+?)~~/g, '<del>$1</del>');
}
function mdInline(s) {          // s 已转义；code 和链接先摘出来防误伤别的变换
  const stash = [];
  const keep = html => '\u0001' + (stash.push(html) - 1) + '\u0001';
  s = s.replace(/`([^`\n]+)`/g, (m, c) => keep('<code>' + c + '</code>'));
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (m, t, u) => keep('<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + mdInlineLite(t) + '</a>'));
  s = mdInlineLite(s);
  let guard = 0;               // 链接里的 code 占位符要多轮才能还原完（上限防死循环）
  while (s.includes('\u0001') && guard++ < 10)
    s = s.replace(/\u0001(\d+)\u0001/g, (m, i) => stash[+i]);
  return s;
}
function mdTableCells(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map(c => c.trim());
}
function mdTableAligns(line) {
  if (!line.includes('|')) return null;
  const cells = mdTableCells(line);
  if (!cells.every(c => /^:?-{3,}:?$/.test(c))) return null;
  return cells.map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '');
}
function mdTableHTML(headers, aligns, rows) {
  const cell = (tag, text, i) => `<${tag}${aligns[i] ? ` style="text-align:${aligns[i]}"` : ''}>${mdInline(text)}</${tag}>`;
  let html = '<div class="md-table-wrap"><table><thead><tr>' + headers.map((h, i) => cell('th', h, i)).join('') + '</tr></thead><tbody>';
  for (const row of rows) {
    while (row.length < headers.length) row.push('');
    html += '<tr>' + row.slice(0, headers.length).map((c, i) => cell('td', c, i)).join('') + '</tr>';
  }
  return html + '</tbody></table></div>';
}
function mdHTML(text) {
  let html = '', para = [], list = null;
  const flushPara = () => { if (para.length) { html += '<p>' + para.map(mdInline).join('<br>') + '</p>'; para = []; } };
  const closeList = () => { if (list) { html += '</' + list + '>'; list = null; } };
  const lines = esc(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    let m;
    if (!t) { flushPara(); closeList(); continue; }
    // 表头 + 分隔行都到齐才认表格；流式只收到表头时仍按原文段落显示。
    const aligns = t.includes('|') && i + 1 < lines.length ? mdTableAligns(lines[i + 1].trim()) : null;
    const headers = aligns && mdTableCells(t);
    if (headers && headers.length === aligns.length) {
      flushPara(); closeList();
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().includes('|')) rows.push(mdTableCells(lines[j++]));
      html += mdTableHTML(headers, aligns, rows);
      i = j - 1;
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(t)) { flushPara(); closeList(); html += '<hr>'; continue; }
    if (m = t.match(/^#{1,6}\s+(.*)$/)) { flushPara(); closeList(); html += '<div class="md-h">' + mdInline(m[1]) + '</div>'; continue; }
    if (m = t.match(/^&gt;\s?(.*)$/)) { flushPara(); closeList(); html += '<blockquote>' + mdInline(m[1]) + '</blockquote>'; continue; }
    if (m = t.match(/^[-*•・]\s+(.*)$/)) {
      flushPara(); if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; }
      html += '<li>' + mdInline(m[1]) + '</li>'; continue;
    }
    if (m = t.match(/^\d+[.)]\s+(.*)$/)) {
      flushPara(); if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; }
      html += '<li>' + mdInline(m[1]) + '</li>'; continue;
    }
    closeList(); para.push(t);
  }
  flushPara(); closeList();
  return html;
}

function wireAsk(el, c) {
  const log = $('#ask-log', el), empty = $('#ask-empty', el);
  const historyPanel = $('#ask-history', el), histList = $('#ask-histlist', el);
  const askIn = $('#ask-in', el), askBox = askIn.closest('.ask-box');
  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 72;
  const scrollBottom = () => { log.scrollTop = log.scrollHeight; updLogFade(log); };
  const messageHTML = m => `<div class="msg msg-${m.role}">${m.role === 'ai' ? mdHTML(m.content) : esc(m.content).replace(/\n/g, '<br>')}</div>`;
  const bubble = (role, content, follow) => {
    log.hidden = false;
    empty.hidden = true;
    log.insertAdjacentHTML('beforeend', messageHTML({ role, content }));
    if (follow) scrollBottom();
    return log.lastElementChild;
  };

  // 会话历史（本机 localStorage，按单词分）：重开恢复上次对话继续问；「新しい会話」で新規、旧会话留在「履歴」里可恢复/删除。
  // msgs=展示记录（user/ai），hist=发给模型的记录（user/assistant），恢复时由 msgs 映射。
  const storeKey = 'mk_askhist_' + c.identifier;
  let state = { active: null, convs: [] };
  try { const raw = JSON.parse(localStorage.getItem(storeKey) || 'null'); if (raw && Array.isArray(raw.convs)) state = raw; } catch {}
  let curConv = state.convs.find(v => v.id === state.active) || state.convs[state.convs.length - 1] || null;
  if (!curConv) { curConv = { id: Date.now(), messages: [] }; state.convs.push(curConv); state.active = curConv.id; }
  let msgs = curConv.messages;
  let hist = msgs.map(m => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.content }));
  let sending = false;
  const saveConv = () => {
    curConv.messages = msgs.slice(-100);
    state.convs = state.convs.filter(v => v.id === curConv.id || v.messages.length).slice(-20);
    state.active = curConv.id;
    try { localStorage.setItem(storeKey, JSON.stringify(state)); } catch {}
  };
  const tools = $('#ask-tools', el);
  tools.innerHTML = `<button class="chat-icon" id="ask-hist" type="button" aria-label="履歴" title="履歴">${ic('history')}</button><button class="chat-icon" id="ask-new" type="button" aria-label="新しい会話" title="新しい会話">${ic('newchat')}</button>`;
  const histBtn = $('#ask-hist', el), newBtn = $('#ask-new', el);
  const updateTools = () => {
    tools.hidden = !(msgs.length || state.convs.length > 1);
    histBtn.hidden = state.convs.length <= 1;
    histBtn.disabled = newBtn.disabled = sending;
    const arch = $('#m-arch', el);
    if (arch) arch.hidden = msgs.length > 0;
  };
  const renderMsgs = () => {
    log.innerHTML = msgs.map(messageHTML).join('');
    log.hidden = !msgs.length;
    empty.hidden = !!msgs.length;
    if (msgs.length) scrollBottom();
  };
  const fmtDate = ts => new Date(ts).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const renderHistList = () => {
    histList.innerHTML = state.convs.slice().reverse().map(v => {
      const first = v.messages.find(m => m.role === 'user');
      const snippet = first ? first.content : '（空の会話）';
      const current = v.id === curConv.id;
      return `<div class="ask-histitem${current ? ' cur' : ''}">
        <button class="ask-resume" data-resume="${v.id}" type="button">
          <span class="ask-histdate">${fmtDate(v.id)}${current ? ' · 現在の会話' : ''}</span>
          <span class="ask-histsummary">${esc(snippet)}</span>
        </button>
        <button class="chat-icon ask-delete" data-del="${v.id}" type="button" aria-label="会話を削除" title="削除">${ic('trash')}</button>
      </div>`;
    }).join('') || '<div class="ask-histempty">履歴はありません</div>';
  };
  const activate = conv => {
    curConv = conv; state.active = conv.id;
    msgs = conv.messages;
    hist = msgs.map(m => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.content }));
    renderMsgs(); saveConv(); updateTools();
  };
  const focusInput = () => {
    positionSheets(kbPredictedHeight());
    askIn.focus();   // 点击手势内同步执行，iOS 才允许直接弹键盘
  };
  const showHistory = show => {
    historyPanel.hidden = !show;
    if (show) { askIn.blur(); renderHistList(); }
  };
  newBtn.onclick = () => {
    if (sending) return;
    const conv = { id: Date.now(), messages: [] };
    state.convs.push(conv);
    activate(conv);
    showHistory(false);
    focusInput();
  };
  histBtn.onclick = () => { if (!sending) showHistory(historyPanel.hidden); };
  $('#ask-hist-close', el).onclick = () => showHistory(false);
  histList.onclick = e => {
    if (sending) return;
    const del = e.target.closest('[data-del]'), res = e.target.closest('[data-resume]');
    if (del) {
      const id = +del.dataset.del;
      state.convs = state.convs.filter(v => v.id !== id);
      if (curConv.id === id) {
        if (!state.convs.length) state.convs.push({ id: Date.now(), messages: [] });
        activate(state.convs[state.convs.length - 1]);
      }
      saveConv(); renderHistList(); updateTools();
    } else if (res) {
      const conv = state.convs.find(v => v.id === +res.dataset.resume);
      if (conv) { activate(conv); showHistory(false); focusInput(); }
    }
  };
  renderMsgs();
  updateTools();

  const send = async text => {
    if (sending) return;
    sending = true;
    bubble('user', text, true);
    msgs.push({ role: 'user', content: text }); saveConv(); updateTools();
    // 等待动画：三个点轮流跳；首个增量到达时换成逐渐长出来的气泡
    log.insertAdjacentHTML('beforeend', '<div class="msg msg-ai msg-typing" aria-label="AIが回答中"><i></i><i></i><i></i></div>');
    scrollBottom();
    const wait = log.lastElementChild;
    let ai = null, full = '';
    try {
      // 流式（NDJSON 一行一个事件）：d=增量 / end=结束（动作模式的 reply 和执行结果在这） / err
      const r = await fetch('/api/ask', {
        headers: { 'content-type': 'application/json' },
        method: 'POST',
        body: JSON.stringify({ identifier: c.identifier, message: text, history: hist.slice() }),
      });
      if (!r.ok || !r.body) throw new Error(await r.text());
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '', end = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.t === 'd') {
            // 用户上滑后就停在原处；只有原本贴底时才让流式气泡继续跟随。
            const follow = nearBottom();
            if (!ai) { wait.remove(); ai = bubble('ai', '', false); }
            full += ev.v;
            ai.innerHTML = mdHTML(full);
            if (follow) scrollBottom(); else updLogFade(log);
          } else if (ev.t === 'end') {
            end = ev;
          } else if (ev.t === 'err') {
            throw new Error(ev.msg);
          }
        }
      }
      if (end) {
        const follow = nearBottom();
        // 动作模式：文本没流过，end 里带整理好的 reply
        if (end.reply != null && !ai) {
          wait.remove();
          full = end.reply;
          ai = bubble('ai', '', false);
        }
        if (end.done.length) {
          full += '\n✓ ' + end.done.join('\n✓ ');
          toast('修正しました');
        }
        ai.innerHTML = mdHTML(full);
        if (follow) scrollBottom(); else updLogFade(log);
      }
      hist.push({ role: 'user', content: text }, { role: 'assistant', content: full });
      msgs.push({ role: 'ai', content: full }); saveConv();
    } catch (err) {
      let msg = err.message;
      try { msg = JSON.parse(msg).detail || msg; } catch {}
      const follow = nearBottom();
      if (ai) {
        full += '\n失敗しました：' + msg;
        ai.innerHTML = mdHTML(full);
      } else {
        wait.classList.remove('msg-typing');
        wait.classList.add('msg-error');
        wait.textContent = '失敗しました：' + msg;
        full = '失敗しました：' + msg;
      }
      hist.push({ role: 'user', content: text }, { role: 'assistant', content: full });
      msgs.push({ role: 'ai', content: full }); saveConv();
      if (follow) scrollBottom();
    } finally {
      sending = false;
      updateTools();
    }
  };

  // 真正拖过才标记为用户滚动：点空白收键盘只是 tap，不能因此关掉高度变化时的重锚。
  log.addEventListener('touchstart', e => {
    const t = e.touches[0];
    log._askTouchStart = t ? [t.clientX, t.clientY] : null;
    log._askScrollGesture = false;
  }, { passive: true });
  log.addEventListener('touchmove', e => {
    const t = e.touches[0], p = log._askTouchStart;
    if (t && p && Math.hypot(t.clientX - p[0], t.clientY - p[1]) > 8) log._askScrollGesture = true;
  }, { passive: true });
  const endScrollGesture = () => {
    if (log._askScrollGesture) log._askScrollUntil = performance.now() + 450;
    log._askScrollGesture = false;
    log._askTouchStart = null;
  };
  log.addEventListener('touchend', endScrollGesture, { passive: true });
  log.addEventListener('touchcancel', endScrollGesture, { passive: true });
  log.addEventListener('wheel', () => { log._askScrollUntil = performance.now() + 180; }, { passive: true });
  log.addEventListener('scroll', () => updLogFade(log), { passive: true });
  log.addEventListener('click', e => { if (e.target === log) askIn.blur(); });
  empty.addEventListener('click', e => { if (!e.target.closest('button')) askIn.blur(); });

  $('#ask-close', el).onclick = () => el.remove();
  const syncSend = () => askBox.classList.toggle('has-text', !!askIn.value.trim());
  askIn.addEventListener('input', syncSend);
  empty.querySelectorAll('[data-prompt]').forEach(btn => btn.onclick = () => {
    askIn.value = btn.dataset.prompt;
    syncSend();
    focusInput();
  });
  $('#ask-send', el).onclick = e => act(e.currentTarget, async () => {
    const t = askIn.value.trim();
    if (!t || sending) return;
    askIn.blur();   // 送信後はキーボードを閉じる（Enter からの送信も同じ挙動）
    askIn.value = '';
    syncSend();
    await send(t);
  });
  askIn.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('#ask-send', el).click(); }
  });
  return send;
}

function openAsk(c, firstMsg) {
  const el = sheet(`${chatHeaderHTML(c, false)}${askChatHTML()}`);
  el.firstElementChild.classList.add('chat-sheet', 'chat-full');
  const send = wireAsk(el, c);
  if (firstMsg) send(firstMsg);
  else { positionSheets(kbPredictedHeight()); $('#ask-in', el).focus(); }   // 点开即弹键盘（同步在点击手势里调，iOS 才放行）
}

/* ---------- 補充待ち ---------- */
let pendObserver = null, pendLoading = false, pendingAutoDone = false;

const pendItemHTML = it => `
      <div class="item">
        <div class="hl" data-open="${it.identifier}">${esc(it.headline)}</div>
        <div class="dim small">${esc(it.reading)}</div>
        <div class="row wrap" style="margin-top:8px">
          ${it.audio ? `<button class="small ghost" data-play="/${it.audio}">${ic('speaker')}</button>` : ''}
          <a class="btn small" href="${esc(it.monokakido)}">物書堂で調べる</a>
          <button class="small" data-edit="${it.identifier}">内容を追加</button>
        </div>
      </div>`;
const pendPageHTML = (items, total) => `
    <div class="list">${items.map(pendItemHTML).join('') || '<div class="empty-state">なし</div>'}</div>`;

async function viewPending(kind, append, preset) {
  const prevTabScroll = $('.filter-tabs.has-ind')?.scrollLeft || 0;   // 重绘で新 DOM の scrollLeft が 0 に戻るのを防ぐ
  const prevSubScroll = $('.subscroll')?.scrollTop || 0;
  S.view = 'pending';   // 外壳クラスは描画直前まで付けない（取得中のホームが flex 化して放大して見えるため）
  S.pendingKind = kind;
  if (!append) { S.pendItems = []; if (pendObserver) { pendObserver.disconnect(); pendObserver = null; } }
  const r = preset || await api(`/api/pending?kind=${kind}&limit=60&offset=${S.pendItems.length}`);
  if (S.view !== 'pending') return;   // 加载中に戻った場合は描き直さない
  if (!append && !preset && !pendingAutoDone) {
    pendingAutoDone = true;
    const other = kind === 'no_dict' ? 'no_example' : 'no_dict';
    if (r.total === 0 && r.counts && r.counts[other] > 0) return viewPending(other);
  }
  S.pendItems = append ? S.pendItems.concat(r.items) : r.items;
  setMode(false, true);
  app.innerHTML = `
    <div class="wl-fixed">${subTopbar('補充待ち')}
    <div class="wl-head">
    <div class="tabs filter-tabs has-ind">
      <button data-kind="no_dict" class="${kind === 'no_dict' ? 'on' : ''}" aria-pressed="${kind === 'no_dict'}"><span class="ht-fill" aria-hidden="true"></span><span class="ht-label">辞書なし</span></button>
      <button data-kind="no_example" class="${kind === 'no_example' ? 'on' : ''}" aria-pressed="${kind === 'no_example'}"><span class="ht-fill" aria-hidden="true"></span><span class="ht-label">例文なし</span></button>
    </div>
    </div>
    </div>
    <div class="subscroll"><div class="pager"><div class="pager-strip" id="pager-strip">
      <div class="pager-page" id="pager-cur">${pendPageHTML(S.pendItems, r.total)}</div>
      <div class="pager-page pager-peek" id="pager-peek" hidden></div>
    </div></div>
    ${S.pendItems.length < r.total ? '<div id="pend-sentinel" class="pageload" style="padding:16px 0"><i class="spin"></i></div>' : ''}</div>`;
  app.querySelector('[data-go]').onclick = () => viewHome();
  app.querySelectorAll('[data-kind]').forEach(b => b.onclick = e => act(e.currentTarget, () => viewPending(b.dataset.kind)));
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = () => play(b.dataset.play));
  app.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { if (S.swiped) return; openWord(b.dataset.open); });
  app.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    openManual(S.pendItems.find(x => x.identifier === b.dataset.edit));
  });
  // 下滑渐进式加载（同単語一覧）：sentinel 接近视口时拉下一页重绘
  if (pendObserver) pendObserver.disconnect();
  const sentinel = $('#pend-sentinel');
  if (sentinel) {
    pendObserver = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && !pendLoading && !(sw && sw.following)) {
        pendLoading = true;
        viewPending(kind, true).catch(() => {}).finally(() => { pendLoading = false; });
      }
    }, { root: sentinel.closest('.subscroll'), rootMargin: '800px' });
    pendObserver.observe(sentinel);
  }
  const ptabs = $('.filter-tabs.has-ind');
  if (ptabs) ptabs.scrollLeft = prevTabScroll;
  if (append) { const sc = $('.subscroll'); if (sc) sc.scrollTop = prevSubScroll; }
  wireSubScroll();
  playEnter('fwd');
}

function openManual(it) {
  const m = it.manual || {};
  const join = k => (m[k] || []).map(x => x.zh ? x.zh.join('；') : (x.text || x.ja || '')).join('\n');
  // 只缺例句的词（status=ok、已有词典释义）只显示例文框，不再让用户填中日释义（留空本来也不覆盖）
  const needDef = it.status !== 'ok';
  const el = sheet(`
    <h2>内容を追加</h2>
    <div class="dim small">${esc(it.headline)}</div>
    ${needDef ? `<label>中国語の意味（1 行 1 件）<textarea id="m-zh">${esc(join('senses'))}</textarea></label>
    <label>日本語の意味（1 行 1 件）<textarea id="m-jpn">${esc(join('jpn_defs'))}</textarea></label>` : ''}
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
        senses: lines($('#m-zh', el)?.value || ''),
        jpn_defs: lines($('#m-jpn', el)?.value || ''),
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

let wlObserver = null, wlLoading = false;
const wordRowHTML = it => `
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
        ${it.audio ? `<button class="small ghost" data-play="/${it.audio}">${ic('speaker')}</button>` : ''}
      </div>`;
const wordPageHTML = (items, total) => `
    <div class="list">${items.map(wordRowHTML).join('') || '<div class="empty-state">該当なし</div>'}</div>`;

async function viewWords(append, preset) {
  const prevTabScroll = $('.filter-tabs.has-ind')?.scrollLeft || 0;   // 重绘で新 DOM の scrollLeft が 0 に戻るのを防ぐ
  const prevSubScroll = $('.subscroll')?.scrollTop || 0;
  S.view = 'words';   // 外壳クラスは描画直前まで付けない（取得中のホームが flex 化して放大して見えるため）
  if (S.wq === undefined) { S.wq = ''; S.wkind = 'all'; S.witems = []; }
  const keepFocus = document.activeElement && document.activeElement.id === 'wq';
  const offset = append ? S.witems.length : 0;
  const r = preset || await api(`/api/words?q=${encodeURIComponent(S.wq)}&kind=${S.wkind}&limit=50&offset=${offset}`);
  if (!append && S.view !== 'words') return;   // 初回加载中に戻った場合は描き直さない（追加読み込みは現ビュー前提）
  S.witems = append ? S.witems.concat(r.items) : r.items;
  setMode(false, true);
  app.innerHTML = `
    <div class="wl-fixed">${subTopbar('単語一覧')}
    <div class="wl-head has-search">
    <div class="search"><input id="wq" type="search" lang="ja" enterkeyhint="search" placeholder="漢字・かなで検索" value="${esc(S.wq)}"></div>
    <div class="wtabs filter-tabs has-ind">${W_TABS.map(([k, label]) =>
      `<button data-kind="${k}" class="wt-${k}${S.wkind === k ? ' on' : ''}" aria-pressed="${S.wkind === k}"><span class="ht-fill" aria-hidden="true"></span><span class="ht-label">${label}<span class="dim">${r.counts[k]}</span></span></button>`).join('')}</div>
    </div>
    </div>
    <div class="subscroll"><div class="pager"><div class="pager-strip" id="pager-strip">
      <div class="pager-page" id="pager-cur">${wordPageHTML(S.witems, r.total)}</div>
      <div class="pager-page pager-peek" id="pager-peek" hidden></div>
    </div></div>
    ${S.witems.length < r.total ? '<div id="wl-sentinel" class="pageload" style="padding:16px 0"><i class="spin"></i></div>' : ''}</div>`;

  app.querySelector('[data-go]').onclick = () => viewHome();
  app.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { S.wkind = b.dataset.kind; viewWords(); });
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = e => { e.stopPropagation(); play(b.dataset.play); });
  app.querySelectorAll('.wl').forEach(row => row.onclick = () => { if (S.swiped) return; openWord(row.dataset.id); });
  // 渐进式加载：sentinel 接近视口时自动拉下一页（rootMargin 提前量让加载在滚到前完成，不出按钮）
  if (wlObserver) wlObserver.disconnect();
  const sentinel = $('#wl-sentinel');
  if (sentinel) {
    wlObserver = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && !wlLoading && !(sw && sw.following)) {
        wlLoading = true;
        viewWords(true).catch(() => {}).finally(() => { wlLoading = false; });
      }
    }, { root: sentinel.closest('.subscroll'), rootMargin: '800px' });
    wlObserver.observe(sentinel);
  }
  const input = $('#wq');
  let timer;
  // 组字期间（IME 还在选词）不能触发搜索重渲染：重渲染会换掉输入框 DOM，
  // composition 被强制结束、假名直接上屏，汉字选不出来。选完词（compositionend）再搜。
  let composing = false;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      S.wq = input.value;
      S.wsel = [input.selectionStart, input.selectionEnd];   // 重渲染后把光标放回原处
      viewWords();
    }, 300);
  };
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; schedule(); });
  input.oninput = e => { if (!composing && !e.isComposing) schedule(); };
  if (keepFocus) {
    input.focus();
    const [a, b] = S.wsel || [input.value.length, input.value.length];
    try { input.setSelectionRange(a, b); } catch { input.setSelectionRange(input.value.length, input.value.length); }
    S.wsel = null;
  }
  // 筛选重绘后保持选中项可见；只滚 chip 列，不带动页面或垂直位置。
  const tabs = $('.filter-tabs', app), selected = $('.filter-tabs button.on', app);
  if (tabs) tabs.scrollLeft = prevTabScroll;   // 着色が戻った瞬間に整行が跳ばないよう、先に旧位置へ戻す
  if (append) { const sc = $('.subscroll'); if (sc) sc.scrollTop = prevSubScroll; }
  wireSubScroll();
  if (tabs && selected) {
    const tr = tabs.getBoundingClientRect(), br = selected.getBoundingClientRect();
    if (br.right > tr.right - 14) tabs.scrollLeft += br.right - tr.right + 14;
    else if (br.left < tr.left + 14) tabs.scrollLeft -= tr.left + 14 - br.left;
  }
  playEnter('fwd');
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
    <div class="row" style="margin-bottom:8px">
      <div class="grow sheet-title">${esc(c.headline)}</div>
      <button class="chat-icon" id="w-ask" aria-label="AIに質問" title="AIに質問">${ic('chat')}</button>
    </div>
    ${keys.map(k => layerHTML(c, k)).join('')}
    <div class="row" style="margin-top:6px">
      <a class="btn small grow" href="mkdictionaries:///?text=${encodeURIComponent(c.primary_form)}">物書堂で調べる</a>
      <button class="small grow" id="w-arch">${c.archived ? '復元' : 'アーカイブ'}</button>
    </div>`;
  el.querySelectorAll('[data-play]').forEach(b => b.onclick = () => play(b.dataset.play));
  playSequence(wordAudioSeq(c));   // 打开详情自动播一遍读音（异读每个读音各一遍）
  $('#w-ask', el).onclick = () => openAsk(c);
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

/* ---------- 長押し検索：例句・释义里的词就地查 ----------
   长按（340ms，早于系统选区发起）层文本 → caretRangeFromPoint 找到落点字符 → 向两侧扩到词字符连续段 →
   生成包含落点的候选子串（长优先、每长度取两端）一次问 /api/lookup。在库的点开详情，
   没在库的给物書堂入口（在那边收藏后下次构建自动进学習対象）。「もっと見る」里结构化的
   关联词是 .lk span，点击（capture 阶段拦截，不触发点空白披露）走同一条路。 */
const WORD_CHAR = /[\u3040-\u30ff\u3400-\u9fffA-Za-z0-9]/;

function lookupCandidates(run, pos) {
  const cands = [];
  const add = s => { if (s && !cands.includes(s)) cands.push(s); };
  add(run);
  for (let len = run.length - 1; len >= 2 && cands.length < 24; len--) {
    const a = Math.max(0, pos - len + 1);
    add(run.slice(a, a + len));
    const b = Math.min(pos, run.length - len);
    add(run.slice(b, b + len));
  }
  if (run.length < 2) add(run);
  return cands;
}

function maybeLookupHint() {
  if (localStorage.getItem('mk_lookup_hint')) return;
  localStorage.setItem('mk_lookup_hint', '1');
  toast('単語を長押しすると調べられます');
}

async function openLookup(run, cands, mention) {
  const el = sheet('<div class="pageload" style="padding:30px 0"><i class="spin"></i></div>');
  let items = [];
  try {
    const r = await api('/api/lookup', { method: 'POST', body: { texts: cands, mention: !!mention } });
    items = r.items || [];
  } catch (err) {
    el.remove();
    return toast('検索に失敗：' + err.message);
  }
  const best = items.length ? items[0].q : run;
  el.firstElementChild.innerHTML = `
    <div class="row" style="margin-bottom:8px">
      <h2 class="grow sheet-title" style="margin:0">「${esc(run)}」</h2>
    </div>
    ${items.length ? items.map(it => `
      <div class="wl" data-id="${esc(it.identifier)}">
        <div class="main">
          <div class="hl">${esc(it.headline)}</div>
          <div class="rd">${esc(it.reading)}</div>
          <div class="chips">
            ${it.jlpt ? `<span class="chip">${esc(it.jlpt)}</span>` : ''}
            ${it.freq_rank ? `<span class="chip">頻度 ${it.freq_rank}</span>` : ''}
            ${it.state === 0 ? '<span class="chip">未学習</span>' : `<span class="chip">学習 ${it.reps} 回</span>`}
          </div>
        </div>
      </div>`).join('')
      : '<div class="empty-state" style="padding:24px 8px 8px">単語帳にはまだ登録されていません。</div>'}
    <div class="row" style="margin-top:12px">
      <a class="btn small grow" href="mkdictionaries:///?text=${encodeURIComponent(best)}">物書堂で調べる</a>
      ${items.length ? '' : '<button class="small grow primary" id="lk-add">単語帳に追加</button>'}
    </div>
    ${items.length ? '' : '<div class="dim small" style="margin-top:8px">追加すると、次回の取り込みで読み・意味・例文が補われます。</div>'}`;
  el.querySelectorAll('.wl').forEach(row => row.onclick = () => { el.remove(); openWord(row.dataset.id); });
  const addBtn = $('#lk-add', el);
  if (addBtn) addBtn.onclick = e => act(e.currentTarget, async () => {
    try {
      const r = await api('/api/add-word', {method: 'POST', body: {text: best}});
      el.remove();
      toast(r.exists ? 'すでに登録されています' : '追加しました');
    } catch (err) {
      toast('追加に失敗：' + err.message);
    }
  });
}

function segmentAt(text, offset) {
  try {
    const segs = [...new Intl.Segmenter('ja-JP', { granularity: 'word' }).segment(text)];
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (offset >= s.index && offset < s.index + s.segment.length) {
        // WebKit 会把 ますます 切成 ます+ます（次々・さま... 这类叠词同理），落点在其中一段时
        // 查到的词只剩一半、还原还会拿着半截词乱配。相邻段与本段全等就并起来，其余不动。
        let seg = s.segment;
        while (segs[i + 1] && segs[i + 1].segment === s.segment) seg += segs[++i].segment;
        return seg === s.segment ? s : { segment: seg, index: s.index };
      }
    }
  } catch {}
  return null;
}

/* 动词/形容词变形还原：把查到的活用形变回词典形当候选（服务端只认精确命中，多生成无害）。
   恵まれている → 恵まれて → 恵まれる → 恵む 这样链式还原；促音便/拨音便/イ音便
   一并生成同行候选（って→う・つ・る、んで→ぬ・む・ぶ、いで→く・ぐ），真词由服务端筛。 */
const A2U = {'か':'く','が':'ぐ','さ':'す','ざ':'ず','た':'つ','だ':'つ','な':'ぬ','は':'う','ば':'ぶ','ぱ':'ぷ','ま':'む','や':'う','ら':'る','わ':'う'};
const I2U = {'き':'く','ぎ':'ぐ','し':'す','じ':'ず','ち':'つ','に':'ぬ','ひ':'う','び':'ぶ','み':'む','り':'る','い':'う'};
const E2U = {'け':'く','げ':'ぐ','せ':'す','ぜ':'ず','て':'つ','で':'つ','ね':'ぬ','へ':'う','べ':'ぶ','め':'む','れ':'る','え':'う'};
const O2U = {'こ':'く','ご':'ぐ','そ':'す','と':'つ','の':'ぬ','も':'む','ぼ':'ぶ','ろ':'る','お':'う'};
function mapLast(s, map) { const m = map[s[s.length - 1]]; return m ? s.slice(0, -1) + m : null; }
function deinflectForms(s) {
  const out = new Set();
  let frontier = [s];
  for (let round = 0; round < 3; round++) {
    const next = [];
    const add = x => { if (x && x.length >= 2 && x !== s && !out.has(x)) { out.add(x); next.push(x); } };
    // 一段動詞の「+る」候補は語幹末がえ段・漢字のときだけ出す。助詞や連用形の残り（はます→はる、
    // すます→する）のように、たまたま実在する単語に化けるゴミ候補を防ぐ。する/くる/いる の
    // 語幹1字の例外は個別に足す（きます は着る・来るの両方あり得るので両方出す）。
    const addIchidan = st => {
      if (!st) return;
      if (st === 'し') { add('する'); return; }
      if (st === 'き') { add('くる'); add('きる'); return; }
      const last = st[st.length - 1];
      if (/[\u3400-\u9fff]/.test(last) || 'けげせぜてでねへべめれえい'.includes(last)) add(st + 'る');
    };
    for (const f of frontier) {
      for (const suf of ['ています','ていた','ている','てある','ておく','てしまう','ちゃう','じゃう'])
        if (f.endsWith(suf)) add(f.slice(0, -suf.length) + 'て');
      if (f.endsWith('って')) { const st = f.slice(0, -2); add(st + 'う'); add(st + 'つ'); if (st.length >= 2 || (st && 'あない'.includes(st)) || /[\u3400-\u9fff]/.test(st[st.length - 1] || '')) add(st + 'る'); if (/[\u3400-\u9fff]/.test(st[st.length - 1] || '')) add(st + 'く'); }
      else if (f.endsWith('んで')) { const st = f.slice(0, -2); add(st + 'ぬ'); add(st + 'む'); add(st + 'ぶ'); }
      else if (f.endsWith('いで')) { const st = f.slice(0, -2); add(st + 'く'); add(st + 'ぐ'); }
      else if (f.endsWith('いて')) { const st = f.slice(0, -2); add(st + 'く'); add(st + 'ぐ'); }
      else if (f.endsWith('して')) { const st = f.slice(0, -2); add(st + 'す'); add(st + 'する'); }
      else if (f.endsWith('て')) addIchidan(f.slice(0, -1));
      if (f.endsWith('った')) { const st = f.slice(0, -2); add(st + 'う'); add(st + 'つ'); if (st.length >= 2 || (st && 'あない'.includes(st)) || /[\u3400-\u9fff]/.test(st[st.length - 1] || '')) add(st + 'る'); if (/[\u3400-\u9fff]/.test(st[st.length - 1] || '')) add(st + 'く'); }
      else if (f.endsWith('んだ')) { const st = f.slice(0, -2); add(st + 'ぬ'); add(st + 'む'); add(st + 'ぶ'); }
      else if (f.endsWith('いだ')) { const st = f.slice(0, -2); add(st + 'く'); add(st + 'ぐ'); }
      else if (f.endsWith('いた')) { const st = f.slice(0, -2); add(st + 'く'); add(st + 'ぐ'); }
      else if (f.endsWith('した')) { const st = f.slice(0, -2); add(st + 'す'); add(st + 'する'); }
      else if (f.endsWith('た')) addIchidan(f.slice(0, -1));
        else if (f.endsWith('だ')) addIchidan(f.slice(0, -1));
      if (f.endsWith('ない')) { const st = f.slice(0, -2); add(mapLast(st, A2U)); addIchidan(st); }
      for (const suf of ['ました','ません','ます','たい']) {
        if (f.endsWith(suf)) { const st = f.slice(0, -suf.length); add(mapLast(st, I2U)); addIchidan(st); break; }
      }
      if (f.endsWith('られる')) addIchidan(f.slice(0, -3));
      else if (f.endsWith('れる')) add(mapLast(f.slice(0, -2), A2U));
      if (f.endsWith('させる')) addIchidan(f.slice(0, -3));
      else if (f.endsWith('せる')) add(mapLast(f.slice(0, -2), A2U));
      if (f.endsWith('よう')) { addIchidan(f.slice(0, -2)); add(mapLast(f.slice(0, -1), O2U)); }
      if (f.endsWith('れば')) { const st = f.slice(0, -2); add(mapLast(st, E2U)); addIchidan(st); }
      if (f.endsWith('くない')) add(f.slice(0, -3) + 'い');
      else if (f.endsWith('かった')) add(f.slice(0, -3) + 'い');
      else if (f.endsWith('くて')) add(f.slice(0, -2) + 'い');
      else if (f.endsWith('ければ')) add(f.slice(0, -3) + 'い');
      if (f.endsWith('じゃない')) add(f.slice(0, -4));
      else if (f.endsWith('なった')) add(f.slice(0, -3));
    }
    if (!next.length) break;
    frontier = next;
  }
  return [...out];
}

function doLookupAt(x, y) {
  const range = document.caretRangeFromPoint(x, y);
  if (!range || !range.startContainer || range.startContainer.nodeType !== 3) return;
  // 振り仮名の <rt> や <mark> でテキストノードが割れていると落点ノード内しか広げられず、
  // 「否む」の「否」だけを拾う。親ブロックの本文テキスト（<rt>除く）を繋いでから広げる。
  let text = range.startContainer.textContent, anchor = range.startOffset;
  const block = range.startContainer.parentElement?.closest('div, h2, p, li');
  if (block) {
    let flat = '', pos = -1;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.parentElement?.closest('rt')) continue;
      if (n === range.startContainer) pos = flat.length + range.startOffset;
      flat += n.textContent;
    }
    if (pos >= 0 && flat) { text = flat; anchor = pos; }
  }
  let l = anchor, r = anchor;
  while (l > 0 && WORD_CHAR.test(text[l - 1])) l--;
  while (r < text.length && WORD_CHAR.test(text[r])) r++;
  if (!l && !r) return;
  let run = text.slice(l, r);
  const fullRun = run, fullPos = anchor - l;
  let cands = lookupCandidates(run, fullPos);
  // 例句是一整块文本节点，直接扩段会把整句当词：先用分词定位到落点所在的词，
  // 分词结果排最前，扩段候选留作兜底（分词切错时还能搜到）。
  const seg = segmentAt(text, anchor);
  let segText = null;
  if (seg && seg.segment.trim() && !/^[。、．，！？「」『』（）()【】・:：;；\s]+$/.test(seg.segment)) {
    segText = seg.segment;
    run = seg.segment;
    const segCands = lookupCandidates(seg.segment, Math.min(anchor - seg.index, seg.segment.length - 1));
    cands = [...segCands, ...cands.filter(c => !segCands.includes(c))].slice(0, 24);
  }
  // 活用形还原排最前：分词常把 恵まれている 切成 恵|まれ|て|いる，落点在假名片段上时
  // 直接查片段会配到无关词（まれ=稀）。还原只跑落点附近的有限窗口（分词前后扩几个字、
  // 含落点的 ≤12 字子串），过长的中间形（如整句+て）直接丢掉，不让它们挤占候选名额。
  const bases = [];
  const addBase = s => { if (s && s.length >= 2 && !bases.includes(s)) bases.push(s); };
  if (segText) {
    addBase(segText);
    addBase(text.slice(Math.max(l, seg.index - 3), Math.min(r, seg.index + seg.segment.length + 6)));
  }
  for (let len = 2; len <= Math.min(12, fullRun.length); len++)
    for (let s0 = Math.max(0, fullPos - len + 1); s0 <= Math.min(fullPos, fullRun.length - len); s0++)
      addBase(fullRun.slice(s0, s0 + len));
  const deinf = [];
  for (const base of bases)
    for (const d of deinflectForms(base)) if (!deinf.includes(d)) deinf.push(d);
  const filtered = deinf.filter(d => d.length <= (segText ? segText.length + 4 : 12));
  filtered.sort((a, b) => b.length - a.length);
  if (filtered.length) {
    cands = [...filtered, ...cands.filter(c => !filtered.includes(c))].slice(0, 48);
    if (segText && !/[\u3400-\u9fff]/.test(segText) && segText.length <= 3) {
      const kj = filtered.filter(d => /[\u3400-\u9fff]/.test(d)).sort((a, b) => a.length - b.length)[0];
      if (kj) { run = kj; cands = cands.filter(c => c !== segText); }
    }
  }
  // 点在中文释义层时才允许服务端用「释义包含」兜底；日语文本里只认词本身，
  // 否则「女性」会配到一堆释义里提到女性的无关词。
  const layerEl = range.startContainer.parentElement?.closest('.layer');
  const inZh = !!layerEl?.querySelector('h2')?.textContent.startsWith('中国語');
  window.getSelection()?.removeAllRanges();
  S.swiped = true;
  setTimeout(() => { S.swiped = false; }, 600);
  suppressNextClick();
  openLookup(run, cands, inZh);
}

let lpTimer = null, lpXY = null, lpFired = false, lpTouchEv = null, lpClearTimer = null, lpSession = 0;
document.addEventListener('touchstart', e => { lpTouchEv = e; }, { passive: false });
document.addEventListener('pointerdown', e => {
  if (!e.target.closest || !e.target.closest('.layer')) return;
  if (e.target.closest('button, a, input, textarea, select, summary, .lk')) return;
  lpFired = false;
  lpSession++;
  lpXY = [e.clientX, e.clientY];
  clearTimeout(lpTimer);
  lpTimer = setTimeout(() => {
    lpTimer = null;
    lpFired = true;
    // 查词已触发：取消这次触摸的默认行为（系统选区/放大镜的源头），并在松手前持续清选区——
    // iOS 的长按选区在 500ms 左右才发起，正好在弹层打开之后，样式压不住，只能现场清。
    try { lpTouchEv?.preventDefault(); } catch {}
    doLookupAt(lpXY[0], lpXY[1]);
    clearInterval(lpClearTimer);
    lpClearTimer = setInterval(() => window.getSelection()?.removeAllRanges(), 80);
  }, 340);
});
document.addEventListener('selectionchange', () => {
  if (lpFired && window.getSelection()?.rangeCount > 0) window.getSelection().removeAllRanges();
});
document.addEventListener('pointermove', e => {
  if (lpTimer && lpXY && Math.hypot(e.clientX - lpXY[0], e.clientY - lpXY[1]) > 10) clearTimeout(lpTimer);
}, { passive: true });
['pointerup', 'pointercancel'].forEach(ev =>
  document.addEventListener(ev, () => {
    clearTimeout(lpTimer);
    // 长按已触发查词后，iOS 的系统选区/手柄有时在松手之后才冒出来（实测截图），
    // 所以松手不清定时器：再守 2.5 秒持续清选区（selectionchange 也照删），
    // 期间有新触摸则作废这次收尾，新会话自己管。
    if (lpFired) {
      const my = lpSession;
      window.getSelection()?.removeAllRanges();
      setTimeout(() => {
        if (my !== lpSession) return;
        lpFired = false;
        clearInterval(lpClearTimer);
        lpClearTimer = null;
        window.getSelection()?.removeAllRanges();
      }, 2500);
    }
  }, { passive: true }));
document.addEventListener('contextmenu', e => {
  if (e.target.closest && e.target.closest('.layer')) e.preventDefault();
});
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-lookup]');
  if (!b || S.swiped) return;
  e.stopPropagation();
  e.preventDefault();
  openLookup(b.dataset.lookup, [b.dataset.lookup, b.dataset.reading].filter(Boolean));
}, true);

/* 弹层下拉关闭：卡片滚到顶时从页眉往下拉，卡片跟手走，过 110px 松手就关掉整层，
   不够则回弹。滚到中间时下拉照常滚内容，不接管。 */
let sheetDrag = null;
document.addEventListener('touchstart', e => {
  const card = e.target.closest && e.target.closest('.sheet > div');
  // 全屏对话页里滚动的是消息区而不是卡片本身：消息区不在顶部时下拉交给它原生滚，不接管关闭手势
  const sc = card && e.target.closest && e.target.closest('.ask-log, .ask-histlist');
  if (!card || (sc ? sc.scrollTop > 0 : card.scrollTop > 0)) return;
  if (e.target.closest('input, textarea, select')) return;   // 入力中はカードを動かさない（タップでのカーソル位置決めがずれるため。入力欄内のスクロールもブラウザに任せる）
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
    card.style.transition = 'transform .22s ease-out';
    sheet.style.transition = 'opacity .22s';
    void card.offsetWidth;
    card.style.transform = `translateY(${card.clientHeight}px)`;
    sheet.style.opacity = '0';
    setTimeout(() => sheet.remove(), 230);
  } else if (dy > 0) {
    card.style.transition = 'transform .25s cubic-bezier(.2,.8,.25,1)';
    void card.offsetWidth;
    card.style.transform = '';
    setTimeout(() => { card.style.transition = ''; }, 280);
  }
}
document.addEventListener('touchend', () => sheetDragEnd(true), { passive: true });
document.addEventListener('touchcancel', () => sheetDragEnd(false), { passive: true });

/* ---------- 設定 ---------- */
async function viewSettings() {
  S.view = 'settings';
  setMode(false, true);
  // 先描骨架進設定ページ（首页下方不再显示转圈），データが来たら実内容に差し替える
  app.innerHTML = `
    ${subTopbar('設定')}
    <div class="subscroll"><div class="set-skel" aria-hidden="true">
      <div class="skel skel-title"></div><div class="skel"></div><div class="skel"></div><div class="skel short"></div>
      <div class="skel skel-title"></div><div class="skel"></div><div class="skel short"></div>
    </div>
    <div class="pageload"><i class="spin"></i></div></div>`;
  app.querySelector('[data-go]').onclick = () => viewHome();
  playEnter('fwd');
  const [home, pushCfg] = await Promise.all([
    api('/api/home'),
    api('/api/push/config').catch(() => ({ available: false, public_key: '' })),
  ]);
  if (S.view !== 'settings') return;   // 加载中に戻った場合は描き直さない
  // モデル一覧は表示をブロックしない：保存済みモデルだけで先に描画し、裏で取得して差し替える
  // （端点が落ちているとサーバー側で最大8秒待たされ、設定を開くたびに待たされていた）
  const fetchModels = body => api('/api/llm/models', { method: 'POST', body }).catch(() => ({ models: [] }));
  const s = home.settings;
  const THEMES = [['', '#3b5bdb', '藍'], ['violet', '#7c3aed', '紫'], ['green', '#059669', '緑'], ['rose', '#e11d48', '赤'], ['orange', '#ea580c', '橙'], ['cyan', '#0891b2', '青']];
  let pendingTheme = s.theme || '';
  // 模型做成下拉：已存的模型不在拉回来的列表里（端点没通 / 自定义模型名）时也保留为一个选项，
  // 保存不会把它弄丢；还没选过（空）时放占位项，保存仍是空 = 用服务端默认模型。
  const modelOpts = (list, cur) => {
    const all = [...(list || [])];
    if (cur && !all.includes(cur)) all.unshift(cur);
    return (cur ? '' : '<option value="" selected>（未選択・既定のモデル）</option>')
      + all.map(m => `<option value="${esc(m)}"${m === cur ? ' selected' : ''}>${esc(m)}</option>`).join('')
      || '<option value="">（取得できませんでした）</option>';
  };
  const dayOpts = Array.from({ length: 24 }, (_, h) =>
    `<option value="${h}"${h === s.day_start_hour ? ' selected' : ''}>${h}時</option>`).join('');
  app.innerHTML = `
    ${subTopbar('設定')}
    <div class="subscroll"><section class="set-group">
      <h2 class="set-title">テーマカラー</h2>
      <div class="theme-swatches">${THEMES.map(([v, c, n]) => `<span class="theme-item${(s.theme || '') === v ? ' on' : ''}"><button type="button" class="theme-sw${(s.theme || '') === v ? ' on' : ''}" data-theme-val="${v}" aria-label="${n}" style="background:${c}"></button>${n}</span>`).join('')}</div>
    </section>
    <section class="set-group">
      <h2 class="set-title">通知</h2>
      <div class="set-switch-row">
        <span class="set-switch-label">学習の残りのリマインダー</span>
        <label class="switch" aria-label="通知のオンオフ"><input id="s-notify-switch" type="checkbox" role="switch"><span class="track"></span></label>
      </div>
      <div id="s-notify-time-row" style="display:none">
        <label>通知時刻<input id="s-notify-time" type="time" value="${s.notify_time || '21:00'}"></label>
        ${debugOn() ? '<div class="row" style="margin-top:14px"><button id="s-notify-test" type="button" class="ghost">テスト通知</button></div>' : ''}
      </div>
      <div class="dim small set-help" id="s-notify-state" style="display:none"></div>
    </section>
    <section class="set-group">
      <h2 class="set-title">AI（質問・修正）</h2>
      <label>API URL<input id="s-llm-url" value="${esc(s.llm_url || '')}" placeholder="http://127.0.0.1:3425/v1" autocomplete="off"></label>
      <label>API キー<input id="s-llm-key" type="password" autocomplete="off" placeholder="${s.llm_key_set ? '•'.repeat(24) : '未設定'}"></label>
      <label>モデル</label>
      <div class="row">
        <select id="s-llm-model" style="flex:1;height:48px;margin-top:0">${modelOpts([], s.llm_model || '')}</select>
        <button id="s-llm-refresh" type="button" style="flex:none;height:48px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;line-height:1.2">更新</button>
      </div>
      <div class="dim small set-help">AI への質問や詞句の修正に使う OpenAI 互換端点。URL とキーを入れ替えたら「更新」でその端点のモデルを読み込み直します。空欄なら既定の端点を使います。</div>
    </section>
    <section class="set-group">
      <h2 class="set-title">学習ルール</h2>
      <label>1 日の新規の上限<input id="s-new" type="number" min="0" max="500" value="${s.new_per_day}"></label>
      <label>1 日の復習の上限<input id="s-rev" type="number" min="0" max="2000" value="${s.review_cap}"></label>
      <label>1 セットの枚数<input id="s-size" type="number" min="1" max="100" value="${s.session_size}"></label>
      <div class="dim small set-help">上限は保護のための仕組みです。新規カードは最初の数回の間隔が短いので、上限がないと初回に全単語が期限切れになってしまいます。いつでも変更できます。</div>
      <label>目標記憶率（0.7–0.98）<input id="s-ret" type="number" step="0.01" min="0.7" max="0.98" value="${s.desired_retention}"></label>
      <label>1 日の切り替わり<select id="s-day" class="set-select">${dayOpts}</select></label>
      <div class="dim small set-help">この時間より前に学習した分は前日扱いになります。</div>
    </section>
    <div class="s-status" id="s-status" aria-live="polite"></div>
    <div class="dim small" style="text-align:center;margin-top:20px;line-height:1.7">Miyaoki<br>build ${APP_VERSION.slice(1)}</div></div>`;
  wireSubScroll();
  app.querySelector('[data-go]').onclick = () => viewHome();
  $('#s-llm-refresh').onclick = e => act(e.currentTarget, async () => {
    const body = {};
    const url = $('#s-llm-url').value.trim();
    const key = $('#s-llm-key').value.trim();
    if (url) body.url = url;
    if (key) body.key = key;   // 空欄ならサーバー側の保存済み設定で引く
    const r = await api('/api/llm/models', { method: 'POST', body });
    const sel = $('#s-llm-model');
    sel.innerHTML = modelOpts(r.models, sel.value);
    if (!r.models || !r.models.length) toast('モデル一覧を取得できませんでした');
    else toast(`モデル ${r.models.length} 件を取得しました`);
  });
  // 自動保存：入力欄はフォーカス外れ（失焦）で、その項目だけを部分保存する。
  // 保存は直列キューで1つずつ流す（連打しても古い値が新しい値を上書きしない）。
  const statusEl = $('#s-status');
  const saved = { ...s };   // 最後に保存できた値。失敗時は入力をこの値へ戻す
  let saveChain = Promise.resolve();
  let statusTimer;
  const setStatus = m => { if (statusEl) statusEl.textContent = m; };
  function persist(patch, revert) {
    setStatus('保存中…');
    saveChain = saveChain.then(async () => {
      try {
        const r = await api('/api/settings', { method: 'POST', body: patch });
        Object.assign(saved, r.settings || {});
        setStatus('保存しました');
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => setStatus(''), 2500);   // 成功表示は短く残して自動で消す（常駐文案は置かない）
        return r;
      } catch (e) {
        setStatus('保存に失敗しました');
        if (revert) revert();
        toast('保存に失敗：' + e.message);
      }
    });
    return saveChain;
  }
  // 数値項目：空欄・範囲外は保存せず、前回の値に戻す（サーバー側の検証と同じ範囲）
  [['#s-new', 'new_per_day'], ['#s-rev', 'review_cap'], ['#s-size', 'session_size'],
   ['#s-ret', 'desired_retention']].forEach(([sel, key]) => {
    const el = $(sel);
    el.addEventListener('focusout', () => {
      const raw = el.value.trim();
      const val = key === 'desired_retention' ? parseFloat(raw) : parseInt(raw, 10);
      if (!raw || Number.isNaN(val) || val < +el.min || val > +el.max) {
        el.value = saved[key];
        setStatus('範囲外の値は保存されません');
        return;
      }
      if (val === saved[key]) return;
      el.value = val;
      persist({ [key]: val }, () => { el.value = saved[key]; });
    });
  });
  // URL は失焦で、モデルは選択確定（change）で保存
  $('#s-llm-url').addEventListener('focusout', e => {
    const v = e.target.value.trim();
    if (v === (saved.llm_url || '')) return;
    persist({ llm_url: v }, () => { e.target.value = saved.llm_url || ''; });
  });
  $('#s-llm-model').addEventListener('change', e => {
    const v = e.target.value;
    if (v === (saved.llm_model || '')) return;
    persist({ llm_model: v }, () => { e.target.value = saved.llm_model || ''; });
  });
  // 一日も切り替わり時刻もモデルと同じく、選択確定（change）で保存
  $('#s-day').addEventListener('change', e => {
    const v = parseInt(e.target.value, 10);
    if (Number.isNaN(v) || v === saved.day_start_hour) return;
    persist({ day_start_hour: v }, () => { e.target.value = saved.day_start_hour; });
  });
  // キーは空欄では送らない（＝保持现状）。保存できたら入力欄を空に戻し「設定済み」表示にする
  $('#s-llm-key').addEventListener('focusout', e => {
    const v = e.target.value.trim();
    if (!v) return;
    persist({ llm_key: v }).then(r => {   // 失敗時は入力を残し、再タップで再試行できるようにする
      if (r) { e.target.value = ''; e.target.placeholder = '•'.repeat(24); }
    });
  });
  // テーマはクリック即プレビュー＋即保存。失敗時はプレビュー前のテーマに戻す
  app.querySelectorAll('.theme-sw').forEach(b => b.onclick = () => {
    pendingTheme = b.dataset.themeVal;
    applyTheme(pendingTheme);
    app.querySelectorAll('.theme-sw').forEach(x => x.classList.toggle('on', x === b));
    app.querySelectorAll('.theme-item').forEach(x => x.classList.toggle('on', x.contains(b)));
    if (pendingTheme === (saved.theme || '')) return;
    persist({ theme: pendingTheme }, () => {
      pendingTheme = saved.theme || '';
      applyTheme(pendingTheme);
      app.querySelectorAll('.theme-sw').forEach(x => x.classList.toggle('on', x.dataset.themeVal === pendingTheme));
      app.querySelectorAll('.theme-item').forEach(x => x.classList.toggle('on', x.querySelector('.theme-sw')?.dataset.themeVal === pendingTheme));
    });
  });
  // 通知：許可の確認はユーザー操作の中でしかできないので、ボタンクリック時に
  // requestPermission → subscribe → サーバー登録 → 有効化、の順にまとめて行う。
  const notifySupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const notifyIosNoStandalone = /iPad|iPhone|iPod/.test(navigator.userAgent)
    && !(navigator.standalone === true || document.documentElement.classList.contains('standalone'));
  const notifySwitch = $('#s-notify-switch'), notifyTimeRow = $('#s-notify-time-row'),
        notifyTestBtn = $('#s-notify-test'), notifyState = $('#s-notify-state');   // テスト通知ボタンは debug 時のみ DOM にある
  let curSub = null;
  const urlB64ToUint8 = b64 => Uint8Array.from(
    atob(b64.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64.length / 4) * 4, '=')),
    c => c.charCodeAt(0));
  async function refreshNotifyUI() {
    curSub = null;
    try { if (notifySupported) curSub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); } catch {}
    const effectiveOn = !!(saved.notify_enabled && curSub);   // サーバー設定だけでなくこの端末の購読があって初めて「オン」
    notifySwitch.checked = effectiveOn;
    notifyTimeRow.style.display = 'none';
    if (notifyTestBtn) notifyTestBtn.style.display = 'none';
    // 状態文案は通常時は出さない（選択器の下に常駐させると煩いため）。
    // 使えない理由があるときだけ表示して、スイッチを無効化する。
    const setNotifyState = t => { notifyState.textContent = t; notifyState.style.display = t ? '' : 'none'; };
    if (!pushCfg.available || !pushCfg.public_key) {
      notifySwitch.disabled = true;
      setNotifyState('サーバー側で通知の準備ができていません。');
    } else if (!notifySupported) {
      notifySwitch.disabled = true;
      setNotifyState('このブラウザは通知に対応していません。');
    } else if (notifyIosNoStandalone) {
      notifySwitch.disabled = true;
      setNotifyState('iPhone ではホーム画面に追加したアプリからのみ通知できます。「共有」→「ホーム画面に追加」してから開いてください。');
    } else if (Notification.permission === 'denied') {
      notifySwitch.disabled = true;
      setNotifyState('通知がブロックされています。iPhone の「設定」で単語帳の通知を許可してください。');
    } else if (effectiveOn) {
      notifySwitch.disabled = false;
      notifyTimeRow.style.display = '';
      if (notifyTestBtn) notifyTestBtn.style.display = '';
      setNotifyState('');
    } else {
      notifySwitch.disabled = false;
      setNotifyState('');
    }
  }
  notifySwitch.addEventListener('change', async e => {
    const sw = e.target;
    sw.disabled = true;   // 処理中は連打で二重に許可を求めない（act() はボタン用なので手動で無効化）
    try {
      if (sw.checked) {
        if (await Notification.requestPermission() !== 'granted') {
          toast('通知が許可されませんでした');
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription()
          || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(pushCfg.public_key) });
        await api('/api/push/subscribe', { method: 'POST', body: { ...sub.toJSON(), origin: location.origin } });
        if (await persist({ notify_enabled: true })) toast('通知を有効にしました');
      } else {
        const endpoint = curSub && curSub.endpoint;
        await persist({ notify_enabled: false });
        try { if (curSub) await curSub.unsubscribe(); } catch {}
        if (endpoint) await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint } }).catch(() => {});
        toast('通知を切りました');
      }
    } catch (err) {
      toast('通知の切り替えに失敗：' + err.message);
    } finally {
      refreshNotifyUI();   // saved と実購読からスイッチ位置を描き直すので、失敗時は自動で戻る
    }
  });
  if (notifyTestBtn) notifyTestBtn.onclick = e => act(e.currentTarget, async () => {
    const r = await api('/api/push/test', { method: 'POST', body: {} });
    toast(r && r.sent ? `テスト通知を送信しました（${r.sent} 件）` : 'テスト通知を送信できませんでした');
  });
  $('#s-notify-time').addEventListener('change', e => {
    const v = e.target.value;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) { e.target.value = saved.notify_time; setStatus('時刻の形式が不正です'); return; }
    if (v === saved.notify_time) return;
    persist({ notify_time: v }, () => { e.target.value = saved.notify_time; }).then(r => { if (r) refreshNotifyUI(); });
  });
  refreshNotifyUI();
  fetchModels({}).then(r => {
    if (!r.models || !r.models.length) return;
    const sel = $('#s-llm-model');
    if (sel) sel.innerHTML = modelOpts(r.models, sel.value || saved.llm_model || '');
  });
}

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
let tabFillCache = null;
function wireSubScroll() {
  const sc = $('.subscroll');
  if (!sc) return;
  let lastY = sc.scrollTop, accum = 0, lastDir = 0;
  const onScr = () => {
    const y = sc.scrollTop;
    app.classList.toggle('at-top', y <= 8);
    const head = $('.wl-head.has-search');
    if (!head) return;
    const dy = y - lastY; lastY = y;
    if (Math.abs(dy) < 0.5) return;
    const dir = dy > 0 ? 1 : -1;
    if (dir !== lastDir) { lastDir = dir; accum = 0; }
    accum += Math.abs(dy);
    if (y <= 8 || (dir < 0 && accum > 30)) head.classList.remove('search-hidden');
    else if (dir > 0 && accum > 70) head.classList.add('search-hidden');
  };
  sc.addEventListener('scroll', onScr, { passive: true });
  onScr();
}
function paintTabFills(p, curKind, tgtKind, step) {
  // 着色は相邻辺に锚く：旧ボタンはその辺を残して退色、新ボタンはその辺から着色（間は涂らない）
  const fillBg = S.view === 'words'
    ? 'color-mix(in srgb, var(--wc) 20%, var(--card))'
    : 'color-mix(in srgb, var(--accent) 16%, var(--card))';
  const baseBg = S.view === 'words' ? 'color-mix(in srgb, var(--wc) 8%, var(--card))' : 'var(--card)';   // 未選択時の浅い底色（退色・着色の途中もこれを表示）
  if (!tabFillCache || !tabFillCache.length || !document.contains(tabFillCache[0].b)) {
    tabFillCache = [...document.querySelectorAll('.filter-tabs.has-ind button[data-kind]')].map(b => ({ b, k: b.dataset.kind, f: b.querySelector('.ht-fill') }));
  }
  for (const { b, k, f } of tabFillCache) {
    if (k === curKind) {
      b.style.background = baseBg;   // 浅い底色に戻し、その上に強い色の fill を残す（退色が見える）
      if (f) {
        f.style.background = fillBg;
        if (step > 0) { f.style.left = 'auto'; f.style.right = '0'; f.style.width = ((1 - p) * 100) + '%'; f.style.borderRadius = '999px 0 0 999px'; }
        else { f.style.right = 'auto'; f.style.left = '0'; f.style.width = ((1 - p) * 100) + '%'; f.style.borderRadius = '0 999px 999px 0'; }
      }
      b.style.color = p < 0.5 ? '' : 'color-mix(in srgb, var(--wc, var(--accent)) 78%, var(--fg))';
    } else if (k === tgtKind) {
      b.style.background = baseBg;
      if (f) {
        f.style.background = fillBg;
        if (step > 0) { f.style.right = 'auto'; f.style.left = '0'; f.style.width = (p * 100) + '%'; f.style.borderRadius = '0 999px 999px 0'; }
        else { f.style.left = 'auto'; f.style.right = '0'; f.style.width = (p * 100) + '%'; f.style.borderRadius = '999px 0 0 999px'; }
      }
      b.style.color = p < 0.5 ? '' : 'color-mix(in srgb, var(--wc, var(--accent)) 90%, var(--fg))';
    } else if (f) { f.style.width = ''; f.style.background = ''; f.style.borderRadius = ''; f.style.left = ''; f.style.right = ''; b.style.color = ''; }
  }
}
function updateTabPaint() {
  if (!sw) return;
  const cur = S.view === 'words' ? S.wkind : S.pendingKind;
  const strip = $('#pager-strip');
  const p = Math.min(1, Math.abs(sw.dx) / Math.max(1, strip ? strip.clientWidth : innerWidth));
  paintTabFills(p, cur, sw.peekKind, sw.dx < 0 ? 1 : -1);
}
function tweenTabPaint(curKind, tgtKind, fromP, toP, step) {
  return new Promise(res => {
    const t0 = performance.now();
    const stepFn = now => {
      const t = Math.min(1, (now - t0) / 380);
      const e = 1 - Math.pow(1 - t, 3);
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
    if (f) { f.style.width = ''; f.style.background = ''; f.style.borderRadius = ''; f.style.left = ''; f.style.right = ''; }
  });
}
function renderPeek(data, step) {
  const peek = $('#pager-peek'); if (!peek || !data) return;
  peek.style.left = step > 0 ? '100%' : '-100%';
  peek.innerHTML = S.view === 'words' ? wordPageHTML(data.items, data.total) : pendPageHTML(data.items, data.total);
  peek.hidden = false;
}
function startPeekPrefetch() {
  const touch = sw;
  const step = touch.dx < 0 ? 1 : -1;
  const target = filterTarget(step);
  touch.peekKind = target; touch.peekData = null;
  const peek = $('#pager-peek'); if (peek) peek.hidden = true;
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
      if (sw === touch && touch.peekKind === target) renderPeek(data, step);
    } catch {}
  })();
}
async function finishFilterSwipe(next, step, touch, p0) {
  // 松手即开始收尾：着色 tween 与纸片滑出立刻启动，邻页数据并行等待（不等数据再动，避免中途冻结后又播一次）
  if (S.view !== 'words' && S.view !== 'pending') return;
  const curKind = S.view === 'words' ? S.wkind : S.pendingKind;
  const t0 = performance.now();
  const paintDone = tweenTabPaint(curKind, next, p0 || 0, 1, step);
  const strip = $('#pager-strip');
  if (strip) {
    strip.style.transition = 'transform .38s cubic-bezier(.22,.61,.36,1)';
    strip.style.transform = `translate3d(${step > 0 ? -100 : 100}%,0,0)`;
  }
  const peekDone = (async () => {
    if (touch && touch.peekPromise) { try { await touch.peekPromise; } catch {} }
    const data = touch && touch.peekKind === next ? touch.peekData : null;
    if (data) renderPeek(data, step);
    return data;
  })();
  const [data] = await Promise.all([peekDone, paintDone]);
  const remain = 380 - (Date.now() - t0);
  if (remain > 0) await new Promise(res => setTimeout(res, remain));
  // 不先清着色再渲染：旧 DOM 的完成态直接由新 DOM 的选中态接替（清了会闪一下再重着色）
  if (S.view === 'words') { S.wkind = next; await viewWords(false, data); }
  else await viewPending(next, false, data);
  document.body.classList.remove('swiping');
}

const SUB_VIEWS = ['pending', 'words', 'settings', 'activity'];
let sw = null;
app.addEventListener('touchstart', e => {
  if (S.view !== 'study' && S.view !== 'done' && !SUB_VIEWS.includes(S.view)) return void (sw = null);
  const t = e.changedTouches[0];
  sw = { x: t.clientX, y: t.clientY, t: Date.now(), dx: 0, dy: 0, dragging: false, following: false, dir: null,
         edge: t.clientX <= 28,
         allowDrag: !e.target.closest('input, textarea, select, .filter-tabs') };
}, { passive: true });
app.addEventListener('touchmove', e => {
  if (!sw) return;
  const t = e.changedTouches[0];
  sw.dx = t.clientX - sw.x;
  sw.dy = t.clientY - sw.y;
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
  if (sw && sw.dragging) resetAppDrag();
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
        finishFilterSwipe(next, step, swRef, Math.min(1, Math.abs(dx) / Math.max(1, stripW)));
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
}
function dragStyles(x, w) {
  const p = w ? x / w : 0;
  if (!document.body.classList.contains('dragback')) {
    // 縁ドラッグ中は .subscroll を溢出可視にし全体を上へずらす（transform 配下の滚动區は下部が白抜けるため）
    document.body.classList.add('dragback');
    const sc = document.querySelector('.subscroll');
    if (sc) { dragScTop = sc.scrollTop; sc.style.overflow = 'visible'; sc.style.transform = `translateY(${-dragScTop}px)`; }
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
  app.style.transition = 'transform .28s cubic-bezier(.2,.8,.25,1), opacity .28s, box-shadow .28s, border-radius .28s';
  void app.offsetWidth;
  const bg = app.style.background;
  clearDragStyles();
  app.style.background = bg;   // 回弹动画期间保持上层不透明（动画结束再清），否则下层主页会从上层透出来
  setTimeout(() => { if (!sw || !sw.dragging) { app.style.transition = ''; app.style.background = ''; undragSubScroll(); hideHomeBehind(); clearDragCover(); } }, 300);
}
function snapFollowBack(touch) {
  // 分页条回弹（过冲）＋着色退回原ボタン；端では目標が無くても着色だけ戻す
  const strip = $('#pager-strip');
  if (strip) {
    strip.style.transition = 'transform .38s cubic-bezier(.34,1.45,.64,1)';
    strip.style.transform = '';
    setTimeout(() => {
      strip.style.transition = '';
      document.body.classList.remove('swiping');
      const pk = $('#pager-peek');
      if (pk && (!sw || !sw.following)) pk.hidden = true;
    }, 400);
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
  app.style.transition = 'transform .22s ease-out, opacity .22s ease-out, box-shadow .22s';
  void app.offsetWidth;
  app.style.transform = `translate3d(${document.documentElement.clientWidth || innerWidth}px,0,0)`;
  if (bgLayer) {   // 下層の視差（左へのずれ）を、上層が滑り出る間に同じ時間で戻しておく。戻さないと新ホームへの置き換えで右へ跳ねる
    bgLayer.style.transition = 'transform .22s ease-out';
    bgLayer.style.transform = 'translateX(0px)';
  }
  app.style.opacity = '0';
  setTimeout(() => {
    app.style.transition = '';
    undragSubScroll();
    clearDragStyles();
    clearDragCover();
    app.style.opacity = '0';   // viewHome 末尾で戻る入場と一緒に復帰させる
    viewHome().catch(() => {
      swipingBack = false;
      app.style.opacity = '';
      clearDragStyles();
      clearDragCover();
      hideHomeBehind();
    });
  }, 230);
}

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
viewHome().catch(e => { app.innerHTML = `<div class="boot">エラー：${esc(e.message)}</div>`; });
