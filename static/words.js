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

async function viewWords(append, preset) {
  const prevTabScroll = $('.filter-tabs.has-ind')?.scrollLeft || 0;   // 重绘で新 DOM の scrollLeft が 0 に戻るのを防ぐ
  const prevSubScroll = $('.subscroll')?.scrollTop || 0;
  const byKind = S.scrollByKind || (S.scrollByKind = {});
  if (!append && S.view === 'words' && S.wRenderedKind) byKind[S.wRenderedKind] = prevSubScroll;   // 切走时记下本页位置，回切时恢复
  const keepScroll = append || !!S.keepScrollNext; S.keepScrollNext = false;   // 横滑落地：位置与搜索框隐藏态一起带过去，落地不跳
  const restoreClick = !!S.restoreScrollNext; S.restoreScrollNext = false;   // 点页签回切同样恢复（搜索重绘不置位、仍回顶部）
  const targetSaved = !append ? byKind[S.wkind] : undefined;
  const restoreY = append ? prevSubScroll : keepScroll ? (targetSaved ?? prevSubScroll) : restoreClick ? (targetSaved ?? 0) : 0;
  const hadHidden = $('.wl-head.has-search')?.classList.contains('search-hidden');
  const prevSearchHidden = (keepScroll && hadHidden) || (restoreY > 8 && (hadHidden || targetSaved != null));   // 横滑落地无条件带过隐藏态（短页恢复到顶部也一样）
  S.view = 'words';   // 外壳クラスは描画直前まで付けない（取得中のホームが flex 化して放大して見えるため）
  if (S.wq === undefined) { S.wq = ''; S.wkind = 'all'; S.witems = []; }
  const keepFocus = document.activeElement && document.activeElement.id === 'wq';
  const offset = append ? S.witems.length : 0;
  const r = preset || await api(`/api/words?q=${encodeURIComponent(S.wq)}&kind=${S.wkind}&limit=50&offset=${offset}`);
  if (!append && S.view !== 'words') return;   // 初回加载中に戻った場合は描き直さない（追加読み込みは現ビュー前提）
  S.witems = append ? S.witems.concat(r.items) : r.items;
  S.wRenderedKind = S.wkind;
  setMode(false, true);
  app.innerHTML = `
    <div class="wl-fixed">${subTopbar('単語一覧')}
    <div class="wl-head has-search${prevSearchHidden ? ' search-hidden' : ''}">
    <div class="search"><input id="wq" type="text" lang="ja" inputmode="search" enterkeyhint="search" autocomplete="off" placeholder="漢字・かなで検索" value="${esc(S.wq)}"><button type="button" class="wq-clear" aria-label="検索をクリア"${S.wq ? '' : ' hidden'}>${ic('x')}</button></div>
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
  app.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { S.wkind = b.dataset.kind; S.restoreScrollNext = true; viewWords(); });
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = e => { e.stopPropagation(); play(b.dataset.play, b); });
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
  input.oninput = e => { syncClear(); if (!composing && !e.isComposing) schedule(); };
  const clearBtn = $('.wq-clear', app);
  const syncClear = () => { if (clearBtn) clearBtn.hidden = !input.value; };
  if (clearBtn) clearBtn.onclick = () => { input.value = ''; S.wq = ''; syncClear(); input.focus(); schedule(); };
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
      card.style.transition = 'height .26s var(--ease-out), opacity .18s var(--ease-out)';
      requestAnimationFrame(() => { card.style.height = targetH + 'px'; card.style.opacity = '1'; });
      setTimeout(() => { card.style.transition = ''; card.style.opacity = ''; card.style.height = ''; card.style.overflow = ''; }, animMs(300));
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
