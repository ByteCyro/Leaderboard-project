import { esc, price, xp, profilePath, returnArrow } from './format.js';
import { artworkLayer, avatarFrame, badge, bannerArt, initials, nameplatePreview } from './cosmetics.js';
import { videoLibrary } from './studio.js';

export const indiaTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Kolkata',
});

export function campaignLabel(funds) {
  if (funds.campaignStatus === 'unscheduled') return 'Dates to be announced';
  if (funds.campaignStatus === 'scheduled') return 'Opens ' + indiaTime.format(funds.begins) + ' IST';
  if (funds.campaignStatus === 'active') return 'Closes ' + indiaTime.format(funds.ends) + ' IST';
  return 'Closed ' + indiaTime.format(funds.ends) + ' IST';
}

export function rewardAmount(paise, className) {
  const amount = price(paise);
  return `<strong class="${className}" style="--reward-length:${amount.length}">${amount}</strong>`;
}

function winnersSection(funds) {
  if (funds.campaignStatus !== 'closed') return '';
  const rows = funds.winners.map(winner => {
    const name = winner.handle ? `<a data-route href="${esc(profilePath(winner.handle))}">${esc(winner.name)}</a>` : esc(winner.name);
    return `<li><span>#${winner.rank}</span><strong>${name}</strong><span>${xp(winner.xp)} XP</span></li>`;
  });
  return `<section class="funds-winners" aria-labelledby="winners-heading"><h2 id="winners-heading">Final top five</h2>
    ${rows.length ? `<ol>${rows.join('')}</ol>` : '<p>No students were ranked at the close.</p>'}
  </section>`;
}

export function fundsPage(funds) {
  const rows = funds.transactions.map(sale => {
    const refunded = sale.refundedPaise ? `<small>${price(sale.refundedPaise)} refunded</small>` : '';
    return `<tr><td><time datetime="${new Date(sale.at).toISOString()}">${indiaTime.format(sale.at)}</time></td>
      <td>${xp(sale.xp)} XP</td><td><strong>${price(sale.amountPaise)}</strong>${refunded}</td></tr>`;
  });
  return `<main class="page-width secondary-page funds-page" id="main-content" tabindex="-1">
    <header class="funds-hero" data-reveal>
      <div><h1>Total reward<span class="heading-period">.</span></h1>${rewardAmount(funds.prizePoolPaise, 'funds-total')}
        <p>The top ${funds.prizePlaces} students at the end of the one-month run share ${funds.prizeShare}% of confirmed XP sales after refunds.</p></div>
      <div class="prize-panel"><h2>Total collected</h2><strong>${price(funds.totalPaise)}</strong>
        <p>Confirmed XP sales after refunds.</p>
        <span class="campaign-date">${campaignLabel(funds)}</span></div>
    </header>
    <section class="funds-history" aria-labelledby="transactions-title">
      <div class="section-top"><h2 id="transactions-title">Latest transactions<span class="heading-period">.</span></h2>
        ${rows.length ? `<span class="range-label">${rows.length} of ${funds.transactionCount}</span>` : ''}</div>
      ${rows.length ? `<table class="transaction-table"><thead><tr><th scope="col">Date (IST)</th><th scope="col">XP pack</th><th scope="col">Paid</th></tr></thead><tbody>${rows.join('')}</tbody></table>` :
        '<div class="empty-pane"><p>No confirmed XP sales yet.</p></div>'}
    </section>
    ${winnersSection(funds)}
  </main>`;
}

const shopCategories = { nameplate:'Nameplates', avatar:'Avatars', frame:'Avatar frames', banner:'Banners', background:'Profile backgrounds', badge:'Badges', perk:'Video perks' };

