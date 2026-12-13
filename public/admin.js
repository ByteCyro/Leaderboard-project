import { esc, price, xp, profilePath } from './format.js';
import { campaignLabel, indiaTime } from './pages.js';
import { artworkLayer, badge, rankBorder } from './cosmetics.js';

const sections = { run:'Overview', payments:'XP sales', shop:'Shop', appearance:'Appearance', students:'Students', inbox:'Inbox', activity:'Activity' };
const activityLabels = {
  campaign:'Saved campaign dates', xp_sale:'Recorded XP sale', xp_refund:'Recorded XP refund', instructions:'Updated payment instructions',
  catalog:'Updated shop listing', shop_item:'Saved shop item', milestone:'Saved milestone badge', rank_border:'Saved rank border',
  shop_pay:'Confirmed shop payment', shop_refund:'Recorded shop refund', shop_cancel:'Canceled shop order',
  contact_open:'Reopened message', contact_resolved:'Resolved message', payout:'Recorded prize payout',
  profile_hide:'Hid profile', profile_restore:'Restored profile or dismissed report', campus_pick:'Updated Campus Pick',
};
const shopStatus = { pending:'Awaiting payment', paid:'Paid', canceled:'Canceled', refunded:'Refunded' };
const productTypes = { avatar:'Avatar', frame:'Avatar frame', banner:'Profile banner', nameplate:'Nameplate', background:'Profile background', badge:'Shop badge' };
const productType = category => productTypes[category] || 'Video perk';
const when = at => indiaTime.format(at) + ' IST';
const empty = message => `<p class="admin-empty">${message}</p>`;
const title = (heading, text = '') => `<div class="admin-section-heading"><h2>${heading}</h2>${text ? `<p>${text}</p>` : ''}</div>`;
const input = (name,label,attributes = '') => `<label>${label}<input name="${name}" ${attributes}></label>`;
const select = (name,label,options) => `<label>${label}<select name="${name}">${options}</select></label>`;
const option = (value,label,selected = false) => `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
const currencyInput = (name,label,value = '') => input(name,label,`inputmode="decimal" data-paise required value="${esc(value)}"`);
const reference = label => input('reference',label,'required maxlength="160"');
const form = (path, fields, label, feedback = '', uploads = false) => `<form class="admin-form" data-admin-post="${path}" data-feedback="${esc(feedback)}"${uploads ? ' data-admin-artwork' : ''}>
  ${fields}<button type="submit" class="button button-ink">${label}</button></form>`;
const action = (path,body,label) => `<button type="button" class="button button-outline" data-admin-action="${path}"
  data-fields="${esc(JSON.stringify(body))}">${label}</button>`;
const display = (number, label) => `<div><dt>${label}</dt><dd>${number}</dd></div>`;
const note = text => `<p class="admin-note">${text}</p>`;
const check = (name,label,selected) => `<label class="admin-check"><input type="checkbox" name="${name}"${selected ? ' checked' : ''}> ${label}</label>`;
const numberInput = (name,label,value,min,max) => input(name,label,`type="number" step="1" min="${min}"${max === undefined ? '' : ` max="${max}"`} required value="${esc(value)}"`);
const imageInput = (required, existing) => input('artwork',existing ? 'Replace artwork' : 'Artwork file',
  `type="file" accept="image/png,image/webp,image/gif,image/jpeg"${required ? ' required' : ''}`);
const createKey = () => `<input type="hidden" name="creationKey" value="${crypto.randomUUID()}">`;
const formatNote = 'Upload PNG, WebP, GIF or JPEG up to 5 MiB and 4,096 pixels on either side.';
const jump = (id,label) => `<button type="button" class="text-button" data-admin-jump="${id}">${label}</button>`;
const searchForm = (section, label, query) => `<form class="admin-form" data-admin-search="${section}">
  ${input('q',label,`type="search" maxlength="64" value="${esc(query)}"`)}
  <button type="submit" class="button button-ink">Search</button></form>`;

async function api(path = '', fields) {
  const options = { cache:'no-store', credentials:'same-origin' };
  if (fields) {
    options.method = 'POST';
    options.headers = { 'X-Spotlight-Request':'1' };
    if (fields instanceof FormData) options.body = fields;
    else {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(fields);
    }
  }
  const response = await fetch('/api/admin' + path,options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(body.error || 'Admin tools are temporarily unavailable.'), {
      status:response.status, code:body.code,
    });
  }
  return body;
}

const adminUrl = () => '/admin' + location.hash;
const signInAgain = () => '/auth/google?reauth=1&returnTo=' + encodeURIComponent(adminUrl());

function showAdminError(element, error) {
  element.textContent = error.message;
  let destination, label;
  if (error.code === 'REAUTH_REQUIRED') {
    destination = signInAgain();
    label = 'Sign in again';
  } else if (error.code === 'MFA_REQUIRED') {
    destination = '/admin/verify' + location.hash;
    label = 'Verify authenticator';
  } else if (error.status === 401) {
    destination = adminUrl();
    label = 'Return to admin sign-in';
  }
  if (destination) {
    const link = document.createElement('a');
    link.href = destination;
    link.textContent = label;
    element.append(' ', link);
  }
}

export async function mountAdminVerification(root) {
  root.innerHTML = `<main id="main-content" class="admin-page page-width" tabindex="-1">
    <a href="/" class="back-link">← Campus board</a>
    <h1>Administrator verification<span class="heading-period">.</span></h1>
    <section class="admin-content" data-verification></section>
    <p class="utility-note admin-status" role="status" data-admin-status>Loading verification…</p>
  </main>`;
  const status = root.querySelector('[data-admin-status]');
  const panel = root.querySelector('[data-verification]');
  try {
    const { enrolled, recentSignin } = await api('/verification');
    if (!enrolled && !recentSignin) {
      showAdminError(status, Object.assign(new Error('Sign in again to set up your authenticator.'), { code:'REAUTH_REQUIRED' }));
      return;
    }
    const setup = !enrolled ? await api('/verification/enroll', {}) : null;
    panel.innerHTML = (setup ? `<p>In your authenticator app, add a time-based account named Spotlight and enter this setup key.</p>
      <p><code>${esc(setup.secret)}</code></p>` : '<p>Enter the six-digit code for Spotlight from your authenticator app.</p>') +
      `<form class="admin-form">${input('code','Authenticator code','inputmode="numeric" autocomplete="one-time-code" required pattern="[0-9]{6}" maxlength="6"')}
      <button type="submit" class="button button-ink">Verify</button></form>`;
    const form = panel.querySelector('form');
    status.textContent = '';
    form.elements.code.focus();
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button');
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = 'Verifying…';
      try {
        await api('/verification/verify', { code:form.elements.code.value.trim() });
        location.replace(adminUrl());
      } catch (error) {
        showAdminError(status, error);
        form.elements.code.select();
        button.disabled = false;
      }
    });
  } catch (error) { showAdminError(status, error); }
}

function readForm(form) {
  const fields = {};
  for (const input of form.elements) {
    if (!input.name || input.type === 'file') continue;
    if (input.hasAttribute('data-paise')) {
      const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.value.trim());
      const amount = match && Number(match[1] + (match[2] || '').padEnd(2,'0'));
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Enter a positive rupee amount with up to two decimal places.');
      fields[input.name] = amount;
    } else if (input.type === 'checkbox') fields[input.name] = input.checked;
    else if (input.name === 'rank' || input.type === 'number') fields[input.name] = Number(input.value);
    else fields[input.name] = input.value;
  }
  return fields;
}

function artworkForm(source) {
  const fields = readForm(source);
  const file = source.elements.artwork.files[0];
  if (!file) return fields;
  if (file.size > 5 * 1024 ** 2) throw new Error('Artwork must be 5 MiB or smaller.');
  const data = new FormData();
  data.set('fields',JSON.stringify(fields));
  data.set('artwork',file);
  return data;
}

function runPanel(data) {
  const { funds, payouts } = data;
  const editable = ['unscheduled','scheduled'].includes(funds.campaignStatus);
  const paid = payouts.reduce((sum, payout) => sum + payout.amountPaise, 0);
  const left = funds.prizePoolPaise - paid;
  const winners = funds.winners.map(winner => {
    const amount = payouts.filter(entry => entry.rank === winner.rank).reduce((sum, entry) => sum + entry.amountPaise, 0);
    return `<li class="admin-line"><strong>#${winner.rank} · ${esc(winner.name)}</strong><span>${xp(winner.xp)} XP</span>
      <span>${price(amount)} paid</span></li>`;
  }).join('');
  const payoutForm = left > 0 && winners ? form('/payouts', select('rank','Winner',
    funds.winners.map(winner => option(winner.rank,'#' + winner.rank + ' · ' + winner.name)).join('')) +
    currencyInput('amountPaise','Paid amount in INR') + reference('Private payout reference'), 'Record paid prize', 'Prize payout recorded.') : '';
  const log = payouts.map(entry => `<li class="admin-line"><strong>#${entry.rank} · ${price(entry.amountPaise)}</strong>
    <span>${when(entry.at)}</span><span class="admin-ref">${esc(entry.reference)}</span></li>`).join('');
  return `${title('One-month run',esc(campaignLabel(funds)))}
    ${editable ? form('/campaign',input('startDate','Start date (IST)',`type="date" required value="${esc(funds.startDate)}"`),
      'Save start date','Run dates saved.') : ''}
    <div class="admin-segment">${title('Prize payouts','Record the amount and reference after each external payout.')}
      ${funds.campaignStatus !== 'closed' ? empty('Final winners appear when the run closes.') :
        winners ? `<dl class="admin-totals">${display(price(paid),'Paid')}${display(price(Math.abs(left)),left < 0 ? 'Paid above current reward' : 'Remaining')}</dl>
          <ul class="admin-lines">${winners}</ul>${payoutForm}${log ? `<h3>Payout history</h3><ul class="admin-lines">${log}</ul>` : ''}` :
          empty('No winners were recorded at the close.')}</div>`;
}

function paymentPanel(data) {
  const rows = data.sales.map(sale => `<li class="admin-line"><strong>@${esc(sale.handle)} · ${xp(sale.xp)} XP</strong>
    <span>${price(sale.amountPaise)}${sale.refundedPaise ? ' · ' + price(sale.refundedPaise) + ' refunded' : ''}${sale.real ? '' : ' · Practice'}</span>
    <span>${when(sale.at)}</span><span class="admin-ref">${esc(sale.reference)}</span></li>`).join('');
  const refunds = data.refunds.map(order => `<li class="admin-line">
    <strong>${price(order.refundedPaise || order.amountPaise)} refunded</strong>
    ${order.packId ? `<span>${xp(order.xp)} XP pack</span>` : ''}
    <span>${when(order.settledAt || order.at)}</span><span class="admin-ref">Order ${esc(order.id)}</span></li>`).join('');
  return `${title('Payment instructions','These instructions appear in the shop and on the XP page during the run.')}
    ${form('/payment-instructions',`<label class="admin-wide">Public instructions<textarea name="instructions" rows="3" maxlength="800"
      placeholder="Add the team’s payment instructions when ready">${esc(data.instructions)}</textarea></label>`,'Save instructions','Payment instructions saved.')}
    <div class="admin-segment">${title(data.realSales ? 'Record an XP sale' : 'Record a practice XP sale',
      data.realSales ? 'Enter the sale after verifying receipt of the external payment.' : 'Practice entries credit XP on this board and stay out of public funds.')}
      ${data.funds.campaignStatus === 'active' ? form('/sales',
        input('handle','Student username','required placeholder="@username"') + select('packId','XP pack',
          data.packs.map(pack => option(pack.id,xp(pack.xp) + ' XP · ' + price(pack.amountPaise))).join('')) +
          reference('Private payment reference'),'Record sale','XP sale recorded.') : empty('Sales can be recorded during the one-month run.')}</div>
    <div class="admin-segment">${title('Recent XP sales')}
      ${rows ? `<ul class="admin-lines">${rows}</ul>` : empty('No XP sales recorded yet.')}</div>
    <div class="admin-segment">${title('XP refunds')}
      ${rows ? form('/sales/refund',reference('XP sale reference') + currencyInput('refundedPaise','Total refunded to date in INR'),
        'Record refund','XP refund recorded.') : ''}
      ${refunds ? `<ul class="admin-lines">${refunds}</ul>` : empty('No XP refunds recorded yet.')}</div>`;
}

function shopItemForm(item) {
  const path = '/shop/items' + (item ? '/' + item.id : '');
  const category = item ? '' : createKey() + select('category','Item type',Object.entries(productTypes).map(([key,label]) => option(key,label)).join(''));
  return form(path,category + input('name','Item name',`required maxlength="64" value="${esc(item?.name)}"`) +
    currencyInput('amountPaise','Price in INR',item ? item.amountPaise / 100 : '') + check('active','Listed in Shop',item?.active ?? true) +
    `<label class="admin-wide">Description<textarea name="description" maxlength="240" rows="2">${esc(item?.description)}</textarea></label>` +
    imageInput(!item,item?.art) + (item?.art && !item.id.startsWith('custom-') ? check('removeArtwork','Use original artwork',false) : ''),
    item ? 'Save item' : 'Add shop item',item ? 'Shop item updated.' : 'Shop item added.',true);
}

function shopPanel(data, query) {
  const items = new Map(data.catalog.map(item => [item.id,item]));
  const catalog = data.catalog.map(item => `<details class="admin-card admin-editor" data-admin-editor="${esc(item.id)}">
    <summary><span><strong>${esc(item.name)}</strong><small>${productType(item.category)} · ${price(item.amountPaise)} · ${item.active ? 'Listed' : 'Unlisted'}</small></span></summary>
    ${artworkLayer(item.art,'admin-artwork')}${item.category === 'perk' ? form('/shop/catalog/' + item.id,
      currencyInput('amountPaise','Price in INR',item.amountPaise / 100) + check('active','Listed in Shop',item.active),
      'Save listing','Listing updated.') : shopItemForm(item)}</details>`).join('');
  const rows = data.shopOrders.map(order => {
    const path = '/shop/orders/' + order.id;
    const item = items.get(order.itemId);
    return `<article class="admin-card" data-order-status="${order.status}">
      <div class="admin-card-title"><h3>${esc(item?.name || order.itemId)} · ${price(order.amountPaise)}</h3><span>${shopStatus[order.status]}</span></div>
      ${note((item ? productType(item.category) : 'Shop item') + ' · @' + esc(order.handle) + ' · ' + when(order.updatedAt))}
      ${note('Order ' + esc(order.id))}
      ${order.paymentReference ? note('Payment reference · ' + esc(order.paymentReference)) : ''}
      ${order.refundReference ? note('Refund reference · ' + esc(order.refundReference)) : ''}
      ${order.status === 'pending' ? `<div class="admin-operations">
        ${form(path + '/pay',reference('Verified payment reference'),data.realSales ? 'Confirm payment' : 'Confirm practice payment','Shop payment recorded.')}
        ${action(path + '/cancel',{},'Cancel order')}</div>` : ''}
      ${order.status === 'paid' ? form(path + '/refund',reference('Verified refund reference'),'Record full refund','Shop refund recorded.') : ''}
    </article>`;
  }).join('');
  return `<nav class="admin-jump-links" aria-label="Shop tools">${jump('admin-add-item','Add item')}${jump('admin-shop-catalog','Catalog')}${jump('admin-shop-orders','Orders')}</nav>
    <div id="admin-add-item" tabindex="-1">${title('Add a shop item',formatNote)}${shopItemForm()}
    <details class="admin-format-guide"><summary>Recommended artwork sizes</summary>
      <dl><dt>Avatar image</dt><dd>512 × 512 px, cropped to a circle</dd>
        <dt>Avatar frame</dt><dd>512 × 512 px with a transparent centre</dd>
        <dt>Profile banner</dt><dd>1,200 × 960 px with room for profile text</dd>
        <dt>Nameplate</dt><dd>1,200 × 340 px with the artwork on the right</dd>
        <dt>Profile background</dt><dd>900 × 1,125 px</dd>
        <dt>Badge</dt><dd>128 × 128 px, with a transparent background</dd></dl></details></div>
    <div class="admin-segment" id="admin-shop-catalog" tabindex="-1">${title('Catalog','Open an item to edit it. Unlist items to close new orders. Existing orders keep their quoted price.')}
      <div class="admin-grid admin-catalog">${catalog}</div></div>
    <div class="admin-segment" id="admin-shop-orders" tabindex="-1">${title('Shop orders','Verify INR payments before unlocking items. Record a refund after returning the payment.')}
      ${searchForm('shop','Search by order ID or username',query)}
      ${rows ? `<div class="admin-order-list">${rows}</div>` : empty(query ? 'No matching shop orders.' : 'New shop orders will appear here.')}</div>`;
}

function milestoneForm(item) {
  const path = '/appearance/milestones' + (item ? '/' + item.id : '');
  return form(path,(item ? '' : createKey()) + input('name','Badge name',`required maxlength="64" value="${esc(item?.name)}"`) +
    numberInput('xp','XP required',item?.xp,1) + check('enabled','Available as a milestone',item?.enabled ?? true) +
    imageInput(!item,item?.art) + (item?.art ? check('removeArtwork','Use badge symbol',false) : ''),
    item ? 'Save badge' : 'Add milestone badge',item ? 'Milestone badge updated.' : 'Milestone badge added.',true);
}

function appearancePanel(data) {
  const {rankBorders,milestones} = data.appearance;
  const borders = rankBorders.map(border => `<article class="admin-card">
    <div class="admin-border-preview">${rankBorder({...border,enabled:true})}<strong>Rank ${border.rank}</strong><span data-border-state>${border.enabled ? 'On' : 'Off'}</span></div>
    ${form('/appearance/ranks/' + border.rank,check('enabled','Show on podium and leaderboard',border.enabled) +
      input('color','Border colour',`type="color" value="${esc(border.color)}"`) +
      select('stroke','Border style',['solid','dashed','dotted','double'].map(value => option(value,value,border.stroke === value)).join('')) +
      numberInput('thickness','Thickness (px)',border.thickness,1,16) + numberInput('glow','Glow (px)',border.glow,0,30) +
      numberInput('slice','Artwork slice (%)',border.slice,5,45) + imageInput(false,border.art) +
      (border.art ? check('removeArtwork','Remove border artwork',false) : ''),'Save rank ' + border.rank,'Rank border updated.',true)}</article>`).join('');
  const badges = milestones.map(item => `<details class="admin-card admin-editor" data-admin-editor="${esc(item.id)}">
    <summary>${badge(item)}<span><strong>${esc(item.name)}</strong><small>${xp(item.xp)} XP · ${item.enabled ? 'On' : 'Off'}</small></span></summary>
    ${milestoneForm(item)}</details>`).join('');
  return `<nav class="admin-jump-links" aria-label="Appearance tools">${jump('admin-rank-borders','Rank borders')}${jump('admin-milestones','Milestone badges')}</nav>
    <div id="admin-rank-borders" tabindex="-1">${title('Top 3 borders','Set each border independently for the podium cards and leaderboard rows.')}
    <p class="admin-note">Choose a colour and style or upload a 512 × 512 image with a transparent centre. The artwork slice controls how much of each edge to use. ${formatNote}</p>
    <div class="admin-appearance-list">${borders}</div></div>
    <div class="admin-segment" id="admin-milestones" tabindex="-1">${title('Milestone badges','These badges unlock automatically at your chosen XP totals. Use a 128 × 128 image.')}
      <p class="admin-note">${formatNote}</p>${milestoneForm()}<div class="admin-grid admin-catalog">${badges}</div></div>`;
}

function studentsPanel(data, students, query) {
  const rows = students.map(person => `<li class="admin-line"><div><strong>${esc(person.name)}</strong> <span>@${esc(person.handle)}</span></div>
    <span>${xp(person.xp)} XP${person.rank ? ' · #' + person.rank : ''}</span>
    ${person.hidden ? '' : `<a href="${esc(profilePath(person.handle))}">View profile</a>`}
    ${action('/moderate',{handle:person.handle,hidden:!person.hidden},person.hidden ? 'Restore' : 'Hide')}</li>`).join('');
  const reports = data.reports.map(report => `<article class="admin-card"><div class="admin-card-title"><h3>@${esc(report.handle)}</h3><span>${esc(report.status)}</span></div>
    ${note(when(report.at))}<p class="admin-message">${esc(report.reason)}</p>
    ${report.status === 'open' ? `<div class="admin-operations">${action('/moderate',{handle:report.handle,hidden:true},'Hide profile')}
      ${action('/moderate',{handle:report.handle,hidden:false},'Dismiss report')}</div>` :
      report.hidden ? action('/moderate',{handle:report.handle,hidden:false},'Restore profile') : ''}</article>`).join('');
  return `${title('Students')}
    ${searchForm('students','Search by username or name',query)}
    ${rows ? `<ul class="admin-lines">${rows}</ul>` : empty('No matching students.')}
    <div class="admin-segment">${title('Campus Pick',data.pick ? 'Currently featuring ' + esc(data.pick.name) + '.' : 'Feature a student who opted in.')}
      <div class="admin-operations">${form('/pick',input('handle','Student username','required placeholder="@username"'),'Feature student')}
        ${data.pick ? action('/pick',{handle:null},'Clear Campus Pick') : ''}</div></div>
    <div class="admin-segment">${title('Profile reports')}${reports || empty('No reports yet.')}</div>`;
}

function inboxPanel(data) {
  const cards = data.contacts.map(message => `<article class="admin-card">
    <div class="admin-card-title"><h3>${esc(message.subject)}</h3><span>${esc(message.status)}</span></div>
    ${note(esc(message.name) + ' · ' + when(message.at))}
    <p class="admin-message">${esc(message.message)}</p>
    <div class="admin-operations"><a class="button button-outline" href="mailto:${esc(encodeURIComponent(message.email).replace('%40','@'))}">Reply by email</a>
      ${action('/contact/' + message.id,{status:message.status === 'open' ? 'resolved' : 'open'},message.status === 'open' ? 'Mark resolved' : 'Reopen')}</div>
  </article>`).join('');
  return `${title('Contact inbox')}${cards || empty('New messages from the Contact page will appear here.')}`;
}

function activityPanel(data) {
  const rows = data.activity.map(entry => `<li class="admin-line"><strong>${esc(activityLabels[entry.action] || entry.action)}</strong>
    <span>${esc(entry.actor || 'Administrator')}</span><time datetime="${new Date(entry.at).toISOString()}">${when(entry.at)}</time></li>`).join('');
  return `${title('Admin activity')}${rows ? `<ul class="admin-lines">${rows}</ul>` : empty('No admin changes have been recorded.')}`;
}

export async function mountAdmin(root) {
  root.innerHTML = `<main id="main-content" class="admin-page page-width" tabindex="-1">
    <div class="admin-top"><a href="/" class="back-link">← Campus board</a><a href="/funds" class="back-link">Public funds ↗</a></div>
    <h1>Admin dashboard<span class="heading-period">.</span></h1>
    <dl class="admin-stats" data-admin-stats></dl>
    <div class="admin-toolbar"><nav class="admin-nav" aria-label="Admin sections" data-admin-nav></nav>
      <button type="button" class="button button-outline" data-admin-refresh>Refresh dashboard</button></div>
    <p class="utility-note admin-status" role="status" data-admin-status>Loading dashboard…</p>
    <section class="admin-content" data-admin-content></section>
  </main>`;
  const status = root.querySelector('[data-admin-status]');
  const content = root.querySelector('[data-admin-content]');
  const tabList = root.querySelector('[data-admin-nav]');
  const stats = root.querySelector('[data-admin-stats]');
  const requested = location.hash.slice(1);
  let section = Object.hasOwn(sections, requested) ? requested : 'run';
  let data, students = [], busy = false;
  const queries = { students:'', shop:'' };
  const render = () => {
    const editors = new Set([...content.querySelectorAll('[data-admin-editor][open]')].map(editor => editor.dataset.adminEditor));
    tabList.innerHTML = Object.entries(sections).map(([id,label]) =>
      `<button type="button" data-admin-tab="${id}" aria-pressed="${section === id}">${label}</button>`).join('');
    stats.innerHTML = display(price(data.funds.prizePoolPaise),'Total reward') + display(price(data.funds.totalPaise),'Confirmed XP sales') +
      display(price(data.shopTotalPaise),'Confirmed shop sales') + display(data.openContactCount,'Open messages');
    const panel = { run:runPanel, payments:paymentPanel, shop:() => shopPanel(data,queries.shop), appearance:appearancePanel,
      students:() => studentsPanel(data,students,queries.students), inbox:inboxPanel, activity:activityPanel }[section];
    content.innerHTML = panel(data);
    for (const editor of content.querySelectorAll('[data-admin-editor]')) if (editors.has(editor.dataset.adminEditor)) editor.open = true;
  };
  async function refresh() {
    [data, { students }] = await Promise.all([
      api('?order=' + encodeURIComponent(queries.shop)), api('/students?q=' + encodeURIComponent(queries.students)),
    ]);
    render();
  }
  async function perform(work, feedback, submit) {
    if (busy) return;
    busy = true;
    if (submit) submit.disabled = true;
    content.setAttribute('aria-busy','true');
    status.textContent = 'Working…';
    try { await work(); status.textContent = feedback; }
    catch (error) {
      if (error.status === 401 || error.code === 'MFA_REQUIRED') {
        content.replaceChildren();
        stats.replaceChildren();
        tabList.replaceChildren();
      }
      showAdminError(status, error);
    }
    finally {
      busy = false;
      content.removeAttribute('aria-busy');
      if (submit) submit.disabled = false;
    }
  }
  root.addEventListener('click',event => {
    const anchor = event.target.closest('[data-admin-jump]');
    if (anchor) {
      const destination = document.getElementById(anchor.dataset.adminJump);
      destination?.scrollIntoView();
      destination?.focus({preventScroll:true});
    }
    const reload = event.target.closest('[data-admin-refresh]');
    if (reload) void perform(refresh, 'Dashboard refreshed.', reload);
    const tab = event.target.closest('[data-admin-tab]');
    if (tab && !busy) {
      section = tab.dataset.adminTab;
      history.replaceState(history.state,'','#' + section);
      render();
      tabList.querySelector('[data-admin-tab="' + section + '"]').focus();
    }
    const item = event.target.closest('[data-admin-action]');
    if (item) void perform(async () => {
      await api(item.dataset.adminAction, JSON.parse(item.dataset.fields));
      await refresh();
    }, 'Dashboard updated.', item);
  });
  root.addEventListener('input',event => {
    const editor = event.target.closest('.admin-appearance-list form');
    if (!editor) return;
    const fields = readForm(editor);
    const preview = editor.parentElement.querySelector('.custom-rank-border');
    const styles = {color:fields.color,stroke:fields.stroke,thickness:`${fields.thickness}px`,glow:`${fields.glow}px`,slice:`${fields.slice}%`};
    for (const [key,value] of Object.entries(styles)) preview.style.setProperty('--rank-' + key,value);
    const state = editor.parentElement.querySelector('[data-border-state]');
    state.textContent = fields.enabled ? 'On' : 'Off';
  });
  root.addEventListener('submit',event => {
    const source = event.target;
    if (!source.matches('[data-admin-post],[data-admin-search]')) return;
    event.preventDefault();
    void perform(async () => {
      if (source.hasAttribute('data-admin-search')) queries[source.dataset.adminSearch] = source.elements.q.value.trim();
      else await api(source.dataset.adminPost,source.hasAttribute('data-admin-artwork') ? artworkForm(source) : readForm(source));
      await refresh();
    }, source.dataset.feedback || 'Dashboard updated.', event.submitter);
  });
  await perform(refresh,'');
}
