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
      <textarea id="ask-in" rows="1" placeholder="質問や修正の指示を入力" autocomplete="off" enterkeyhint="send"></textarea>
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
  // 同方连发分组：按 msgs 数组里邻居算 grp-single/first/middle/last，只决定气泡间距与尾巴，消息数据不动。
  // bubble() 在 push 前调用时新消息下标就是 msgs.length（prev 取已在数组里的最后一条，next 恒为异方），分组与落库后一致。
  const grpOf = (i, role) => {
    const r = role ?? msgs[i]?.role, same = j => msgs[j] && msgs[j].role === r;
    return !same(i - 1) && !same(i + 1) ? 'grp-single' : !same(i - 1) ? 'grp-first' : !same(i + 1) ? 'grp-last' : 'grp-middle';
  };
  const messageHTML = (m, grp) => `<div class="msg msg-${m.role}${m.role === 'ai' ? ' turn-plain' : ''} ${grp || 'grp-single'}">${m.role === 'ai' ? mdHTML(m.content) : esc(m.content).replace(/\n/g, '<br>')}</div>`;
  const bubble = (role, content, follow, parent) => {
    log.hidden = false;
    empty.hidden = true;
    const host = parent || log;
    host.insertAdjacentHTML('beforeend', messageHTML({ role, content }, grpOf(msgs.length, role)));
    const el = host.lastElementChild;
    el.classList.add('msg-new');   // 实时追加才播入场；renderMsgs 全量重渲不挂
    if (follow) scrollBottom();
    return el;
  };

  // 动作轮工具块：tool 事件到达时先渲染「実行中」行（activity ヘッダー＋転圈），end 到達后逐行落定（✓/✗＋message＋sec）。
  const ACTION_LABEL = a => ({
    set_reading: ['読みを変更', a.reading],
    add_alt_reading: ['異読を追加', a.reading],
    remove_alt_reading: ['異読を削除', a.reading],
    set_tts_text: ['読み上げテキストを変更', a.text],
    drop_example: ['例文を削除', '#' + a.id],
    add_example: ['例文を追加', '「' + (a.ja || '').slice(0, 18) + ((a.ja || '').length > 18 ? '…' : '') + '」'],
  }[a.do] || [a.do, '']);
  const fmtSec = s => (s || 0).toFixed(1) + 's';
  // 历史恢复：有 turn_meta 时按实时版式静态渲染（正文末尾重复行由后端修数据，前端不再剥离兼容）
  const turnHTML = m => {
    const meta = m.meta;
    const parts = [];
    if (meta.thought_sec >= 1) parts.push(`<div class="turn-line"><span>考えました</span><span class="sec">${fmtSec(meta.thought_sec)}</span></div>`);
    let content = m.content || '';
    if (meta.calls?.length) {
      meta.calls.forEach((a2, i) => {
        const d = (meta.done || [])[i] || {};
        const [name, arg] = ACTION_LABEL(a2);
        const label = arg ? `${name} ${arg}` : name;
        const text = d.ok ? label : (d.message || label);
        parts.push(`<div class="turn-line${d.ok ? '' : ' ng'}"><span>${esc(text)}</span><span class="sec">${d.sec != null ? fmtSec(d.sec) : ''}</span></div>`);
      });
      if (meta.audio) parts.push(`<div class="turn-line"><span>音声を生成しました</span><span class="sec">${meta.audio_sec != null ? fmtSec(meta.audio_sec) : ''}</span></div>`);
      parts.push(`<div class="msg msg-ai turn-plain">${mdHTML(content)}</div>`);
      const anyNg = (meta.done || []).some(d => !d.ok), anyOk = (meta.done || []).some(d => d.ok);
      const total = meta.total_sec ?? ((meta.thought_sec || 0) + (meta.done || []).reduce((acc, d) => acc + (d.sec || 0), 0));
      parts.push(`<div class="foot-line ${anyNg ? 'ng' : 'ok'}">${ic(anyNg ? 'ngcross' : 'okcheck')}<span>${anyNg ? (anyOk ? '一部失敗しました' : '修正に失敗しました') : '修正しました'} · 合計 ${fmtSec(total)}</span></div>`);
    } else {
      parts.push(`<div class="msg msg-ai turn-plain">${mdHTML(content)}</div>`);
      // 无逐条事件的失败轮（校验失败/畸形）：失败行只存在 meta.done 里，按实时样式渲染在正文后
      (meta.done || []).forEach(d => parts.push(`<div class="turn-line${d.ok ? '' : ' ng'}"><span>${esc((d.ok ? '✓ ' : '✗ ') + d.message)}</span><span class="sec">${d.sec != null ? fmtSec(d.sec) : ''}</span></div>`));
    }
    return `<div class="turn">${parts.join('')}</div>`;
  };
  // 会話履歴はサーバー（SQLite）が唯一の保存先（ローカルには保存しない）。
  let convs = [], convId = null, newDraft = true, msgs = [], sending = false, loaded = false;
  const tools = $('#ask-tools', el);
  tools.innerHTML = `<button class="chat-icon" id="ask-hist" type="button" aria-label="履歴" title="履歴">${ic('history')}</button><button class="chat-icon" id="ask-new" type="button" aria-label="新しい会話" title="新しい会話">${ic('newchat')}</button>`;
  const histBtn = $('#ask-hist', el), newBtn = $('#ask-new', el);
  const fmtDate = ts => {
    const d = new Date(ts);
    return isNaN(d.getTime()) ? '' : d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  const renderMsgs = () => {
    log.innerHTML = msgs.map((m, i) => (m.role === 'ai' && m.meta) ? turnHTML(m) : messageHTML(m, grpOf(i))).join('');
    log.hidden = !msgs.length;
    empty.hidden = !!msgs.length;
    if (msgs.length) scrollBottom();
  };
  const updateTools = () => {
    const canHist = convs.length > (newDraft ? 0 : 1);
    tools.hidden = !(msgs.length || convs.length);
    histBtn.hidden = !canHist;
    histBtn.disabled = newBtn.disabled = sending || !loaded;
    const arch = $('#m-arch', el);
    if (arch) arch.hidden = msgs.length > 0;
  };
  const renderHistList = () => {
    histList.innerHTML = convs.map(v => {
      const current = !newDraft && v.id === convId;
      const snippet = v.snippet || '（空の会話）';
      return `<div class="ask-histitem${current ? ' cur' : ''}">
        <button class="ask-resume" data-resume="${v.id}" type="button">
          <span class="ask-histdate">${fmtDate(v.updated_at || v.created_at)}${current ? ' · 現在の会話' : ''}</span>
          <span class="ask-histsummary">${esc(snippet)}</span>
        </button>
        <button class="chat-icon ask-delete" data-del="${v.id}" type="button" aria-label="会話を削除" title="削除">${ic('trash')}</button>
      </div>`;
    }).join('') || '<div class="ask-histempty">履歴はありません</div>';
  };
  const loadThread = async cid => {
    try {
      const q = 'identifier=' + encodeURIComponent(c.identifier) + (cid != null ? '&conv_id=' + cid : '');
      const res = await api('/api/ask/history?' + q);
      convs = res.convs || [];
      convId = res.conv_id ?? null;
      newDraft = convId == null;
      msgs = res.messages || [];
    } catch {
      toast('会話履歴を読み込めませんでした');
    } finally {
      loaded = true;
      renderMsgs();
      updateTools();
    }
  };
  const syncConvs = async () => {
    try {
      const res = await api('/api/ask/history?identifier=' + encodeURIComponent(c.identifier));
      convs = res.convs || convs;
      updateTools();
    } catch {}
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
    if (sending || !loaded) return;
    convId = null; newDraft = true; msgs = [];
    renderMsgs(); updateTools();
    showHistory(false);
    focusInput();
  };
  histBtn.onclick = () => { if (!sending && loaded) showHistory(historyPanel.hidden); };
  $('#ask-hist-close', el).onclick = () => showHistory(false);
  histList.onclick = async e => {
    if (sending) return;
    const del = e.target.closest('[data-del]'), res = e.target.closest('[data-resume]');
    if (del) {
      const id = +del.dataset.del;
      try { await api('/api/ask/conv/' + id, { method: 'DELETE' }); }
      catch { toast('削除に失敗しました'); return; }
      convs = convs.filter(v => v.id !== id);
      if (convId === id) { await loadThread(null); renderHistList(); }
      else { renderHistList(); updateTools(); }
    } else if (res) {
      const id = +res.dataset.resume;
      if (id === convId && !newDraft) { showHistory(false); focusInput(); return; }
      await loadThread(id);
      showHistory(false); focusInput();
    }
  };

  renderMsgs();
  updateTools();
  const initPromise = loadThread(null);

  const send = async text => {
    if (sending) return;
    sending = true;
    updateTools();
    await initPromise;
    bubble('user', text, true);
    // 键盘收起延迟到发送动画播完（与入场同帧 blur 会把动画吞掉）；期间又输入了新文本就不再收
    setTimeout(() => { if (document.activeElement === askIn && !askIn.value) askIn.blur(); }, 420);
    msgs.push({ role: 'user', content: text }); updateTools();
    // AI 回合容器（无气泡纯文本列）：thinking 计时→考えました行（≥1s 才留）→逐条动作行→纯文本正文→脚注
    const tSend = performance.now();
    const turnEl = document.createElement('div');
    turnEl.className = 'turn';
    log.appendChild(turnEl);
    let live = null, liveTimer = null, tLive = 0, thoughtDone = false, ai = null, full = '', callsByIdx = {}, anyOk = false, anyNg = false, toolCount = 0, liveAudio = false;
    const fmtSec = s2 => (s2 || 0).toFixed(1) + 's';
    const stopLiveTimer = () => { if (liveTimer) clearInterval(liveTimer); liveTimer = null; };
    const startLiveTimer = () => { stopLiveTimer(); tLive = performance.now(); const el = live; liveTimer = setInterval(() => { const t = el && el.querySelector('.t-time'); if (t) t.textContent = fmtSec((performance.now() - tLive) / 1000); }, 100); };
    const liveHTML = (icon, label) => `<span class="t-ic">${ic(icon)}</span><span class="t-label" role="status">${esc(label)}</span><span class="t-time">0.0s</span>`;
    const newLive = (icon, label, cls) => { const d = document.createElement('div'); d.className = 'msg-typing ' + cls; d.innerHTML = liveHTML(icon, label); turnEl.appendChild(d); live = d; startLiveTimer(); return d; };
    const setLive = (icon, label, cls) => { if (!live) return newLive(icon, label, cls); live.className = 'msg-typing ' + cls; live.innerHTML = liveHTML(icon, label); startLiveTimer(); return live; };
    const showThought = () => {
      if (thoughtDone) return; thoughtDone = true;
      const sec = (performance.now() - tLive) / 1000;
      if (sec >= 1) { const d = document.createElement('div'); d.className = 'turn-line'; d.innerHTML = `<span>考えました</span><span class="sec">${fmtSec(sec)}</span>`; turnEl.insertBefore(d, live); }
    };
    const actionText = a => { const [name, arg] = ACTION_LABEL(a || {}); return arg ? `${name} ${arg}` : name; };
    const completeLive = (ok, text, sec) => {
      stopLiveTimer();
      const d = document.createElement('div'); d.className = 'turn-line' + (ok ? '' : ' ng');
      d.innerHTML = `<span></span><span class="sec">${sec != null ? fmtSec(sec) : ''}</span>`;
      d.firstChild.textContent = text;
      if (live) turnEl.replaceChild(d, live); else turnEl.appendChild(d);
      live = null;
    };
    // 音声フェーズの live 行は正文に置き換えず完了行として落定する（ツール行と同じ扱い。履歴は meta.audio/audio_sec から還元）
    const dropLive = () => {
      if (!live) return;
      if (liveAudio) completeLive(true, '音声を生成しました', (performance.now() - tLive) / 1000);
      else { if (!thoughtDone) showThought(); stopLiveTimer(); live.remove(); live = null; }
      liveAudio = false;
    };
    const morphErrorLive = () => { stopLiveTimer(); live.className = 'msg-typing st-error'; live.querySelector('.t-ic').innerHTML = ic('ngcross'); live.querySelector('.t-label').textContent = '失敗しました…'; live.querySelector('.t-time').textContent = ''; };
    newLive('bot', '考え中…', 'st-thinking');
    scrollBottom();
    try {
      // 流式（NDJSON 一行一个事件）：conv / tool（整批，兼容用）/ tool_start / tool_done / phase / d / end / err
      const r = await fetch('/api/ask', {
        headers: { 'content-type': 'application/json' },
        method: 'POST',
        body: JSON.stringify({ identifier: c.identifier, message: text, conv_id: convId }),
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
          if (ev.t === 'conv') {
            if (ev.id != null) { convId = ev.id; newDraft = false; }
          } else if (ev.t === 'tool_start') {
            const followT = nearBottom();
            callsByIdx[ev.i] = ev.call;
            if (!thoughtDone) showThought();
            setLive('activity', actionText(ev.call), 'st-working');
            liveAudio = false;
            if (followT) scrollBottom(); else updLogFade(log);
          } else if (ev.t === 'tool_done') {
            const followT = nearBottom();
            const ok = !!ev.ok;
            if (ok) anyOk = true; else anyNg = true;
            toolCount++;
            completeLive(ok, ok ? actionText(callsByIdx[ev.i]) : (ev.message || actionText(callsByIdx[ev.i])), ev.sec);
            if (followT) scrollBottom(); else updLogFade(log);
          } else if (ev.t === 'phase') {
            const followT = nearBottom();
            if (!thoughtDone) showThought();
            setLive('activity', '音声を生成中…', 'st-working');
            liveAudio = true;
            if (followT) scrollBottom(); else updLogFade(log);
          } else if (ev.t === 'd') {
            // 用户上滑后就停在原处；只有原本贴底时才让流式气泡继续跟随。
            const follow = nearBottom();
            if (!ai) {
              dropLive();
              ai = bubble('ai', '', false, turnEl);
            }
            full += ev.v;
            ai.innerHTML = mdHTML(full);
            if (follow) scrollBottom(); else updLogFade(log);
          } else if (ev.t === 'end') {
            end = ev;
          } else if (ev.t === 'err') {
            throw new Error(ev.msg);
          }
          // 'tool' 整批事件由逐条 tool_start/tool_done 驱动渲染，不单独处理
        }
      }
      if (!end && live) {   // 流が途中で切れた：live 行を Error 態にしてから错误行を出す
        if (!thoughtDone) showThought();
        morphErrorLive();
        await new Promise(res => setTimeout(res, 450));
        live.remove(); live = null;
        full = '失敗しました：応答が途切れました';
        ai = bubble('ai', '', false, turnEl);
        ai.innerHTML = mdHTML(full);
      }
      if (end) {
        const follow = nearBottom();
        dropLive();
        if (end.reply != null && !ai) {
          full = end.reply;
          ai = bubble('ai', '', false, turnEl);
        }
        if (end.done.length) {
          const okAny = end.done.some(r2 => r2.ok);
          if (!toolCount) full += '\n' + end.done.map(r2 => (r2.ok ? '✓ ' : '✗ ') + r2.message).join('\n');   // 无逐条事件时（校验失败等）行仍进正文
          if (okAny && onChanged) onChanged();   // 下のカード/詳細を読み直す（削除した例文が残らないように）
        }
        if (ai) ai.innerHTML = mdHTML(full);
        if (toolCount > 0) {
          const foot = document.createElement('div');
          foot.className = 'foot-line ' + (anyNg ? 'ng' : 'ok');
          foot.innerHTML = `${ic(anyNg ? 'ngcross' : 'okcheck')}<span>${anyNg ? (anyOk ? '一部失敗しました' : '修正に失敗しました') : '修正しました'} · 合計 ${fmtSec((performance.now() - tSend) / 1000)}</span>`;
          turnEl.appendChild(foot);
        }
        if (follow) scrollBottom(); else updLogFade(log);
      }
      msgs.push({ role: 'ai', content: full });
      await syncConvs();
    } catch (err) {
      let msg = err.message;
      try { msg = JSON.parse(msg).detail || msg; } catch {}
      const follow = nearBottom();
      if (ai) {
        full += '\n失敗しました：' + msg;
        ai.innerHTML = mdHTML(full);
      } else if (live) {
        if (!thoughtDone) showThought();
        morphErrorLive();
        await new Promise(res => setTimeout(res, 450));
        live.remove(); live = null;
        full = '失敗しました：' + msg;
        ai = bubble('ai', '', false, turnEl);
        ai.innerHTML = mdHTML(full);
      } else {
        full = '失敗しました：' + msg;
        ai = bubble('ai', '', false, turnEl);
        ai.innerHTML = mdHTML(full);
      }
      msgs.push({ role: 'ai', content: full });
      if (convId != null) await syncConvs();
      if (follow) scrollBottom();
    } finally {
      stopLiveTimer();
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
  const fitAskIn = () => {   // 多行输入：按内容增高到 CSS 的 131px 上限，超出后 textarea 内部滚；清空后回到一行
    askIn.style.height = 'auto';
    askIn.style.height = Math.min(askIn.scrollHeight, 131) + 'px';
  };
  askIn.addEventListener('input', () => { syncSend(); fitAskIn(); });
  fitAskIn();
  empty.querySelectorAll('[data-prompt]').forEach(btn => btn.onclick = () => {
    askIn.value = btn.dataset.prompt;
    syncSend(); fitAskIn();
    focusInput();
  });
  $('#ask-send', el).onclick = e => act(e.currentTarget, async () => {
    const t = askIn.value.trim();
    if (!t || sending) return;
    // キーボードを閉じるのは送信アニメーション後（send() 内で遅延 blur。Enter からも同じ経路）
    askIn.value = '';
    syncSend(); fitAskIn();
    await send(t);
  });
  askIn.addEventListener('keydown', e => {
    // Enter 发送、Shift+Enter 换行；IME 选词确认的 Enter 不发送（isComposing / keyCode 229）
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); $('#ask-send', el).click(); }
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
