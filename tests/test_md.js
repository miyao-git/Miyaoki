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

// GFM 表格：截图里模型会直接输出管道表格，不能整段原样露出来
const table = mdHTML('| 詞 | 側重点 | 典型搭配 |\n| --- | :---: | ---: |\n| 徹底 | **徹する** | `徹底的` |\n| 完全 | 結果状態 | [例](https://example.com) |');
check('表格结构', table.includes('<table><thead><tr><th>詞</th><th style="text-align:center">側重点</th><th style="text-align:right">典型搭配</th></tr></thead><tbody>'), table);
check('表格单元格内联 Markdown', table.includes('<td style="text-align:center"><strong>徹する</strong></td>') && table.includes('<code>徹底的</code>') && table.includes('<a href="https://example.com"'), table);
check('表格前后段落', mdHTML('前文\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n后文').startsWith('<p>前文</p><div class="md-table-wrap">') && mdHTML('前文\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n后文').endsWith('<p>后文</p>'));
check('缺少数组单元格自动补齐', (mdHTML('| A | B |\n| --- | --- |\n| 1 |').match(/<td/g) || []).length === 2);
check('表头未到齐时不渲染', !mdHTML('| A | B |').includes('<table>'));
check('普通分隔线不误判表格', mdHTML('---') === '<hr>');
check('表格 HTML 转义', !mdHTML('| A |\n| --- |\n| <img src=x onerror=alert(1)> |').includes('<img'));

// 普通文本里的星号（乘号等）不该被误渲染成斜体
check('乘号不误伤', !mdHTML('2*3=6').includes('<em>'), mdHTML('2*3=6'));

if (fail) process.exit(1);
console.log('\nALL PASS');
