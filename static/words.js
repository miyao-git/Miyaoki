/* 単語一覧・詳細（viewWords / openWord）。フィルタの並び順 W_TABS の定義を含む。 */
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

/* 検索結果の FLIP：前の一覧での行位置（data-id→画面top）を覚え、新一覧で同idの行を旧位置から
   transform で戻す。新規行は淡入＋短い上浮を順に遅延。筛选落地（preset）・追い読み込み・reduced-motion では行わない。 */
function flipRowsIn(fromMap) {
  const rows = [...document.querySelectorAll('#pager-cur .wl')];
  const rects = rows.map(row => row.getBoundingClientRect());   // 量測は読みだけ先に一括（行ごとに書いて回流させない）
  const vh = innerHeight;
  const starters = [];
  let fresh = 0;
  rows.forEach((row, i) => {
    const rect = rects[i];
    if (rect.bottom < 0 || rect.top > vh) return;   // 画面外の行は動かさない（合成層の数を視野分だけに絞る）
    const oldTop = fromMap.get(row.dataset.id);
    const dy = oldTop != null ? oldTop - rect.top : 0;
    if (oldTop != null && Math.abs(dy) > 4 && Math.abs(dy) < vh * 1.6) {
      row.style.willChange = 'transform';
      row.style.transform = `translateY(${dy}px)`;
      row.style.transition = 'none';
      starters.push(() => { row.style.transition = 'transform .3s var(--ease-in-out)'; row.style.transform = ''; });
      setTimeout(() => { row.style.transition = ''; row.style.willChange = ''; }, animMs(340));
    } else if (oldTop == null) {
      const delay = Math.min(fresh * 25, 300);
      fresh++;
      row.style.willChange = 'transform,opacity';
      row.style.opacity = '0';
      row.style.transform = 'translateY(8px)';
      row.style.transition = 'none';
      starters.push(() => {
        row.style.transition = `opacity .25s var(--ease-out) ${delay}ms, transform .25s var(--ease-out) ${delay}ms`;
        row.style.opacity = '';
        row.style.transform = '';
      });
      setTimeout(() => { row.style.transition = ''; row.style.willChange = ''; }, animMs(600 + delay));
    }
  });
  void document.body.offsetWidth;   // 書き込みは一括後、回流は一回だけ
  requestAnimationFrame(() => starters.forEach(fn => fn()));
}

function wireWordsSentinel() {
  if (wlObserver) wlObserver.disconnect();
  const sentinel = $('#wl-sentinel');
  if (!sentinel) return;
  wlObserver = new IntersectionObserver(entries => {
    if (entries[0].isIntersecting && !wlLoading && !(sw && sw.following)) {
      wlLoading = true;
      viewWords(true).catch(() => {}).finally(() => { wlLoading = false; });
    }
  }, { root: sentinel.closest('.subscroll'), rootMargin: '800px' });
  wlObserver.observe(sentinel);
}

