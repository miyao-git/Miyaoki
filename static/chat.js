/* AI チャット全画面：askChatHTML / wireAsk（流式 NDJSON）/ openAsk。markdown 本体は md.js。 */
/* ---------- AI チャット ----------
   全画面の会話ビュー。本文だけがスクロールし、ヘッダーと入力欄は固定。
   履歴はメッセージを押しのけるインラインリストではなく、本文領域に重ねる。 */
function askChatHTML() {
  return `<div class="ask-body" id="ask-body">
      <div class="ask-empty" id="ask-empty">
        <div class="ask-empty-mark">${ic('chat')}</div>
        <h3>この単語について聞く</h3>
        <p>意味の違い、使い方、覚え方はもちろん、<br>内容の修正もここから指示できます。</p>
        <div class="ask-suggestions">
          <button type="button" data-prompt="この単語の意味のニュアンスを教えてください。">意味のニュアンス</button>
          <button type="button" data-prompt="この単語を使った自然な例文をいくつか作ってください。">例文を作って</button>
          <button type="button" data-prompt="この単語の覚え方を教えてください。">覚え方を教えて</button>
        </div>
      </div>
      <div class="ask-log" id="ask-log" hidden></div>
      <section class="ask-history" id="ask-history" aria-label="会話履歴" hidden>
        <div class="ask-history-head">
          <div><h3>会話履歴</h3><p>この端末に保存された過去の会話</p></div>
          <button class="chat-icon" id="ask-hist-close" type="button" aria-label="履歴を閉じる">${ic('x')}</button>
        </div>
        <div class="ask-histlist" id="ask-histlist"></div>
      </section>
    </div>
    <div class="ask-box">
      <input id="ask-in" placeholder="質問や修正の指示を入力" autocomplete="off" enterkeyhint="send">
      <button class="ask-send" id="ask-send" type="button" aria-label="送信">${ic('send')}</button>
    </div>`;
}