function shopCard(item, session, items) {
  const action = item.equipped ? 'remove' : item.owned ? 'equip' : item.pendingOrder ? 'cancel' : 'buy';
  let label = { remove:'Unequip', equip:'Equip', cancel:'Cancel order', buy:'Buy' }[action];
  if (!session.user) label = 'Sign in to buy';
  const missingBase = item.requires && !items.some(entry => entry.id === item.requires && entry.owned);
  const unavailable = session.authMode === 'disabled' || session.profileHidden;
  const requiresBase = Boolean(session.user && missingBase && action === 'buy');
  if (requiresBase) label = 'Requires Video Uploads';
  if (unavailable) label = 'Unavailable';
  const status = item.equipped ? 'Equipped' : item.owned ? (item.plan && !missingBase ? 'Active' : 'Owned') :
    item.pendingOrder ? 'Awaiting payment · ' + price(item.pendingOrder.amountPaise) : price(item.amountPaise);
  const description = item.plan ? `${item.plan.slots} saved clips · ${item.plan.seconds} seconds each` : item.description || item.effect || '';
  const button = item.plan && item.owned ? (missingBase ? '<span class="shop-badge">Requires base perk</span>' :
    '<a href="/shop#video-library" data-route class="button button-outline">Open library</a>') :
    `<button type="button" class="button button-outline" data-act="cosmetic" data-item="${esc(item.id)}" data-shop-action="${action}"${unavailable || requiresBase ? ' disabled' : ''}>
      ${label}<span class="sr-only"> ${esc(item.name)}</span></button>`;
  if (item.category === 'nameplate') return `<article class="shop-card nameplate-card" data-nameplate-owned="${item.owned}">
    <div class="nameplate-card-preview">${nameplatePreview(session.profile,item.id,item.art)}
      <button class="nameplate-preview-button" type="button" data-act="preview-nameplate" data-item="${esc(item.id)}" aria-label="Preview ${esc(item.name)}">${returnArrow}</button></div>
    <div class="nameplate-card-details"><h3>${esc(item.name)}</h3><p>${esc(item.description)}</p></div>
    <div class="nameplate-card-footer"><span class="nameplate-card-status${item.equipped ? ' is-equipped' : ''}">${status}</span>${button}</div>
  </article>`;
  const sample = esc(session.profile ? initials(session.profile.name) : 'SP');
  const preview = {
    avatar: `<span class="avatar shop-frame-preview"><span>${sample}</span>${artworkLayer(item.art,'avatar-image-art')}</span>`,
    frame: `<span class="avatar shop-frame-preview" data-shop-frame="${esc(item.id)}"><span>${sample}</span>${avatarFrame(item.art)}</span>`,
    banner: `<div class="banner-sample has-profile-banner"><div class="profile-banner">${bannerArt(item.id,item.art)}</div>
      <span>@${esc(session.profile?.handle || 'spotlight')}</span><strong>${esc(session.profile?.name || 'Spotlight')}</strong></div>`,
    background: `<span class="shop-background-preview" data-profile-background="${esc(item.id)}">${artworkLayer(item.art,'profile-background-art')}<span class="profile-background-effect"></span></span>`,
    badge: `<span class="shop-emblem-preview">${badge(item)}</span>`,
    perk: `<span class="studio-plan-visual${item.requires ? ' studio-plan-plus' : ''}"><span class="studio-reel"></span></span>`,
  }[item.category];
  return `<article class="shop-card">
    <div class="shop-preview shop-preview-${esc(item.category)}" aria-hidden="true">${preview}</div>
    <div class="shop-item-body"><div><h3>${esc(item.name)}</h3><p class="shop-item-description">${esc(description)}</p>
      <p class="shop-item-status">${status}</p></div>${button}</div>
  </article>`;
}

export function filterNameplates(root, owned) {
  const section = root.querySelector('#shop-nameplate');
  if (!section) return;
  let visible = 0;
  for (const card of section.querySelectorAll('[data-nameplate-owned]')) {
    card.hidden = owned && card.dataset.nameplateOwned !== 'true';
    if (!card.hidden) visible++;
  }
  for (const button of section.querySelectorAll('[data-nameplate-filter]')) {
    button.setAttribute('aria-pressed', String((button.dataset.nameplateFilter === 'owned') === owned));
  }
  section.querySelector('.nameplate-empty').hidden = visible !== 0;
}

export function shopPage(data, session) {
  const categories = Object.entries(shopCategories).filter(([category]) => data.items.some(item => item.category === category));
  const library = videoLibrary(data.studio,session);
  const groups = categories.map(([category,title]) => {
    const items = data.items.filter(item => item.category === category);
    const cards = items.map(item => shopCard(item,session,data.items));
    const filters = category === 'nameplate' ? `<div class="nameplate-filters" role="group" aria-label="Nameplate collection">
      <button type="button" data-act="filter-nameplates" data-nameplate-filter="all" aria-pressed="true">All nameplates</button>
      <button type="button" data-act="filter-nameplates" data-nameplate-filter="owned" aria-pressed="false">Owned ${items.filter(item => item.owned).length}</button></div>` : '';
    return `<section class="shop-group" id="shop-${category}" aria-labelledby="shop-${category}-heading" tabindex="-1">
      <div class="shop-group-heading"><h2 id="shop-${category}-heading">${title}</h2>${filters}</div>
      <div class="shop-grid shop-grid-${category}">${cards.join('')}</div>
      ${filters ? '<p class="nameplate-empty" role="status" hidden>No owned nameplates yet.</p>' : ''}</section>`;
  }).join('');
  const links = categories.map(([category,title]) => `<a data-route href="/shop#shop-${category}">${title}</a>`).join('');
  return `<main class="page-width secondary-page shop-page" id="main-content" tabindex="-1">
    <header class="shop-intro"><div><h1>Shop<span class="heading-period">.</span></h1>
      <p>Animated nameplates, 3D frames, banners, and backgrounds for your Spotlight profile.</p></div>
      <div class="shop-showcase" aria-hidden="true">${bannerArt('event-horizon')}</div></header>
    <div class="shop-nav-row"><nav class="shop-nav" aria-label="Shop categories">${links}${library ? '<a data-route href="/shop#video-library">Your video library</a>' : ''}</nav>
      ${session.user ? '<button type="button" class="text-button" data-act="receipts">Payment receipts</button>' : ''}</div>
    <div class="shop-payment-note"><strong>Payment</strong><p>${data.instructions ? esc(data.instructions) :
      'Prices are in INR. Place an order and DoomSlayers will announce how to pay.'}</p></div>
    ${groups || '<div class="empty-pane"><p>Shop listings will appear here.</p></div>'}${library}
  </main>`;
}

