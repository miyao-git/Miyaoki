/* 設定ページ（viewSettings 単独関数）。 */
/* ---------- 設定 ---------- */
async function viewSettings() {
  S.view = 'settings';
  setMode(false, true);
  app.innerHTML = `
    ${subTopbar('設定')}
    <div class="subscroll set-scroll"><div class="set-skel" aria-hidden="true">
      <div class="skel skel-title"></div><div class="skel"></div><div class="skel"></div><div class="skel short"></div>
      <div class="skel skel-title"></div><div class="skel"></div><div class="skel short"></div>
    </div>
    <div class="pageload"><i class="spin"></i></div></div>`;
  app.querySelector('[data-go]').onclick = () => { if (S.swiped) return; viewHome(); };
  playEnter('fwd');
  const [home, pushCfg] = await Promise.all([
    api('/api/home'),
    api('/api/push/config').catch(() => ({ available: false, public_key: '' })),
  ]);
  if (S.view !== 'settings') return;   // 加载中に戻った場合は描き直さない
  // モデル一覧は表示をブロックしない：保存済みモデルだけで先に描画し、裏で取得して差し替える
  // （端点が落ちているとサーバー側で最大8秒待たされ、設定を開くたびに待たされていた）
  const fetchModels = body => api('/api/llm/models', { method: 'POST', body }).catch(() => ({ models: [] }));
  const s = home.settings;
  const ruleDefaults = home.learning_defaults;
  const legacyKeys = Object.keys(localStorage).filter(k => k.startsWith('mk_askhist_'));
  const THEMES = [['', '#3b5bdb', '藍'], ['violet', '#7c3aed', '紫'], ['green', '#059669', '緑'], ['rose', '#e11d48', '赤'], ['orange', '#ea580c', '橙'], ['cyan', '#0891b2', '青']];
  let pendingTheme = s.theme || '';
  // 模型做成下拉：已存的模型不在拉回来的列表里（端点没通 / 自定义模型名）时也保留为一个选项，
  // 保存不会把它弄丢；还没选过（空）时放占位项，保存仍是空 = 用服务端默认模型。
  const modelOpts = (list, cur) => {
    const all = [...(list || [])];
    if (cur && !all.includes(cur)) all.unshift(cur);
    return (cur ? '' : '<option value="" selected>（未選択・既定のモデル）</option>')
      + all.map(m => `<option value="${esc(m)}"${m === cur ? ' selected' : ''}>${esc(m)}</option>`).join('')
      || '<option value="">（取得できませんでした）</option>';
  };
  const DAY_HOURS = [22, 23, 0, 1, 2, 3, 4, 5, 6];   // 切り替わりは夜間〜早朝しか選ばせない（既定4時）
  const dayOpts = DAY_HOURS.map(h => `<option value="${h}"${h === s.day_start_hour ? ' selected' : ''}>${h}時</option>`).join('');
  // 数値欄は type=text + inputmode：number は選択API（光標位置の設定）が使えず、タップ位置で光標が決まってしまう
  // （右寄せの欄では大半が数字の前に来る）。桁区切りのキーボードは inputmode で出し分け、小数が必要な行だけ decimal。
  const numRow = (lab, id, val, min, max, step) => `
      <div class="set-row"><span class="set-lab">${lab}</span><span class="set-ctlcol"><input id="${id}" class="set-input" type="text" inputmode="${step ? 'decimal' : 'numeric'}" min="${min}" max="${max}"${step ? ` step="${step}"` : ''} value="${val}"><span class="set-warn" id="${id}-warn" role="alert"></span></span></div>`;
  app.innerHTML = `
    ${subTopbar('設定')}
    <div class="subscroll set-scroll"><section class="set-group">
      <h2 class="set-title">AI（質問・修正）</h2>
      <label class="set-stacklab">API URL<input id="s-llm-url" class="set-input wfull" value="${esc(s.llm_url || '')}" placeholder="http://127.0.0.1:3425/v1" autocomplete="off"><span class="set-warn" id="s-llm-url-warn" role="alert"></span></label>
      <!-- これはパスワードではなく密钥：type=text＋マスク表示にして、パスワード欄として扱う自動入力／新規パスワード生成（iOS）の対象外にする。data-*ignore は念のためのマネージャ除外指示 -->
      <label class="set-stacklab">API キー<input id="s-llm-key" class="set-input wfull set-keymask" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore placeholder="${s.llm_key_set ? '•'.repeat(24) : '未設定'}"></label>
      <div class="set-stacklab">モデル<span class="set-ctlwrap"><select id="s-llm-model" class="set-input set-sel">${modelOpts([], s.llm_model || '')}</select><button id="s-llm-refresh" type="button" class="set-textbtn">更新</button></span></div>
      <p class="set-help">AI への質問や詞句の修正に使う OpenAI 互換端点。URL とキーを入れ替えたら「更新」でその端点のモデルを読み込み直します。空欄なら既定の端点を使います。</p>
    </section>
    ${legacyKeys.length ? `<section class="set-group" id="set-legacy-ask">
      <h2 class="set-title">旧AI会話</h2>
      <p class="set-help">端末に残っている旧会話履歴をサーバーへ一度だけアップロードしてローカルから削除します。</p>
      <button id="s-import-legacy" type="button" class="ghost">旧会話をアップロード</button>
    </section>` : ''}
    <section class="set-group">
      <h2 class="set-title">テーマカラー</h2>
      <div class="theme-swatches">${THEMES.map(([v, c, n]) => `<span class="theme-item${(s.theme || '') === v ? ' on' : ''}"><button type="button" class="theme-sw${(s.theme || '') === v ? ' on' : ''}" data-theme-val="${v}" aria-label="${n}" style="background:${c}"></button>${n}</span>`).join('')}</div>
    </section>
    <section class="set-group">
      <h2 class="set-title">通知</h2>
      <div class="set-row"><span class="set-lab">学習の残りのリマインダー</span><label class="switch" aria-label="通知のオンオフ"><input id="s-notify-switch" type="checkbox" role="switch"><span class="track"></span></label></div>
      <div class="set-row off" id="s-notify-time-row"><span class="set-lab">通知時刻</span><span class="set-timewrap"><button type="button" id="s-notify-time" class="set-input set-pickerbtn" disabled>${esc(s.notify_time || '21:00')}</button><input type="time" id="s-notify-time-input" class="set-timehide" step="300" value="${esc(s.notify_time || '21:00')}" disabled aria-label="通知時刻"></span></div>
      ${debugOn() ? '<div id="s-notify-test-row" style="display:none"><div class="row" style="margin-top:14px"><button id="s-notify-test" type="button" class="ghost">テスト通知</button></div></div>' : ''}
      <p class="set-help" id="s-notify-state" style="display:none"></p>
    </section>
    <section class="set-group">
      <h2 class="set-title">学習ルール</h2>
      ${numRow('1 日の新規の上限', 's-new', s.new_per_day, 0, 500)}
      ${numRow('1 日の復習の上限', 's-rev', s.review_cap, 0, 2000)}
      ${numRow('1 セットの枚数', 's-size', s.session_size, 1, 100)}
      ${numRow('目標記憶率', 's-ret', s.desired_retention, '0.7', '0.98', '0.01')}
      <p class="set-help">上限は保護のための仕組みです。新規カードは最初の数回の間隔が短いので、上限がないと初回に全単語が期限切れになってしまいます。いつでも変更できます。切り替わり時刻より前に学習した分は前日扱いになります。</p>
      <div class="set-row"><span class="set-lab">1 日の切り替わり</span><select id="s-day" class="set-input set-sel" aria-label="1 日の切り替わり">${dayOpts}</select></div>
      <button id="s-reset-rules" type="button" class="set-resetbtn">学習ルールを既定に戻す</button>
    </section>
    <div class="s-status" id="s-status" aria-live="polite"></div>
    <div class="dim small" style="text-align:center;margin-top:20px;line-height:1.7">Miyaoki<br>build ${APP_VERSION.slice(1)}</div>
    <div class="s-savebar" id="s-savebar"><button type="button" id="s-save-cancel" class="set-textbtn cancel">キャンセル</button><span class="s-save-count" id="s-save-count"></span><button type="button" id="s-save-btn" class="s-savebtn">保存する</button></div></div>`;
  wireSubScroll();
  const legacyBtn = $('#s-import-legacy');
  if (legacyBtn) legacyBtn.onclick = e => act(e.currentTarget, async () => {
    const items = [];
    for (const key of legacyKeys) {
      try {
        const raw = JSON.parse(localStorage.getItem(key) || 'null');
        const convs = (raw && Array.isArray(raw.convs) ? raw.convs : [])
          .filter(v => v && Array.isArray(v.messages) && v.messages.length)
          .slice(-20)
          .map(v => ({
            id: typeof v.id === 'number' ? v.id : null,
            messages: v.messages.slice(-100).map(m => ({
              role: m.role === 'ai' ? 'ai' : 'user',
              content: String(m.content || '').slice(0, 20000),
            })).filter(m => m.content),
          }))
          .filter(v => v.messages.length);
        if (convs.length) items.push({ identifier: key.slice('mk_askhist_'.length), convs });
      } catch {}
    }
    if (!items.length) { toast('旧会話データがありません'); return; }
    try {
      const r = await api('/api/ask/import', { method: 'POST', body: { items } });
      legacyKeys.forEach(k => localStorage.removeItem(k));
      $('#set-legacy-ask')?.remove();
      toast(`旧会話をアーカイブしました（${r.convs} 件）`);
    } catch { toast('アップロードに失敗しました'); }
  });
  // マスク（text-security）非対応環境では平文表示になってしまうため、その環境でのみ password 欄へ戻す
  if (!CSS.supports('-webkit-text-security', 'disc') && !CSS.supports('text-security', 'disc')) $('#s-llm-key').type = 'password';
  app.querySelector('[data-go]').onclick = () => { if (S.swiped) return; viewHome(); };
  $('#s-llm-refresh').onclick = e => act(e.currentTarget, async () => {
    const body = {};
    const url = $('#s-llm-url').value.trim();
    const key = $('#s-llm-key').value.trim();
    if (url) body.url = url;
    if (key) body.key = key;   // 空欄ならサーバー側の保存済み設定で引く
    const r = await api('/api/llm/models', { method: 'POST', body });
    const sel = $('#s-llm-model');
    sel.innerHTML = modelOpts(r.models, sel.value);
    if (!r.models || !r.models.length) toast('モデル一覧を取得できませんでした');
    else toast(`モデル ${r.models.length} 件を取得しました`);
  });
  // 自動保存：入力欄はフォーカス外れ（失焦）で、その項目だけを部分保存する。
  // 保存は直列キューで1つずつ流す（連打しても古い値が新しい値を上書きしない）。
  const statusEl = $('#s-status');
  const saved = { ...s };   // 最後に保存できた値。失敗時は入力をこの値へ戻す
  let saveChain = Promise.resolve();
  let statusTimer;
  const setStatus = m => { if (statusEl) statusEl.textContent = m; };
  function persist(patch, revert) {
    setStatus('保存中…');
    saveChain = saveChain.then(async () => {
      try {
        const r = await api('/api/settings', { method: 'POST', body: patch });
        Object.assign(saved, r.settings || {});
        setStatus('保存しました');
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => setStatus(''), 2500);   // 成功表示は短く残して自動で消す（常駐文案は置かない）
        return r;
      } catch (e) {
        setStatus('保存に失敗しました');
        if (revert) revert();
        toast('保存に失敗：' + e.message);
      }
    });
    return saveChain;
  }
  // 変更は即時保存せず pending に攒め、下部バーからまとめて保存する（通知と既定リセットだけ即時）
  const pending = {};
  const saveBar = $('#s-savebar');
  function updateSaveBar() {
    const n = Object.keys(pending).length;
    saveBar.classList.toggle('on', n > 0);
    const c = $('#s-save-count');
    if (c) c.textContent = n ? `${n} 件の変更` : '';
  }
  function markDirty(key, val) {
    const sv = key === 'llm_url' ? (saved.llm_url || '') : key === 'theme' ? (saved.theme || '') : saved[key];
    if (val === sv) delete pending[key]; else pending[key] = val;
    updateSaveBar();
  }
  function revertPending() {
    $('#s-new').value = saved.new_per_day;
    $('#s-rev').value = saved.review_cap;
    $('#s-size').value = saved.session_size;
    $('#s-ret').value = saved.desired_retention;
    $('#s-llm-url').value = saved.llm_url || '';
    $('#s-llm-key').value = '';
    $('#s-llm-model').value = saved.llm_model || '';
    $('#s-day').value = saved.day_start_hour;
    $('#s-notify-time').textContent = saved.notify_time;
    $('#s-notify-time-input').value = saved.notify_time;
    pendingTheme = saved.theme || '';
    applyTheme(pendingTheme);
    app.querySelectorAll('.theme-sw').forEach(x => x.classList.toggle('on', x.dataset.themeVal === pendingTheme));
    app.querySelectorAll('.theme-item').forEach(x => x.classList.toggle('on', x.querySelector('.theme-sw')?.dataset.themeVal === pendingTheme));
    ['#s-new', '#s-rev', '#s-size', '#s-ret'].forEach(sel => {
      const w = document.getElementById(sel.slice(1) + '-warn');
      if (w) w.textContent = '';
    });
    for (const k of Object.keys(pending)) delete pending[k];
    updateSaveBar();
  }
  $('#s-save-cancel').onclick = revertPending;
  $('#s-save-btn').onclick = e => act(e.currentTarget, async () => {
    const patch = { ...pending };
    const r = await persist(patch);
    if (!r) return;   // 失敗時は pending を残して再試せるようにする
    for (const k of Object.keys(patch)) delete pending[k];
    updateSaveBar();
    if ('llm_key' in patch) { const kEl = $('#s-llm-key'); kEl.value = ''; kEl.placeholder = '•'.repeat(24); }
    toast('保存しました');
  });
  // 入力欄は Enter で確定（失焦扱い）。検証は各項目の focusout に集約する
  app.querySelectorAll('.subscroll input:not([type=checkbox])').forEach(inp =>
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } }));
  const warnField = (el, msg) => {
    const w = document.getElementById(el.id + '-warn');
    if (w) w.textContent = msg;
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
    clearTimeout(el._shakeTimer);
    el._shakeTimer = setTimeout(() => el.classList.remove('shake'), animMs(320));
  };
  app.querySelectorAll('.set-row input, .set-stacklab input').forEach(el =>
    el.addEventListener('input', () => { const w = document.getElementById(el.id + '-warn'); if (w) w.textContent = ''; }));
  // 聚焦したら光標を既存内容の末尾へ（末尾の編集・削除がしやすい）。focus ハンドラ内ではタップの既定位置に上書きされるため、次のマクロタスクで置く。
  app.querySelectorAll('.set-row input, .set-stacklab input').forEach(el => {
    if (el.type === 'checkbox' || el.type === 'time') return;
    el.addEventListener('focus', () => setTimeout(() => {
      try { el.setSelectionRange(el.value.length, el.value.length); } catch {}
    }, 0));
  });
  // 数値項目：空欄・範囲外は保存せず、入力値はそのまま残して警告だけ出す（サーバー側の検証と同じ範囲）
  [['#s-new', 'new_per_day'], ['#s-rev', 'review_cap'], ['#s-size', 'session_size'],
   ['#s-ret', 'desired_retention']].forEach(([sel, key]) => {
    const el = $(sel);
    el.addEventListener('focusout', () => {
      const raw = el.value.trim();
      const val = key === 'desired_retention' ? parseFloat(raw) : parseInt(raw, 10);
      if (!raw || Number.isNaN(val) || val < +el.min || val > +el.max) {
        warnField(el, !raw ? '未入力' : Number.isNaN(val) ? '数値を入力してください' : `範囲外（${el.min}〜${el.max}）`);
        return;
      }
      el.value = val;
      markDirty(key, val);
    });
  });
  // URL は失焦で、モデルは選択確定（change）で保存
  $('#s-llm-url').addEventListener('focusout', e => {
    const v = e.target.value.trim();
    if (v && !/^https?:\/\/\S+$/i.test(v)) {
      warnField(e.target, 'http(s):// で始まる URL を入力してください');
      return;
    }
    markDirty('llm_url', v);
  });
  $('#s-llm-model').addEventListener('change', e => {
    const v = e.target.value;
    markDirty('llm_model', v);
  });
  // 切り替わりは系統の下拉で小時だけ（22〜6時の9択。原生 time 輪盤では時だけにできないため）
  $('#s-day').addEventListener('change', e => {
    const v = parseInt(e.target.value, 10);
    if (Number.isNaN(v)) return;
    markDirty('day_start_hour', v);
  });
  // キーは空欄では送らない（＝保持现状）。保存できたら入力欄を空に戻し「設定済み」表示にする
  $('#s-llm-key').addEventListener('focusout', e => {
    const v = e.target.value.trim();
    if (!v) return;
    markDirty('llm_key', v);   // 欄を空に戻すのは保存成功時（保存ハンドラ参照）
  });
  // 学習ルールを既定値へ一括リセット（二次確認つき）
  $('#s-reset-rules').onclick = () => {
    const d = ruleDefaults;
    const dlg = sheet(`
      <h2 class="sheet-title">学習ルールを既定に戻しますか？</h2>
      <p class="dim small" style="margin:8px 0 0">新規 ${d.new_per_day} 枚・復習 ${d.review_cap} 枚・1 セット ${d.session_size} 枚・目標記憶率 ${d.desired_retention}・切り替わり ${d.day_start_hour} 時に戻します。</p>
      <div class="row" style="margin-top:14px">
        <button class="grow ghost" id="reset-cancel">キャンセル</button>
        <button class="grow primary" id="reset-ok">既定に戻す</button>
      </div>`);
    $('#reset-cancel', dlg).onclick = () => dlg.remove();
    $('#reset-ok', dlg).onclick = e => act(e.currentTarget, async () => {
      const r = await persist({ ...d });
      if (!r) return;
      dlg.remove();
      $('#s-new').value = saved.new_per_day;
      $('#s-rev').value = saved.review_cap;
      $('#s-size').value = saved.session_size;
      $('#s-ret').value = saved.desired_retention;
      $('#s-day').value = saved.day_start_hour;
      ['#s-new', '#s-rev', '#s-size', '#s-ret'].forEach(sel => {
        const w = document.getElementById(sel.slice(1) + '-warn');
        if (w) w.textContent = '';
      });
      ['new_per_day', 'review_cap', 'session_size', 'desired_retention', 'day_start_hour'].forEach(k => delete pending[k]);
      updateSaveBar();
    });
  };
  // テーマはクリック即プレビュー＋即保存。失敗時はプレビュー前のテーマに戻す
  app.querySelectorAll('.theme-sw').forEach(b => b.onclick = () => {
    pendingTheme = b.dataset.themeVal;
    applyTheme(pendingTheme);
    app.querySelectorAll('.theme-sw').forEach(x => x.classList.toggle('on', x === b));
    app.querySelectorAll('.theme-item').forEach(x => x.classList.toggle('on', x.contains(b)));
    markDirty('theme', pendingTheme);   // プレビューは即時だが保存はバーから（キャンセルで元テーマへ戻す）
  });
  // 通知：許可の確認はユーザー操作の中でしかできないので、ボタンクリック時に
  // requestPermission → subscribe → サーバー登録 → 有効化、の順にまとめて行う。
  const notifySupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const notifyIosNoStandalone = /iPad|iPhone|iPod/.test(navigator.userAgent)
    && !(navigator.standalone === true || document.documentElement.classList.contains('standalone'));
  const notifySwitch = $('#s-notify-switch'), notifyTimeRow = $('#s-notify-time-row'),
        notifyTimeBtn = $('#s-notify-time'), notifyTimeInput = $('#s-notify-time-input'), notifyTestRow = $('#s-notify-test-row'),
        notifyTestBtn = $('#s-notify-test'), notifyState = $('#s-notify-state');   // テスト通知ボタンは debug 時のみ DOM にある
  let curSub = null;
  const urlB64ToUint8 = b64 => Uint8Array.from(
    atob(b64.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64.length / 4) * 4, '=')),
    c => c.charCodeAt(0));
  async function refreshNotifyUI() {
    curSub = null;
    try { if (notifySupported) curSub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); } catch {}
    const effectiveOn = !!(saved.notify_enabled && curSub);   // サーバー設定だけでなくこの端末の購読があって初めて「オン」
    notifySwitch.checked = effectiveOn;
    notifyTimeRow.classList.add('off');   // 時刻行は常駐させ、オフ時は置灰＋無効（行の出し入れで下が跳ねないように）
    notifyTimeBtn.disabled = true;
    notifyTimeInput.disabled = true;
    if (notifyTestRow) notifyTestRow.style.display = 'none';
    // 状態文案は通常時は出さない（選択器の下に常駐させると煩いため）。
    // 使えない理由があるときだけ表示して、スイッチを無効化する。
    const setNotifyState = t => { notifyState.textContent = t; notifyState.style.display = t ? '' : 'none'; };
    if (!pushCfg.available || !pushCfg.public_key) {
      notifySwitch.disabled = true;
      setNotifyState('サーバー側で通知の準備ができていません。');
    } else if (!notifySupported) {
      notifySwitch.disabled = true;
      setNotifyState('このブラウザは通知に対応していません。');
    } else if (notifyIosNoStandalone) {
      notifySwitch.disabled = true;
      setNotifyState('iPhone ではホーム画面に追加したアプリからのみ通知できます。「共有」→「ホーム画面に追加」してから開いてください。');
    } else if (Notification.permission === 'denied') {
      notifySwitch.disabled = true;
      setNotifyState('通知がブロックされています。iPhone の「設定」で単語帳の通知を許可してください。');
    } else if (effectiveOn) {
      notifySwitch.disabled = false;
      notifyTimeRow.classList.remove('off');
      notifyTimeBtn.disabled = false;
      notifyTimeInput.disabled = false;
      if (notifyTestRow) notifyTestRow.style.display = '';
      setNotifyState('');
    } else {
      notifySwitch.disabled = false;
      setNotifyState('');
    }
  }
  notifySwitch.addEventListener('change', async e => {
    const sw = e.target;
    sw.disabled = true;   // 処理中は連打で二重に許可を求めない（act() はボタン用なので手動で無効化）
    try {
      if (sw.checked) {
        if (await Notification.requestPermission() !== 'granted') {
          toast('通知が許可されませんでした');
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription()
          || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(pushCfg.public_key) });
        await api('/api/push/subscribe', { method: 'POST', body: { ...sub.toJSON(), origin: location.origin } });
        if (await persist({ notify_enabled: true })) toast('通知を有効にしました');
      } else {
        const endpoint = curSub && curSub.endpoint;
        await persist({ notify_enabled: false });
        try { if (curSub) await curSub.unsubscribe(); } catch {}
        if (endpoint) await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint } }).catch(() => {});
        toast('通知を切りました');
      }
    } catch (err) {
      toast('通知の切り替えに失敗：' + err.message);
    } finally {
      refreshNotifyUI();   // saved と実購読からスイッチ位置を描き直すので、失敗時は自動で戻る
    }
  });
  if (notifyTestBtn) notifyTestBtn.onclick = e => act(e.currentTarget, async () => {
    const r = await api('/api/push/test', { method: 'POST', body: {} });
    toast(r && r.sent ? `テスト通知を送信しました（${r.sent} 件）` : 'テスト通知を送信できませんでした');
  });
  // 通知時刻も系統の輪盤で選ぶ（保留して保存バーでまとめて保存する）
  notifyTimeInput.addEventListener('change', e => {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(e.target.value || '');
    if (!m) { e.target.value = saved.notify_time; return; }
    const v = `${m[1]}:${m[2]}`;
    if (v === saved.notify_time) return;
    $('#s-notify-time').textContent = v;
    markDirty('notify_time', v);
  });
  refreshNotifyUI();
  fetchModels({}).then(r => {
    if (!r.models || !r.models.length) return;
    const sel = $('#s-llm-model');
    if (sel) sel.innerHTML = modelOpts(r.models, sel.value || saved.llm_model || '');
  });
}
