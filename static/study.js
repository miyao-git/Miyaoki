/* 学習画面：5層開示・评分・戻る・完了（renderCard / rate / back / viewDone）とチャットヘッダー。 */
/* ---------- 学習 ---------- */
/* 入力の採点用：カタカナ→ひらがな（ー 0x30FC は範囲外なので変換されない） */
const kata2hiraJS = t => t.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
function layersOf(c) {
  const L = [{ key: 'word' }];
  if (c.examples.length) L.push({ key: 'examples' });
  if (c.jpn_defs.length) L.push({ key: 'jpn' });
  if (c.senses.length) L.push({ key: 'zh' });
  return L;
}

/* 苦手語の辨析塊（表記層のみ・答案揭示後に出すので中身が答えを漏らす心配はない）。
   confusions はモデル出力、hint 本文は中国語（学習者向けの診断コメントで、ターゲット言語の内容ではない）。 */
function weakBox(w) {
  if (!w) return '';
  const lines = (w.confusions || []).map(x =>
    `<div class="weak-line"><span class="wl">混同</span> <b>${esc(x.word)}</b>　${esc(x.hint)}</div>`).join('');
  const hook = w.hook ? `<div class="weak-line"><span class="wl">覚え方</span> ${esc(w.hook)}</div>` : '';
  return lines || hook ? `<div class="weak-box">${lines}${hook}</div>` : '';
}

function questionHTML(c) {
  // 同音/同字撞车时后端给一句例句提示（目标词换成读音，不露汉字）
  const hint = c.hint ? `<div class="qhint">${ic('hint')} ${esc(c.hint)}</div>` : '';
  if (c.mode === 'audio') {
    return `<button type="button" class="big audio" data-play="/${c.audio}" aria-label="もう一度再生" title="もう一度再生">${ic('speaker')}</button><div class="sub">発音を聞いて答える</div>${hint}`;
  }
  if (c.mode === 'kanji') {
    // 苦手語だけ読みを打ってもらう（本物の誤読が取れる＝覚え方の原料、かつ打つ＝検索練習になる）
    const tb = c.weak ? `
      <div class="typebox">
        <input id="typed" type="text" placeholder="よみ（かな）" autocomplete="off"
               autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done"
               aria-label="読みを入力">
        <button class="small" id="typed-ok">確認</button>
      </div>` : '';
    return `<div class="big">${esc(c.primary_form)}</div><div class="sub">読みと意味は？</div>${tb}${hint}`;
  }
  // 异读合并过的词，提示把两个读音都列出来，答哪个都算对
  const rd = [c.reading, ...(c.alt_readings || []).map(a => a.r)].filter(Boolean).join('／');
  return `<div class="big">${esc(rd)}</div><div class="sub">漢字と意味は？</div>${hint}`;
}

