import { validateQris, makeDynamicQris, qrisMerchantName, parseTLV } from '../src/lib/qris.js';

const payload = (process.argv[2] || '').trim();

if (!payload) {
  console.error('Penggunaan: npm run qris:check -- "00020101021126..."');
  console.error('Tempel isi QR QRIS statis merchant Anda sebagai argumen.');
  process.exit(1);
}

const result = validateQris(payload);
if (!result.valid) {
  console.error('❌ QRIS tidak valid:', result.error);
  console.error('   Pastikan Anda menyalin seluruh isi QR (diawali 000201, diakhiri blok 6304XXXX).');
  process.exit(1);
}

const get = (id) => result.items.find((it) => it.id === id)?.value ?? null;

console.log('✅ QRIS valid');
console.log(`   Merchant : ${qrisMerchantName(payload) || '(tidak tercantum)'}`);
console.log(`   Kota     : ${get('60') || '(tidak tercantum)'}`);
console.log(`   Negara   : ${get('58') || '(tidak tercantum)'}`);
console.log(`   Tipe     : ${get('01') === '12' ? 'dinamis (sudah bernominal)' : 'statis'}`);
console.log(`   Nominal  : ${get('54') ? 'Rp' + get('54') : '(statis — akan diisi otomatis per pesanan)'}`);

if (get('01') === '12' && get('54')) {
  console.log('');
  console.log('⚠  QR ini sudah dinamis (nominal terkunci). Untuk mode static_qris,');
  console.log('   gunakan QRIS statis merchant Anda, karena sistem menghitung nominal sendiri.');
}

const contoh = makeDynamicQris(payload, 25347);
console.log('');
console.log(`   Contoh QR dinamis Rp25.347 (dengan kode unik):`);
console.log(`   ${contoh}`);
console.log('');
console.log('Tempel payload ASLI (bukan contoh di atas) ke QRIS_STATIC_PAYLOAD di .env.');
