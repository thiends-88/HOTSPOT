/* Dashboard admin hotspot QRIS. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rupiah = (n) => 'Rp' + new Intl.NumberFormat('id-ID').format(Number(n) || 0);
  const dt = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  const durationLabel = (m) => {
    m = Number(m) || 0;
    if (!m) return '—';
    if (m % 1440 === 0) return `${m / 1440} hari`;
    if (m % 60 === 0) return `${m / 60} jam`;
    return `${m} menit`;
  };

  const state = { view: 'overview', overview: null, packages: [], settings: null };

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  const TOKEN_KEY = 'hs_admin_token';
  // Token disimpan di memori lebih dulu: tetap bekerja walau browser memblokir
  // cookie maupun localStorage (iframe/webview captive portal, mode privat).
  let memoryToken = null;
  // Jalur token yang terbukti diterima server (header/query/path).
  let carrier = null;
  const getToken = () => {
    if (memoryToken) return memoryToken;
    try {
      const saved = localStorage.getItem(TOKEN_KEY);
      if (saved) { memoryToken = saved; return saved; }
    } catch { /* storage diblokir */ }
    return null;
  };
  const setToken = (t) => {
    memoryToken = t || null;
    try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* storage diblokir */ }
  };

  // Bila body respons tidak terbaca, token masih bisa diambil dari header respons.
  async function readToken(res, body) {
    if (body?.token) return body.token;
    const fromHeader = res.headers?.get?.('x-session-token');
    return fromHeader || null;
  }

  // Cara membawa token. Dicoba berurutan karena sebagian proxy/webview membuang
  // header, sebagian lagi membuang query string.
  //   header : X-Admin-Token (jalur normal)
  //   query  : ?token=…
  //   path   : /api/admin/t/<token>/…  (hanya URL, paling tahan semua proxy)
  function withCarrier(url, carrier, token) {
    if (!token || carrier === 'header') return url;
    const [base, qs] = url.split('?');
    if (carrier === 'query') {
      return `${base}${qs ? '&' : '?'}token=${encodeURIComponent(token)}${qs ? '' : ''}`;
    }
    if (carrier === 'path' && base.startsWith('/api/admin/')) {
      return `/api/admin/t/${encodeURIComponent(token)}${base.slice('/api/admin'.length)}${qs ? '?' + qs : ''}`;
    }
    return url;
  }

  async function api(path, options = {}) {
    const token = getToken();
    const chain = token
      ? [...new Set([carrier, 'header', 'query', 'path'])]
      : ['header'];

    let res = null;
    let used = null;
    for (const c of chain) {
      const headers = {
        'Content-Type': 'application/json',
        ...(token && c === 'header' ? { 'X-Admin-Token': token, Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      };
      res = await fetch(withCarrier(path, c, token), { headers, credentials: 'same-origin', ...options });
      used = c;
      if (!(res.status === 401 && token)) break;
    }
    if (token && res.status !== 401 && used) carrier = used;
    let data = {};
    try { data = await res.json(); } catch { /* ignore */ }
    if (res.status === 401) {
      setToken(null);
      if (state.authed) {
        state.authed = false;
        showLogin();
      }
      throw new Error(data.error || 'Sesi berakhir, sila login ulang');
    }
    if (!res.ok) throw new Error(data.error || `Gagal (${res.status})`);
    return Object.assign(data, { raw: res });
  }

  // ---------- modal ----------
  function openModal(title, bodyHtml) {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = bodyHtml;
    $('#modal').hidden = false;
    $('#modalScrim').hidden = false;
  }
  function closeModal() {
    $('#modal').hidden = true;
    $('#modalScrim').hidden = true;
  }

  // ---------- diagnostik ----------
  async function fetchDiag() {
    try {
      const r = await fetch('/api/diag?boot=1', { headers: { 'X-Probe': 'admin-ui' }, cache: 'no-store' });
      return await r.json();
    } catch {
      return null;
    }
  }

  function describe(diag) {
    if (!diag) return 'server tidak terjangkau';
    return `build ${diag.build} · query ${diag.query_keys?.length ? 'sampai' : 'hilang'} · ` +
      `header ${diag.probe_header ? 'sampai' : 'hilang'} · cookie ${diag.cookie ? 'ada' : 'diblokir'}`;
  }

  async function showBuild() {
    const node = $('#buildInfo');
    if (!node) return;
    const diag = await fetchDiag();
    node.textContent = diag
      ? `build ${diag.build} · server OK · ${new Date(diag.time).toLocaleTimeString('id-ID')}`
      : 'server tidak terjangkau';
  }

  // ---------- login ----------
  function showLogin() {
    const login = $('#loginView');
    const app = $('#appView');
    login.hidden = false;
    login.style.display = 'grid';
    app.hidden = true;
    app.style.display = 'none';
  }
  function showApp() {
    const login = $('#loginView');
    const app = $('#appView');
    login.hidden = true;
    login.style.display = 'none';
    app.hidden = false;
    app.style.display = 'grid';
    window.scrollTo({ top: 0 });
  }

  async function checkSession() {
    try {
      const s = await api('/api/admin/session');
      if (s.default_password) {
        const hint = document.querySelector('.login-hint');
        if (hint) hint.innerHTML = 'Sandi masih bawaan: <code>admin123</code>. Ganti lewat <code>ADMIN_PASSWORD</code> di file <code>.env</code>.';
      }
      if (s.authenticated) {
        state.authed = true;
        $('#sideSite').textContent = s.site_name + ' · admin';
        showApp();
        renderWarnings([]);
        loadView('overview');
      } else {
        showLogin();
      }
    } catch {
      showLogin();
    }
  }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#loginBtn');
    const err = $('#loginError');
    err.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Memeriksa…';
    try {
      const login = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: $('#loginPassword').value }) });
      const token = await readToken(login.raw, login);
      if (token) setToken(token);
      state.authed = true;
      showApp();
      $('#loginPassword').value = '';
      await loadView('overview');
      // Pastikan sesi benar-benar aktif (mis. cookie diblokir browser).
      const check = await api('/api/admin/session');
      if (!check.authenticated) throw new Error('Login berhasil tetapi sesi tidak tersimpan. Aktifkan cookie/penyimpanan situs ini.');
    } catch (ex) {
      state.authed = false;
      err.textContent = ex.message === 'Failed to fetch'
        ? 'Tidak dapat menghubungi server. Periksa koneksi lalu coba lagi.'
        : ex.message;
      err.hidden = false;
      showLogin();
      const diag = await fetchDiag();
      err.textContent += ` — diagnostik: ${describe(diag)}`;
      if (diag) $('#buildInfo').textContent = `build ${diag.build} · ${new Date(diag.time).toLocaleTimeString('id-ID')}`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Masuk';
    }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch { /* ignore */ }
    setToken(null);
    state.authed = false;
    showLogin();
  });

  function renderWarnings(warnings) {
    const bar = $('#warnBar');
    if (!warnings?.length) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.innerHTML = `<strong>Perlu perhatian konfigurasi:</strong><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;
  }

  // ---------- navigasi ----------
  $('#modalClose').addEventListener('click', closeModal);
  $('#modalScrim').addEventListener('click', closeModal);

  document.querySelectorAll('.side-nav button').forEach((btn) => {
    btn.addEventListener('click', () => loadView(btn.dataset.view));
  });

  const TITLES = {
    overview: ['Ringkasan', 'Pantau penjualan dan status sistem'],
    packages: ['Paket', 'Atur harga, durasi, dan kecepatan'],
    vouchers: ['Voucher', 'Kelola stok kode dan ekspor ke router'],
    orders: ['Transaksi', 'Riwayat pembayaran dan penerbitan voucher'],
    settings: ['Pengaturan', 'Teks dan tautan yang tampil di portal pelanggan'],
    events: ['Log', 'Jejak aktivitas sistem'],
  };

  async function loadView(view) {
    state.view = view;
    document.querySelectorAll('.side-nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    const [title, sub] = TITLES[view] || ['', ''];
    $('#pageTitle').textContent = title;
    $('#pageSub').textContent = sub;
    $('#pageActions').innerHTML = '';
    const root = $('#viewRoot');
    root.innerHTML = '<p class="empty">Memuat…</p>';
    try {
      if (view === 'overview') await renderOverview(root);
      if (view === 'packages') await renderPackages(root);
      if (view === 'vouchers') await renderVouchers(root);
      if (view === 'orders') await renderOrders(root);
      if (view === 'settings') await renderSettings(root);
      if (view === 'events') await renderEvents(root);
    } catch (err) {
      root.innerHTML = `<div class="warn-bar">${esc(err.message)}</div>`;
    }
  }

  // ---------- overview ----------
  async function renderOverview(root) {
    const data = await api('/api/admin/overview');
    state.overview = data;
    state.packages = data.packages;
    renderWarnings(data.warnings);

    const st = data.stats;
    $('#sideChips').innerHTML = `
      <span class="chip">${esc(st.provider.label)}</span>
      <span class="chip">${st.mikrotik_mode === 'api' ? 'MikroTik API' : 'MikroTik pool'}</span>`;

    const maxRev = Math.max(1, ...data.sales_by_day.map((d) => d.revenue));
    const bars = data.sales_by_day.length
      ? data.sales_by_day.map((d) => `
          <div class="bar-col" title="${d.day}: ${rupiah(d.revenue)}">
            <div class="bar" style="height:${Math.max(4, (d.revenue / maxRev) * 90)}px"></div>
            <small>${new Date(d.day).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })}</small>
          </div>`).join('')
      : '<p class="empty">Belum ada penjualan.</p>';

    root.innerHTML = `
      <div class="stat-grid">
        <div class="stat primary"><small>Pendapatan hari ini</small><b>${rupiah(st.today_revenue)}</b></div>
        <div class="stat"><small>Transaksi hari ini</small><b>${st.today_orders}</b></div>
        <div class="stat"><small>Total pendapatan</small><b class="small">${rupiah(st.total_revenue)}</b></div>
        <div class="stat"><small>Order menunggu</small><b>${st.pending_orders}</b></div>
        <div class="stat"><small>Voucher tersedia</small><b>${st.vouchers_available}</b></div>
        <div class="stat"><small>Voucher terpakai</small><b>${st.vouchers_used}</b></div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Penjualan 7 hari terakhir</h2><span class="muted">${st.total_orders} transaksi lunas</span></div>
        <div class="panel-body">
          <div class="chart">${bars}</div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h2>Transaksi terbaru</h2>
          <button class="btn btn-ghost btn-sm" id="seeOrders">Lihat semua</button>
        </div>
        <div class="panel-body tight">${ordersTable(data.recent_orders, { compact: true })}</div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>Status sistem</h2></div>
        <div class="panel-body">
          <dl class="kv">
            <dt>Metode pembayaran</dt><dd>${esc(st.provider.label)}</dd>
            <dt>Mode MikroTik</dt><dd>${st.mikrotik_mode === 'api' ? 'API otomatis' : 'Pool voucher (impor .rsc)'}</dd>
            <dt>Halaman login hotspot</dt><dd>${esc(data.config.hotspot_login_url)}</dd>
            <dt>URL publik</dt><dd>${esc(data.config.public_url || '(belum diisi)')}</dd>
            <dt>Stok per paket</dt><dd>${data.packages.map((p) => `${esc(p.name)}: ${p.stock}`).join(' · ') || '—'}</dd>
          </dl>
        </div>
      </div>
      <style>
        .chart { display: flex; align-items: flex-end; gap: 10px; height: 120px; }
        .bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 6px; justify-content: flex-end; height: 100%; }
        .bar { width: 100%; max-width: 46px; border-radius: 7px 7px 3px 3px; background: linear-gradient(180deg, #2ee0b3, #16c79a); }
        .bar-col small { font-size: 10px; color: var(--muted); white-space: nowrap; }
      </style>
    `;
    $('#seeOrders')?.addEventListener('click', () => loadView('orders'));
  }

  function statusBadge(status) {
    const map = {
      paid: ['ok', 'Lunas'], pending: ['warn', 'Menunggu'], expired: ['bad', 'Kedaluwarsa'],
      cancelled: ['bad', 'Dibatalkan'], failed: ['bad', 'Gagal'], refunded: ['info', 'Refund'],
      available: ['ok', 'Tersedia'], reserved: ['warn', 'Dipesan'], issued: ['info', 'Terbit'],
      used: ['', 'Terpakai'], void: ['bad', 'Void'],
    };
    const [cls, label] = map[status] || ['', status];
    return `<span class="badge ${cls}">${label}</span>`;
  }

  function ordersTable(orders, { compact = false } = {}) {
    if (!orders?.length) return '<p class="empty">Belum ada transaksi.</p>';
    return `<div class="table-wrap"><table>
      <thead><tr>
        <th>Order</th><th>Paket</th><th>Total</th><th>Status</th>${compact ? '' : '<th>Pembayaran</th><th>Voucher</th><th>Waktu</th><th></th>'}
      </tr></thead>
      <tbody>${orders.map((o) => `
        <tr>
          <td class="mono">${esc(o.id)}${o.client_mac ? `<br><small class="muted">${esc(o.client_mac)}</small>` : ''}</td>
          <td>${esc(o.package_name)}</td>
          <td class="num">${rupiah(o.total)}</td>
          <td>${statusBadge(o.status)}</td>
          ${compact ? '' : `
            <td>${esc(o.provider)}</td>
            <td class="mono">${esc(o.voucher_formatted || '—')}</td>
            <td>${dt(o.paid_at || o.created_at)}</td>
            <td style="white-space:nowrap">
              ${o.status === 'pending' ? `<button class="btn btn-sm" data-approve="${esc(o.id)}">Setujui</button>` : ''}
              ${['pending', 'paid'].includes(o.status) ? `<button class="btn btn-sm btn-danger" data-cancel="${esc(o.id)}">Batalkan</button>` : ''}
            </td>`}
        </tr>`).join('')}
      </tbody></table></div>`;
  }

  // ---------- paket ----------
  async function renderPackages(root) {
    $('#pageActions').innerHTML = '<button class="btn btn-dark" id="addPaket">+ Tambah paket</button>';
    $('#addPaket').addEventListener('click', () => packageForm(null));

    const data = await api('/api/admin/packages');
    state.packages = data.packages;

    root.innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>Daftar paket</h2><span class="muted">${data.packages.length} paket</span></div>
        <div class="panel-body tight">
          ${data.packages.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Paket</th><th>Harga</th><th>Durasi</th><th>Kecepatan</th><th>Profil RouterOS</th><th>Stok</th><th>Status</th><th></th></tr></thead>
            <tbody>${data.packages.map((p) => `
              <tr>
                <td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.description || '')}</small></td>
                <td class="num">${rupiah(p.price)}</td>
                <td>${durationLabel(p.duration_minutes)}</td>
                <td>${esc(p.rate_limit || '—')}</td>
                <td class="mono">${esc(p.mikrotik_profile || '—')}</td>
                <td>${p.stock}</td>
                <td>${p.active ? '<span class="badge ok">Aktif</span>' : '<span class="badge">Nonaktif</span>'}${p.popular ? ' <span class="badge info">Populer</span>' : ''}</td>
                <td style="white-space:nowrap">
                  <button class="btn btn-sm btn-ghost" data-edit="${p.id}">Ubah</button>
                  <button class="btn btn-sm btn-danger" data-del="${p.id}">Hapus</button>
                </td>
              </tr>`).join('')}
            </tbody></table></div>` : '<p class="empty">Belum ada paket. Tambahkan paket pertama.</p>'}
        </div>
      </div>
      <p class="hint">Profil RouterOS dipakai saat membuat user hotspot (mode API) atau saat mengekspor skrip .rsc.</p>
    `;

    root.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => packageForm(state.packages.find((p) => p.id === Number(b.dataset.edit)))));
    root.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('Hapus paket ini? Paket dengan riwayat voucher hanya akan dinonaktifkan.')) return;
        try {
          const r = await api(`/api/admin/packages/${b.dataset.del}`, { method: 'DELETE' });
          toast(r.deactivated ? 'Paket dinonaktifkan (memiliki riwayat voucher)' : 'Paket dihapus');
          loadView('packages');
        } catch (ex) { toast(ex.message); }
      }));
  }

  function packageForm(pkg) {
    const isEdit = Boolean(pkg);
    openModal(isEdit ? 'Ubah paket' : 'Tambah paket', `
      <form id="pkgForm">
        <label class="field"><span>Nama paket</span><input name="name" required value="${esc(pkg?.name || '')}" placeholder="3 Jam" /></label>
        <label class="field"><span>Deskripsi singkat</span><input name="description" value="${esc(pkg?.description || '')}" placeholder="Nonton video ringan dan browsing" /></label>
        <div class="field-row">
          <label class="field"><span>Harga (Rp)</span><input name="price" type="number" min="500" step="500" required value="${pkg?.price ?? 5000}" /></label>
          <label class="field"><span>Durasi (menit)</span><input name="duration_minutes" type="number" min="5" required value="${pkg?.duration_minutes ?? 180}" /></label>
        </div>
        <div class="field-row">
          <label class="field"><span>Kecepatan (rate-limit)</span><input name="rate_limit" value="${esc(pkg?.rate_limit || '')}" placeholder="3M/3M" /></label>
          <label class="field"><span>Kuota (MB, opsional)</span><input name="quota_mb" type="number" min="0" value="${pkg?.quota_mb ?? ''}" placeholder="kosong = unlimited" /></label>
        </div>
        <div class="field-row">
          <label class="field"><span>Profil hotspot RouterOS</span><input name="mikrotik_profile" value="${esc(pkg?.mikrotik_profile || '')}" placeholder="default" /></label>
          <label class="field"><span>Urutan tampil</span><input name="sort" type="number" value="${pkg?.sort ?? 0}" /></label>
        </div>
        <label class="check"><input type="checkbox" name="active" ${pkg ? (pkg.active ? 'checked' : '') : 'checked'} /> Tampilkan di portal</label>
        <label class="check"><input type="checkbox" name="popular" ${pkg?.popular ? 'checked' : ''} /> Tandai "paling laris"</label>
        <button class="btn btn-block" type="submit">${isEdit ? 'Simpan perubahan' : 'Tambah paket'}</button>
      </form>
    `);

    $('#pkgForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const body = {
        name: f.get('name'),
        description: f.get('description'),
        price: Number(f.get('price')),
        duration_minutes: Number(f.get('duration_minutes')),
        rate_limit: f.get('rate_limit'),
        quota_mb: f.get('quota_mb') ? Number(f.get('quota_mb')) : null,
        mikrotik_profile: f.get('mikrotik_profile'),
        sort: Number(f.get('sort') || 0),
        active: f.get('active') === 'on',
        popular: f.get('popular') === 'on',
      };
      try {
        if (isEdit) await api(`/api/admin/packages/${pkg.id}`, { method: 'PUT', body: JSON.stringify(body) });
        else await api('/api/admin/packages', { method: 'POST', body: JSON.stringify(body) });
        closeModal();
        toast('Paket disimpan');
        loadView('packages');
      } catch (ex) { toast(ex.message); }
    });
  }

  // ---------- voucher ----------
  async function renderVouchers(root) {
    $('#pageActions').innerHTML = `
      <button class="btn btn-ghost" id="exportCsv">Ekspor CSV</button>
      <button class="btn btn-ghost" id="exportRsc">Ekspor .rsc</button>
      <button class="btn btn-dark" id="genBtn">+ Buat voucher</button>`;

    const [pkgData] = await Promise.all([api('/api/admin/packages')]);
    state.packages = pkgData.packages;

    const params = new URLSearchParams();
    const status = state.vFilter?.status ?? 'available';
    if (status && status !== 'all') params.set('status', status);
    if (state.vFilter?.package_id) params.set('package_id', state.vFilter.package_id);
    if (state.vFilter?.q) params.set('q', state.vFilter.q);
    const data = await api('/api/admin/vouchers?' + params.toString());
    state.vFilter = Object.fromEntries(params);

    const counts = state.packages.reduce((acc, p) => acc + p.stock, 0);
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <h2>Stok voucher</h2>
          <span class="muted">${counts} voucher tersedia</span>
        </div>
        <div class="panel-body">
          <div class="toolbar">
            <select id="fStatus">
              ${['available: Tersedia', 'issued: Terbit', 'used: Terpakai', 'reserved: Dipesan', 'void: Void', 'all: Semua']
                .map((s) => { const [v, l] = s.split(': '); return `<option value="${v}" ${(state.vFilter.status === v) ? 'selected' : ''}>${l}</option>`; }).join('')}
            </select>
            <select id="fPackage">
              <option value="">Semua paket</option>
              ${state.packages.map((p) => `<option value="${p.id}" ${String(state.vFilter.package_id) === String(p.id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
            </select>
            <input id="fSearch" placeholder="Cari kode…" value="${esc(state.vFilter.q || '')}" />
            <button class="btn btn-ghost btn-sm" id="applyFilter">Terapkan</button>
          </div>
        </div>
        <div class="panel-body tight">
          ${data.vouchers.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Kode</th><th>Paket</th><th>Status</th><th>Order</th><th>Dibuat</th><th></th></tr></thead>
            <tbody>${data.vouchers.map((v) => `
              <tr>
                <td class="mono"><b>${esc(v.formatted)}</b></td>
                <td>${esc(v.package_name)}</td>
                <td>${statusBadge(v.status)}</td>
                <td class="mono">${esc(v.order_id || '—')}</td>
                <td>${dt(v.created_at)}</td>
                <td style="white-space:nowrap">
                  ${v.status === 'issued' ? `<button class="btn btn-sm btn-ghost" data-used="${v.id}">Tandai terpakai</button>` : ''}
                  ${v.status !== 'void' ? `<button class="btn btn-sm btn-danger" data-void="${v.id}">Void</button>` : ''}
                  ${v.status === 'void' ? `<button class="btn btn-sm btn-ghost" data-restore="${v.id}">Aktifkan</button>` : ''}
                </td>
              </tr>`).join('')}</tbody></table></div>` : '<p class="empty">Tidak ada voucher pada filter ini.</p>'}
        </div>
      </div>
      <p class="hint">
        Mode pool: unduh <b>.rsc</b> lalu tempel di Terminal RouterOS — atau ekspor CSV untuk diimpor. Setelah itu pelanggan bisa membeli dan kode terbit otomatis.
      </p>
    `;

    $('#genBtn').addEventListener('click', voucherForm);
    $('#applyFilter').addEventListener('click', () => {
      state.vFilter = {
        status: $('#fStatus').value,
        package_id: $('#fPackage').value || '',
        q: $('#fSearch').value || '',
      };
      loadView('vouchers');
    });
    const exportUrl = (ext) => {
      const p = new URLSearchParams({ status: $('#fStatus').value === 'all' ? '' : $('#fStatus').value });
      if ($('#fPackage').value) p.set('package_id', $('#fPackage').value);
      if (p.get('status') === '') p.delete('status');
      return `/api/admin/vouchers/export.${ext}?${p.toString()}`;
    };
    $('#exportCsv').addEventListener('click', () => { window.location.href = exportUrl('csv'); });
    $('#exportRsc').addEventListener('click', () => { window.location.href = exportUrl('rsc'); });

    root.querySelectorAll('[data-void]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Tandai voucher ini tidak berlaku?')) return;
      try { await api(`/api/admin/vouchers/${b.dataset.void}/status`, { method: 'POST', body: JSON.stringify({ status: 'void' }) }); toast('Voucher di-void'); loadView('vouchers'); } catch (e) { toast(e.message); }
    }));
    root.querySelectorAll('[data-used]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/api/admin/vouchers/${b.dataset.used}/status`, { method: 'POST', body: JSON.stringify({ status: 'used' }) }); toast('Voucher ditandai terpakai'); loadView('vouchers'); } catch (e) { toast(e.message); }
    }));
    root.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/api/admin/vouchers/${b.dataset.restore}/status`, { method: 'POST', body: JSON.stringify({ status: 'available' }) }); toast('Voucher aktif kembali'); loadView('vouchers'); } catch (e) { toast(e.message); }
    }));
  }

  function voucherForm() {
    if (!state.packages.length) { toast('Buat paket terlebih dahulu'); return; }
    openModal('Buat voucher baru', `
      <form id="vForm">
        <label class="field"><span>Paket</span>
          <select name="package_id">${state.packages.map((p) => `<option value="${p.id}">${esc(p.name)} — ${rupiah(p.price)}</option>`).join('')}</select>
        </label>
        <div class="field-row">
          <label class="field"><span>Jumlah</span><input name="count" type="number" min="1" max="2000" value="10" required /></label>
          <label class="field"><span>Label batch (opsional)</span><input name="batch" placeholder="stok-des" /></label>
        </div>
        <p class="hint">Kode 8 karakter tanpa huruf/angka yang mudah tertukar. Tambahkan ke router lewat ekspor .rsc.</p>
        <button class="btn btn-block" type="submit">Buat voucher</button>
      </form>
    `);
    $('#vForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        const r = await api('/api/admin/vouchers/generate', {
          method: 'POST',
          body: JSON.stringify({ package_id: Number(f.get('package_id')), count: Number(f.get('count')), batch: f.get('batch') }),
        });
        closeModal();
        toast(`${r.created} voucher dibuat`);
        loadView('vouchers');
      } catch (ex) { toast(ex.message); }
    });
  }

  // ---------- transaksi ----------
  async function renderOrders(root) {
    const params = new URLSearchParams();
    if (state.oFilter?.status) params.set('status', state.oFilter.status);
    if (state.oFilter?.q) params.set('q', state.oFilter.q);
    const data = await api('/api/admin/orders?' + params.toString());

    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <h2>Daftar transaksi</h2>
          <div class="toolbar">
            <select id="oStatus">
              ${['', 'pending', 'paid', 'expired', 'cancelled', 'refunded'].map((s) =>
                `<option value="${s}" ${state.oFilter?.status === s ? 'selected' : ''}>${s ? s : 'Semua status'}</option>`).join('')}
            </select>
            <input id="oSearch" placeholder="Cari order / voucher" value="${esc(state.oFilter?.q || '')}" />
            <button class="btn btn-ghost btn-sm" id="oApply">Terapkan</button>
          </div>
        </div>
        <div class="panel-body tight">${ordersTable(data.orders)}</div>
      </div>
      <p class="hint">Pembayaran QRIS statis diverifikasi manual: periksa dana masuk, lalu tekan <b>Setujui</b> untuk menerbitkan voucher.</p>
    `;

    $('#oApply').addEventListener('click', () => {
      state.oFilter = { status: $('#oStatus').value, q: $('#oSearch').value };
      loadView('orders');
    });

    root.querySelectorAll('[data-approve]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Konfirmasi pembayaran sudah diterima? Voucher akan diterbitkan.')) return;
      b.disabled = true;
      try {
        const r = await api(`/api/admin/orders/${b.dataset.approve}/approve`, { method: 'POST' });
        toast('Voucher terbit: ' + (r.voucher || '—'));
        loadView('orders');
      } catch (ex) { toast(ex.message); b.disabled = false; }
    }));
    root.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Batalkan transaksi ini?')) return;
      try { await api(`/api/admin/orders/${b.dataset.cancel}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'dibatalkan admin' }) }); toast('Transaksi dibatalkan'); loadView('orders'); } catch (e) { toast(e.message); }
    }));
  }

  // ---------- pengaturan ----------
  async function renderSettings(root) {
    const data = await api('/api/admin/settings');
    const s = data.settings;
    state.settings = s;
    const F = (name, label, value, hint = '', type = 'text') => `
      <label class="field"><span>${label}</span>
        <input name="${name}" type="${type}" value="${esc(value || '')}" />
        ${hint ? `<p class="hint">${hint}</p>` : ''}
      </label>`;

    root.innerHTML = `
      <form id="setForm" class="panel">
        <div class="panel-head"><h2>Tampilan portal pelanggan</h2></div>
        <div class="panel-body">
          <div class="field-row">
            ${F('site_name', 'Nama situs', s.site_name)}
            ${F('wifi_name', 'Nama WiFi (SSID)', s.wifi_name)}
          </div>
          ${F('headline', 'Judul utama', s.headline)}
          ${F('subheadline', 'Subjudul', s.subheadline)}
          <div class="field-row">
            ${F('support_whatsapp', 'WhatsApp bantuan', s.support_whatsapp, 'Format 08xx atau 62xx. Kosongkan untuk menyembunyikan tombol bantuan.')}
            ${F('hotspot_login_url', 'URL login hotspot', s.hotspot_login_url, 'Contoh: http://192.168.88.1/login — dipakai tombol "Login Otomatis".')}
          </div>
          ${F('payment_note', 'Catatan pembayaran', s.payment_note, 'Ditampilkan di halaman pembayaran (opsional).')}
          ${F('footer_note', 'Catatan footer', s.footer_note)}
          <button class="btn" type="submit">Simpan pengaturan</button>
        </div>
      </form>

      <div class="panel">
        <div class="panel-head"><h2>Koneksi MikroTik</h2><span class="muted">mode ${esc(state.overview?.stats?.mikrotik_mode || '—')}</span></div>
        <div class="panel-body">
          <p class="hint" style="margin-bottom:12px">Mode API: voucher langsung dibuat di router setelah pembayaran. Mode pool: impor .rsc manual.</p>
          <button class="btn btn-ghost" id="testMk">Uji koneksi router</button>
          <pre id="mkOut" class="hint" style="white-space:pre-wrap;margin-top:12px"></pre>
        </div>
      </div>
    `;

    $('#testMk').addEventListener('click', async () => {
      const out = $('#mkOut');
      out.textContent = 'Menghubungi router…';
      try {
        const r = await api('/api/admin/mikrotik/test', { method: 'POST' });
        out.textContent = r.ok
          ? `Terhubung ke ${r.host}\nIdentity : ${r.identity}\nRouterOS : ${r.version}\nUptime   : ${r.uptime}`
          : r.message || 'Tidak ada respons';
      } catch (ex) {
        out.textContent = 'Gagal: ' + ex.message;
      }
    });

    $('#setForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const body = {};
      for (const key of ['site_name', 'wifi_name', 'headline', 'subheadline', 'support_whatsapp', 'hotspot_login_url', 'payment_note', 'footer_note']) {
        body[key] = f.get(key);
      }
      try {
        await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body) });
        toast('Pengaturan disimpan');
      } catch (ex) { toast(ex.message); }
    });
  }

  // ---------- log ----------
  async function renderEvents(root) {
    const data = await api('/api/admin/events?limit=120');
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>Log aktivitas</h2><button class="btn btn-ghost btn-sm" id="refreshLog">Muat ulang</button></div>
        <div class="panel-body tight">
          ${data.events.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Waktu</th><th>Jenis</th><th>Order</th><th>Pesan</th></tr></thead>
            <tbody>${data.events.map((e) => `<tr>
              <td style="white-space:nowrap">${dt(e.at)}</td>
              <td><span class="badge">${esc(e.type)}</span></td>
              <td class="mono">${esc(e.order_id || '—')}</td>
              <td>${esc(e.message || '')}</td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="empty">Belum ada aktivitas.</p>'}
        </div>
      </div>`;
    $('#refreshLog').addEventListener('click', () => loadView('events'));
  }

  $('#reloadLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    location.replace(location.pathname + '?v=' + Date.now());
  });

  showBuild();
  checkSession();
})();
