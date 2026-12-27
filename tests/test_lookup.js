// 长按查词的回归测试：node tests/test_lookup.js
// 前端是原生 JS 单文件、没有构建步骤，直接从 app.js 里截 segmentAt..doLookupAt 代码块测。
// 背景（AGENTS.md 第 17 条）：deinflectForms 对落点附近每个子串都做活用还原，
// 会拼出真实存在的无关词（如「はます→はる」），这里的用例就是守住不让假阳性回来。
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'static', 'app.js'), 'utf8');
const a = src.indexOf('function segmentAt');
const b = src.indexOf('function doLookupAt');
if (a < 0 || b <= a) { console.error('FAIL: app.js 里找不到 segmentAt..doLookupAt 代码块'); process.exit(1); }
eval(src.slice(a, b));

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
console.log(fail ? `\n${fail} FAILURES` : '\nALL PASS');
process.exit(fail ? 1 : 0);
