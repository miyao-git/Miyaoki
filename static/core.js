/* コア：$ / app / APP_VERSION / 状態 S / アイコン IC / api / act / toast。最初にロード。
   esc は md.js（その前のロード）。sync.py のバージョン校验は本ファイルの APP_VERSION を見る。 */
/* 単語帳フロント：フレームワークなし、ビューは ホーム / 学習 / 単語一覧 / 補充待ち / 学習記録 / 設定 */
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
// 改前端代码时 +1：index.html 里的资源地址和 service worker 注册地址都带版本号，
// 手机上不会拿到缓存里的旧文件。设置页和调试面板会显示它。
const APP_VERSION = 'v212';
const S = { view: 'home', cards: [], i: 0, layer: 0, t0: 0, pendingKind: 'no_dict', homeHTML: '', skipped: new Set(), undoing: false };
const SESSION_KEY = 'mk_session_v1';   // 学習セットの途中状態（続きから用、localStorage）
let swipingBack = false;   // 子页面右滑返回中（见 swipeBackHome）
let enterFwd = false;      // go() 経由で開いた子ページは右から入ってくる（前進）。一度で消費され、タブ切替・検索の再描画では再生しない

/* Kubai Icons 线性风静态导出（MIT，stroke 2，currentColor 跟主题色走）：styles/line/export.mjs 生成后内联，运行时零依赖 */
const IC = {
  speaker: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 9.723C2 9.508 2 8.613 2.556 8.056C3.113 7.5 4.008 7.5 4.223 7.5L4.223 7.5C4.25 7.5 4.377 7.5 4.484 7.458C4.59 7.416 4.683 7.329 4.702 7.311L5.063 6.974C6.688 5.458 7.436 4.76 8.218 5.099C9 5.439 9 6.462 9 8.685L9 15.315C9 17.538 9 18.561 8.218 18.901C7.436 19.24 6.688 18.542 5.063 17.026L4.702 16.689C4.683 16.671 4.59 16.584 4.484 16.542C4.377 16.5 4.25 16.5 4.223 16.5L4.223 16.5C4.008 16.5 3.113 16.5 2.556 15.944C2 15.387 2 14.492 2 14.277Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.621 9.879A3 3 0 0 1 12.621 14.121" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.627 6.873A7.25 7.25 0 0 1 15.627 17.127" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 4L8 12L16 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  book: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8A3 3 0 0 1 15 5L20.25 5C20.714 5 21.159 5.184 21.487 5.513C21.816 5.841 22 6.286 22 6.75L22 16.25C22 16.714 21.816 17.159 21.487 17.487C21.159 17.816 20.714 18 20.25 18L15 18A3 3 0 0 0 12 21A3 3 0 0 0 9 18L3.75 18C3.286 18 2.841 17.816 2.513 17.487C2.184 17.159 2 16.714 2 16.25L2 6.75C2 6.286 2.184 5.841 2.513 5.513C2.841 5.184 3.286 5 3.75 5L9 5A3 3 0 0 1 12 8Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8L12 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sliders: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><defs><mask id="sliders-m0" maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M13.5 6A3 3 0 1 1 19.5 6A3 3 0 1 1 13.5 6Z" fill="#000" stroke="#000" stroke-width="5.5" stroke-linejoin="round"/><path d="M4.5 18A3 3 0 1 1 10.5 18A3 3 0 1 1 4.5 18Z" fill="#000" stroke="#000" stroke-width="5.5" stroke-linejoin="round"/></mask><mask id="sliders-m1" maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M13.5 6A3 3 0 1 1 19.5 6A3 3 0 1 1 13.5 6Z" fill="#000" stroke="#000" stroke-width="5.5" stroke-linejoin="round"/><path d="M4.5 18A3 3 0 1 1 10.5 18A3 3 0 1 1 4.5 18Z" fill="#000" stroke="#000" stroke-width="5.5" stroke-linejoin="round"/></mask><mask id="sliders-m2" maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M4.5 18A3 3 0 1 1 10.5 18A3 3 0 1 1 4.5 18Z" fill="#000" stroke="#000" stroke-width="5.5" stroke-linejoin="round"/></mask></defs><g mask="url(#sliders-m0)"><path d="M3 6L21 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g><g mask="url(#sliders-m1)"><path d="M3 18L21 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g><g mask="url(#sliders-m2)"><path d="M13.5 6A3 3 0 1 1 19.5 6A3 3 0 1 1 13.5 6Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M4.5 18A3 3 0 1 1 10.5 18A3 3 0 1 1 4.5 18Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  gear: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.191 5.218C9.063 5.271 8.933 5.146 8.981 5.016L9.716 3.034C9.819 2.758 9.954 2.394 10.237 2.197C10.52 2 10.909 2 11.203 2L12.797 2C13.091 2 13.48 2 13.763 2.197C14.046 2.394 14.181 2.758 14.284 3.034L15.019 5.016C15.067 5.146 14.937 5.271 14.809 5.218L14.809 5.218C14.681 5.165 14.678 4.985 14.804 4.927L16.725 4.045C16.992 3.923 17.346 3.761 17.685 3.822C18.025 3.883 18.3 4.157 18.507 4.365L19.635 5.493C19.843 5.7 20.117 5.975 20.178 6.315C20.239 6.654 20.077 7.008 19.955 7.275L19.073 9.196C19.015 9.322 18.835 9.319 18.782 9.191L18.782 9.191C18.729 9.063 18.854 8.933 18.984 8.981L20.966 9.716C21.242 9.819 21.606 9.954 21.803 10.237C22 10.52 22 10.909 22 11.203L22 12.797C22 13.091 22 13.48 21.803 13.763C21.606 14.046 21.242 14.181 20.966 14.284L18.984 15.019C18.854 15.067 18.729 14.937 18.782 14.809L18.782 14.809C18.835 14.681 19.015 14.678 19.073 14.804L19.955 16.725C20.077 16.992 20.239 17.346 20.178 17.685C20.117 18.025 19.843 18.3 19.635 18.507L18.507 19.635C18.3 19.843 18.025 20.117 17.685 20.178C17.346 20.239 16.992 20.077 16.725 19.955L14.804 19.073C14.678 19.015 14.681 18.835 14.809 18.782L14.809 18.782C14.937 18.729 15.067 18.854 15.019 18.984L14.284 20.966C14.181 21.242 14.046 21.606 13.763 21.803C13.48 22 13.091 22 12.797 22L11.203 22C10.909 22 10.52 22 10.237 21.803C9.954 21.606 9.819 21.242 9.716 20.966L8.981 18.984C8.933 18.854 9.063 18.729 9.191 18.782L9.191 18.782C9.319 18.835 9.322 19.015 9.196 19.073L7.275 19.955C7.008 20.077 6.654 20.239 6.315 20.178C5.975 20.117 5.7 19.843 5.493 19.635L4.365 18.507C4.157 18.3 3.883 18.025 3.822 17.685C3.761 17.346 3.923 16.992 4.045 16.725L4.927 14.804C4.985 14.678 5.165 14.681 5.218 14.809L5.218 14.809C5.271 14.937 5.146 15.067 5.016 15.019L3.034 14.284C2.758 14.181 2.394 14.046 2.197 13.763C2 13.48 2 13.091 2 12.797L2 11.203C2 10.909 2 10.52 2.197 10.237C2.394 9.954 2.758 9.819 3.034 9.716L5.016 8.981C5.146 8.933 5.271 9.063 5.218 9.191L5.218 9.191C5.165 9.319 4.985 9.322 4.927 9.196L4.045 7.275C3.923 7.008 3.761 6.654 3.822 6.315C3.883 5.975 4.157 5.7 4.365 5.493L5.493 4.365C5.7 4.157 5.975 3.883 6.315 3.822C6.654 3.761 7.008 3.923 7.275 4.045L9.196 4.927C9.322 4.985 9.319 5.165 9.191 5.218Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.125 12A2.875 2.875 0 1 1 14.875 12A2.875 2.875 0 1 1 9.125 12Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  checkc: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12A10 10 0 1 1 22 12A10 10 0 1 1 2 12Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.2 12.4L10.57 15.77L16.79 8.94" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plus: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3L12 21M3 12L21 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chat: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12A10 10 0 1 1 12 22H2Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.54 12A1.46 1.46 0 1 1 8.46 12A1.46 1.46 0 1 1 5.54 12Z" fill="currentColor"/><path d="M10.54 12A1.46 1.46 0 1 1 13.46 12A1.46 1.46 0 1 1 10.54 12Z" fill="currentColor"/><path d="M15.54 12A1.46 1.46 0 1 1 18.46 12A1.46 1.46 0 1 1 15.54 12Z" fill="currentColor"/></svg>',
  archive: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7L4 18C4 18.796 4.316 19.559 4.879 20.121C5.441 20.684 6.204 21 7 21L17 21C17.796 21 18.559 20.684 19.121 20.121C19.684 19.559 20 18.796 20 18L20 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.5 12L14.5 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 5C3 4.585 3 3.879 3.439 3.439C3.879 3 4.585 3 5 3L19 3C19.415 3 20.121 3 20.561 3.439C21 3.879 21 4.585 21 5L21 5C21 5.415 21 6.121 20.561 6.561C20.121 7 19.415 7 19 7L5 7C4.585 7 3.879 7 3.439 6.561C3 6.121 3 5.415 3 5Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  history: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.281 10.865A8.25 8.25 0 1 1 6.416 18.834" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.93 7.26L4.281 10.865L7.886 9.514" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 13L12 8.75" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 13L15.825 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  newchat: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3L7 3C5.939 3 4.922 3.421 4.172 4.172C3.421 4.922 3 5.939 3 7L3 17C3 18.061 3.421 19.078 4.172 19.828C4.922 20.579 5.939 21 7 21L17 21C18.061 21 19.078 20.579 19.828 19.828C20.579 19.078 21 18.061 21 17L21 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.313 14.769C9.946 15.277 9.299 15.517 8.891 15.109C8.483 14.701 8.723 14.054 9.231 12.687L9.838 11.05L17.122 3.767C17.332 3.557 17.932 2.957 18.677 2.957C19.423 2.957 20.023 3.557 20.233 3.767L20.233 3.767C20.443 3.977 21.043 4.577 21.043 5.323C21.043 6.068 20.443 6.668 20.233 6.878L12.95 14.162Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M16.556 4.333L19.667 7.444" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  send: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.553 12.234C3.096 11.502 2.089 11.202 2.051 10.349C2.012 9.497 2.988 9.108 5.369 8.157L18.131 3.064C20.058 2.294 20.94 1.942 21.499 2.501C22.058 3.06 21.707 3.942 20.938 5.87L15.849 18.635C14.9 21.015 14.511 21.989 13.659 21.952C12.807 21.914 12.506 20.908 11.773 18.453L10.479 14.126C10.422 13.934 10.381 13.798 10.292 13.708C10.202 13.619 10.066 13.578 9.874 13.521Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.34 13.66L17.193 6.807" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  trash: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9L5 19.5C5 20.163 5.263 20.799 5.732 21.268C6.201 21.737 6.837 22 7.5 22L16.5 22C17.163 22 17.799 21.737 18.268 21.268C18.737 20.799 19 20.163 19 19.5L19 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 12L10 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 12L14 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 5L9 3C9 2.735 9.105 2.48 9.293 2.293C9.48 2.105 9.735 2 10 2L14 2C14.265 2 14.52 2.105 14.707 2.293C14.895 2.48 15 2.735 15 3L15 5M4 5L20 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hint: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 19V15.325A7 7 0 1 1 15 15.325V19A3 3 0 0 1 9 19Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 17L15 17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  x: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4L20 20M20 4L4 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  inbox: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 9.85C2 7.435 2 5.904 2.952 4.952C3.904 4 5.435 4 7.85 4L16.15 4C18.565 4 20.096 4 21.048 4.952C22 5.904 22 7.435 22 9.85L22 14.15C22 16.565 22 18.096 21.048 19.048C20.096 20 18.565 20 16.15 20L7.85 20C5.435 20 3.904 20 2.952 19.048C2 18.096 2 16.565 2 14.15Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 12L6.5 12L9 16L15 16L17.5 12L22 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
/* gear/send/speaker 先给占位 span（内含静态 SVG 回退），kubai-init.js 再换成可动 SVG；尺寸仍由各上下文的 .ic 规则控制 */
const ic = n => { const s = IC[n] || ''; return (n === 'gear' || n === 'send' || n === 'speaker') && s ? `<span class="kdyn" data-kubai="${n}">${s}</span>` : s; };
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
