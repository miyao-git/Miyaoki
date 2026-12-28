/* 補充待ち一覧と手動補錄フォーム。 */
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
  const byKind = S.pendScrollByKind || (S.pendScrollByKind = {});
  if (!append && S.view === 'pending' && S.pendRenderedKind) byKind[S.pendRenderedKind] = prevSubScroll;
  const keepScroll = append || !!S.keepScrollNext; S.keepScrollNext = false;   // 横滑落地保留纵向位置（同単語一覧）
  const restoreClick = !!S.restoreScrollNext; S.restoreScrollNext = false;
  const targetSaved = !append ? byKind[kind] : undefined;
  const restoreY = append ? prevSubScroll : keepScroll ? (targetSaved ?? prevSubScroll) : restoreClick ? (targetSaved ?? 0) : 0;
  const entering = S.view !== 'pending' && !append && !preset;   // 从首页进待补充：先落骨架页再取数（图标忙碌态转圈在入场中很怪，故不走 act）
  S.view = 'pending';
  S.pendingKind = kind;
  if (!append) { S.pendItems = []; if (pendObserver) { pendObserver.disconnect(); pendObserver = null; } }
  if (entering) {
    setMode(false, true);   // 与骨架同一任务替换内容，不会出现外壳类先行导致的首页变形
    app.innerHTML = `<div class="wl-fixed">${subTopbar('補充待ち')}</div><div class="subscroll"><div class="set-skel" aria-hidden="true"><div class="skel skel-title"></div><div class="skel"></div><div class="skel"></div><div class="skel short"></div><div class="skel"></div></div><div class="pageload"><i class="spin"></i></div></div>`;
    app.querySelector('[data-go]').onclick = () => { if (S.swiped) return; viewHome(); };
    playEnter('fwd');
  }
  let r;
  try { r = preset || await api(`/api/pending?kind=${kind}&limit=60&offset=${S.pendItems.length}`); }
  catch (e) {
    if (entering && !preset) {
      app.innerHTML = `<div class="wl-fixed">${subTopbar('補充待ち')}</div><div class="subscroll"><div class="empty-state">読み込みに失敗しました</div></div>`;
      app.querySelector('[data-go]').onclick = () => { if (S.swiped) return; viewHome(); };
      return;
    }
    throw e;
  }
  if (S.view !== 'pending') return;   // 加载中に戻った場合は描き直さない
  if (!append && !preset && !pendingAutoDone) {
    pendingAutoDone = true;
    const other = kind === 'no_dict' ? 'no_example' : 'no_dict';
    if (r.total === 0 && r.counts && r.counts[other] > 0) return viewPending(other);
  }
  S.pendItems = append ? S.pendItems.concat(r.items) : r.items;
  S.pendRenderedKind = kind;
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
  app.querySelector('[data-go]').onclick = () => { if (S.swiped) return; viewHome(); };
  app.querySelectorAll('[data-kind]').forEach(b => b.onclick = e => act(e.currentTarget, () => { S.restoreScrollNext = true; return viewPending(b.dataset.kind); }));
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = () => play(b.dataset.play, b));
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
  if (restoreY) { const sc = $('.subscroll'); if (sc) sc.scrollTop = restoreY; }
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