function layerHTML(c, key) {
  if (key === 'word') {
    // open_jtalk 对纯假名的 TTS 文本不给振假名，这时退回「汉字 + 读音」，
    // 否则表记层会只显示假名（くにざかい 而不是 国境）
    const rb = c.ruby || [];
    // ruby は TTS 用に選ばれた表記（variant）の trace のこともある（例: 雄 は単独だと ゆう と読まれるため牡 が選ばれる）。
    // そのまま使うと表記層が primary_form と食い違うので、拼合が primary_form と一致するときだけ ruby を使う。
    const useRuby = rb.some(s => s.r) && rb.map(s => s.t).join('') === c.primary_form;
    const baseBody = useRuby ? rubyHTML(rb)
      : c.has_kanji ? `<ruby>${esc(c.primary_form)}<rt>${esc(c.reading)}</rt></ruby>`
      : esc(c.reading || c.primary_form);
    const alts = (c.alt_readings || []).map(a =>
      `<div class="reading">${esc(a.r)} ${a.audio ? `<button class="small ghost" data-play="/${a.audio}">${ic('speaker')}</button>` : ''}</div>`).join('');
    // 同じ読みの異表記も主表記と同じ大きさで並べる（雄・牡）。題干には出さず、揭示後の表記層だけ。
    const variants = (c.forms || []).filter(f => f && f !== c.primary_form);
    const body = baseBody + (variants.length
      ? '・' + variants.map(f => /[\u3400-\u9fff]/.test(f)
          ? `<ruby>${esc(f)}<rt>${esc(c.reading)}</rt></ruby>` : esc(f)).join('・')
      : '');
    const typedDiff = S.typed && !S.typed.ok
      ? `<div class="typed-diff">✗ 入力：${esc(S.typed.raw)}</div>` : '';
    return `<div class="card layer">
      <div class="wordline">${body}</div>
      ${typedDiff}
      <div class="reading">${esc(c.reading)} ${c.audio ? `<button class="small ghost" data-play="/${c.audio}">${ic('speaker')}</button>` : ''}</div>
      ${alts}
      <div class="row wrap" style="justify-content:center;margin-top:6px">
        ${c.jlpt ? `<span class="chip">${esc(c.jlpt)}</span>` : ''}
        ${c.freq_rank ? `<span class="chip">頻度 ${c.freq_rank}</span>` : ''}
        ${c.is_new ? '<span class="chip">新規</span>' : `<span class="chip">学習 ${c.reps} 回</span>`}
        ${c.weak ? '<span class="chip weak">苦手</span>' : ''}
        ${c.weak && c.weak.dir ? `<span class="chip">${esc(c.weak.dir)}</span>` : ''}
      </div>
      ${weakBox(c.weak)}</div>`;
  }
  if (key === 'examples') {
    return `<div class="card layer"><h2>例文</h2>${c.examples.map(exampleHTML).join('')}</div>`;
  }
  if (key === 'jpn') {
    return `<div class="card layer"><h2>日本語の意味</h2>` +
      c.jpn_defs.map((d, i) =>
        `<div class="jpn-def"><span class="dim">${i + 1}.</span> ${tokensHTML(d.tokens, d.text)}</div>`).join('') + `</div>`;
  }
  if (key === 'zh') {
    return `<div class="card layer"><h2>中国語の意味</h2>${sensesHTML(c.senses)}${extrasHTML(c.extras)}</div>`;
  }
  return '';
}

/* 子页面顶栏：返回 + 标题。返回按钮统一 data-go="home"。
   背词页顶栏结构不同（进度/枚数/⋯），仍用 topbarHTML，两者不合并。 */
function subTopbar(title) {
  return `<div class="topbar"><button class="nav-back" data-go="home">${ic('back')}<span>ホーム</span></button><h1 style="margin:0">${title}</h1></div>`;
}

/* 顶栏：帰る＋進捗＋枚数＋アーカイブ。題型チップは作答中に不要な元情報のため置かない（進捗バーがその幅を使う）。
   アーカイブを右上に常駐させ、AI は底栏の常駐バーから入る（誤操作列は出題状態でも両方使える）。 */
function topbarHTML(c, idx, total, pct) {
  return `
    <div class="topbar">
      <button class="nav-back" id="quit">${ic('back')}<span>ホーム</span></button>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <span class="dim small">${idx + 1}/${total}</span>
      <button id="arch-top" type="button" aria-label="アーカイブ" title="アーカイブ">${ic('archive')}</button>
    </div>`;
}

/* 答え見出し（B案）：注音は単語の下の行に置く。見出し全体がタップで発音し、読み行の脇の小ボタンでも発音する（キーボードは小ボタンが担当）。
   設問カードをこの見出しに変形させる（nextLayer の第1タップ）ので、元の設問は残らない。純仮名語は読み行が重複するので省く。 */
