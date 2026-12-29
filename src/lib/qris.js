// Utilitas QRIS / EMVCo (format payload yang dipakai semua QRIS Indonesia).
// Dipakai untuk mode "QRIS statis": QR merchant statis diubah menjadi QR dinamis
// dengan nominal yang sudah terkunci (termasuk kode unik), lalu CRC dihitung ulang.

const TLV_ID = /^\d{2}$/;

export function parseTLV(payload) {
  const out = [];
  let i = 0;
  while (i + 4 <= payload.length) {
    const id = payload.slice(i, i + 2);
    if (!TLV_ID.test(id)) throw new Error(`Tag TLV tidak valid di posisi ${i}: "${id}"`);
    const len = Number(payload.slice(i + 2, i + 4));
    if (!Number.isFinite(len)) throw new Error(`Panjang TLV tidak valid untuk tag ${id}`);
    const value = payload.slice(i + 4, i + 4 + len);
    if (value.length !== len) throw new Error(`Nilai TLV terpotong pada tag ${id}`);
    out.push({ id, value, raw: payload.slice(i, i + 4 + len) });
    i += 4 + len;
  }
  return out;
}

export function buildTLV(items) {
  return items
    .filter((it) => it.value !== null && it.value !== undefined && it.value !== '')
    .map((it) => `${it.id}${String(it.value).length.toString().padStart(2, '0')}${it.value}`)
    .join('');
}

/** CRC16-CCITT (False) sesuai spesifikasi EMVCo. */
export function crc16(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Validasi payload QRIS (statis maupun dinamis). */
export function validateQris(payload) {
  const clean = String(payload || '').replace(/[\r\n\t]+/g, '').trim();
  if (!clean) return { valid: false, error: 'Payload kosong' };
  if (!clean.startsWith('000201')) return { valid: false, error: 'Payload harus diawali 000201' };
  if (clean.length < 40) return { valid: false, error: 'Payload terlalu pendek' };

  let items;
  try {
    items = parseTLV(clean);
  } catch (err) {
    return { valid: false, error: err.message };
  }
  const crcItem = items.find((it) => it.id === '63');
  if (!crcItem) return { valid: false, error: 'Tag CRC (63) tidak ditemukan' };

  const body = clean.slice(0, clean.lastIndexOf('6304') + 4);
  const expected = crc16(body);
  if (expected !== crcItem.value.toUpperCase()) {
    return { valid: false, error: `CRC tidak cocok (harusnya ${expected}, tertulis ${crcItem.value})` };
  }
  return { valid: true, items };
}

/**
 * Ubah QRIS statis menjadi QRIS dinamis bernominal tetap.
 * @param {string} staticPayload payload QRIS statis merchant (000201...)
 * @param {number} amount nominal akhir (Rp, tanpa desimal)
 */
export function makeDynamicQris(staticPayload, amount) {
  const clean = String(staticPayload).replace(/[\r\n\t]+/g, '').trim();
  const check = validateQris(clean);
  if (!check.valid) throw new Error(`QRIS statis tidak valid: ${check.error}`);
  if (!Number.isInteger(amount) || amount < 1) throw new Error('Nominal harus bilangan bulat > 0');

  const items = check.items.filter((it) => !['54', '55', '56', '57', '58', '63'].includes(it.id));
  const byId = new Map(items.map((it) => [it.id, it]));

  // Tag 01: 11 = statis, 12 = dinamis
  if (byId.has('01')) byId.get('01').value = '12';
  else items.push({ id: '01', value: '12' });

  const dynamic = [...items, { id: '54', value: String(amount) }];
  const sorted = dynamic.sort((a, b) => Number(a.id) - Number(b.id));
  const body = buildTLV(sorted) + '6304';
  return body + crc16(body);
}

/** Nama merchant (tag 59) — untuk ditampilkan di halaman pembayaran. */
export function qrisMerchantName(payload) {
  try {
    return parseTLV(String(payload).replace(/[\r\n\t]+/g, '').trim()).find((it) => it.id === '59')?.value || null;
  } catch {
    return null;
  }
}

/** Kode unik 3 digit agar nominal tiap pesanan berbeda (memudahkan verifikasi manual). */
export function uniqueCodeFor(orderSeq) {
  return 100 + (orderSeq % 900);
}
