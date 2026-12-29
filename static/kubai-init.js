/* Kubai 动态图标增强：把占位 span.kdyn 换成官方运行时生成的可动 SVG（MIT 核心包子集 vendored 在 static/kubai/）。
   只有 gear/send/speaker 三个动态，其余图标用 IC 表里的静态导出。失败时占位内的静态 SVG 即回退。 */
import { createIcon, animate } from './kubai/api.js';
import settingsIcon from './kubai/line/icons/settings.js';
import volumeIcon from './kubai/line/icons/volume-2.js';

const DEFS = {
  gear: { def: settingsIcon, trigger: 'parent' },
  speaker: { def: volumeIcon, trigger: 'none' },   // 播放时手动 hover(true) 环播，见下方 __kubaiSpeaker（send 已摘除动态）
};

/* 当前应播放声波的目标（el 为按钮元素，null 表示全部/无）。自动播放常与图标插入同任务触发
   （nextLayer/renderCard 插完层立刻 play），此刻 enhance 还没跑（MutationObserver 的 RAF 后才把
   span 换成 svg），当时找不到目标不能直接丢弃：记下来，enhance 生成图标时按它补亮。 */
let spkOn = null;

function enhance(root = document) {
  root.querySelectorAll('span.kdyn:not([data-kubai-done])').forEach(span => {
    const cfg = DEFS[span.dataset.kubai];
    if (!cfg) return;
    span.dataset.kubaiDone = '1';
    let svg;
    try {
      svg = createIcon(cfg.def, {
        size: 24, strokeWidth: 2, variant: 'outline', trigger: cfg.trigger,
        className: 'ic kdyn-' + span.dataset.kubai + (span.dataset.kubai === 'speaker' ? ' kubai-speaker' : ''),
      });
    } catch { return; }
    if (span.dataset.kubai === 'speaker' && !svg.kubai) {   // trigger:none 时 createIcon 不挂控制器，手动补挂供 __kubaiSpeaker 驱动
      try { svg.kubai = animate(svg, cfg.def); } catch {}
    }
    const wasPlaying = span.dataset.kubai === 'speaker' && spkOn && (!spkOn.el || spkOn.el === span || spkOn.el.contains?.(span));
    span.replaceWith(svg);
    if (wasPlaying) { try { svg.kubai?.hover(true); } catch {} }   // 播放已先开始、图标刚生成：立刻补亮（见 spkOn 注释）
  });
}

let queued = false;
const observer = new MutationObserver(() => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; enhance(); });
});
observer.observe(document.body, { childList: true, subtree: true });
enhance();

// 播放状态驱动 speaker 声波循环（audio.js 在 play/ended 时调用）：给了按钮元素就只亮它（并熄掉其余，切换步时不残留），没给才全亮（自动播放的卡面）。
// 目标还没 enhance 出 svg 时 one 为 null：现有图标全熄（上一步不残留），想要的状态记在 spkOn，生成时补亮；on=false 时清掉，迟到的生成不会误亮。
window.__kubaiSpeaker = (on, el) => {
  spkOn = on ? { el: el || null } : null;
  const one = on && el ? (el.tagName === 'svg' ? el : el.querySelector('svg.kubai-speaker')) : null;
  document.querySelectorAll('svg.kubai-speaker').forEach(svg => {
    try { svg.kubai?.hover(!!on && (!el || svg === one)); } catch {}
  });
};
