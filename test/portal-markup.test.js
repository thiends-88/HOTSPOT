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
  assert.ok(Number(version[1]) >= 14, 'versi aset harus dinaikkan setelah perubahan tampilan');
});

test('ilustrasi hero memakai aset lokal dan punya animasi yang bisa dimatikan', () => {
  const art = html.match(/<div class="hero-art"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(art, 'hero harus punya <div class="hero-art">');

  // Enam ilustrasi bergantian: gaming -> browsing -> streaming
  // -> belajar online -> nonton TV -> video call
  const frames = art[1].match(/<picture class="art-frame">[\s\S]*?<\/picture>/g) || [];
  assert.equal(frames.length, 6, 'harus ada 6 ilustrasi bergantian');

  const expected = [
    'hero-gaming', 'hero-browsing', 'hero-streaming',
    'hero-learning', 'hero-tv', 'hero-call',
  ];
  for (const name of expected) {
    assert.match(art[1], new RegExp(`${name}\\.webp`), `${name}: sertakan versi WebP`);
    assert.match(art[1], new RegExp(`${name}\\.png`), `${name}: sertakan PNG sebagai cadangan`);

    for (const ext of ['webp', 'png']) {
      const p = path.join(root, `public/assets/${name}.${ext}`);
      assert.ok(fs.existsSync(p), `${name}.${ext} harus ada`);
      assert.ok(fs.statSync(p).size > 0, `${name}.${ext} tidak boleh kosong`);
    }
    // Batasi ukuran agar portal tetap ringan di HP pelanggan.
    const png = fs.statSync(path.join(root, `public/assets/${name}.png`)).size;
    assert.ok(png < 250_000, `${name}.png terlalu besar (${png} byte)`);
  }

  // Semua aset wajib lokal: portal harus tampil walau pelanggan belum punya internet.
  for (const url of art[1].match(/(?:src|srcset)="([^"]+)"/g) || []) {
    assert.match(url, /"\/assets\//, `aset hero harus lokal, bukan CDN: ${url}`);
  }

  assert.match(css, /@keyframes heroFloat/, 'animasi mengapung harus ada');
  assert.match(css, /@keyframes artCycle/, 'animasi pergantian ilustrasi harus ada');
  // Tiap ilustrasi tampil 7 detik, jadi siklus penuh 6 x 7 detik = 42 detik.
  assert.match(css, /artCycle 42s/, 'siklus animasi harus 42 detik untuk 6 ilustrasi');
  for (let n = 2; n <= 6; n += 1) {
    const delay = 7 * (n - 1);
    assert.match(
      css,
      new RegExp(`nth-child\\(${n}\\) img \\{[^}]*${delay}s`),
      `ilustrasi ke-${n} mulai pada detik ke-${delay}`,
    );
  }
  assert.match(css, /\.hero-art::before \{[^}]*radial-gradient/, 'ilustrasi butuh glow di belakangnya');
  assert.match(css, /\.hero-art img \{[^}]*closest-side/, 'mask ilustrasi harus melembutkan tepi');
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\)[\s\S]{0,200}\.hero-art img \{ animation: none; \}/,
    'animasi wajib bisa dimatikan untuk pengguna yang mengurangi gerak',
  );
  assert.match(
    css,
    /prefers-reduced-motion[\s\S]{0,300}\.art-frame:nth-child\(6\) \{ display: none; \}/,
    'saat gerak dikurangi ilustrasi ke-2 sampai ke-6 disembunyikan',
  );
  for (let n = 2; n <= 6; n += 1) {
    assert.match(
      css.split('prefers-reduced-motion')[1].slice(0, 300),
      new RegExp(`nth-child\\(${n}\\)`),
      `ilustrasi ke-${n} juga harus disembunyikan saat gerak dikurangi`,
    );
  }
});

test('teks kicker "Reliable Broadband Access" tampil di hero', () => {
  assert.match(html, /<span class="hero-kicker">Reliable Broadband Access<\/span>/);
  assert.match(css, /\.hero-kicker \{[^}]*text-transform: uppercase/, 'kicker harus huruf kapital rapi');
});

test('hero ringkas: ilustrasi di kanan teks pada layar lebar', () => {
  // Ilustrasi tidak boleh lagi menjadi anak langsung .hero (membuat hero tinggi),
  // harus di dalam .hero-inner bersama .hero-copy.
  const inner = html.match(/<div class="hero-inner">([\s\S]*?)<\/div>\s*<div class="steps">/);
  assert.ok(inner, 'hero harus memakai .hero-inner');
  assert.match(inner[1], /class="hero-copy"/, '.hero-copy harus ada');
  assert.match(inner[1], /class="hero-art"/, 'ilustrasi harus di dalam .hero-inner');

  assert.match(css, /\.hero-art \{[^}]*order: -1/, 'di HP ilustrasi tampil di atas teks');
  assert.match(
    css,
    /@media \(min-width: 620px\)[\s\S]*?\.hero-inner \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto/,
    'layar lebar harus dua kolom (teks + ilustrasi)',
  );
  assert.match(css, /@media \(min-width: 620px\)[\s\S]*?\.hero-art img \{ width: 152px; \}/,
    'ukuran ilustrasi di layar lebar harus tetap ringkas (152px)');
});

test('header tidak menampilkan nama situs dua kali', () => {
  const js = fs.readFileSync(path.join(root, 'public/assets/app.js'), 'utf8');
  assert.match(js, /sameAsTitle/, 'app.js harus membandingkan wifi_name dengan nama situs');
  assert.match(js, /brandSub\.style\.display/, 'baris kedua header harus bisa disembunyikan');
});

test('portal tidak memuat aset dari domain luar', () => {
  const external = html.match(/(?:src|href)="https?:\/\/[^"]+"/g) || [];
  assert.deepEqual(external, [], `aset eksternal tidak boleh dipakai: ${external.join(', ')}`);
});
