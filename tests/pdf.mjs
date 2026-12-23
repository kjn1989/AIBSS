// スコアシートのPDF(lib/sheetPdf.js)。読む側のソフトが頼りにする「目次」が正しいこと
import test from 'node:test';
import assert from 'node:assert/strict';
import { pdfOfImages } from '../src/lib/sheetPdf.js';

const read = async (blob) => Buffer.from(await blob.arrayBuffer());

test('PDF: 目次(xref)の位置が、どれも本当の部品を指している', async () => {
  const fake = (n) => ({ bytes: new Uint8Array(n).fill(0xd8), w: 100, h: 141 });
  for (const pages of [1, 2, 3]) {
    const buf = await read(pdfOfImages(Array.from({ length: pages }, (_, i) => fake(500 + i * 37)), '港ベアーズ vs グリーンホークス'));
    const s = buf.toString('latin1');
    const start = Number(s.match(/startxref\n(\d+)\n%%EOF/)[1]);
    assert.equal(s.slice(start, start + 4), 'xref');
    const rows = [...s.slice(start).matchAll(/^(\d{10}) (\d{5}) ([nf]) $/gm)];
    assert.equal(rows.length, 4 + pages * 3);
    rows.slice(1).forEach(([, at], i) => assert.equal(s.slice(Number(at), Number(at) + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
    assert.equal(Number(s.match(/\/Count (\d+)/)[1]), pages);
    assert.equal((s.match(/\/DCTDecode/g) || []).length, pages);
  }
});

test('PDF: 題名は日本語のまま読める(UTF-16)', async () => {
  const s = (await read(pdfOfImages([{ bytes: new Uint8Array(10), w: 1, h: 1 }], '港 vs 東'))).toString('latin1');
  const hex = s.match(/\/Title <FEFF([0-9a-f]+)>/)[1];
  assert.equal(hex.match(/.{4}/g).map((x) => String.fromCharCode(parseInt(x, 16))).join(''), '港 vs 東');
});
