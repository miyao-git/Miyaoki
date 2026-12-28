/* 描画パーツ：ruby / tokens / 例文 / 意味などの HTML 生成（純粋関数群）。esc は md.js。 */
/* ---------- 描画パーツ ---------- */
const rubyHTML = segs => segs.map(s =>
  s.r ? `<ruby>${esc(s.t)}<rt>${esc(s.r)}</rt></ruby>` : esc(s.t)).join('');

const tokensHTML = (tokens, text) => tokens
  ? tokens.map(t => t.reading ? `<ruby>${esc(t.text)}<rt>${esc(t.reading)}</rt></ruby>` : esc(t.text)).join('')
  : esc(text);

const MODE_LABEL = { kanji: '漢字', reading: '読み', audio: '聴解' };

function exampleHTML(e) {
  let html;
  const m = e.matched;
  const p = m ? e.ja.indexOf(m) : -1;
  html = p >= 0
    ? esc(e.ja.slice(0, p)) + `<mark>${esc(m)}</mark>` + esc(e.ja.slice(p + m.length))
    : esc(e.ja);
  const btn = e.audio ? `<button class="small ghost" data-play="/${e.audio}">${ic('speaker')}</button>` : '';
  return `<div class="example">${html}${btn}</div>`;
}

function sensesHTML(senses) {
  return senses.map((s, i) => `
    <div class="sense"><span class="dim">${i + 1}.</span>
      ${(s.pos || []).map(p => `<span class="pos">${esc(p)}</span>`).join('')}
      ${esc((s.zh || []).join('；'))}
      ${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}
    </div>`).join('');
}

function extrasHTML(e) {
  if (!e) return '';
  const out = [];
  if (e.variant_note) {
    const v = e.variant_note;
    out.push(`<div><span class="k">表記</span> ` +
      (v.forms || []).map(f => `<b>${esc(f.form)}</b>：${esc(f.note)}`).join('<br>') +
      (v.recommend ? `<br><span class="k">推奨</span> ${esc(v.recommend)}` : '') + `</div>`);
  }
  if (e.verb_pairs && e.verb_pairs.length) {
    out.push(e.verb_pairs.map(p => `<div><span class="k">自他</span> ` +
      `${esc(p.vi_display)}（${esc(p.vi_example)}）／${esc(p.vt_display)}（${esc(p.vt_example)}）` +
      (p.note ? `<br>${esc(p.note)}` : '') + `</div>`).join(''));
  }
  if (e.relations && e.relations.items) {
    out.push(`<div><span class="k">類義</span> ` + e.relations.items.map(it =>
      `<span class="lk" data-lookup="${esc(it.word)}" data-reading="${esc(it.reading || '')}"><b>${esc(it.word)}</b></span>${it.reading ? `（${esc(it.reading)}）` : ''}` +
      `${it.formality ? `[${esc(it.formality)}]` : ''}：${esc(it.note || '')}`).join('<br>') +
      (e.relations.summary ? `<br><span class="k">まとめ</span> ${esc(e.relations.summary)}` : '') + `</div>`);
  }
  if (e.contrast && e.contrast.length) {
    out.push(e.contrast.map(c => `<div><span class="k">対訳</span> 「${esc(c.cn)}」→ ` +
      `<span class="lk" data-lookup="${esc(c.ja)}" data-reading="${esc(c.reading || '')}"><b>${esc(c.ja)}</b></span>${c.reading ? `（${esc(c.reading)}）` : ''}` +
      `${c.register ? `[${esc(c.register)}]` : ''}：${esc(c.note || '')}` +
      (c.collocation ? `<br><span class="k">連語</span> ${esc(c.collocation)}` : '') + `</div>`).join(''));
  }
  if (!out.length) return '';
  return `<details><summary>もっと見る（使い分け・自他・対訳）</summary><div class="extra">${out.join('')}</div></details>`;
}
