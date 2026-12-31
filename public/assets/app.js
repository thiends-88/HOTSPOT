/* Captive portal — alur beli voucher QRIS. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rupiah = (n) => 'Rp' + new Intl.NumberFormat('id-ID').format(Number(n) || 0);

  const state = {
    config: null,
    order: null,
    token: null,
    poll: null,
    tick: null,
    lastOrder: null,
  };

  const LS_KEY = 'hs_last_order_v1';

  // ---------- util ----------
  function durationLabel(minutes) {
    const m = Number(minutes) || 0;
    if (m <= 0) return '—';
    if (m % 1440 === 0) return `${m / 1440} hari`;
    if (m % 60 === 0) return `${m / 60} jam`;
    return `${m} menit`;
  }

  function quotaLabel(mb) {
    if (!mb) return 'Tanpa batas kuota';
    return mb >= 1024 ? `Kuota ${(mb / 1024).toFixed(mb % 1024 ? 1 : 0)} GB` : `Kuota ${mb} MB`;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    let data = {};
    try { data = await res.json(); } catch { /* ignore */ }
    if (!res.ok) throw new Error(data.error || `Permintaan gagal (${res.status})`);
    return data;
  }

  function waLink(number, text) {
    const digits = String(number).replace(/\D/g, '');
    if (!digits) return null;
    const n = digits.startsWith('0') ? '62' + digits.slice(1) : digits;
    return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
  }

  // ---------- render paket ----------
  function renderPackages(packages) {
    const grid = $('#packGrid');
    grid.innerHTML = '';
    if (!packages.length) {
      grid.append(el(`<p class="muted" style="grid-column:1/-1;padding:20px;text-align:center">Belum ada paket tersedia. Hubungi operator.</p>`));
      return;
    }

    for (const p of packages) {
      const soldOut = state.config.mikrotik_mode === 'pool' && p.stock !== null && p.stock <= 0;
      const card = el(`
        <article class="pack ${p.popular ? 'popular' : ''}">
          <div class="pack-name">${esc(p.name)}</div>
          <p class="pack-desc">${esc(p.description || 'Akses internet hotspot')}</p>
          <div class="pack-price"><b>${rupiah(p.price)}</b><span>/ paket</span></div>
          <ul class="pack-meta">
            <li><svg><use href="#i-clock"/></svg> ${esc(durationLabel(p.duration_minutes))}</li>
            <li><svg><use href="#i-gauge"/></svg> ${esc(p.rate_limit ? `Kecepatan ${p.rate_limit.replace(/\//g, ' / ')}` : 'Kecepatan stabil')}</li>
            <li><svg><use href="#i-data"/></svg> ${esc(quotaLabel(p.quota_mb))}</li>
          </ul>
          <button class="btn btn-block" ${soldOut ? 'disabled' : ''}>
            ${soldOut ? 'Stok habis' : 'Beli sekarang'}
          </button>
        </article>
      `);
      if (!soldOut) card.querySelector('button').addEventListener('click', () => startPurchase(p));
      grid.append(card);
    }

    const totalStock = packages.reduce((sum, p) => sum + (p.stock ?? 0), 0);
    if (state.config.mikrotik_mode === 'pool') {
      $('#packCount').textContent = `${packages.length} paket · ${totalStock} voucher tersedia`;
      const low = packages.filter((p) => p.stock !== null && p.stock > 0 && p.stock <= 5);
      const note = $('#stockNote');
      if (low.length && totalStock > 0) {
        note.hidden = false;
        note.textContent = `Stok menipis: ${low.map((p) => `${p.name} (${p.stock})`).join(', ')}.`;
      }
    } else {
      $('#packCount').textContent = `${packages.length} paket`;
    }
  }

  function renderSite(cfg) {
    const s = cfg.site;
    document.title = `Beli Voucher ${s.name}`;
    $('#siteName').textContent = s.name;
    // Sembunyikan baris kedua bila isinya sama dengan nama situs, supaya header
    // tidak menampilkan teks kembar (mis. "Hotspot WiFi" dua kali).
    const brandSub = $('#wifiName');
    const subName = (s.wifi_name || '').trim();
    const sameAsTitle = subName.toLowerCase() === String(s.name || '').trim().toLowerCase();
    brandSub.textContent = subName;
    brandSub.style.display = !subName || sameAsTitle ? 'none' : '';
    $('#headline').textContent = s.headline;
    $('#subheadline').textContent = s.subheadline;
    $('#footerNote').textContent = s.footer_note || '';

    const wa = waLink(s.support_whatsapp, `Halo, saya butuh bantuan voucher ${s.wifi_name || 'hotspot'}.`);
    if (wa) {
      const footer = $('#waFooter');
      footer.href = wa;
      footer.hidden = false;
      const help = $('#helpLink');
      help.href = wa;
      help.hidden = false;
    }
  }

  // ---------- sheet ----------
  function openSheet(html) {
    $('#sheetBody').innerHTML = html;
    $('#scrim').hidden = false;
    $('#sheet').hidden = false;
    document.body.style.overflow = 'hidden';
    $('#sheet').scrollTop = 0;
  }

  function closeSheet() {
    stopTimers();
    $('#scrim').hidden = true;
    $('#sheet').hidden = true;
    document.body.style.overflow = '';
    state.order = null;
    state.token = null;
  }

  function stopTimers() {
    clearInterval(state.poll);
    clearInterval(state.tick);
    state.poll = null;
    state.tick = null;
  }

  // ---------- alur beli ----------
  async function startPurchase(pkg) {
    stopTimers();
    state.order = null;
    openSheet(`
      <div class="center" style="padding:38px 0 34px">
        <div class="spinner" style="margin:0 auto 16px"></div>
        <h3>Menyiapkan pembayaran…</h3>
        <p class="sheet-sub">${esc(pkg.name)} · ${rupiah(pkg.price)}</p>
      </div>
    `);

    try {
      const data = await api('/api/orders', {
        method: 'POST',
        body: JSON.stringify({ package_id: pkg.id, mac: new URLSearchParams(location.search).get('mac') || undefined }),
      });
      state.order = data.order;
      state.token = data.token;
      remember(data.order.id, data.token);
      renderPayment();
    } catch (err) {
      renderError(err.message);
    }
  }

  function remember(id, token) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ id, token, at: Date.now() }));
    } catch { /* mode privat */ }
  }

  function forget() {
    try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
  }

  function renderShell(title, sub, bodyHtml) {
    openSheet(`
      <h3>${esc(title)}</h3>
      <p class="sheet-sub">${esc(sub)}</p>
      ${bodyHtml}
    `);
  }

  function renderPayment() {
    const o = state.order;
    const rows = [];
    rows.push(`<div><dt>Paket ${esc(o.package.name)}</dt><dd>${rupiah(o.amount)}</dd></div>`);
    if (o.unique_code) rows.push(`<div class="uniq"><dt>Kode unik</dt><dd>+${rupiah(o.unique_code)}</dd></div>`);
    rows.push(`<div class="sum"><dt>Total bayar</dt><dd>${rupiah(o.total)}</dd></div>`);

    const qrSrc = o.qr_image || '';
    const isMock = o.provider.id === 'mock';
    const isStatic = o.provider.id === 'static_qris';

    renderShell(
      'Selesaikan pembayaran',
      `${o.package.name} · pesanan ${o.id}`,
      `
      <div class="qr-frame">
        ${qrSrc ? `<img id="qrImg" alt="QRIS ${esc(o.id)}" src="${esc(qrSrc)}" />` : '<div class="qr-loading">QR sedang dimuat…</div>'}
        <span class="qr-badge">QRIS</span>
      </div>
      <div class="timer"><svg><use href="#i-clock"/></svg> Bayar dalam <b id="countdown">--:--</b></div>
      <div class="cashcard" style="margin-top:14px">
        <dl class="rows">${rows.join('')}</dl>
      </div>
      <div class="note ${isStatic ? 'warn' : ''}">
        <div>${esc(o.instructions || 'Scan QRIS dengan aplikasi e-wallet atau m-banking.')}</div>
      </div>
      <div class="sheet-actions">
        ${isMock ? '<button class="btn btn-block" id="simulateBtn">Simulasikan pembayaran</button>' : ''}
        ${!isMock && o.pay_url ? `<a class="btn btn-block" href="${esc(o.pay_url)}" target="_blank" rel="noopener">Buka halaman pembayaran</a>` : ''}
        ${isStatic ? '<button class="btn btn-block" id="paidBtn">Saya sudah bayar</button>' : ''}
        <div class="row">
          <button class="btn btn-ghost" id="checkBtn">Cek status</button>
          <button class="btn btn-outline" id="cancelBtn">Tutup</button>
        </div>
      </div>
      <p class="muted" style="text-align:center;margin:14px 0 0;font-size:11px">
        Status diperbarui otomatis. Jangan tutup halaman ini sebelum kode voucher muncul.
      </p>
      `,
    );

    const img = $('#qrImg');
    if (img) img.addEventListener('error', () => {
      img.replaceWith(el('<div class="qr-loading">Gagal memuat QR. Tekan "Cek status" untuk mencoba lagi.</div>'));
    });

    $('#simulateBtn')?.addEventListener('click', simulatePay);
    $('#checkBtn').addEventListener('click', () => pollStatus(true));
    $('#cancelBtn').addEventListener('click', closeSheet);
    $('#paidBtn')?.addEventListener('click', () => {
      toast('Menunggu verifikasi operator…');
      pollStatus(true);
    });

    startTimers();
  }

  function startTimers() {
    stopTimers();
    const o = state.order;
    if (!o) return;

    const deadline = new Date(o.expires_at).getTime();
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      const m = Math.floor(left / 60000);
      const s = Math.floor((left % 60000) / 1000);
      const node = $('#countdown');
      if (node) node.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      if (left <= 0) {
        clearInterval(state.tick);
        pollStatus();
      }
    };
    tick();
    state.tick = setInterval(tick, 1000);

    state.poll = setInterval(() => pollStatus(), 4000);
  }

  async function pollStatus(manual = false) {
    if (!state.order || !state.token) return;
    try {
      const data = await api(`/api/orders/${encodeURIComponent(state.order.id)}?token=${encodeURIComponent(state.token)}`);
      state.order = data.order;
      if (data.order.status === 'paid') {
        stopTimers();
        forget();
        renderPaid();
        return;
      }
      if (data.order.status === 'expired' || data.order.status === 'cancelled' || data.order.status === 'failed') {
        stopTimers();
        renderExpired(data.order.status);
        return;
      }
      if (manual) toast('Pembayaran belum terdeteksi. Coba lagi sesaat.');
    } catch (err) {
      if (manual) toast(err.message);
    }
  }

  async function simulatePay() {
    const btn = $('#simulateBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Memproses…'; }
    try {
      const data = await api(`/api/orders/${encodeURIComponent(state.order.id)}/simulate-pay`, {
        method: 'POST',
        body: JSON.stringify({ token: state.token }),
      });
      state.order = data.order;
      stopTimers();
      forget();
      renderPaid();
    } catch (err) {
      renderError(err.message);
    }
  }

  function renderPaid() {
    const o = state.order;
    const v = o.voucher;
    if (!v) {
      renderError('Pembayaran diterima, tetapi voucher belum terbit. Hubungi operator dengan menyebutkan ID pesanan.');
      return;
    }

    renderShell(
      'Pembayaran berhasil',
      `Voucher ${o.package.name} Anda sudah aktif`,
      `
      <div class="center">
        <div class="big-icon ok"><svg><use href="#i-check"/></svg></div>
      </div>
      <div class="voucher-box">
        <small>Kode voucher</small>
        <div class="voucher-code" id="voucherCode">${esc(v.formatted)}</div>
        <div class="copy-row">
          <button class="btn btn-ghost" id="copyBtn"><svg><use href="#i-copy"/></svg> Salin kode</button>
        </div>
      </div>
      ${v.login_url
        ? `<a class="btn btn-lg btn-block btn-dark" id="loginBtn" href="${esc(v.login_url)}" target="_top">
             <svg><use href="#i-arrow"/></svg> Login Otomatis
           </a>`
        : '<div class="note warn">Operator belum mengisi alamat login hotspot. Masukkan kode di halaman login router.</div>'}
      <ol class="steps-mini">
        <li>Kode di atas adalah username <b>dan</b> password hotspot Anda. Catat / screenshot.</li>
        <li>Jika tombol Login Otomatis tidak bekerja, buka halaman login hotspot lalu masukkan kode tersebut.</li>
        <li>Voucher aktif ${esc(durationLabel(o.package.duration_minutes))} sejak login pertama. Bisa dipakai di satu perangkat.</li>
      </ol>
      <div class="sheet-actions">
        <button class="btn btn-outline btn-block" id="doneBtn">Selesai</button>
      </div>
      `,
    );

    $('#copyBtn').addEventListener('click', async () => {
      const code = v.formatted;
      try {
        await navigator.clipboard.writeText(code);
        toast('Kode voucher disalin');
      } catch {
        const ta = document.createElement('textarea');
        ta.value = code;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.append(ta);
        ta.select();
        try { document.execCommand('copy'); toast('Kode voucher disalin'); } catch { toast('Salin manual: ' + code); }
        ta.remove();
      }
    });
    $('#doneBtn').addEventListener('click', closeSheet);
  }

  function renderExpired(status = 'expired') {
    const label = status === 'expired' ? 'Waktu pembayaran habis' : 'Pesanan dibatalkan';
    renderShell(
      label,
      'Tidak ada dana yang terpotong. Silakan buat pesanan baru.',
      `
      <div class="center"><div class="big-icon bad"><svg><use href="#i-x"/></svg></div></div>
      <div class="sheet-actions">
        <button class="btn btn-block" id="againBtn">Pilih paket lagi</button>
        <button class="btn btn-outline btn-block" id="closeBtn">Tutup</button>
      </div>
      `,
    );
    $('#againBtn').addEventListener('click', () => {
      closeSheet();
      $('#packsSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('#closeBtn').addEventListener('click', closeSheet);
  }

  function renderError(message) {
    renderShell(
      'Terjadi kendala',
      message,
      `
      <div class="center"><div class="big-icon bad"><svg><use href="#i-x"/></svg></div></div>
      <div class="sheet-actions">
        <button class="btn btn-block" id="retryBtn">Coba lagi</button>
        <button class="btn btn-outline btn-block" id="closeBtn">Tutup</button>
      </div>
      `,
    );
    $('#retryBtn').addEventListener('click', () => { closeSheet(); });
    $('#closeBtn').addEventListener('click', closeSheet);
  }

  // ---------- pulihkan pesanan terakhir ----------
  async function restoreLastOrder() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { saved = null; }
    if (!saved?.id || !saved?.token) return;
    if (Date.now() - saved.at > 24 * 3600 * 1000) { forget(); return; }

    try {
      const data = await api(`/api/orders/${encodeURIComponent(saved.id)}?token=${encodeURIComponent(saved.token)}`);
      const o = data.order;
      if (o.status === 'paid' && o.voucher) {
        forget();
        state.order = o;
        state.token = saved.token;
        renderPaid();
      } else if (o.status === 'pending') {
        showResumeBanner(o, saved.token);
      } else {
        forget();
      }
    } catch { /* diamkan */ }
  }

  function showResumeBanner(order, token) {
    const bar = el(`
      <div class="note" style="margin:0 0 14px;align-items:center;justify-content:space-between">
        <div>Pesanan <b>${esc(order.id)}</b> belum selesai.</div>
        <button class="btn btn-ghost" style="padding:7px 11px;font-size:12px">Lanjutkan</button>
      </div>
    `);
    bar.querySelector('button').addEventListener('click', async () => {
      state.order = order;
      state.token = token;
      renderPayment();
    });
    $('#packsSection').prepend(bar);
  }

  // ---------- init ----------
  async function boot() {
    $('#sheetClose').addEventListener('click', closeSheet);
    $('#scrim').addEventListener('click', () => {
      if (state.order?.status === 'paid') return; // jangan tutup saat voucher tampil
      closeSheet();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

    try {
      const cfg = await api('/api/config');
      state.config = cfg;
      renderSite(cfg);
      renderPackages(cfg.packages);
      restoreLastOrder();
    } catch (err) {
      $('#packGrid').innerHTML = `<p class="muted" style="grid-column:1/-1;padding:20px;text-align:center">
        Gagal memuat data paket. Periksa koneksi lalu muat ulang halaman.<br><small>${esc(err.message)}</small></p>`;
    }
  }

  boot();
})();