function wordHeadHTML(c) {
  const variants = (c.forms || []).filter(f => f && f !== c.primary_form);
  const readingLine = (!c.has_kanji || c.primary_form === c.reading)
    ? '' : `<span class="readingline">${esc(c.reading)}</span>`;
  const playBtn = c.audio
    ? `<button type="button" class="wordplay-btn" data-play="/${c.audio}" aria-label="もう一度再生" title="もう一度再生">${ic('speaker')}</button>` : '';
  const inner = `<span class="wordline">${esc(c.primary_form)}</span>`
    + `<span class="readingrow">${readingLine}${playBtn}</span>`
    + (variants.length ? `<span class="wordline-variants">${variants.map(esc).join('・')}</span>` : '');
  return `<div class="wordplay"${c.audio ? ` data-play="/${c.audio}"` : ''}>${inner}</div>`;
}
function typedDiffHTML() {
  return S.typed && !S.typed.ok ? `<div class="typed-diff">✗ 入力：${esc(S.typed.raw)}</div>` : '';
}
/* 見出し直下の meta 区：異読・chips・衝突ヒント（設問の qhint は変形で消えるためここへ移す）・苦手辨析 */
function wordMetaHTML(c) {
  const alts = (c.alt_readings || []).map(a =>
    `<div class="reading">${esc(a.r)} ${a.audio ? `<button class="small ghost" data-play="/${a.audio}">${ic('speaker')}</button>` : ''}</div>`).join('');
  const hint = c.hint ? `<div class="qhint">${ic('hint')} ${esc(c.hint)}</div>` : '';
  return `${alts}<div class="row wrap" style="justify-content:center;margin-top:10px">`
    + `${c.jlpt ? `<span class="chip">${esc(c.jlpt)}</span>` : ''}`
    + `${c.freq_rank ? `<span class="chip">頻度 ${c.freq_rank}</span>` : ''}`
    + `${c.is_new ? '<span class="chip">新規</span>' : `<span class="chip">学習 ${c.reps} 回</span>`}`
    + `${c.weak ? '<span class="chip weak">苦手</span>' : ''}`
    + `${c.weak && c.weak.dir ? `<span class="chip">${esc(c.weak.dir)}</span>` : ''}`
    + `</div>${hint}${weakBox(c.weak)}`;
}

/* 迷你标题栏的滚动联动：表記层 .wordline 随滚动进度缩放/位移/淡出，落点由迷你标题接管（扁平一行、现行展示格式）。
   位置一律用 offset 链算出的内容坐标（当前 transform 不污染量测）；只改 transform/opacity，无浮层克隆。 */
function bindMiniBar(scroller, layerEl, barEl, line) {
  const wordline = layerEl.querySelector('.wordline');
  const titleEl = barEl.querySelector('.sheet-title');   // 迷你栏只在详情弹层用（背词页表記层不挂，见 nextLayer）
  if (!wordline || !titleEl) return;
  const chatBtn = barEl.querySelector('#w-ask') || barEl.querySelector('.chat-icon');
  if (scroller._miniUpdate) scroller.removeEventListener('scroll', scroller._miniUpdate);
  const sr = scroller.getBoundingClientRect();
  const wr = wordline.getBoundingClientRect();
  const cTop = wr.top - sr.top + scroller.scrollTop;
  const cLeft = wr.left - sr.left + scroller.scrollLeft;
  const wW = wordline.offsetWidth, wH = wordline.offsetHeight;
  const scaleTo = parseFloat(getComputedStyle(titleEl).fontSize) / parseFloat(getComputedStyle(wordline).fontSize);
  // 落点按标题文字本身的字形盒（标题容器可能 flex-grow 占满整行，取容器中心会落到画面中央——轨迹幅度不够）
  const tr0 = document.createRange();
  tr0.selectNodeContents(titleEl);
  const tNat = tr0.getBoundingClientRect();
  const tBox0 = titleEl.getBoundingClientRect();
  const gOffX = tNat.left - tBox0.left, gOffY = tNat.top - tBox0.top, gW = tNat.width, gH = tNat.height;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  wordline.style.transformOrigin = 'center center';
  let ticking = false;
  const update = () => {
    ticking = false;
    const sRect = scroller.getBoundingClientRect();
    const natTop = sRect.top + cTop - scroller.scrollTop;
    let p = (sRect.top + line + 56 - natTop) / 90;   // 窗口整体上移56px：大标题到顶前就開始收起、到顶前に落着く（静止時はまだ範囲外で p=0）
    p = Math.min(1, Math.max(0, p));
    barEl.style.setProperty('--mini-p', p.toFixed(3));
    titleEl.style.opacity = Math.min(1, Math.max(0, (p - .55) / .45)).toFixed(3);
    if (chatBtn) { chatBtn.style.opacity = ''; chatBtn.style.pointerEvents = 'auto'; }   // 対話ボタンは常時表示（進捗で消さない）
    if (p <= 0) { wordline.style.transform = ''; wordline.style.opacity = ''; wordline.style.visibility = ''; wordline.style.willChange = ''; return; }
    wordline.style.willChange = 'transform,opacity';
    wordline.style.opacity = String(1 - p);
    wordline.style.visibility = p >= 1 ? 'hidden' : '';
    if (reduced) return;   // レデュース時は移動と縮小を省き、交叉淡入だけ残す
    const tBox = titleEl.getBoundingClientRect();
    const natCx = sRect.left + cLeft + wW / 2, natCy = natTop + wH / 2;
    const gcX = tBox.left + gOffX + gW / 2, gcY = tBox.top + gOffY + gH / 2;
    const dx = (gcX - natCx) * (p * p * (3 - 2 * p));   // 横移后段加速：先随滚动上移、临落点再扫向左角（弧线轨迹）
    const dy = (gcY - natCy) * p;
    wordline.style.transform = `translate(${dx}px,${dy}px) scale(${1 - (1 - scaleTo) * p})`;
  };
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
  scroller._miniUpdate = onScroll;
  scroller.addEventListener('scroll', onScroll, { passive: true });
  update();
}

