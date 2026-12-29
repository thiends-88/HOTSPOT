import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const createLxc = path.join(root, 'deploy/proxmox/create-lxc.sh');
const provision = path.join(root, 'deploy/proxmox/provision.sh');

const run = (file, ...args) => execFileSync('bash', [file, ...args], { encoding: 'utf8' });

test('skrip Proxmox lolos pemeriksaan sintaks bash', () => {
  for (const file of [createLxc, provision]) {
    assert.ok(fs.existsSync(file), `${path.basename(file)} harus ada`);
    assert.doesNotThrow(() => run('-n', file), `${path.basename(file)} harus valid`);
  }
});

test('create-lxc.sh bisa memilih sistem operasi container', () => {
  const script = fs.readFileSync(createLxc, 'utf8');

  // Alias yang didokumentasikan harus tersedia.
  for (const alias of ['debian-12', 'debian-13', 'ubuntu-22.04', 'ubuntu-24.04']) {
    assert.ok(script.includes(alias), `alias ${alias} harus dikenali`);
  }
  // `--ostype` dan feature tidak boleh ditulis mati (hardcode) lagi.
  assert.match(script, /--ostype "\$CT_OSTYPE"/, '--ostype harus mengikuti template');
  assert.match(script, /--features "\$CT_FEATURES"/, '--features harus mengikuti template');
  assert.ok(!/--ostype debian/.test(script), 'jangan menulis mati --ostype debian');
  // Ubuntu unprivileged butuh keyctl agar systemd hidup.
  assert.match(script, /ubuntu[^\n]*keyctl=1/, 'Ubuntu harus memakai keyctl=1');
});

test('provision.sh siap untuk Ubuntu 24.04', () => {
  const script = fs.readFileSync(provision, 'utf8');

  // Node dari repo Ubuntu hanya v18 -> wajib NodeSource + pemeriksaan versi.
  assert.match(script, /deb\.nodesource\.com\/setup_22\.x/);
  assert.match(script, /butuh v22\.13\+/, 'harus berhenti jelas bila Node < 22');
  // Perbaikan DNS systemd-resolved di LXC, dengan jalan keluar.
  assert.match(script, /systemd-resolved/, 'harus menangani systemd-resolved');
  assert.match(script, /SKIP_DNS_FIX/, 'harus menyediakan SKIP_DNS_FIX');
  // Paket dasar harus mencakup gnupg (dibutuhkan NodeSource).
  assert.match(script, /apt-get install -y -qq curl git ca-certificates gnupg/);
});