export function aboutPage() {
  return `<main class="page-width secondary-page about-page" id="main-content" tabindex="-1">
    <header class="about-intro"><div><p class="eyebrow">About Spotlight</p><h1>DoomSlayers<span class="heading-period">.</span></h1>
      <p>We’re the student team behind Spotlight, a nonprofit campus leaderboard for UPES. Students can earn XP through free tasks, show their work, and climb the board.</p></div>
      <div class="team-leader"><span class="team-mark" aria-hidden="true"></span><div><strong>CyroByte</strong><span>Team leader</span></div></div>
    </header>
    <section class="about-run" aria-labelledby="about-run-title"><h2 id="about-run-title">The one-month run<span class="heading-period">.</span></h2>
      <p>At the close, the top five students share 90% of confirmed XP sale proceeds after refunds. The funds page shows the total collected, prize pool, and latest confirmed transactions.</p>
      <a class="button button-accent" data-route href="/funds">View funds ${returnArrow}</a>
    </section>
  </main>`;
}

export function helpPage() {
  return `<main class="page-width secondary-page guide-page" id="main-content" tabindex="-1">
    <header class="plain-intro"><h1>How to use<span class="heading-period">.</span></h1>
      <p>Set up your profile, earn XP, and follow the one-month leaderboard.</p></header>
    <ol class="steps">
      <li><div><h2>Create your profile</h2><p>Sign in, choose a username, and add a bio, a project link, or a slogan.</p></div>
        <button type="button" class="button button-outline" data-act="edit">Open profile editor</button></li>
      <li><div><h2>Earn XP</h2><p>Get 100 XP for a bio, 150 XP for a featured link, and 25 XP for a new daily slogan. Confirmed XP sales also count toward your score when payment opens.</p></div>
        <a data-route class="button button-outline" href="/xp">View XP tasks ${returnArrow}</a></li>
      <li><div><h2>Follow the reward</h2><p>Students rank by cumulative XP. The top five at the close share 90% of confirmed XP sales after refunds. Ties favor whoever reached the score first.</p></div>
        <a data-route class="button button-outline" href="/funds">View reward and transactions ${returnArrow}</a></li>
      <li><div><h2>Customize your profile</h2><p>Buy cosmetics or unlock video uploads in INR. Once Admin verifies payment, equip items and manage your video library in Shop. Your XP earns milestone badges automatically.</p></div>
        <a data-route class="button button-outline" href="/shop">Browse the shop ${returnArrow}</a></li>
    </ol>
  </main>`;
}

export function contactPage(session) {
  return `<main class="page-width secondary-page contact-page" id="main-content" tabindex="-1">
    <header class="plain-intro"><h1>Contact<span class="heading-period">.</span></h1>
      <p>Send a question about Spotlight, a shop order, or the one-month run to DoomSlayers.</p></header>
    <form class="contact-form" data-contact-form>
      <div class="contact-row"><label>Name<input name="name" autocomplete="name" maxlength="64" required value="${esc(session.profile?.name)}"></label>
        <label>Email for your reply<input type="email" name="email" autocomplete="email" maxlength="254" required></label></div>
      <label>Subject<input name="subject" maxlength="100" required></label>
      <label>Message<textarea name="message" rows="5" maxlength="1800" required></textarea></label>
      <button type="submit" class="button button-accent">Send message ${returnArrow}</button>
      <p class="contact-status" data-contact-status role="status"></p>
    </form>
  </main>`;
}
