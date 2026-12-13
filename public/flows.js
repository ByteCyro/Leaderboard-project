import { nameplatePreview } from './cosmetics.js';

const intentKey = 'spotlight.return';
const orderKey = 'spotlight.checkout';
const attemptKey = 'spotlight.checkoutAttempt';
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const points = new Intl.NumberFormat('en-IN');
const rupees = paise => inr.format(paise / 100);
const xpText = xp => points.format(xp) + ' XP';
const dateTime = value => new Date(value).toLocaleString('en-IN', {dateStyle:'medium', timeStyle:'short'});
const persisted = new Map();

function remember(key, value) {
  if (value) persisted.set(key, value);
  else persisted.delete(key);
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch { /* The current page still keeps an in-memory copy. */ }
}

function recall(key) {
  try { return JSON.parse(sessionStorage.getItem(key) || 'null') ?? persisted.get(key); }
  catch { return persisted.get(key); }
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}

async function api(path, options = {}) {
  const request = { ...options, credentials: 'same-origin', cache: 'no-store' };
  if (request.method && !['GET', 'HEAD'].includes(request.method)) {
    request.headers = { ...request.headers, 'X-Spotlight-Request':'1' };
  }
  if (Object.hasOwn(request, 'json')) {
    request.body = JSON.stringify(request.json);
    request.headers = { ...request.headers, 'Content-Type': 'application/json' };
    delete request.json;
  }
  const response = await fetch(path, request);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.error?.message || data.error || data.message || 'Request failed. Please try again.';
    throw Object.assign(new Error(typeof message === 'string' ? message : 'Request failed.'), {status:response.status});
  }
  return data;
}
const send = (path, json = {}) => api(path, {method:'POST', json});
const currentSession = () => api('/api/session');
const currentXp = () => api('/api/xp');

const textField = (label, key, attributes = '') =>
  '<label class="flow-field">' + label + '<input name="' + key + '" ' + attributes + '></label>';
const secondary = (label, action) => '<button type="button" class="flow-action" data-do="' + action + '">' + label + '</button>';
const primary = (label, action) => '<button type="button" class="flow-action flow-main" data-do="' + action + '">' + label + '</button>';
const errBox = '<p class="flow-error" role="alert" data-error></p>';
function progress(message) {
  return '<div class="flow-progress"><p class="flow-note" role="status">' + esc(message) + '</p>' +
    '<div class="flow-skeleton" aria-hidden="true"><i></i><i></i><i></i></div></div>';
}
const statusText = {
  credited:'XP added', placed:'Placed', refunded:'Refunded', partially_refunded:'Partially refunded',
  refund_pending:'Refund in progress', pending:'Awaiting confirmation',
};

async function squarePhoto(file) {
  if (file.size > 16 * 1024 * 1024) throw new Error('Choose a photo smaller than 16 MB.');
  const source = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = source;
    await img.decode().catch(() => { throw new Error('Choose a JPEG, PNG or WebP photo.'); });
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 384;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not resize the photo.');
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    context.fillStyle = '#1c1d1d';
    context.fillRect(0, 0, 384, 384);
    context.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 384, 384);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .84));
    if (!jpeg) throw new Error('This photo could not be resized.');
    return {jpeg, preview:canvas.toDataURL('image/jpeg', .84)};
  } finally { URL.revokeObjectURL(source); }
}

let sdkRequest;
function loadCheckout() {
  if (typeof window.Razorpay === 'function') return Promise.resolve();
  if (sdkRequest) return sdkRequest;
  sdkRequest = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    const failed = () => { script.remove(); sdkRequest = undefined; reject(new Error('Razorpay checkout could not load. You can retry this order.')); };
    script.onload = () => typeof window.Razorpay === 'function' ? resolve() : failed();
    script.onerror = failed;
    document.head.append(script);
  });
  return sdkRequest;
}