/* mdHTML 等迷你 markdown 与 esc 在 static/md.js（加载顺序最先）。 */
function wireAsk(el, c, onChanged) {
  const log = $('#ask-log', el), empty = $('#ask-empty', el);
  const historyPanel = $('#ask-history', el), histList = $('#ask-histlist', el);
  const askIn = $('#ask-in', el), askBox = askIn.closest('.ask-box');
  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 72;
  const scrollBottom = () => { log.scrollTop = log.scrollHeight; updLogFade(log); };
  const messageHTML = m => `<div class="msg msg-${m.role}">${m.role === 'ai' ? mdHTML(m.content) : esc(m.content).replace(/\n/g, '<br>')}</div>`;
  const bubble = (role, content, follow) => {
    log.hidden = false;
    empty.hidden = true;
    log.insertAdjacentHTML('beforeend', messageHTML({ role, content }));
    if (follow) scrollBottom();
    return log.lastElementChild;
  };

  // 会话历史（本机 localStorage，按单词分）：重开恢复上次对话继续问；「新しい会話」で新規、旧会话留在「履歴」里可恢复/删除。
  // msgs=展示记录（user/ai），hist=发给模型的记录（user/assistant），恢复时由 msgs 映射。
  const storeKey = 'mk_askhist_' + c.identifier;
  let state = { active: null, convs: [] };
  try { const raw = JSON.parse(localStorage.getItem(storeKey) || 'null'); if (raw && Array.isArray(raw.convs)) state = raw; } catch {}
  let curConv = state.convs.find(v => v.id === state.active) || state.convs[state.convs.length - 1] || null;
  if (!curConv) { curConv = { id: Date.now(), messages: [] }; state.convs.push(curConv); state.active = curConv.id; }
  let msgs = curConv.messages;
  let hist = msgs.map(m => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.content }));
  let sending = false;
  const saveConv = () => {
    curConv.messages = msgs.slice(-100);
    state.convs = state.convs.filter(v => v.id === curConv.id || v.messages.length).slice(-20);
    state.active = curConv.id;
    try { localStorage.setItem(storeKey, JSON.stringify(state)); } catch {}
  };
  const tools = $('#ask-tools', el);
  tools.innerHTML = `<button class="chat-icon" id="ask-hist" type="button" aria-label="履歴" title="履歴">${ic('history')}</button><button class="chat-icon" id="ask-new" type="button" aria-label="新しい会話" title="新しい会話">${ic('newchat')}</button>`;
  const histBtn = $('#ask-hist', el), newBtn = $('#ask-new', el);
  const updateTools = () => {
    tools.hidden = !(msgs.length || state.convs.length > 1);
    histBtn.hidden = state.convs.length <= 1;
    histBtn.disabled = newBtn.disabled = sending;
    const arch = $('#m-arch', el);
    if (arch) arch.hidden = msgs.length > 0;
  };
  const renderMsgs = () => {
    log.innerHTML = msgs.map(messageHTML).join('');
    log.hidden = !msgs.length;
    empty.hidden = !!msgs.length;
    if (msgs.length) scrollBottom();
  };
  const fmtDate = ts => new Date(ts).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const renderHistList = () => {
    histList.innerHTML = state.convs.slice().reverse().map(v => {
      const first = v.messages.find(m => m.role === 'user');
      const snippet = first ? first.content : '（空の会話）';
      const current = v.id === curConv.id;
      return `<div class="ask-histitem${current ? ' cur' : ''}">
        <button class="ask-resume" data-resume="${v.id}" type="button">
          <span class="ask-histdate">${fmtDate(v.id)}${current ? ' · 現在の会話' : ''}</span>
          <span class="ask-histsummary">${esc(snippet)}</span>
        </button>
        <button class="chat-icon ask-delete" data-del="${v.id}" type="button" aria-label="会話を削除" title="削除">${ic('trash')}</button>
      </div>`;
    }).join('') || '<div class="ask-histempty">履歴はありません</div>';
  };
  const activate = conv => {
    curConv = conv; state.active = conv.id;
    msgs = conv.messages;
    hist = msgs.map(m => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.content }));
    renderMsgs(); saveConv(); updateTools();
  };
  const focusInput = () => {
    positionSheets(kbPredictedHeight());
    askIn.focus();   // 点击手势内同步执行，iOS 才允许直接弹键盘
  };
  const showHistory = show => {
    historyPanel.hidden = !show;
    if (show) { askIn.blur(); renderHistList(); }
  };
  newBtn.onclick = () => {
    if (sending) return;
    const conv = { id: Date.now(), messages: [] };
    state.convs.push(conv);
    activate(conv);
    showHistory(false);
    focusInput();
  };
  histBtn.onclick = () => { if (!sending) showHistory(historyPanel.hidden); };
  $('#ask-hist-close', el).onclick = () => showHistory(false);
  histList.onclick = e => {
    if (sending) return;
    const del = e.target.closest('[data-del]'), res = e.target.closest('[data-resume]');
    if (del) {
      const id = +del.dataset.del;
      state.convs = state.convs.filter(v => v.id !== id);
      if (curConv.id === id) {
        if (!state.convs.length) state.convs.push({ id: Date.now(), messages: [] });
        activate(state.convs[state.convs.length - 1]);
      }
      saveConv(); renderHistList(); updateTools();
    } else if (res) {
      const conv = state.convs.find(v => v.id === +res.dataset.resume);
      if (conv) { activate(conv); showHistory(false); focusInput(); }
    }
  };
  renderMsgs();
  updateTools();

  const send = async text => {
    if (sending) return;
    sending = true;
    bubble('user', text, true);
    msgs.push({ role: 'user', content: text }); saveConv(); updateTools();
    // 等待动画：三个点轮流跳；首个增量到达时换成逐渐长出来的气泡
    log.insertAdjacentHTML('beforeend', '<div class="msg msg-ai msg-typing" aria-label="AIが回答中"><i></i><i></i><i></i></div>');
    scrollBottom();
    const wait = log.lastElementChild;
    let ai = null, full = '';
    try {
      // 流式（NDJSON 一行一个事件）：d=增量 / end=结束（动作模式的 reply 和执行结果在这） / err
      const r = await fetch('/api/ask', {
        headers: { 'content-type': 'application/json' },
        method: 'POST',
        body: JSON.stringify({ identifier: c.identifier, message: text, history: hist.slice(-10).map(m => ({ role: m.role, content: m.content.slice(0, 4000) })) }),
      });
      if (!r.ok || !r.body) throw new Error(await r.text());
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '', end = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.t === 'd') {
            // 用户上滑后就停在原处；只有原本贴底时才让流式气泡继续跟随。
            const follow = nearBottom();
            if (!ai) { wait.remove(); ai = bubble('ai', '', false); }
            full += ev.v;
            ai.innerHTML = mdHTML(full);
            if (follow) scrollBottom(); else updLogFade(log);
          } else if (ev.t === 'end') {
            end = ev;
          } else if (ev.t === 'err') {
            throw new Error(ev.msg);
          }
        }
      }
      if (end) {
        const follow = nearBottom();
        // 动作模式：文本没流过，end 里带整理好的 reply
        if (end.reply != null && !ai) {
          wait.remove();
          full = end.reply;
          ai = bubble('ai', '', false);
        }
        if (end.done.length) {
          const okAny = end.done.some(r => r.ok), allOk = end.done.every(r => r.ok);
          full += '\n' + end.done.map(r => (r.ok ? '✓ ' : '✗ ') + r.message).join('\n');
          if (allOk) toast('修正しました');
          else if (okAny) toast('一部失敗しました');
          if (okAny && onChanged) onChanged();   // 下のカード/詳細を読み直す（削除した例文が残らないように）
        }
        ai.innerHTML = mdHTML(full);
        if (follow) scrollBottom(); else updLogFade(log);
      }
      hist.push({ role: 'user', content: text }, { role: 'assistant', content: full });
      msgs.push({ role: 'ai', content: full }); saveConv();
    } catch (err) {
      let msg = err.message;
      try { msg = JSON.parse(msg).detail || msg; } catch {}
      const follow = nearBottom();
      if (ai) {
        full += '\n失敗しました：' + msg;
        ai.innerHTML = mdHTML(full);
      } else {
        wait.classList.remove('msg-typing');
        wait.classList.add('msg-error');
        wait.textContent = '失敗しました：' + msg;
        full = '失敗しました：' + msg;
      }
      hist.push({ role: 'user', content: text }, { role: 'assistant', content: full });
      msgs.push({ role: 'ai', content: full }); saveConv();
      if (follow) scrollBottom();
    } finally {
      sending = false;
      updateTools();
    }
  };

  // 真正拖过才标记为用户滚动：点空白收键盘只是 tap，不能因此关掉高度变化时的重锚。
  log.addEventListener('touchstart', e => {
    const t = e.touches[0];
    log._askTouchStart = t ? [t.clientX, t.clientY] : null;
    log._askScrollGesture = false;
  }, { passive: true });
  log.addEventListener('touchmove', e => {
    const t = e.touches[0], p = log._askTouchStart;
    if (t && p && Math.hypot(t.clientX - p[0], t.clientY - p[1]) > 8) log._askScrollGesture = true;
  }, { passive: true });
  const endScrollGesture = () => {
    if (log._askScrollGesture) log._askScrollUntil = performance.now() + 450;
    log._askScrollGesture = false;
    log._askTouchStart = null;
  };
  log.addEventListener('touchend', endScrollGesture, { passive: true });
  log.addEventListener('touchcancel', endScrollGesture, { passive: true });
  log.addEventListener('wheel', () => { log._askScrollUntil = performance.now() + 180; }, { passive: true });
  log.addEventListener('scroll', () => updLogFade(log), { passive: true });
  log.addEventListener('click', e => { if (e.target === log) askIn.blur(); });
  empty.addEventListener('click', e => { if (!e.target.closest('button')) askIn.blur(); });

  $('#ask-close', el).onclick = () => el.remove();
  const syncSend = () => askBox.classList.toggle('has-text', !!askIn.value.trim());
  askIn.addEventListener('input', syncSend);
  empty.querySelectorAll('[data-prompt]').forEach(btn => btn.onclick = () => {
    askIn.value = btn.dataset.prompt;
    syncSend();
    focusInput();
  });
  $('#ask-send', el).onclick = e => act(e.currentTarget, async () => {
    const t = askIn.value.trim();
    if (!t || sending) return;
    askIn.blur();   // 送信後はキーボードを閉じる（Enter からの送信も同じ挙動）
    askIn.value = '';
    syncSend();
    await send(t);
  });
  askIn.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('#ask-send', el).click(); }
  });
  return send;
}

function openAsk(c, firstMsg, onChanged) {
  const el = sheet(`${chatHeaderHTML(c, false)}${askChatHTML()}`);
  el.firstElementChild.classList.add('chat-sheet', 'chat-full');
  const send = wireAsk(el, c, onChanged);
  if (firstMsg) send(firstMsg);
  else { positionSheets(kbPredictedHeight()); $('#ask-in', el).focus(); }   // 点开即弹键盘（同步在点击手势里调，iOS 才放行）
}
