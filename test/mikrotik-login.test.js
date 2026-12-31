import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const file = path.join(root, 'deploy/mikrotik/login.html');
const html = fs.readFileSync(file, 'utf8');

// Alamat portal yang dipakai saat ini (LXC di jaringan kantor).
const PORTAL = 'http://172.23.0.133:8080';
const PORTAL_RE = /172\.23\.0\.133:8080/g;

test('login.html router tetap ringan (dibuka sebelum pelanggan punya internet)', () => {
  const size = fs.statSync(file).size;
  assert.ok(size > 400, 'login.html jangan kosong');
  assert.ok(size < 8_192, `login.html terlalu besar untuk flash router (${size} byte)`);
  // Tidak boleh ada aset eksternal: saat halaman ini dibuka, pelanggan belum online.
  assert.doesNotMatch(html, /<link\b/i, 'jangan memuat CSS eksternal');
  assert.doesNotMatch(html, /<script[^>]+src=/i, 'jangan memuat JavaScript eksternal');
  assert.doesNotMatch(html, /url\(\s*['"]?(?:https?:)?\/\//i, 'jangan memuat gambar/font eksternal');
});

test('alamat portal konsisten di tiga tempat (skrip, meta refresh, tombol)', () => {
  // Di router, alamat portal muncul di: var PORTAL, meta refresh, dan href tombol.
  const found = html.match(PORTAL_RE) || [];
  assert.ok(
    found.length >= 3,
    `alamat portal harus ditulis di 3 tempat agar semua cadangan bekerja (ditemukan ${found.length})`,
  );
  // Alamat lama / salah tidak boleh tertinggal.
  assert.doesNotMatch(html, /192\.168\.88\.\d+/, 'alamat portal lama masih tertinggal');
  assert.doesNotMatch(html, /192\.168\.88\.1\b/, 'jangan arahkan portal ke IP router');
});

test('login.html memakai variabel hotspot MikroTik untuk MAC dan IP', () => {
  assert.match(html, /\?mac=\$\(mac\)&ip=\$\(ip\)/, 'parameter $(mac) dan $(ip) harus diteruskan ke portal');
  // Variabel ini diisi hotspot; kalau diubah namanya, portal kehilangan identitas perangkat.
  assert.doesNotMatch(html, /\$\(MAC\)|\$\(IP\)/, 'nama variabel harus huruf kecil');
});

test('login.html mengalihkan otomatis dan tetap punya jalan cadangan', () => {
  assert.match(html, /location\.replace\(/, 'harus memakai location.replace agar tombol Back tidak berputar');
  assert.match(html, /<meta http-equiv="refresh"[^>]*content="0; url=http/, 'butuh cadangan meta refresh');
  assert.match(html, /<noscript>[\s\S]*meta http-equiv="refresh"/, 'meta refresh harus ada di dalam noscript');
  assert.match(html, /<a class="btn" href="http:\/\/172\.23\.0\.133:8080\//, 'tombol manual harus bisa diklik tanpa JavaScript');
});

test('login.html memakai warna & teks yang sama dengan portal', () => {
  assert.match(html, /Reliable Broadband Access/, 'kicker portal harus ikut tampil');
  assert.match(html, /#22d3a7|#7ff0cf/, 'warna aksen mint portal harus dipakai');
  assert.match(html, /prefers-reduced-motion/, 'animasi pemutar harus bisa dimatikan');
});

test('dokumentasi hanya menyebut satu berkas login.html', () => {
  const docs = [
    'README.md',
    'deploy/mikrotik/README.md',
    'docs/MIKROTIK.md',
    'docs/MULAI_DARI_NOL.md',
    'docs/PASANG_RB941_JARINGAN_KANTOR.md',
    'docs/PASANG_RB941_PROXMOX.md',
  ];
  assert.ok(!fs.existsSync(path.join(root, 'deploy/mikrotik/login-kantor.html')), 'berkas duplikat sudah dihapus');
  for (const doc of docs) {
    const text = fs.readFileSync(path.join(root, doc), 'utf8');
    assert.doesNotMatch(text, /login-kantor\.html/, `${doc} masih menyebut berkas yang sudah dihapus`);
  }
});
