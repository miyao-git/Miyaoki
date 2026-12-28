/* Kubai 动态图标增强：把占位 span.kdyn 换成官方运行时生成的可动 SVG（MIT 核心包子集 vendored 在 static/kubai/）。
   只有 gear/send/speaker 三个动态，其余图标用 IC 表里的静态导出。失败时占位内的静态 SVG 即回退。 */
import { createIcon, animate } from './kubai/api.js';
import settingsIcon from './kubai/line/icons/settings.js';
import volumeIcon from './kubai/line/icons/volume-2.js';
import sendIcon from './kubai/line/icons/send.js';

const DEFS = {
  gear: { def: settingsIcon, trigger: 'parent' },
  send: { def: sendIcon, trigger: 'parent' },
  speaker: { def: volumeIcon, trigger: 'none' },   // 播放时手动 hover(true) 环播，见下方 __kubaiSpeaker
};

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
    span.replaceWith(svg);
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

// 播放状态驱动 speaker 声波循环（audio.js 在 play/ended 时调用）：手动点播只亮被点的那个按钮，其余全亮仅限自动播放（卡面只有一张）
window.__kubaiSpeaker = (on, el) => {
  const one = on && el ? (el.tagName === 'svg' ? el : el.querySelector('svg.kubai-speaker')) : null;
  (one ? [one] : document.querySelectorAll('svg.kubai-speaker')).forEach(svg => {
    try { svg.kubai?.hover(!!on); } catch {}
  });
};