function bindCard(c) {
  $('#quit').onclick = () => { if (S.swiped) return; viewHome(); };
  $('#arch-top').onclick = e => { e.stopPropagation(); confirmArchive(c); };
  $('#ai-launch').onclick = e => { e.stopPropagation(); openMore(c); };
  app.querySelectorAll('[data-play]').forEach(b => b.onclick = e => {
    e.stopPropagation(); play(b.dataset.play, b);
  });
  app.querySelectorAll('[data-rate]').forEach(b => b.onclick = e => {
    e.stopPropagation(); act(b, () => rate(+b.dataset.rate));
  });
  const typedIn = $('#typed'), typedOk = $('#typed-ok');
  if (typedIn && typedOk) {
    const confirm = () => {
      const v = typedIn.value;
      if (v.trim()) {
        const norm = kata2hiraJS(v.replace(/[\s　]/g, ''));
        const good = [c.reading, ...(c.alt_readings || []).map(a => a.r)].filter(Boolean);
        S.typed = { raw: v.trim(), ok: good.includes(norm) };
        typedIn.blur();
      }
      nextLayer();
    };
    typedOk.onclick = e => { e.stopPropagation(); confirm(); };
    typedIn.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.isComposing) confirm();
    };
  }
  // 空白でもカードでも、次の層を出す（ボタン・リンク・details・顶栏・底栏は除く）
  app.onclick = e => {
    if (S.swiped) return;   // スワイプ直後のクリックはタップ扱いしない
    if (e.target.closest('button, a, summary, details, input, textarea, select, .topbar, .bottombar')) return;
    nextLayer();
  };
}

function renderCard(resume, refresh, enterDir = 0) {
  S.view = 'study';
  setMode(true);
  const c = S.cards[S.i];
  const pct = Math.round((S.i / S.cards.length) * 100);
  const layers = layersOf(c);
  const keepTop = refresh && $('#scroller') ? $('#scroller').scrollTop : 0;
  S.layer = refresh ? Math.min(S.layer, layers.length) : (resume ? (S.savedLayer || 0) : 0);
  if (!resume && !refresh) { S.t0 = Date.now(); S.typed = null; }
  app.innerHTML = `
    ${topbarHTML(c, S.i, S.cards.length, pct)}
    <div class="scroller" id="scroller">
      <div class="study-surface">
        <div class="question qhead${S.layer > 0 ? ' is-head' : ''}" id="qhead">${S.layer > 0 ? wordHeadHTML(c) + typedDiffHTML() : questionHTML(c)}</div>
        ${layers.slice(0, S.layer).map(l =>
          l.key === 'word'
            ? `<div class="card layer word-meta">${wordMetaHTML(c)}</div>`
            : layerHTML(c, l.key)).join('')}
      </div>
    </div>
    <div class="bottombar">
      <button type="button" id="ai-launch" class="ai-launch" aria-label="AIに質問">
        <span class="ai-launch-text">この単語についてAIに聞く</span>
        <span class="ai-launch-send" aria-hidden="true">${ic('send')}</span>
      </button>
      <div class="rates">
        <button class="r1" data-rate="1"><span class="rate-label">忘れた</span></button>
        <button class="r2" data-rate="2"><span class="rate-label">難しい</span></button>
        <button class="r3" data-rate="3"><span class="rate-label">できた</span></button>
        <button class="r4" data-rate="4"><span class="rate-label">かんたん</span></button>
      </div>
    </div>`;
  const sc = $('#scroller');
  if (refresh) {
    // AI 修正后的刷新：已揭示的层不播淡入，滚动位置也不跳
    app.querySelectorAll('.layer').forEach(el => { el.style.animation = 'none'; });
    if (sc) sc.scrollTop = keepTop;
  }
  bindCard(c);
  if (debugOn()) app.insertAdjacentHTML('beforeend', debugPanel());
  if (!refresh) {
    if (sc) sc.scrollTop = resume ? sc.scrollHeight : 0;
    if (!resume) {
      preloadAudio(c);
      if (c.mode === 'audio' && c.audio) play('/' + c.audio, sc.querySelector('.big.audio'));
    }
  }
  /* 入場アニメーションは問題カードと進捗バーだけ（底欄・揭示層には掛けない）。
     enterDir: 1=次のカードへ（右から）/ -1=前の語へ戻る（左から）/ 2=ホームから新規セット（page は viewFwd、カードは遅れて落着く）。
     resume/refresh は 0 で無アニメ。旧カードの退場は呼び出し側の exitQuestion が先に済ませる。 */
  if (enterDir && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const q = $('.question');
    if (q) q.classList.add(enterDir === 2 ? 'card-in-first' : enterDir < 0 ? 'card-in-back' : 'card-in-fwd');
    const bar = $('.progress i');
    if (bar && pct > 0 && S._lastPct != null) {
      bar.style.transformOrigin = 'left center';
      bar.style.transform = `scaleX(${S._lastPct / pct})`;
      bar.style.transition = 'transform .3s var(--ease-in-out)';
      requestAnimationFrame(() => { bar.style.transform = 'scaleX(1)'; });
      setTimeout(() => { bar.style.transition = ''; bar.style.transform = ''; }, animMs(330));
    }
  }
  S._lastPct = pct;
  S.cardAnim = false;   // 退場ロックはここで解く（描画完了＝入力再開）
  saveSession();
}

