import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTLV, crc16, makeDynamicQris, validateQris, parseTLV } from '../src/lib/qris.js';

function buildStaticPayload({ merchant = 'Toko Test', city = 'Jakarta', amount = null } = {}) {
  const items = [
    { id: '00', value: '01' },
    { id: '01', value: '11' },
    { id: '26', value: buildTLV([
      { id: '00', value: 'ID.CO.QRIS.WWW' },
      { id: '01', value: '936000000000000001' },
      { id: '02', value: 'ID1020000000001' },
      { id: '03', value: 'UMI' },
    ]) },
    { id: '52', value: '5812' },
    { id: '53', value: '360' },
    { id: '58', value: 'ID' },
    { id: '59', value: merchant },
    { id: '60', value: city },
  ];
  if (amount) items.push({ id: '54', value: String(amount) });
  const body = buildTLV(items) + '6304';
  return body + crc16(body);
}

test('crc16 sesuai vektor uji standar', () => {
  // "123456789" -> 0x29B1 (CRC-16/CCITT-FALSE)
  assert.equal(crc16('123456789'), '29B1');
});

test('payload statis buatan test valid', () => {
  const p = buildStaticPayload();
  const res = validateQris(p);
  assert.equal(res.valid, true, res.error);
});

test('membuat QRIS dinamis dengan nominal & CRC benar', () => {
  const statis = buildStaticPayload();
  const dinamis = makeDynamicQris(statis, 25000);
  const check = validateQris(dinamis);
  assert.equal(check.valid, true, check.error);

  const items = parseTLV(dinamis);
  const get = (id) => items.find((i) => i.id === id)?.value;
  assert.equal(get('01'), '12', 'tag 01 harus jadi dinamis (12)');
  assert.equal(get('54'), '25000');
  assert.equal(get('59'), 'Toko Test');
});

test('menolak payload dengan CRC salah', () => {
  const p = buildStaticPayload();
  const rusak = p.slice(0, -4) + 'FFFF';
  const res = validateQris(rusak);
  assert.equal(res.valid, false);
});

test('menolak nominal tidak masuk akal', () => {
  const statis = buildStaticPayload();
  assert.throws(() => makeDynamicQris(statis, 0));
  assert.throws(() => makeDynamicQris(statis, 12.5));
  assert.throws(() => makeDynamicQris('bukan-qris', 1000));
});
