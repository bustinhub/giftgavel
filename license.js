const accountEl = document.getElementById('licenseAccount');
const form = document.getElementById('licenseRedeemForm');
const keyInput = document.getElementById('licenseKey');
const redeemBtn = document.getElementById('redeemLicenseBtn');
const buyBtn = document.getElementById('buyLicenseBtn');
const message = document.getElementById('licenseMessage');
const priceLine = document.getElementById('licensePriceLine');
const divider = document.querySelector('.license-divider');

function showMessage(text, kind='info') {
  message.textContent = text;
  message.className = `license-message ${kind}`;
}
function hideMessage(){ message.className='license-message hidden'; message.textContent=''; }

async function jsonFetch(url, options={}) {
  const res = await fetch(url, { cache:'no-store', ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) throw new Error(data?.error || 'Request failed.');
  return data;
}

async function load() {
  try {
    const [accountData, configData, licenseData] = await Promise.all([
      jsonFetch('/api/account-me'),
      jsonFetch('/api/license-config'),
      jsonFetch('/api/license-status')
    ]);
    accountEl.textContent = `@${accountData.account.username}`;
    const canBuy = Boolean(configData.sellAuthEnabled || configData.stripeEnabled);
    buyBtn.classList.toggle('hidden', !canBuy);
    divider?.classList.toggle('hidden', !canBuy);
    buyBtn.dataset.sellAuthUrl = configData.sellAuthStoreUrl || '';
    priceLine.textContent = configData.sellAuthEnabled
      ? `${configData.priceLabel || 'GiftGavel license'} · purchase through the GiftGavel store.`
      : configData.stripeEnabled ? `${configData.priceLabel || 'GiftGavel license'} · secure checkout through Stripe.` : 'Have a key? Redeem it above.';
    if (licenseData.license?.active) {
      form.classList.add('hidden');
      divider?.classList.add('hidden');
      buyBtn.classList.add('hidden');
      priceLine.textContent = licenseData.license.bypassed ? 'Owner/development bypass enabled.' : 'This license is attached to your GiftGavel account.';
      showMessage(`LICENSE ACTIVE · ${String(licenseData.license.plan || 'STANDARD').toUpperCase()}`, 'success');
      if (!new URLSearchParams(location.search).has('manage')) {
        setTimeout(() => location.replace('/dashboard'), 650);
      }
    } else if (licenseData.license?.configured === false) {
      showMessage('LICENSE DATABASE NOT CONFIGURED YET. Run the Supabase license SQL first.', 'error');
    }
  } catch (err) {
    showMessage(err.message || String(err), 'error');
  }

  const params = new URLSearchParams(location.search);
  if (params.get('checkout') === 'success') {
    showMessage('PAYMENT RECEIVED · ACTIVATING LICENSE…', 'success');
    let attempts = 0;
    const timer = setInterval(async () => {
      attempts += 1;
      try {
        const data = await jsonFetch('/api/license-status');
        if (data.license?.active) {
          clearInterval(timer);
          showMessage('GIFTGAVEL ACTIVATED', 'success');
          setTimeout(() => location.replace('/dashboard'), 700);
        } else if (attempts >= 15) {
          clearInterval(timer);
          showMessage('Payment finished, but activation is still processing. Refresh in a moment.', 'info');
        }
      } catch {}
    }, 1000);
  } else if (params.get('checkout') === 'cancel') {
    showMessage('Checkout canceled. No changes were made.', 'info');
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  hideMessage();
  const licenseKey = keyInput.value.trim();
  if (!licenseKey) return showMessage('Enter a GiftGavel license key.', 'error');
  redeemBtn.disabled = true;
  redeemBtn.textContent = 'ACTIVATING…';
  try {
    const data = await jsonFetch('/api/license/redeem', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({licenseKey})
    });
    showMessage(`ACTIVATED · ${String(data.license?.plan || 'STANDARD').toUpperCase()}`, 'success');
    setTimeout(() => location.replace('/dashboard'), 700);
  } catch (err) {
    showMessage(err.message || String(err), 'error');
  } finally {
    redeemBtn.disabled = false;
    redeemBtn.textContent = 'ACTIVATE';
  }
});

buyBtn.addEventListener('click', async () => {
  buyBtn.disabled = true;
  buyBtn.textContent = 'OPENING CHECKOUT…';
  try {
    if (buyBtn.dataset.sellAuthUrl) { window.location.href = buyBtn.dataset.sellAuthUrl; return; }
    const data = await jsonFetch('/api/license/checkout', { method:'POST', headers:{'Content-Type':'application/json'}, body:'{}' });
    if (!data.url) throw new Error('Checkout URL missing.');
    location.href = data.url;
  } catch (err) {
    showMessage(err.message || String(err), 'error');
    buyBtn.disabled = false;
    buyBtn.textContent = 'BUY GIFTGAVEL';
  }
});

load();