/* AI 聊天里改完词卡（删例句/改读音）后，重新拉取当前词并刷新学习页 */
async function refreshCard() {
  const cur = S.cards && S.cards[S.i];
  if (!cur || S.view !== 'study') return;
  let fresh;
  try { fresh = await api('/api/word/' + encodeURIComponent(cur.identifier)); } catch { return; }
  if (S.view !== 'study' || S.cards[S.i] !== cur) return;
  Object.assign(cur, fresh, { mode: cur.mode, hint: cur.hint });   // 题型和提示属于本次出题
  renderCard(false, true);
}

/* 層は足すだけ。全部描き直すと、既に出た層まで fade が再生されてチラつく。 */
function nextLayer() {
  if (S.view !== 'study' || S.cardAnim) return;   // カード退場中は揭示も受けない
  const c = S.cards[S.i];
  const layers = layersOf(c);
  if (S.layer >= layers.length) return;
  const key = layers[S.layer].key;
  S.layer++;
  const sc = $('#scroller');
  const surface = sc.querySelector('.study-surface');
  // 揭示位置の底辺が底栏の渐变带（40px）に入ると末行が見えなくなるので、はみ出し分だけ上へずらす
  const fitReveal = el => {
    const sr = sc.getBoundingClientRect(), er = el.getBoundingClientRect();
    const over = er.bottom - (sr.bottom - 46);
    if (over > 0) sc.scrollTop += over;
  };
  if (key === 'word') {
    // 第1タップ：設問を答え見出しに変形し、meta 区を直下に足す（設問カードは残さない）
    const qhead = $('#qhead');
    qhead.classList.add('is-head', 'head-in');
    qhead.innerHTML = wordHeadHTML(c) + typedDiffHTML();
    qhead.querySelectorAll('[data-play]').forEach(b => b.onclick = e => {
      e.stopPropagation(); play(b.dataset.play, b);
    });
    surface.insertAdjacentHTML('beforeend', `<div class="card layer word-meta">${wordMetaHTML(c)}</div>`);
    const el = surface.lastElementChild;
    el.querySelectorAll('[data-play]').forEach(b => b.onclick = e => {
      e.stopPropagation(); play(b.dataset.play, b);
    });
    playSequence(wordAudioSeq(c),
      [...qhead.querySelectorAll('[data-play]'), ...el.querySelectorAll('[data-play]')]);
    el.scrollIntoView({ block: 'nearest' });
    fitReveal(el);
    saveSession();
    return;
  }
  surface.insertAdjacentHTML('beforeend', layerHTML(c, key));
  const el = surface.lastElementChild;
  if (el) {
    el.querySelectorAll('[data-play]').forEach(b => b.onclick = e => {
      e.stopPropagation(); play(b.dataset.play, b);
    });
    el.scrollIntoView({ block: 'nearest' });
    fitReveal(el);
  }
  if (key === 'examples') playSequence(c.examples.map(e => e.audio && '/' + e.audio), [...el.querySelectorAll('[data-play]')]);
  if (key === 'examples' || key === 'jpn' || key === 'zh') maybeLookupHint();
  saveSession();
}