async function viewWords(append, preset) {
  const prevTabScroll = $('.filter-tabs.has-ind')?.scrollLeft || 0;   // 重绘で新 DOM の scrollLeft が 0 に戻るのを防ぐ
  const prevSubScroll = $('.subscroll')?.scrollTop || 0;
  const byKind = S.scrollByKind || (S.scrollByKind = {});
  const hadHidden = $('.wl-head.has-search')?.classList.contains('search-hidden');
  const { y: restoreY, hidden: prevSearchHidden } = pagerRestore(byKind, S.wkind, append, prevSubScroll, hadHidden);   // 横滑/点击切换：来源页按起手快照入账，目标页恢复自身进度，搜索框显隐沿快照
  S.view = 'words';   // 外壳クラスは描画直前まで付けない（取得中のホームが flex 化して放大して見えるため）
  if (S.wq === undefined) { S.wq = ''; S.wkind = 'all'; S.witems = []; }
  const keepFocus = document.activeElement && document.activeElement.id === 'wq';
  const offset = append ? S.witems.length : 0;
  const r = preset || await api(`/api/words?q=${encodeURIComponent(S.wq)}&kind=${S.wkind}&limit=50&offset=${offset}`);
  if (!append && S.view !== 'words') return;   // 初回加载中に戻った場合は描き直さない（追加読み込みは現ビュー前提）
  S.witems = append ? S.witems.concat(r.items) : r.items;
  S.wRenderedKind = S.wkind;
  const flipFrom = (!append && !preset && keepFocus && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    ? new Map([...app.querySelectorAll('#pager-cur .wl')].map(row => [row.dataset.id, row.getBoundingClientRect().top]))
    : null;   // 検索再描画の直前位置（筛选落地・追加読込では撮らない＝二重アニメにしない）
  const searchPartial = !append && !preset && keepFocus;
  setMode(false, true);
  if (searchPartial) {
    // 検索中は入力欄 DOM を換えない：付け替えると再フォーカスでキーボード/視口が揺れて FLIP がカクつく。
    // 计数と一覧だけ差し替え、入力系の結線（composition/防抖）は既存ノードのまま、行だけ結線し直す。
    app.querySelectorAll('[data-kind]').forEach(b => { const c = b.querySelector('.dim'); if (c) c.textContent = r.counts[b.dataset.kind]; });
    const cur = $('#pager-cur');
    if (cur) cur.innerHTML = wordPageHTML(S.witems, r.total);
    const pk = $('#pager-peek');
    if (pk) { pk.hidden = true; pk.innerHTML = ''; }
    const strip0 = $('#pager-strip');
    if (strip0) { strip0.style.height = ''; strip0.style.transform = ''; }
    const oldSent = $('#wl-sentinel');
    if (oldSent) oldSent.remove();
    if (S.witems.length < r.total) $('.subscroll')?.insertAdjacentHTML('beforeend', '<div id="wl-sentinel" class="pageload" style="padding:16px 0"><i class="spin"></i></div>');
    app.querySelectorAll('[data-play]').forEach(b => b.onclick = e => { e.stopPropagation(); play(b.dataset.play, b); });
    app.querySelectorAll('.wl').forEach(row => row.onclick = () => { if (S.swiped) return; openWord(row.dataset.id); });
    wireWordsSentinel();
    const sc0 = $('.subscroll');
    if (sc0) sc0.scrollTop = restoreY || 0;
    if (flipFrom && flipFrom.size) flipRowsIn(flipFrom);
    return;
  }
  app.innerHTML = `
    <div class="wl-fixed">${subTopbar('単語一覧')}
    <div class="wl-head has-search${prevSearchHidden ? ' search-hidden' : ''}">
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

  app.querySelector('[data-go]').onclick = () => { if (S.swiped) return; viewHome(); };
  app.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => clickFilterSwitch(b.dataset.kind));
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = e => { e.stopPropagation(); play(b.dataset.play, b); });
  app.querySelectorAll('.wl').forEach(row => row.onclick = () => { if (S.swiped) return; openWord(row.dataset.id); });
  wireWordsSentinel();   // 渐进式加载の結線は共通化（検索中の部分差し替えと共用）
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
  if (restoreY) { const sc = $('.subscroll'); if (sc) sc.scrollTop = restoreY; }
  wireSubScroll();
  if (tabs && selected) {
    const tr = tabs.getBoundingClientRect(), br = selected.getBoundingClientRect();
    if (br.right > tr.right - 14) tabs.scrollLeft += br.right - tr.right + 14;
    else if (br.left < tr.left + 14) tabs.scrollLeft -= tr.left + 14 - br.left;
  }
  if (flipFrom && flipFrom.size) flipRowsIn(flipFrom);   // 位置復元後に実測して補間する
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
  const paint = fadeIn => {
    const card = el.firstElementChild;
    if (fadeIn) {   // 首填淡入＋长高：先瞬时隐藏整卡并锁住转圈卡高度，换内容后以 .26s 长到实际高度并淡入，顶边平滑上移而非瞬间跳变（同任务内设0再恢复会被合并，必须重排隔开）
      card.style.transition = 'none';
      card.style.opacity = '0';
      card.style.height = card.offsetHeight + 'px';
      card.style.overflow = 'hidden';
      void card.offsetWidth;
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
    el.querySelectorAll('[data-play]').forEach(b => b.onclick = () => play(b.dataset.play, b));
    if (fadeIn) {
      const maxH = parseFloat(getComputedStyle(card).maxHeight) || Infinity;
      const targetH = Math.min(card.scrollHeight, maxH);
      card.style.transition = 'height .34s var(--ease-out), opacity .24s var(--ease-out)';
      requestAnimationFrame(() => { card.style.height = targetH + 'px'; card.style.opacity = '1'; });
      setTimeout(() => { card.style.transition = ''; card.style.opacity = ''; card.style.height = ''; card.style.overflow = ''; }, animMs(380));
    }
    $('#w-ask', el).onclick = () => openAsk(c, null, refresh);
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
  };
  const refresh = async () => {
    let fresh;
    try { fresh = await api('/api/word/' + encodeURIComponent(identifier)); } catch { return; }
    if (!el.isConnected) return;
    c = fresh;
    paint();
  };
  paint(true);
  playSequence(wordAudioSeq(c), [...el.querySelectorAll('[data-play]')]);   // 新規に開いた時だけ自動で読む（修正後の再描画では鳴らさない）
}


/* 長押し検索・活化形还原已拆到 static/lookup.js。 */
