/* デバッグ：?debug=1（自動慢動作 x5、?slow=N で上書き）・テーマ・測定浮層。animate 側の animMs() を提供。 */
/* ---------- 调试：?debug=1 或在首页连点标题 5 次开启（PWA 里没有地址栏） ---------- */
const debugOn = () => new URLSearchParams(location.search).has('debug')
  || localStorage.getItem('monokakido_debug') === '1';
/* debug 时慢动作：?slow=N 优先，没给时 debug 开 = x5、关 = x1（每次调用实时读，
   连点 5 下开 debug 也立刻生效）。ego/桌面调试开 ?debug=1 即可逐帧看动画。
   style.css 里的 transition/animation 靠下方事件把时长乘倍率；JS 写死的时长走 animMs()。
   只慢画面上的时长：600ms 连点锁、键盘定位重试这类逻辑计时不慢（原样写数字）。 */
const slowFactor = () => {
  const q = new URLSearchParams(location.search).get('slow');
  const n = q !== null ? parseFloat(q) : (debugOn() ? 5 : 1);
  return Number.isFinite(n) && n > 1 ? n : 1;
};
const animMs = ms => Math.round(ms * slowFactor());
/* debug 事件日志（仅 debugOn 时记录，浮层显示最近 8 条）：定位动画竞态时看事件顺序用，诊断完可删。 */
const mkLogBuf = [];
const mkLog = m => {
  if (!debugOn()) return;
  mkLogBuf.push(`${(performance.now() / 1000).toFixed(1)} ${m}`);
  if (mkLogBuf.length > 40) mkLogBuf.shift();
};
const slowScaledKeys = new WeakMap();   // WebKit 的 getAnimations 可能返回新包装对象，expando 标记会丢导致重复乘倍率
const scaleSlowAnims = () => {
  const f = slowFactor(); if (f <= 1) return;
  document.getAnimations().forEach(a => {
    const eff = a.effect; if (!eff) return;
    const t = eff.getTiming();
    if (!t || !t.duration || t.duration === Infinity || t.iterations === Infinity) return;
    const target = eff.target;
    const key = (a.transitionProperty || a.animationName || '') + '@' + a.startTime;
    let set = target && slowScaledKeys.get(target);
    if (set && set.has(key)) return;
    if (a._slowScaled) return;
    if (target) { if (!set) { set = new Set(); slowScaledKeys.set(target, set); } set.add(key); }
    a._slowScaled = true;
    const ct = a.currentTime;
    eff.updateTiming({ duration: t.duration * f });
    if (ct != null) a.currentTime = ct * f;   // 同步乘当前时间保进度连续（否则进度%被压回，画面左跳一格）
  });
};
document.addEventListener('transitionrun', scaleSlowAnims, true);
document.addEventListener('animationstart', scaleSlowAnims, true);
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
      `sheets ${sheets.length} rect ${r ? Math.round(r.top) + '..' + Math.round(r.bottom) + ' h' + Math.round(r.height) : '-'} slow x${slowFactor()}`,
      `active ${document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : '-'}`,
      ...mkLogBuf.slice(-8),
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