/* カード内容の退場（問題＋揭示層を一括）: .15s ease-in で行く方向へ滑って消える。
   完了画面へ進むときは使わない（最後のカードが残る既存挙動を変えない）。退場中は cardAnim で入力を受ける。 */
async function exitQuestion(dir) {
  const el = $('#scroller') || $('.question');
  if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  S.cardAnim = true;
  el.style.transition = 'opacity .15s var(--ease-in), transform .15s var(--ease-in)';
  void el.offsetWidth;
  el.style.opacity = '0';
  el.style.transform = `translateX(${-dir * 28}px)`;
  await new Promise(res => setTimeout(res, animMs(160)));
}

/* 次のカードへ進む。操作中にアーカイブして飛ばしたカードは除く */
async function nextCard() {
  while (S.i < S.cards.length && S.skipped.has(S.i)) S.i++;
  if (S.i >= S.cards.length) { viewDone(); return false; }
  await exitQuestion(1);
  if (S.view !== 'study') { S.cardAnim = false; return false; }   // 退場中にホームへ戻られたら描き戻さない
  renderCard(false, false, 1);
  return true;
}

async function rate(rating) {
  if (S.rating || S.cardAnim) return;   // 请求还没回来就不再记第二次（退場中も受けない）
  const c = S.cards[S.i];
  S.rating = true;
  try {
    await api('/api/review', {
      method: 'POST',
      body: { identifier: c.identifier, rating, mode: c.mode, duration_ms: Date.now() - S.t0,
             answer: S.typed ? S.typed.raw : undefined },
    });
  } catch (e) {
    S.rating = false;
    return toast('保存に失敗：' + e.message);
  }
  S.rating = false;
  S.done.push({ card: c, rating });
  S.revIdx = S.done.length;
  S.i++;
  if (await nextCard() && S.done.length === 1) toast('右スワイプで前の語に戻れます');
}

/* 前の語に戻る＝進度を巻き戻す。サーバで直前の評定を取り消してから、その語を当前カードとして出し直す。
   取り消しに失敗したら本地の進度は変えない。 */
async function back() {
  if (S.rating || S.undoing || S.cardAnim) return;
  if (!['study', 'done'].includes(S.view)) return;
  const entry = S.done[S.done.length - 1];
  if (!entry) return;
  S.undoing = true;
  try {
    await api('/api/undo-review', {method: 'POST', body: {identifier: entry.card.identifier}});
  } catch (e) {
    S.undoing = false;
    return toast('巻き戻しに失敗：' + e.message);
  }
  S.undoing = false;
  S.done.pop();
  S.i = S.cards.indexOf(entry.card);
  if (S.i < 0) S.i = S.done.length;
  S.revIdx = S.done.length;
  S.savedLayer = 0;
  await exitQuestion(-1);
  if (!['study', 'done'].includes(S.view)) { S.cardAnim = false; return; }   // 退場中に離脱したら描き戻さない
  renderCard(false, false, -1);
}

/* チャットヘッダー：履歴・新規・閉じるのみ（アーカイブは学習頁トップバーと詳細頁側が担当するのでここには置かない） */
function chatHeaderHTML(c) {
  return `<header class="chat-header">
    <div class="chat-heading">
      <div class="chat-eyebrow">AIアシスタント</div>
      <h2>${esc(c.headline || c.identifier)}</h2>
    </div>
    <div class="chat-actions">
      <div class="ask-tools" id="ask-tools"></div>
      <button class="chat-icon" id="ask-close" type="button" aria-label="閉じる" title="閉じる">${ic('x')}</button>
    </div>
  </header>`;
}

