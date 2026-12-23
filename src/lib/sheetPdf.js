// ============================================================
// スコアシートを PDF にする(A4・縦)
//
// ストア版の中の画面からは、ブラウザの印刷を呼べない。スマホのブラウザでも、印刷の画面から
// LINE やメールへ送るのは遠回りになる。そこで画面の表をそのまま写し取って PDF を作り、
// OSの共有シートへ渡す(そこから印刷もできる)。
//
// 作り方: 画面の外に「紙面」(.ss-paper)を組み、ブラウザが決めた位置のとおりに、
// 線・地の色・文字を canvas へ描き写す。表の作りが変わっても、ここを直す必要はない。
// 部品(ライブラリ)は使わない。PDF も、写し取った絵を1ページに1枚置くだけの形で足りる。
// ============================================================

const A4 = { w: 210, h: 297, margin: 12 }; // mm
const DPI = 220;
const PAPER_W = 720; // 紙面を組む幅(px)。印刷したときの文字の大きさは、これで決まる
const px = (mm) => Math.round((mm / 25.4) * DPI);
const PAGE_H = PAPER_W * ((A4.h - A4.margin * 2) / (A4.w - A4.margin * 2)); // 1ページに入る高さ(紙面のpx)

function makePaper(root) {
  const paper = root.cloneNode(true);
  paper.className = 'scoresheet-root ss-paper';
  paper.style.width = `${PAPER_W}px`;
  paper.querySelectorAll('.ss-after, .no-print, .ss-cell-add').forEach((el) => el.remove());
  document.body.appendChild(paper);
  // 欄に入りきらない名前は、切らずに字を小さくする
  paper.querySelectorAll('.ss-name, .ss-team, .ss-pos').forEach((td) => {
    let size = parseFloat(getComputedStyle(td).fontSize);
    while (td.scrollWidth > td.clientWidth + 1 && size > 6) { size -= 0.5; td.style.fontSize = `${size}px`; }
  });
  return paper;
}

// ページの分け方。見出し(チーム名)は、すぐ下の表と離さない
function paginate(paper) {
  const top0 = paper.getBoundingClientRect().top;
  const blocks = [];
  let open = null;
  for (const el of paper.children) {
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    const b = { top: (open ? open.top : r.top - top0), bottom: r.bottom - top0 };
    if (el.classList.contains('ss-team-head')) { open = open || b; continue; }
    blocks.push(b); open = null;
  }
  if (!blocks.length) return [];
  const all = { top: blocks[0].top, bottom: blocks[blocks.length - 1].bottom };
  // 少しはみ出すだけなら、縮めて1枚に収める(2枚目に投手の表だけが残るより見やすい)
  if (all.bottom - all.top <= PAGE_H * 1.3) return [all];
  const pages = [];
  for (const b of blocks) {
    const cur = pages[pages.length - 1];
    if (cur && b.bottom - cur.top <= PAGE_H) cur.bottom = b.bottom;
    else pages.push({ ...b });
  }
  return pages;
}

const seen = (color) => color && color !== 'transparent' && !/,\s*0\)$/.test(color);

function paintText(ctx, node, style, dx, dy) {
  if (!node.data.trim()) return;
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  ctx.fillStyle = style.color;
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText('あA');
  const asc = m.fontBoundingBoxAscent ?? parseFloat(style.fontSize) * 0.88;
  const desc = m.fontBoundingBoxDescent ?? parseFloat(style.fontSize) * 0.12;
  let run = null;
  const flush = () => {
    if (run) ctx.fillText(run.text, run.left - dx, run.top - dy + (run.height - asc - desc) / 2 + asc);
    run = null;
  };
  // 1文字ずつ場所を測り、同じ行で続いている分をまとめて書く(折り返しは、ブラウザが決めた所で変わる)
  const range = document.createRange();
  let i = 0;
  for (const ch of node.data) {
    range.setStart(node, i); range.setEnd(node, i + ch.length); i += ch.length;
    const r = range.getClientRects()[0];
    if (!r || !r.width) continue;
    if (run && Math.abs(r.top - run.top) < 2 && Math.abs(r.left - run.right) < 1.5) { run.text += ch; run.right = r.right; } else {
      flush();
      run = { text: ch, left: r.left, right: r.right, top: r.top, height: r.height };
    }
  }
  flush();
}

