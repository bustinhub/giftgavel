const params = new URLSearchParams(location.search);
const accessError = document.getElementById('accessError');
if (accessError && params.get('error') === '1') accessError.classList.remove('hidden');
const adminError = document.getElementById('adminAccessError');
if (adminError && params.get('error') === '1') adminError.classList.remove('hidden');
const loginTab=document.getElementById('loginTab'), registerTab=document.getElementById('registerTab');
const loginForm=document.getElementById('loginForm'), registerForm=document.getElementById('registerForm');
if (loginTab && registerTab && loginForm && registerForm) {
  const show = mode => { const login=mode==='login'; loginTab.classList.toggle('active',login); registerTab.classList.toggle('active',!login); loginForm.classList.toggle('active-form',login); registerForm.classList.toggle('active-form',!login); };
  loginTab.addEventListener('click',()=>show('login')); registerTab.addEventListener('click',()=>show('register'));
  const le=params.get('loginError'), re=params.get('registerError');
  if(re){ show('register'); const e=document.getElementById('registerError'); e.textContent=re; e.classList.remove('hidden'); }
  else if(le){ const e=document.getElementById('loginError'); e.textContent=le; e.classList.remove('hidden'); }
}
