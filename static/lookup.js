/* 長押し検索（例句・释义里的词就地查）+ 活化形还原。加载顺序见 index.html（core 之后）。
   顶层只注册监听器与纯函数；运行时依赖 core.js 的 api/act/toast/S、sheet.js 的 sheet、
   words.js 的 openWord、gestures.js 的 suppressNextClick（均为调用时求值，加载顺序不约束）。
   tests/test_lookup.js 直接加载本文件测（假 DOM 已备好）。 */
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

async function openLookup(run, cands, mention, segCtx) {
  const el = sheet('<div class="pageload" style="padding:30px 0"><i class="spin"></i></div>');
  let items = [];
  try {
    const r = await api('/api/lookup', { method: 'POST', body: { texts: cands, mention: !!mention, text: segCtx?.text || '', offset: segCtx ? segCtx.offset : -1 } });
    items = r.items || [];
    // 服务端形态素分析的词典形为准（前端切分只作候选兜底）：标题与「単語帳に追加」都用它
    if (r.seg && r.seg.lemma) run = r.seg.lemma;
  } catch (err) {
    el.remove();
    return toast('検索に失敗：' + err.message);
  }
  // 結果も単語詳細と同じ「高さ锁定＋淡入」で着地させる（spinner 卡との境目をなくす）
  const cardL = el.firstElementChild;
  if (cardL.style) {   // テストの假DOMには style が無いものがあるため存在チェックしてから触る
    cardL.style.transition = 'none';
    cardL.style.opacity = '0';
    cardL.style.height = cardL.offsetHeight + 'px';
    cardL.style.overflow = 'hidden';
    void cardL.offsetWidth;
  }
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
      <a class="btn small grow" href="mkdictionaries:///?text=${encodeURIComponent(run)}">物書堂で調べる</a>
      ${items.length ? '' : '<button class="small grow primary" id="lk-add">単語帳に追加</button>'}
    </div>
    ${items.length ? '' : '<div class="dim small" style="margin-top:8px">追加すると、次回の取り込みで読み・意味・例文が補われます。</div>'}`;
  el.querySelectorAll('.wl').forEach(row => row.onclick = () => openWord(row.dataset.id, el));   // 同じ弹层の中で詳細に差し替える（閉じて開き直さない）
  const addBtn = $('#lk-add', el);
  if (addBtn) addBtn.onclick = e => act(e.currentTarget, async () => {
    try {
      const r = await api('/api/add-word', {method: 'POST', body: {text: run}});
      el.remove();
      toast(r.exists ? 'すでに登録されています' : '追加しました');
    } catch (err) {
      toast('追加に失敗：' + err.message);
    }
  });
  if (cardL.style) {
    const maxHL = parseFloat(getComputedStyle(cardL).maxHeight) || Infinity;
    const targetHL = Math.min(cardL.scrollHeight, maxHL);
    cardL.style.transition = 'height .34s var(--ease-out), opacity .24s var(--ease-out)';
    requestAnimationFrame(() => { cardL.style.height = targetHL + 'px'; cardL.style.opacity = '1'; });
    setTimeout(() => { cardL.style.transition = ''; cardL.style.opacity = ''; cardL.style.height = ''; cardL.style.overflow = ''; }, animMs(380));
  }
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
  // 整块文本+落点送服务端分词取词典形；中文层不送（Sudachi 对中文无意义，释义包含兜底走 mention）
  openLookup(run, cands, inZh, inZh ? null : { text, offset: anchor });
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