function paint(ctx, el, dx, dy, top, bottom) {
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return;
  const r = el.getBoundingClientRect();
  if (r.height && (r.bottom - dy <= top || r.top - dy >= bottom)) return; // 別のページの分
  if (seen(style.backgroundColor)) { ctx.fillStyle = style.backgroundColor; ctx.fillRect(r.left - dx, r.top - dy, r.width, r.height); }
  if (el.tagName === 'TD' || el.tagName === 'TH') {
    ctx.strokeStyle = style.borderBottomColor; ctx.lineWidth = 0.7;
    ctx.strokeRect(r.left - dx, r.top - dy, r.width, r.height);
  } else if (parseFloat(style.borderLeftWidth) > 1) {
    ctx.fillStyle = style.borderLeftColor;
    ctx.fillRect(r.left - dx, r.top - dy, parseFloat(style.borderLeftWidth), r.height);
  }
  for (const c of el.childNodes) {
    if (c.nodeType === 3) paintText(ctx, c, style, dx, dy);
    else if (c.nodeType === 1) paint(ctx, c, dx, dy, top, bottom);
  }
}

function drawPage(paper, page, footer) {
  const canvas = document.createElement('canvas');
  canvas.width = px(A4.w); canvas.height = px(A4.h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const fit = Math.min(1, PAGE_H / (page.bottom - page.top));
  const k = (px(A4.w - A4.margin * 2) / PAPER_W) * fit;
  const box = paper.getBoundingClientRect();
  ctx.save();
  ctx.translate((canvas.width - PAPER_W * k) / 2, px(A4.margin));
  ctx.scale(k, k);
  ctx.translate(0, -page.top);
  for (const el of paper.children) paint(ctx, el, box.left, box.top, page.top, page.bottom);
  ctx.restore();
  if (footer) {
    ctx.fillStyle = '#666'; ctx.textAlign = 'center';
    ctx.font = `${Math.round(DPI * 0.045 * 2.4)}px sans-serif`;
    ctx.fillText(footer, canvas.width / 2, canvas.height - px(A4.margin / 2));
  }
  return canvas;
}

const jpegOf = (canvas) => new Promise((resolve, reject) => {
  canvas.toBlob(async (b) => (b ? resolve({ bytes: new Uint8Array(await b.arrayBuffer()), w: canvas.width, h: canvas.height }) : reject(new Error('canvas'))), 'image/jpeg', 0.92);
});

const hex16 = (s) => `<FEFF${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;

/** 絵(JPEG)を1ページに1枚ずつ置いた PDF。pages: [{ bytes, w, h }] */
export function pdfOfImages(pages, title = '', now = new Date()) {
  const enc = new TextEncoder();
  const parts = []; const at = []; let len = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, ...body) => { at[n] = len; push(`${n} 0 obj\n`); body.forEach(push); push('\nendobj\n'); };
  const W = ((A4.w / 25.4) * 72).toFixed(2); const H = ((A4.h / 25.4) * 72).toFixed(2);
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  push('%PDF-1.4\n'); push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}] >>`);
  obj(3, `<< /Title ${hex16(title)} /Producer (AI-BASE DIAMOND) /CreationDate (D:${stamp}) >>`);
  pages.forEach((p, i) => {
    const n = 4 + i * 3;
    const draw = `q ${W} 0 0 ${H} 0 0 cm /Im Do Q`;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    obj(n + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    obj(n + 2, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`, p.bytes, '\nendstream');
  });
  const start = len; const count = 4 + pages.length * 3;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) push(`${String(at[n]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

/** 画面に出ているスコアシート(.scoresheet-root)を PDF にする */
export async function sheetToPdf(root, title) {
  await document.fonts?.ready;
  const paper = makePaper(root);
  try {
    const pages = paginate(paper);
    const images = [];
    for (const [i, p] of pages.entries()) images.push(await jpegOf(drawPage(paper, p, pages.length > 1 ? `${title}　${i + 1} / ${pages.length}` : '')));
    return pdfOfImages(images, title);
  } finally { paper.remove(); }
}