/* アーカイブ確認（頂栏ボタンとチャットヘッダーから共用）。closeEl が 있으면 성공後その弹层も閉じる */
function confirmArchive(c, closeEl) {
  const dlg = sheet(`
    <h2 class="sheet-title">アーカイブしますか？</h2>
    <p class="dim small" style="margin:8px 0 0">${esc(c.headline || c.identifier)} を学習セットから外します。単語一覧から復元できます。</p>
    <div class="row" style="margin-top:14px">
      <button class="grow ghost" id="arch-cancel">キャンセル</button>
      <button class="grow primary" id="arch-ok">アーカイブ</button>
    </div>`);
  $('#arch-cancel', dlg).onclick = () => dlg.remove();
  $('#arch-ok', dlg).onclick = e => act(e.currentTarget, async () => {
    try {
      await api(`/api/word/${encodeURIComponent(c.identifier)}/archive`,
        { method: 'POST', body: { archived: true } });
    } catch (err) {
      return toast('失敗：' + err.message);
    }
    dlg.remove();
    if (closeEl) closeEl.remove(true);
    toast('アーカイブしました');
    if (S.view === 'study') {   // 復習には数えずに次の語へ（巻き戻しでもこのカードは飛ばす）
      S.skipped.add(S.i);
      S.i++;
      await nextCard();
    }
  });
}

/* 底栏の AI バー：全画面 AI チャット（ヘッダーにアーカイブ） */
function openMore(c) {
  const el = sheet(`${chatHeaderHTML(c)}${askChatHTML()}`);
  el.firstElementChild.classList.add('chat-sheet', 'chat-full');
  wireAsk(el, c, () => refreshCard());
  positionSheets(kbPredictedHeight());
  $('#ask-in', el).focus();   // 点开即问，键盘直接弹出来（同步在点击手势里调，iOS 才放行）
}

async function viewDone() {
  localStorage.removeItem(SESSION_KEY);
  S.view = 'done';
  S.rating = true;   // 取得中は最後のカードが残る：再評定を止める（nextLayer は S.view で止まる）
  const news = S.cards.filter(c => c.is_new).length;
  // 当日完了かどうかで主ボタンを切り替える：未完了なら「もう1セット」、完了なら「ホーム」。
  // 判定はホームと同じ口径（due=0 かつ new_left=0）で /api/home から取る（S.dueLeft は組開始時点の残りで新詞額度を含まない）。
  let cleared = false, rest = S.dueLeft || 0, newLeft = 0;
  try {
    const h = await api('/api/home');
    cleared = h.due === 0 && h.new_left === 0;
    rest = h.due; newLeft = h.new_left;
  } catch {}
  S.rating = false;
  if (S.view !== 'done') return;   // 取得中に離脱したら描き直さない
  setMode(false);   // 外殻は描画の瞬間に拆く：先に拆くと接口の間学习页塌成半屏闪一下（与 viewHome 同款）
  const restLine = cleared ? '' : rest > 0
    ? `<div class="dim small done-rest">残り ${rest} 枚が復習待ち</div>`
    : newLeft > 0 ? `<div class="dim small done-rest">新規の残り ${newLeft} 枚</div>` : '';
  app.innerHTML = `
    <div class="done-wrap"><div class="done-main">
      ${doneMarkHTML()}
      <h1 class="done-title">セット完了</h1>
      <div class="done-count">全 ${S.cards.length} 枚（新規 ${news} 枚）</div>
      ${restLine}
      <div class="done-actions">
        <button id="again" class="${cleared ? 'done-again' : 'primary done-again'}">もう 1 セット</button>
        <button class="${cleared ? 'primary ' : ''}done-home" id="home">ホーム</button>
        ${S.done.length ? `<button id="last" class="done-back">${ic('back')}<span>直前の語に戻る</span></button>` : ''}
      </div>
    </div></div>`;
  $('#home').onclick = () => { if (S.swiped) return; viewHome(true); };
  $('#again').onclick = e => act(e.currentTarget, () => startSession());
  const last = $('#last');
  if (last) last.onclick = () => back();
}

/* standalone 下弹层走绝对定位 + 文档坐标落位（理由见 style.css 里 .sheet 的注释）。
   先按可视视口粗定位，再实测底边差值闭环修正；非 standalone 交给 CSS fixed inset:0。 */
