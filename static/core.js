/* コア：$ / app / APP_VERSION / 状態 S / アイコン IC / api / act / toast。最初にロード。
   esc は md.js（その前のロード）。sync.py のバージョン校验は本ファイルの APP_VERSION を見る。 */
/* 単語帳フロント：フレームワークなし、ビューは ホーム / 学習 / 単語一覧 / 補充待ち / 学習記録 / 設定 */
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
// 改前端代码时 +1：index.html 里的资源地址和 service worker 注册地址都带版本号，
// 手机上不会拿到缓存里的旧文件。设置页和调试面板会显示它。
const APP_VERSION = 'v205';
const S = { view: 'home', cards: [], i: 0, layer: 0, t0: 0, pendingKind: 'no_dict', homeHTML: '', skipped: new Set(), undoing: false };
const SESSION_KEY = 'mk_session_v1';   // 学習セットの途中状態（続きから用、localStorage）
let swipingBack = false;   // 子页面右滑返回中（见 swipeBackHome）
let enterFwd = false;      // go() 経由で開いた子ページは右から入ってくる（前進）。一度で消費され、タブ切替・検索の再描画では再生しない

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
/* 完了の一筆描きマーク（円＋対勾）。CSS の .done-mark で線を引くアニメーション。 */
const doneMarkHTML = (animate = true) => `<svg class="done-mark${animate ? '' : ' still'}" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="26" pathLength="1"/>
      <path d="M21.5 33.5 29 41l14-16" pathLength="1"/>
    </svg>`;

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
   busy() 留空实现：入口按钮靠 act() 的忙碌态，api() 调用点不用动。 */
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
