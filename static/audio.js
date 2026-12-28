/* 音声：play / playSequence / preload（要素は遅延生成、呼び出し側は各ビュー）。 */
/* ---------- 音声 ---------- */
let audioEl, seqN = 0;
function play(src, el) {
  if (!src) return;
  if (!audioEl) audioEl = new Audio();
  seqN++;   // 手动播放会打断正在播的读音序列
  audioEl.onended = null;
  audioEl.onerror = null;
  audioEl.ontimeupdate = null;
  audioEl.onloadedmetadata = null;
  audioEl.src = src;
  window.__kubaiSpeaker?.(true, el);   // speaker 图标声波动效（未加载动态模块时为回退静态图）
  audioEl.onended = () => window.__kubaiSpeaker?.(false);
  audioEl.onerror = audioEl.onended;
  audioEl.play().catch(() => window.__kubaiSpeaker?.(false));
}

/* 依次播放一串音频（异读词的主读音 + 每个 alt_reading 各一遍）。
   在尾音结束前 0.22s 就切下一条（timeupdate），把每条 mp3 尾部的静音省掉，间隔不再发闷；
   每步只许推进一次（ended/timeupdate/error/catch 哪个先到算哪个）。
   中途任何手动播放都会让序号对不上而停下，不会接着播错位。 */
function playSequence(srcs, els) {
  const list = srcs.filter(Boolean);
  if (!list.length) return;
  if (!audioEl) audioEl = new Audio();
  const my = ++seqN;
  let i = 0;
  const step = () => {
    if (my !== seqN) return;
    if (i >= list.length) { audioEl.onended = null; audioEl.onerror = null; audioEl.ontimeupdate = null; audioEl.onloadedmetadata = null; window.__kubaiSpeaker?.(false); return; }
    audioEl.src = list[i++];
    window.__kubaiSpeaker?.(true, els?.[i - 1]);   // 声波只亮当前步对应的按钮（els 与过滤后的 list DOM 顺序对齐）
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
