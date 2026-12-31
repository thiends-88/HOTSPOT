import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/assets/style.css'), 'utf8');

test('setiap langkah "Setelah bayar" punya satu blok teks (how-body)', () => {
  const list = html.match(/<ol class="how-list">([\s\S]*?)<\/ol>/);
  assert.ok(list, 'blok .how-list harus ada');

  const items = list[1].match(/<li>[\s\S]*?<\/li>/g) || [];
  assert.equal(items.length, 3, 'harus ada 3 langkah');

  for (const li of items) {
    // Anak langsung <li> hanya boleh satu: .how-body. Kalau <b> dan <span>
    // dibiarkan sebagai anak langsung, grid menaruh <span> di kolom nomor
    // (26px) dan teksnya pecah satu kata per baris.
    const inner = li.replace(/^\s*<li>/, '').replace(/<\/li>\s*$/, '');
    const body = inner.match(/<div class="how-body">[\s\S]*<\/div>/);
    assert.ok(body, 'isi langkah harus dibungkus .how-body');

    const outsideBody = inner.replace(body[0], '').trim();
    assert.equal(outsideBody, '', '<li> tidak boleh punya isi di luar .how-body');
    assert.match(body[0], /<b>/, 'setiap langkah harus punya judul');
    assert.match(body[0], /<span>/, 'setiap langkah harus punya penjelasan');
  }
});

test('CSS menjaga kolom teks tetap di kolom kedua dan rapi di desktop', () => {
  assert.match(css, /\.how-body\s*\{[^}]*grid-column:\s*2/, '.how-body harus di kolom 2');
  assert.match(
    css,
    /\.how-list li\s*\{[^}]*grid-template-columns:\s*26px minmax\(0,\s*1fr\)/,
    'kolom teks harus 1fr (bukan 26px)',
  );
  assert.match(
    css,
    /@media \(min-width: 680px\)\s*\{[^}]*\.how-list\s*\{[^}]*grid-template-columns:\s*repeat\(3/,
    'desktop harus menampilkan 3 kolom',
  );
});

test('aset CSS diberi versi agar cache portal tidak menyajikan berkas lama', () => {
  const version = html.match(/style\.css\?v=(\d+)/);
  assert.ok(version, 'style.css harus memakai ?v=');
  assert.ok(Number(version[1]) >= 9, 'versi aset harus dinaikkan setelah perubahan tampilan');
});
