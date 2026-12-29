// 长按查词的回归测试：node tests/test_lookup.js
// 直接加载 static/lookup.js（已从 app.js 拆出；含长按计时/系统选区清理的手势逻辑，
// 顶层监听器在加载时注册，假 DOM 先备好再 eval）。
// 背景（见 PITFALLS.md 长按查词条目）：deinflectForms 对落点附近每个子串都做活用还原，
// 会拼出真实存在的无关词（如「はます→はる」），这里的用例就是守住不让假阳性回来。
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'static', 'lookup.js'), 'utf8');
// 手势逻辑在顶层就注册监听器、读 window.getSelection，先把假 DOM 装好再 eval
const listeners = {};
let selRanges = 0;
global.document = { addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); } };
global.window = { getSelection: () => ({ get rangeCount() { return selRanges; }, removeAllRanges() { selRanges = 0; } }) };
if (!src.includes('function segmentAt')) { console.error('FAIL: lookup.js 里找不到 segmentAt'); process.exit(1); }
eval(src);
let lookupCalls = 0;
doLookupAt = () => { lookupCalls++; };

let fail = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? '  ' + detail : ''));
  if (!ok) fail++;
}

// 分词：叠词不能被切成一半（WebKit 会把 ますます 切成 ます+ます）
const T = '市の黒人と白人の争いはますますひどくなった。';
const seg = segmentAt(T, T.indexOf('ますます') + 1);
check('segmentAt(ますます) 合并', !!seg && seg.segment === 'ますます', seg && seg.segment);

// 振り仮名を除いた本文テキストでは「否む」が一つの単語になる（doLookupAt がブロック単位で繋ぐ前提）
const T2 = '2. 決議や決定を否むこと。';
const seg2 = segmentAt(T2, T2.indexOf('否') + 1);
check('segmentAt(否む)', !!seg2 && seg2.segment === '否む', seg2 && seg2.segment);

// 还原：不该拼出来的假阳性
for (const inp of ['はます', 'すます', 'ますます', 'はない', 'はた', 'はて']) {
  const got = deinflectForms(inp);
  check(`deinflect(${inp}) 不生成 はる/する`, !got.includes('はる') && !got.includes('する'), got.join(','));
}
// 还原：正常词形必须能还原到词典形
const must = [
  ['書きたい', ['書く']], ['食べます', ['食べる']], ['見ます', ['見る']], ['見たい', ['見る']],
  ['します', ['する']], ['きます', ['くる', 'きる']], ['食べた', ['食べる']], ['食べない', ['食べる']],
  ['なった', ['なる']], ['恵まれている', ['恵まれる', '恵む']], ['行って', ['行く']], ['行った', ['行く']],
  ['書いて', ['書く']], ['書いた', ['書く']], ['泳いで', ['泳ぐ']], ['泳いだ', ['泳ぐ']],
];
for (const [inp, want] of must) {
  const got = deinflectForms(inp);
  const miss = want.filter(w => !got.includes(w));
  check(`deinflect(${inp}) -> ${want.join('/')}`, !miss.length, got.join(','));
}
// 长按查词后的系统选区手柄回归（实测截图：松手后蓝点浮在查词弹层上）：iOS 有时在松手后
// 才生成选区，所以松手后 2.5s 守候期内必须持续清选区；守候期过后要恢复正常，不能永久吞选区；
// 守候期内开始的新长按，其清理不能被上一次的守候定时器到期关掉。
let nowMs = 0, nextTimerId = 0;
const timers = new Map();
global.setTimeout = (fn, ms) => { const id = ++nextTimerId; timers.set(id, { fn, at: nowMs + ms, interval: 0 }); return id; };
global.setInterval = (fn, ms) => { const id = ++nextTimerId; timers.set(id, { fn, at: nowMs + ms, interval: ms }); return id; };
global.clearTimeout = id => timers.delete(id);
global.clearInterval = id => timers.delete(id);
function advance(ms) {
  const end = nowMs + ms;
  for (;;) {
    let due = null;
    for (const [id, t] of timers) if (t.at <= end && (!due || t.at < due.t.at)) due = { id, t };
    if (!due) return (nowMs = end);
    nowMs = due.t.at;
    if (due.t.interval) due.t.at = nowMs + due.t.interval; else timers.delete(due.id);
    due.t.fn();
  }
}
const fire = (ev, arg) => (listeners[ev] || []).forEach(fn => fn(arg));
const layerTarget = { closest: s => (s === '.layer' ? {} : null) };
fire('pointerdown', { target: layerTarget, clientX: 0, clientY: 0 });
advance(340);
check('长按触发查词', lookupCalls === 1, 'calls=' + lookupCalls);
selRanges = 1; advance(80);
check('按住期间选区被清', selRanges === 0);
fire('pointerup', {});
selRanges = 1;  // 模拟 iOS 松手后才冒出来的系统选区
fire('selectionchange', {});
check('松手后冒出的选区被清', selRanges === 0);
selRanges = 1; advance(80);
check('松手后定时清选区仍在工作', selRanges === 0);
advance(2500);
selRanges = 1; fire('selectionchange', {});
check('守候期过后不再吞选区', selRanges === 1);
fire('pointerdown', { target: layerTarget, clientX: 0, clientY: 0 });
advance(340);
fire('pointerup', {});
advance(2000);
fire('pointerdown', { target: layerTarget, clientX: 0, clientY: 0 });
advance(340);
advance(600);  // 上一次的守候期此时已到期
selRanges = 1; advance(80);
check('新会话的清理不被旧定时器关掉', selRanges === 0 && lookupCalls === 3, 'calls=' + lookupCalls);
// openLookup 接线：整块文本+落点送服务端分词，标题/追加词形用服务端词典形（lemma），
// 不再用前端切出来的残片（「生」）。sheet/api/esc/$ 在浏览器里由其它文件提供，这里打桩。
const T3 = '初めての例が生じ、新しい規則をそれに適用した。';
let lkBody = null, lkHTML = '';
const lkEl = { firstElementChild: {}, querySelectorAll: () => [], querySelector: () => null, remove() {} };
Object.defineProperty(lkEl.firstElementChild, 'innerHTML', { set: v => { lkHTML = v; }, get: () => lkHTML });
global.sheet = () => lkEl;
global.api = async (_p, opt) => { lkBody = opt.body; return { items: [], seg: { lemma: '生じる' } }; };
global.esc = s => s;
global.$ = () => null;
openLookup('生', ['生'], false, { text: T3, offset: 6 }).then(() => {
  check('openLookup 发送整块文本+落点', !!lkBody && lkBody.text === T3 && lkBody.offset === 6, JSON.stringify(lkBody));
  check('openLookup 标题用服务端词典形', lkHTML.includes('「生じる」'), lkHTML.slice(0, 60));
  console.log(fail ? `\n${fail} FAILURES` : '\nALL PASS');
  process.exit(fail ? 1 : 0);
});
