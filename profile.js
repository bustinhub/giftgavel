const $ = id => document.getElementById(id);
const msg = $('profileMessage');
function show(text, kind='info'){ msg.textContent=text; msg.className=`license-message ${kind}`; }
async function req(url, options={}){ const r=await fetch(url,{cache:'no-store',...options}); const d=await r.json().catch(()=>({})); if(!r.ok||d?.ok===false)throw new Error(d?.error||'Request failed.'); return d; }
async function load(){
  try{
    const [me, lic]=await Promise.all([req('/api/account-me'),req('/api/license-status')]);
    $('profileUsername').textContent=`@${me.account.username}`;
    $('profileEmail').value=me.account.email||'';
    const l=lic.license||{};
    $('profileLicenseStatus').textContent=l.active?'ACTIVE':String(l.code||'UNLICENSED').toUpperCase();
    $('profileLicensePlan').textContent=l.plan?String(l.plan).toUpperCase():'—';
    $('profileLicenseKey').textContent=l.keyPrefix?`${l.keyPrefix}-••••`: '—';
    $('profileDashboardBtn').classList.toggle('disabled-link', !l.active && !l.bypassed);
  }catch(e){show(e.message,'error');}
}
$('profileEmailForm').addEventListener('submit',async e=>{e.preventDefault();try{await req('/api/account/email',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:$('profileEmail').value})});show('EMAIL UPDATED','success');}catch(err){show(err.message,'error');}});
$('profilePasswordForm').addEventListener('submit',async e=>{e.preventDefault();try{await req('/api/account/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({currentPassword:$('profileCurrentPassword').value,newPassword:$('profileNewPassword').value})});$('profileCurrentPassword').value='';$('profileNewPassword').value='';show('PASSWORD UPDATED','success');}catch(err){show(err.message,'error');}});
$('profileOverlayRotateForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const password=$('profileOverlayPassword').value;
  if(!confirm('Rotate both Auction and Roulette overlay links? Any old LIVE Studio browser-source URLs will stop working.'))return;
  try{
    const out=await req('/api/account/overlay-key/rotate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({currentPassword:password})});
    $('profileOverlayPassword').value='';
    show(out.message||'OVERLAY LINKS ROTATED','success');
  }catch(err){show(err.message,'error');}
});

load();
