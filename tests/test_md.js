// AI 气泡迷你 markdown（mdHTML）的回归测试：node tests/test_md.js
// 直接从 app.js 里截 esc 与 mdInlineLite..mdHTML 代码块测（同 test_lookup.js 的做法）。
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'static', 'app.js'), 'utf8');
const ea = src.indexOf('const esc');
const eb = src.indexOf('async function api');
const ma = src.indexOf('function mdInlineLite');
const mb = src.indexOf('function wireAsk');
if (ea < 0 || eb <= ea || ma < 0 || mb <= ma) { console.error('FAIL: app.js 里找不到 esc / md 代码块'); process.exit(1); }
eval(src.slice(ea, eb).replace('const esc', 'globalThis.esc'));
const esc = globalThis.esc;
eval(src.slice(ma, mb));

let fail = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? '  ' + detail : ''));
  if (!ok) fail++;
}

// 截图实测的原样露馅样例：粗体标记必须被渲染掉
check('**粗体**', mdHTML('**拒否（きょひ）** 側重').includes('<strong>拒否（きょひ）</strong>'));
check('斜体', mdHTML('これは *強調* です').includes('<em>強調</em>'));
check('段落分段', mdHTML('一段目\n続き\n\n二段目') === '<p>一段目<br>続き</p><p>二段目</p>', mdHTML('一段目\n続き\n\n二段目'));
check('无序列表', mdHTML('- 甲\n- 乙') === '<ul><li>甲</li><li>乙</li></ul>', mdHTML('- 甲\n- 乙'));
check('有序列表', mdHTML('1. 甲\n2. 乙') === '<ol><li>甲</li><li>乙</li></ol>', mdHTML('1. 甲\n2. 乙'));
check('标题', mdHTML('## 見出し') === '<div class="md-h">見出し</div>', mdHTML('## 見出し'));
check('引用', mdHTML('> 引用文') === '<blockquote>引用文</blockquote>', mdHTML('> 引用文'));
check('行内代码不解析粗体', mdHTML('`**x**` と **y**').includes('<code>**x**</code>') && mdHTML('`**x**` と **y**').includes('<strong>y</strong>'), mdHTML('`**x**` と **y**'));
check('链接', mdHTML('[物書堂](https://example.com/a?x=1&y=2)').includes('<a href="https://example.com/a?x=1&amp;y=2"'), mdHTML('[物書堂](https://example.com/a?x=1&y=2)'));
check('javascript: 链接不渲染', !mdHTML('[x](javascript:alert(1))').includes('<a '), mdHTML('[x](javascript:alert(1))'));

// XSS：原文里的标签只能以转义形式出现，拼出来的 HTML 里不许有可执行标签/属性注入
const xss = mdHTML('<script>alert(1)</script> <img src=x onerror=alert(1)> **太字**');
check('HTML 转义', !xss.includes('<script') && !xss.includes('<img'), xss);
check('转义后仍可渲染粗体', xss.includes('<strong>太字</strong>'), xss);

// 流式中间态：标记未闭合时保持原文，不崩、不出半截标签
check('未闭合粗体保持原文', mdHTML('**まだ閉じてない').includes('**まだ閉じてない'), mdHTML('**まだ閉じてない'));
check('未闭合代码保持原文', mdHTML('`abc').includes('`abc'), mdHTML('`abc'));

// 普通文本里的星号（乘号等）不该被误渲染成斜体
check('乘号不误伤', !mdHTML('2*3=6').includes('<em>'), mdHTML('2*3=6'));

if (fail) process.exit(1);
console.log('\nALL PASS');