export function createFlows({refresh, navigate}) {
  const dialog = document.getElementById('flow-dialog');
  let version = 0;
  let openingOrder;
  const find = selector => dialog.querySelector(selector);
  const active = token => dialog.open && token === version;
  function dismiss() {
    version++;
    if (dialog.open) dialog.close();
  }
  function show(title, contents, variant = 'default') {
    const token = ++version;
    const step = dialog.open;
    dialog.innerHTML = '<section class="flow-shell" data-variant="' + variant + '" data-step="' + (step ? 'next' : 'first') +
      '"><header class="flow-head"><h2 id="flow-title" tabindex="-1">' + esc(title) +
      '</h2><button type="button" class="flow-close" aria-label="Close dialog">×</button></header>' + contents + '</section>';
    dialog.setAttribute('aria-labelledby', 'flow-title');
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    find('#flow-title').focus({preventScroll:true});
    find('.flow-close').addEventListener('click', dismiss);
    return token;
  }
  function on(action, handler) {
    find('[data-do="' + action + '"]')?.addEventListener('click', handler);
  }
  function setError(message) {
    const field = find('[data-error]');
    if (field) field.textContent = message || '';
  }
  function issue(title, error, retry) {
    show(title, '<div class="flow-stack"><p class="flow-body" role="alert">' + esc(error.message) + '</p>' +
      (retry ? primary('Try again','retry') : secondary('Close','close')) + '</div>');
    on('retry', retry);
    on('close', dismiss);
  }
  dialog.addEventListener('cancel', () => { version++; });
  dialog.addEventListener('click', event => { if (event.target === dialog) dismiss(); });

  async function begin(intent) {
    const token = show('Your account', progress('Opening your account…'), 'loading');
    try {
      const session = await currentSession();
      if (!active(token)) return;
      if (session.authMode === 'disabled') return issue('Your account', new Error('Sign-in is currently unavailable.'));
      if (intent.type === 'buy' && session.paymentMode === 'disabled') {
        return issue('Buy XP', new Error('XP purchases are currently unavailable.'));
      }
      if (!session.user) return loginView(session, intent);
      if (session.profileHidden && ['buy','earn','edit','cosmetic'].includes(intent.type)) {
        return issue('Profile hidden', new Error('A moderator has hidden your public profile.'));
      }
      if (!session.profile && !session.profileHidden && !['earn','receipts'].includes(intent.type)) return editor(session, intent);
      return dispatch(intent, session);
    } catch (error) { if (active(token)) issue('Account unavailable', error, () => begin(intent)); }
  }

  function loginView(session, intent) {
    const local = session.authMode === 'demo';
    const messages = { buy:'Sign in to buy an XP pack.', earn:'Sign in to earn XP for your profile.', cosmetic:'Sign in to use the cosmetics shop.' };
    const token = show('Sign in to Spotlight', '<div class="flow-stack"><p class="flow-body">' +
      (messages[intent.type] || 'Create your profile or return to your account.') +
      '</p>' + primary(local ? 'Continue with test account' : 'Continue with Google', 'signin') +
      (local ? '<p class="flow-note">This local preview uses a test account on this browser.</p>' : '') + errBox + '</div>');
    if (intent.retry) setError('Google sign-in did not finish. You can try again.');
    on('signin', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      const label = button.textContent;
      button.setAttribute('aria-busy','true');
      button.textContent = 'Signing in…';
      if (!local) {
        remember(intentKey, intent);
        location.assign('/auth/google?returnTo=' + encodeURIComponent(location.pathname + location.search + location.hash));
        return;
      }
      try {
        await send('/api/auth/demo');
        await refresh();
        if (active(token)) await begin(intent);
      } catch (error) {
        if (active(token)) {
          setError(error.message);
          button.textContent = label;
          button.disabled = false;
          button.removeAttribute('aria-busy');
        }
      }
    });
  }

  function editor(session, intent) {
    const original = session.profile;
    const task = intent.task;
    const formHtml = '<form class="flow-stack" data-form>' +
      (task ? '<p class="flow-body">' + esc(task.description) + ' Save to collect ' + xpText(task.xp) + '.</p>' : '') +
      textField('Display name','name','required maxlength="64" autocomplete="name"') +
      textField('Username','handle','required maxlength="30" autocapitalize="none" autocomplete="username" spellcheck="false" pattern="[a-zA-Z0-9][a-zA-Z0-9._\\-]{0,29}"') +
      '<details class="flow-details"' + (original || task ? ' open' : '') + '><summary>Personalize your profile</summary><div class="flow-fields">' +
      '<div class="flow-row flow-photo-row"><span class="flow-frame-sample" data-frame-sample aria-hidden="true">' +
      '<span data-initials></span><img class="flow-avatar" data-preview alt="" hidden></span>' +
      '<button class="flow-link" type="button" data-do="remove-photo" hidden>Remove photo</button>' +
      (!original?.avatar && session.user.avatar ? '<button class="flow-link" type="button" data-do="account-photo">Use my Google photo</button>' : '') + '</div>' +
      '<label class="flow-field">Profile photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>' +
      '<label class="flow-field">Bio<textarea name="bio" maxlength="320" rows="2"></textarea></label>' +
      textField('Daily slogan','slogan','maxlength="120"') + '<p class="flow-note">Your slogan appears for 24 hours.</p>' +
      '<div class="flow-pair">' + textField('Course','course','maxlength="100"') + textField('Year','year','maxlength="40"') + '</div>' +
      textField('Instagram','instagram','maxlength="160" placeholder="@username" autocapitalize="none"') +
      textField('Featured link','linkUrl','type="url" maxlength="2048" placeholder="https://"') +
      textField('Link label','linkLabel','maxlength="64" placeholder="Try my project"') +
      '<label class="flow-field">Profile frame<select name="frame"><option value="classic">Classic</option><option value="mint">Mint</option><option value="violet">Violet</option></select></label>' +
      '<label class="flow-check"><input type="checkbox" name="pickOptIn"> Consider my profile for Campus Pick</label>' +
      '</div></details>' + errBox + '<button class="flow-action flow-main" type="submit">' +
      (original ? 'Save changes' : 'Create profile') + '</button></form>' +
      (original ? '<div class="flow-row flow-account-links"><button type="button" class="flow-link" data-do="receipts">Payment receipts</button><button type="button" class="flow-link" data-do="logout">Sign out</button></div>' : '');
    const token = show(original ? 'Edit profile' : 'Create your profile', formHtml);
    const form = find('form');
    form.elements.pickOptIn.checked = original?.pickOptIn === true;
    for (const key of ['name','handle','bio','slogan','course','year','instagram','linkUrl','linkLabel','frame']) {
      let value = original?.[key] ?? '';
      if (key === 'name' && !original) value = session.user.name || '';
      if (key === 'frame') {
        value ||= 'classic';
        if (![...form.elements.frame.options].some(option => option.value === value)) {
          form.elements.frame.add(new Option(value, value));
        }
      }
      form.elements[key].value = value;
    }
    if (original && task) form.elements.namedItem(task.field)?.focus();
    let avatar = original?.avatar || '';
    let photo;
    let photoRequest = 0;
    let reading = false;
    const save = form.querySelector('[type=submit]');
    function previewFrame() {
      const initials = form.elements.name.value.trim().split(/\s+/).slice(0,2)
        .map(word => Array.from(word)[0] || '').join('').toUpperCase();
      find('[data-initials]').textContent = initials || '@';
      find('[data-frame-sample]').dataset.frame = form.elements.frame.value;
    }
    previewFrame();
    form.elements.name.addEventListener('input', previewFrame);
    form.elements.frame.addEventListener('change', previewFrame);
    function preview(url) {
      const img = find('[data-preview]');
      if (url) img.src = url;
      else img.removeAttribute('src');
      img.hidden = !url;
      find('[data-do="remove-photo"]').hidden = !url;
    }
    preview(avatar);
    function chooseExisting(url) {
      photoRequest++;
      photo = undefined;
      avatar = url;
      reading = false;
      save.disabled = false;
      form.elements.photo.value = '';
      preview(url);
    }
    on('remove-photo', () => chooseExisting(''));
    on('account-photo', () => chooseExisting(session.user.avatar));
    form.elements.photo.addEventListener('change', async () => {
      const file = form.elements.photo.files[0];
      if (!file) return;
      const request = ++photoRequest;
      reading = true;
      save.disabled = true;
      setError('');
      try {
        const nextPhoto = await squarePhoto(file);
        if (active(token) && request === photoRequest) { photo = nextPhoto; preview(photo.preview); }
      } catch (error) { if (active(token) && request === photoRequest) setError(error.message); }
      finally { if (active(token) && request === photoRequest) { reading = false; save.disabled = false; } }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled || reading) return;
      save.disabled = true;
      save.setAttribute('aria-busy', 'true');
      setError('');
      try {
        const data = Object.fromEntries(new FormData(form));
        delete data.photo;
        data.pickOptIn = form.elements.pickOptIn.checked;
        if (photo) {
          const uploaded = await api('/api/me/avatar', {method:'POST', headers:{'Content-Type':'image/jpeg'},body:photo.jpeg});
          avatar = uploaded.url;
          photo = undefined;
        }
        const saved = await api('/api/me/profile', {method:'PUT', json:{ ...data, avatar }});
        const updated = {...session, profile:saved.profile ?? saved};
        await refresh();
        if (!active(token)) return;
        if (task) await earnView(intent, updated, true);
        else if (!original && ['buy','cosmetic','report','receipts'].includes(intent.type)) await dispatch(intent, updated);
        else {
          dismiss();
          if (original && original.handle !== updated.profile.handle && location.pathname === '/u/' + original.handle) {
            navigate('/u/' + encodeURIComponent(updated.profile.handle));
          }
        }
      } catch (error) { if (active(token)) { setError(error.message); save.disabled = false; save.removeAttribute('aria-busy'); } }
    });
    on('receipts', () => receiptsView(session));
    on('logout', signOut);
  }

  async function receiptsView(session) {
    const token = show('Payment receipts', progress('Loading your receipts…'), 'loading');
    try {
      const {orders, shopOrders = []} = await api('/api/me/receipts');
      if (!active(token)) return;
      const rows = orders.map(item => '<li><strong>' + esc(rupees(item.amountPaise)) + ' · ' +
        esc(item.packId ? xpText(item.xp) : 'Rank #' + item.rank) + ' · ' +
        esc(statusText[item.status] || item.status) + '</strong>' +
        (item.refundedPaise > 0 ? '<span class="flow-note">Refunded ' + rupees(item.refundedPaise) + '</span>' : '') +
        '<span class="flow-note">' + esc(dateTime(item.settledAt || item.at)) + ' · Order ' + esc(item.id) + '</span>' +
        (['pending','refund_pending'].includes(item.status) ? '<button type="button" class="flow-link" data-check-order="' +
          esc(item.id) + '">Check payment status</button>' : '') + '</li>').join('');
      const cosmetics = shopOrders.map(item => '<li><strong>' + esc(item.itemName) + ' · ' + rupees(item.amountPaise) +
        ' · ' + esc({ pending:'Awaiting payment', paid:'Paid', canceled:'Canceled', refunded:'Refunded' }[item.status]) +
        '</strong><span class="flow-note">' + esc(dateTime(item.updatedAt)) + ' · Order ' + esc(item.id) + '</span></li>').join('');
      show('Payment receipts', '<div class="flow-stack">' + (rows ? '<h3>XP sales</h3><ul class="flow-history">' + rows + '</ul>' : '') +
        (cosmetics ? '<h3>Shop orders</h3><ul class="flow-history">' + cosmetics + '</ul>' : '') +
        (!rows && !cosmetics ? '<p class="flow-body">Your XP sales and shop orders will appear here.</p>' : '') +
        (session.profile ? secondary('Back to profile','back') : secondary('Done','done')) + '</div>');
      on('back', () => editor(session, {type:'edit'}));
      on('done', dismiss);
      for (const button of dialog.querySelectorAll('[data-check-order]')) {
        button.addEventListener('click', () => inspect({ id:button.dataset.checkOrder, userId:session.user.id }, session));
      }
    } catch (error) { if (active(token)) issue('Payment receipts', error, () => receiptsView(session)); }
  }

  function reportView(intent) {
    const token = show('Report @' + intent.handle, '<form class="flow-stack"><label class="flow-field">Reason<textarea name="reason" required maxlength="500" rows="3"></textarea></label>' +
      errBox + '<button class="flow-action flow-main" type="submit">Send report</button></form>');
    const form = find('form');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('[type=submit]');
      if (button.disabled) return;
      button.disabled = true;
      button.setAttribute('aria-busy','true');
      try {
        await send('/api/reports', {handle:intent.handle, reason:form.elements.reason.value.trim()});
        if (active(token)) {
          show('Report received', '<div class="flow-stack"><p class="flow-body">The moderator can now review this profile.</p>' + secondary('Done','done') + '</div>', 'received');
          on('done', dismiss);
        }
      } catch (error) { if (active(token)) { setError(error.message); button.disabled = false; button.removeAttribute('aria-busy'); } }
    });
  }

  async function previewNameplate(id, profile) {
    const token = show('Nameplate preview', progress('Loading preview…'), 'loading');
    try {
      const {items} = await api('/api/shop');
      if (!active(token)) return;
      const item = items.find(entry => entry.id === id && entry.category === 'nameplate');
      if (!item) throw new Error('This nameplate is unavailable.');
      show(item.name, '<div class="flow-stack">' + nameplatePreview(profile,item.id,item.art) +
        '<p class="flow-body">' + esc(item.description) + '</p>' + secondary('Done','done') + '</div>', 'nameplate-preview');
      on('done', dismiss);
    } catch (error) { if (active(token)) issue('Nameplate preview',error); }
  }

  async function cosmeticView(intent) {
    const loading = show('Cosmetics shop', progress('Loading this item…'), 'loading');
    try {
      const { items, instructions } = await api('/api/shop');
      if (!active(loading)) return;
      const item = items.find(entry => entry.id === intent.itemId);
      if (!item) throw new Error('This item is unavailable.');
      const path = '/api/me/shop/' + encodeURIComponent(item.id) + '/';
      const change = async (action, token) => {
        try {
          if (action === 'cancel' && item.pendingOrder) {
            await send('/api/me/shop-orders/' + encodeURIComponent(item.pendingOrder.id) + '/cancel');
          } else if (action === 'buy') {
            await send(path + 'order', { amountPaise:item.amountPaise });
          } else {
            await send(path + action);
          }
          await refresh();
          if (!active(token)) return;
          const title = { buy:'Order placed', cancel:'Order canceled', equip:'Item equipped', remove:'Item removed' }[action];
          const message = {
            buy:item.plan ? 'Your video library updates after Admin verifies payment. Track the order in Payment receipts.' :
              'You can follow this order in Payment receipts. The item unlocks after Admin verifies payment.',
            cancel:'You can place a new order from the shop.',
            equip:item.name + ' is now equipped.',
            remove:item.name + ' is back in your collection.',
          }[action];
          show(title, '<div class="flow-stack"><p class="flow-body">' + esc(message) + '</p>' +
            primary('Done','done') + '</div>');
          on('done', dismiss);
        } catch (error) { if (active(token)) issue('Cosmetics shop', error, () => cosmeticView(intent)); }
      };
      if (intent.action === 'equip' || intent.action === 'remove') return change(intent.action, loading);
      if (intent.action === 'cancel') {
        if (!item.pendingOrder) throw new Error('This order is already settled.');
        const token = show('Cancel order', '<div class="flow-stack"><p class="flow-body">Cancel your order for ' +
          esc(item.name) + '?</p>' + primary('Cancel order','confirm') + secondary('Keep order','done') + '</div>');
        on('done', dismiss);
        on('confirm', event => {
          event.currentTarget.disabled = true;
          void change('cancel', token);
        });
        return;
      }
      if (item.owned) throw new Error('This item is already in your collection.');
      if (item.pendingOrder) throw new Error('Your order is awaiting payment.');
      const token = show('Order ' + item.name, '<div class="flow-stack"><div class="flow-quote"><span>Price</span><strong>' +
        rupees(item.amountPaise) + '</strong></div>' + (item.plan ? '<p class="flow-body">' + item.plan.slots +
        ' saved clips, up to ' + item.plan.seconds + ' seconds each. Use them on your nameplate and banner.</p>' : '') + '<p class="flow-body payment-copy">' +
        esc(instructions || 'Place your order now. DoomSlayers will announce how to pay.') + '</p>' +
        primary('Place order','confirm') + '</div>');
      on('confirm', event => {
        if (event.currentTarget.disabled) return;
        event.currentTarget.disabled = true;
        void change('buy', token);
      });
    } catch (error) { if (active(loading)) issue('Cosmetics shop', error, () => cosmeticView(intent)); }
  }

  async function requestCheckout(packId, userId) {
    const previous = recall(attemptKey);
    const attempt = previous?.userId === userId && previous.packId === packId ? previous :
      { id:crypto.randomUUID(), packId, userId };
    remember(attemptKey, attempt);
    const { order, checkout } = await send('/api/orders', { packId, attemptId:attempt.id });
    const pending = { id:order.id, userId, xp:order.xp, checkout, confirmation:checkout ? null : {} };
    if (recall(attemptKey)?.id === attempt.id) {
      if (order.status === 'pending') remember(orderKey, pending);
      remember(attemptKey, null);
    }
    return { order, pending };
  }

  async function buyView(intent, session) {
    const loading = show('Buy XP', progress('Loading your XP pack…'), 'loading');
    try {
      if (openingOrder) await openingOrder.catch(() => {});
      if (!active(loading)) return;
      const unfinished = recall(orderKey);
      if (unfinished?.userId === session.user.id) return inspect(unfinished, session, Boolean(unfinished.confirmation));
      const { packs } = await currentXp();
      if (!active(loading)) return;
      const pack = packs.find(item => item.id === intent.packId);
      if (!pack) throw new Error('Choose a pack from the XP page.');
      const payment = rupees(pack.amountPaise);
      const modeNote = { demo:'This preview uses simulated payments.', 'razorpay-test':'Razorpay test checkout.' }[session.paymentMode];
      const token = show('Buy ' + xpText(pack.xp), '<div class="flow-stack">' +
        '<p class="flow-body">Your XP will appear on your profile after payment is confirmed.</p>' +
        '<div class="flow-quote"><span>Payment amount</span><strong>' + payment + '</strong></div>' +
        (modeNote ? '<p class="flow-note flow-mode">' + modeNote + '</p>' : '') +
        errBox + primary('Pay ' + payment, 'purchase') + '</div>');
      on('purchase', async event => {
        const button = event.currentTarget;
        if (button.disabled) return;
        button.disabled = true;
        button.textContent = 'Opening checkout…';
        button.setAttribute('aria-busy', 'true');
        setError('');
        const request = requestCheckout(pack.id, session.user.id);
        openingOrder = request;
        try {
          const { order, pending } = await request;
          if (!active(token)) return;
          if (order.status !== 'pending') outcome(pending, order, session);
          else if (pending.checkout) await gateway(pending, session);
          else await inspect(pending, session, true);
        } catch (error) {
          if (!active(token)) return;
          button.disabled = false;
          button.textContent = 'Pay ' + payment;
          button.removeAttribute('aria-busy');
          setError(error.message);
        } finally {
          if (openingOrder === request) openingOrder = undefined;
        }
      });
    } catch (error) {
      if (active(loading)) issue('Buy XP', error, () => buyView(intent, session));
    }
  }

  async function earnView(intent, session, afterEdit = false) {
    const token = show('Earn XP', progress('Checking your task…'), 'loading');
    try {
      const { tasks, xp } = await currentXp();
      if (!active(token)) return;
      const task = tasks.find(item => item.id === intent.taskId);
      if (!task) throw new Error('Choose a task from the XP page.');
      const edit = () => editor(session, { ...intent, task });
      if (task.status === 'todo') {
        if (!afterEdit) return edit();
        show(task.title, '<div class="flow-stack"><p class="flow-body">' + esc(task.description) +
          '</p>' + primary('Edit profile', 'edit') + '</div>');
        on('edit', edit);
        return;
      }
      let result = { awarded:false, totalXp:xp };
      if (task.status === 'ready') {
        result = await send('/api/me/tasks/' + encodeURIComponent(task.id) + '/collect');
        await refresh();
      }
      if (!active(token)) return;
      show(result.awarded ? '+' + xpText(result.xp) + ' earned' : 'XP already collected',
        '<div class="flow-stack"><p class="flow-body">' + esc(task.title) + ' ✓</p>' +
        '<div class="flow-quote"><span>Total XP</span><strong>' + xpText(result.totalXp) + '</strong></div>' +
        primary('Done', 'done') + '</div>', result.awarded ? 'reward' : 'receipt');
      on('done', dismiss);
    } catch (error) {
      if (active(token)) issue('Earn XP', error, () => earnView(intent, session, afterEdit));
    }
  }

  async function gateway(pending, session) {
    const token = show('Razorpay checkout', progress('Opening your payment…'), 'loading');
    try {
      const {order} = await api('/api/orders/' + encodeURIComponent(pending.id));
      if (!active(token)) return;
      if (order.status !== 'pending') return outcome(pending, order, session);
      await loadCheckout();
      if (!active(token)) return;
      let completed = false;
      const hosted = new window.Razorpay({
        key:pending.checkout.keyId, order_id:pending.checkout.id, amount:pending.checkout.amountPaise,
        currency:pending.checkout.currency, name:'Spotlight', description:pending.xp ? 'UPES Spotlight · ' + xpText(pending.xp) : 'UPES Spotlight order',
        prefill:{name:session.profile?.name || ''}, theme:{color:'#a779f6'},
        handler: result => {
          completed = true;
          pending.confirmation = {razorpay_order_id:result.razorpay_order_id,
            razorpay_payment_id:result.razorpay_payment_id, razorpay_signature:result.razorpay_signature};
          remember(orderKey, pending);
          inspect(pending, session, true);
        },
        modal:{ondismiss:() => { if (!completed) inspect(pending, session); }},
      });
      // The hosted iframe must receive focus outside our native modal's top layer.
      dismiss();
      try { hosted.open(); }
      catch (error) { recoverOrder(pending, session, error); }
    } catch (error) { if (active(token)) recoverOrder(pending, session, error); }
  }

  function recoverOrder(pending, session, error) {
    show('Check your order', '<div class="flow-stack"><p class="flow-body" role="alert">' + esc(error.message) + '</p>' +
      '<p class="flow-note">Order ' + esc(pending.id) + '</p>' + primary('Check payment status', 'check') +
      (pending.checkout && !pending.confirmation ? secondary('Continue checkout','continue') : '') + '</div>');
    on('check', () => inspect(pending, session, Boolean(pending.confirmation)));
    on('continue', () => gateway(pending, session));
  }

  async function inspect(pending, session, confirm = false) {
    const token = show('Checking payment', progress('Checking this order…'), 'loading');
    const path = '/api/orders/' + encodeURIComponent(pending.id);
    try {
      const response = confirm && pending.confirmation ? await send(path + '/confirm', pending.confirmation) : await api(path);
      if (active(token)) outcome(pending, response.order, session);
      else if (response.order.status === 'credited') await refresh();
    } catch (error) { if (active(token)) recoverOrder(pending, session, error); }
  }

  function outcome(pending, order, session) {
    const delivered = ['credited','placed'].includes(order.status);
    const terminal = delivered || ['refunded','partially_refunded'].includes(order.status);
    const awaitingGateway = pending.checkout && !pending.confirmation && order.status === 'pending';
    if ((terminal || order.status === 'refund_pending') && recall(orderKey)?.id === pending.id) remember(orderKey, null);
    const title = {credited:'+' + xpText(order.xp) + ' added', placed:'Payment received', refunded:'Payment refunded',
      partially_refunded:'Payment partially refunded', refund_pending:'Refund in progress',
      pending:awaitingGateway ? 'Checkout paused' : 'Payment pending'}[order.status] || 'Payment status';
    const copy = {credited:'Your XP total is updated on your profile and the leaderboard.',
      placed:'Your earlier purchase is in Payment receipts.',
      refunded:'Your payment was refunded in full.',
      partially_refunded:'Your XP total reflects the refunded portion of this pack.',
      refund_pending:'Your full refund is being processed.',
      pending:awaitingGateway ? 'You can continue this checkout using the same order.' : 'Your order is awaiting confirmation.'}[order.status] || '';
    const token = show(title, '<div class="flow-stack"><p class="flow-body">' + esc(copy) + '</p>' +
      '<div class="flow-quote"><span>Payment amount</span><strong>' + esc(rupees(order.amountPaise)) + '</strong></div>' +
      (order.refundedPaise > 0 ? '<p class="flow-note">Refunded ' + rupees(order.refundedPaise) + '</p>' : '') +
      '<p class="flow-note flow-order-reference">Order ' + esc(order.id) + '</p>' +
      (terminal ? primary('Done', 'done') + secondary('Payment receipts','receipts') :
        (awaitingGateway ? primary('Continue checkout','continue') : '') + secondary('Check payment status','check') +
        (awaitingGateway ? '<button class="flow-link" type="button" data-do="leave">Leave this checkout</button>' : '')) + '</div>',
      delivered ? 'reward' : 'receipt');
    if (terminal) Promise.resolve(refresh()).catch(() => {});
    on('done', dismiss);
    on('receipts', () => receiptsView(session));
    on('continue', () => gateway(pending, session));
    on('check', () => inspect(pending, session, order.status === 'pending' && Boolean(pending.confirmation)));
    on('leave', () => { remember(orderKey, null); dismiss(); });
    if (!terminal && !awaitingGateway) {
      let checks = 0;
      const check = async () => {
        if (!active(token) || ++checks > 6) return;
        try {
          const {order:latest} = await api('/api/orders/' + encodeURIComponent(pending.id));
          if (!active(token)) return;
          if (latest.status !== order.status) return outcome(pending, latest, session);
        } catch { /* The visible status action remains available. */ }
        if (active(token)) setTimeout(check, 2500);
      };
      setTimeout(check, 1800);
    }
  }

  async function signOut() {
    const token = show('Signing out', progress('Signing out of this device…'), 'loading');
    try {
      await send('/api/auth/logout');
      remember(intentKey, null);
      remember(orderKey, null);
      remember(attemptKey, null);
      if (active(token)) dismiss();
      await refresh();
    } catch (error) { if (active(token)) issue('Sign out', error, signOut); }
  }

  function dispatch(intent, session) {
    switch (intent.type) {
      case 'buy': return buyView(intent, session);
      case 'cosmetic': return cosmeticView(intent);
      case 'earn': return earnView(intent, session);
      case 'report': return reportView(intent);
      case 'receipts': return receiptsView(session);
      case 'login': dismiss(); return;
      default: return editor(session, {type:'edit'});
    }
  }

  async function resume() {
    let intent = recall(intentKey);
    const pending = recall(orderKey);
    const url = new URL(location.href);
    if (url.searchParams.get('signin') === 'retry') {
      url.searchParams.delete('signin');
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
      intent = {...(intent || {type:'login'}), retry:true};
    }
    if (!intent && !pending) return;
    if (intent) {
      remember(intentKey, null);
      if (intent.type === 'claim') return navigate('/xp#packs');
      return begin(intent);
    }
    try {
      const session = await currentSession();
      if (session.user?.id === pending.userId) return inspect(pending, session, Boolean(pending.confirmation));
      remember(orderKey, null);
    } catch (error) { issue('Check your order', error, resume); }
  }

  return {
    login:() => begin({type:'login'}), edit:() => begin({type:'edit'}),
    buy:packId => begin({type:'buy', packId}), earn:taskId => begin({type:'earn', taskId}),
    cosmetic:(itemId, action) => begin({type:'cosmetic', itemId, action}),
    previewNameplate,
    receipts:() => begin({type:'receipts'}), report:handle => begin({type:'report', handle}),
    signOut, resume,
  };
}
