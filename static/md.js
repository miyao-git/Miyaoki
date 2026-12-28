/* esc 转义 + AI 回复迷你 markdown（从 app.js 拆出，须在 app.js 之前加载：app.js 启动渲染就用 esc）。
   纯函数、无外部依赖（mdHTML 只用本文件里的 esc/mdInline/mdTable*）；tests/test_md.js 直接加载本文件测。 */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* AI 回复的迷你 markdown：模型常输出 **粗体**、列表、链接，纯文本上屏会把标记原样露出来。
   先整体转义再做变换（esc 在 mdHTML 里），只认 http(s) 链接，所以拼出来的 HTML 不可注入。
   流式时 ** 等标记可能还没闭合：正则只配对闭合的，未闭合部分保持原文，闭合后下一次增量自动生效。 */
function mdInlineLite(s) {
  return s
    .replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\s](?:[^*]*[^*\s])?)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_([^_\s](?:[^_]*[^_\s])?)_(?![\w])/g, '$1<em>$2</em>')
    .replace(/~~([^~]+?)~~/g, '<del>$1</del>');
}
function mdInline(s) {          // s 已转义；code 和链接先摘出来防误伤别的变换
  const stash = [];
  const keep = html => '\u0001' + (stash.push(html) - 1) + '\u0001';
  s = s.replace(/`([^`\n]+)`/g, (m, c) => keep('<code>' + c + '</code>'));
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (m, t, u) => keep('<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + mdInlineLite(t) + '</a>'));
  s = mdInlineLite(s);
  let guard = 0;               // 链接里的 code 占位符要多轮才能还原完（上限防死循环）
  while (s.includes('\u0001') && guard++ < 10)
    s = s.replace(/\u0001(\d+)\u0001/g, (m, i) => stash[+i]);
  return s;
}
function mdTableCells(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map(c => c.trim());
}
function mdTableAligns(line) {
  if (!line.includes('|')) return null;
  const cells = mdTableCells(line);
  if (!cells.every(c => /^:?-{3,}:?$/.test(c))) return null;
  return cells.map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '');
}
function mdTableHTML(headers, aligns, rows) {
  const cell = (tag, text, i) => `<${tag}${aligns[i] ? ` style="text-align:${aligns[i]}"` : ''}>${mdInline(text)}</${tag}>`;
  let html = '<div class="md-table-wrap"><table><thead><tr>' + headers.map((h, i) => cell('th', h, i)).join('') + '</tr></thead><tbody>';
  for (const row of rows) {
    while (row.length < headers.length) row.push('');
    html += '<tr>' + row.slice(0, headers.length).map((c, i) => cell('td', c, i)).join('') + '</tr>';
  }
  return html + '</tbody></table></div>';
}
function mdHTML(text) {
  let html = '', para = [], list = null;
  const flushPara = () => { if (para.length) { html += '<p>' + para.map(mdInline).join('<br>') + '</p>'; para = []; } };
  const closeList = () => { if (list) { html += '</' + list + '>'; list = null; } };
  const lines = esc(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    let m;
    if (!t) { flushPara(); closeList(); continue; }
    // 表头 + 分隔行都到齐才认表格；流式只收到表头时仍按原文段落显示。
    const aligns = t.includes('|') && i + 1 < lines.length ? mdTableAligns(lines[i + 1].trim()) : null;
    const headers = aligns && mdTableCells(t);
    if (headers && headers.length === aligns.length) {
      flushPara(); closeList();
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().includes('|')) rows.push(mdTableCells(lines[j++]));
      html += mdTableHTML(headers, aligns, rows);
      i = j - 1;
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(t)) { flushPara(); closeList(); html += '<hr>'; continue; }
    if (m = t.match(/^#{1,6}\s+(.*)$/)) { flushPara(); closeList(); html += '<div class="md-h">' + mdInline(m[1]) + '</div>'; continue; }
    if (m = t.match(/^&gt;\s?(.*)$/)) { flushPara(); closeList(); html += '<blockquote>' + mdInline(m[1]) + '</blockquote>'; continue; }
    if (m = t.match(/^[-*•・]\s+(.*)$/)) {
      flushPara(); if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; }
      html += '<li>' + mdInline(m[1]) + '</li>'; continue;
    }
    if (m = t.match(/^\d+[.)]\s+(.*)$/)) {
      flushPara(); if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; }
      html += '<li>' + mdInline(m[1]) + '</li>'; continue;
    }
    closeList(); para.push(t);
  }
  flushPara(); closeList();
  return html;
}
