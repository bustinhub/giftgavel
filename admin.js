const $ = id => document.getElementById(id);
let licenses = [];
let filtered = [];
let page = 1;
let csrf = '';
let generatedKeys = [];
const PAGE_SIZE = 25;

function show(text, kind = 'info') {
  const el = $('adminMessage');
  el.textContent = text;
  el.className = `license-message ${kind}`;
}

async function req(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.method && options.method !== 'GET' && csrf) {
    headers['X-GiftGavel-Admin-CSRF'] = csrf;
  }
  const r = await fetch(url, {
    cache: 'no-store',
    credentials: 'same-origin',
    ...options,
    headers
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d?.ok === false) throw new Error(d?.error || 'Request failed.');
  return d;
}

function esc(v = '') {
  return String(v).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function date(v) {
  if (!v) return 'LIFETIME';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

function csvCell(v = '') {
  return `"${String(v ?? '').replaceAll('"', '""')}"`;
}

function applyFilters() {
  const q = $('adminSearch').value.trim().toLowerCase();
  const status = $('adminStatusFilter').value;
  const source = $('adminSourceFilter').value;
  filtered = licenses.filter(x =>
    (!status || x.status === status) &&
    (!source || x.purchaseSource === source) &&
    (!q || [x.keyPrefix, x.plan, x.status, x.accountUsername, x.accountEmail, x.purchaseSource, x.note]
      .some(v => String(v || '').toLowerCase().includes(q)))
  );
  page = Math.min(page, Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)));
  render();
}

function render() {
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  page = Math.max(1, Math.min(page, pages));
  const rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  $('adminLicenseRows').innerHTML = rows.map(x => `<tr>
    <td><strong>${esc(x.keyPrefix || 'GG')}</strong><small>${esc(x.batchId || '')}</small></td>
    <td><span class="admin-status ${esc(x.status || '')}">${esc(x.status || '')}</span></td>
    <td>${x.accountUsername ? `<strong>@${esc(x.accountUsername)}</strong><small>${esc(x.accountEmail || '')}</small>` : '<span class="admin-unassigned">UNASSIGNED</span>'}</td>
    <td>${esc(x.plan || 'standard')}<small>${Number(x.maxAccounts || 1)} seat</small></td>
    <td>${esc(x.purchaseSource || 'manual')}</td>
    <td>${date(x.expiresAt)}</td>
    <td class="admin-note-cell">${esc(x.note || '—')}</td>
    <td class="admin-row-actions">
      <button data-action="reset" data-id="${esc(x.id)}" ${!x.accountId ? 'disabled' : ''}>UNBIND</button>
      <button data-action="toggle" data-id="${esc(x.id)}">${x.status === 'active' ? 'REVOKE' : 'ENABLE'}</button>
    </td>
  </tr>`).join('') || '<tr><td colspan="8" class="admin-empty">NO MATCHING LICENSES</td></tr>';
  $('adminPageLabel').textContent = `${page} / ${pages} · ${filtered.length} keys`;
  $('adminPrevBtn').disabled = page <= 1;
  $('adminNextBtn').disabled = page >= pages;
}

async function load() {
  try {
    const session = await req('/api/admin/session');
    csrf = session.csrf || csrf;
    const d = await req('/api/admin/licenses');
    $('adminOwner').textContent = `@${session.owner?.username || 'owner'}`;
    licenses = d.licenses || [];
    $('adminActiveCount').textContent = d.summary.active || 0;
    $('adminKeyCount').textContent = d.summary.keys || 0;
    $('adminActivationCount').textContent = d.summary.activations || 0;
    $('adminPaidCount').textContent = d.summary.paid || 0;
    applyFilters();
  } catch (e) {
    show(e.message, 'error');
  }
}

function download(name, text, type = 'text/plain') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('adminRefreshBtn').addEventListener('click', load);
['adminSearch', 'adminStatusFilter', 'adminSourceFilter'].forEach(id => {
  $(id).addEventListener(id === 'adminSearch' ? 'input' : 'change', () => {
    page = 1;
    applyFilters();
  });
});
$('adminPrevBtn').addEventListener('click', () => { if (page > 1) { page--; render(); } });
$('adminNextBtn').addEventListener('click', () => { if (page * PAGE_SIZE < filtered.length) { page++; render(); } });

$('adminGenerateBtn').addEventListener('click', async () => {
  const btn = $('adminGenerateBtn');
  btn.disabled = true;
  try {
    const d = await req('/api/admin/license/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        count: Number($('adminCount').value || 1),
        source: $('adminCreateSource').value,
        plan: $('adminPlan').value,
        seats: Number($('adminSeats').value || 1),
        days: $('adminDays').value ? Number($('adminDays').value) : null,
        note: $('adminNote').value
      })
    });
    generatedKeys = (d.licenses || []).map(x => x.key).filter(Boolean);
    $('adminGeneratedLabel').textContent = `${generatedKeys.length} NEW KEY${generatedKeys.length === 1 ? '' : 'S'} · COPY NOW`;
    $('adminGeneratedKey').textContent = generatedKeys.join('\n');
    $('adminGeneratedWrap').classList.remove('hidden');
    await load();
  } catch (e) {
    show(e.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

$('adminCopyKeysBtn').addEventListener('click', async () => {
  if (!generatedKeys.length) return;
  await navigator.clipboard.writeText(generatedKeys.join('\n'));
  show('Keys copied.', 'success');
});

$('adminDownloadKeysBtn').addEventListener('click', () => {
  if (!generatedKeys.length) return;
  download(`giftgavel-sellauth-stock-${Date.now()}.txt`, generatedKeys.join('\n'));
});

$('adminExportBtn').addEventListener('click', () => {
  const head = ['prefix', 'status', 'account', 'email', 'plan', 'source', 'created', 'expires', 'note'];
  const lines = [head.join(','), ...filtered.map(x => [
    x.keyPrefix, x.status, x.accountUsername, x.accountEmail, x.plan,
    x.purchaseSource, x.createdAt, x.expiresAt, x.note
  ].map(csvCell).join(','))];
  download(`giftgavel-license-report-${Date.now()}.csv`, lines.join('\n'), 'text/csv');
});

$('adminLicenseRows').addEventListener('click', async e => {
  const b = e.target.closest('button[data-action]');
  if (!b || b.disabled) return;
  if (b.dataset.action === 'toggle' && !confirm(`${b.textContent} this license?`)) return;
  b.disabled = true;
  try {
    await req(`/api/admin/license/${encodeURIComponent(b.dataset.id)}/${b.dataset.action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    await load();
  } catch (err) {
    show(err.message, 'error');
  } finally {
    b.disabled = false;
  }
});

load();
