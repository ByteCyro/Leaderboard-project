import { esc, price, xp, profilePath, returnArrow, safeLink } from './format.js';
import { campaignLabel, rewardAmount, fundsPage, shopPage, filterNameplates, aboutPage, helpPage, contactPage } from './pages.js';
import { artworkLayer, avatar, badge, bannerArt, cosmeticVideo, highestBadge, initials, nameplateArt, profileMilestones, rankBorder } from './cosmetics.js';
import { mountVideoStudio } from './studio.js';

const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const defaultBoard = { slots: [], recent: [], pick: null };
const defaultAppearance = { rankBorders:[], milestones:[] };
const rightArrow = '<span class="direction" aria-hidden="true">→</span>';
const brand = '<span class="brand-sun" aria-hidden="true"></span><span>Spotlight<span class="brand-period">.</span></span>';
const themeChoices = [['purple','Purple'], ['ascent','Ascent Green'], ['mono','Black & White']];
const headerMenus = '.mast-nav, .theme-menu, .account-menu';
const locationLabel = '<div class="eyebrow location-label"><span class="locator" aria-hidden="true"></span>UPES <span class="location-divider" aria-hidden="true">/</span> Dehradun</div>';
const number = rank => String(rank).padStart(2, '0');
const makeDate = value => new Date(value);

function route() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { type: 'home' };
  if (path === '/leaderboard') return { type: 'list' };
  if (path === '/xp') return { type: 'xp' };
  if (path === '/funds') return { type: 'funds' };
  if (path === '/shop') return { type: 'shop' };
  if (path === '/about') return { type: 'about' };
  if (path === '/how-to-use') return { type: 'help' };
  if (path === '/contact') return { type: 'contact' };
  const match = /^\/u\/([^/]+)$/.exec(path);
  if (match) {
    try { return { type: 'profile', handle: decodeURIComponent(match[1]) }; } catch { /* show missing page */ }
  }
  return { type: 'missing' };
}

async function getJSON(path) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
  if (!response.ok) {
    const error = new Error('Request failed');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function age(value) {
  const date = makeDate(value);
  if (!Number.isFinite(date.getTime())) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return minutes + ' min ago';
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? hours + (hours === 1 ? ' hr ago' : ' hrs ago') : dateFormat.format(date);
}

function timeMarkup(value) {
  const date = makeDate(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `<time datetime="${esc(date.toISOString())}" title="${esc(dateFormat.format(date))}">${esc(age(value))}</time>`;
}

function shopBadge(profile) {
  const art = profile.cosmeticArt?.badge;
  return art ? badge({ name:art.name,art }) : '';
}

function studentName(profile, milestones) {
  const name = esc(profile.name);
  const badges = highestBadge(profile.xp,milestones) + shopBadge(profile);
  return badges ? `<span class="student-decorated-name"><span>${name}</span>${badges}</span>` : name;
}

function sessionMode(session) {
  if (session.paymentMode === 'razorpay-test') return 'Razorpay test';
  if (session.paymentMode === 'demo') return session.authMode === 'google' ? 'Test payments' : 'Local demo';
  if (session.authMode === 'demo') return 'Local demo';
  return '';
}

function themeMenu() {
  const current = document.documentElement.dataset.theme || 'purple';
  const choices = themeChoices.map(([value, label]) => `<button type="button" data-theme-choice="${value}" aria-pressed="${value === current}"><span class="theme-swatch" aria-hidden="true"></span>${esc(label)}</button>`);
  return `<details class="theme-menu"><summary id="theme-button" aria-label="Color theme" title="Color theme"><span class="theme-icon" aria-hidden="true"></span></summary>
    <div class="theme-popover" role="group" aria-label="Color theme">${choices.join('')}</div></details>`;
}

function motionButton(compact = false) {
  return `<button type="button" class="${compact ? 'menu-motion' : 'motion-control'}" data-act="motion" data-motion-hint="Pause motion" aria-label="Animated effects" aria-pressed="true">
    <span class="motion-icon" aria-hidden="true"></span><span${compact ? '' : ' class="sr-only"'} data-motion-label>Motion on</span></button>`;
}

function header(session, view) {
  let account = '';
  if (session.user) {
    const profile = session.profile;
    const viewProfile = profile ? `<a data-route href="${esc(profilePath(profile.handle))}">View profile</a>` : '';
    const edit = session.profileHidden ? '<span>Profile hidden</span>' :
      `<button type="button" data-act="edit">${profile ? 'Edit profile' : 'Create profile'}</button>`;
    account = `<details class="account-menu">
      <summary aria-label="Account menu"><span class="account-dot" aria-hidden="true">${esc(initials(profile?.name || 'My'))}</span><span class="account-label">Account</span><span class="caret" aria-hidden="true"></span></summary>
      <div class="account-popover">${viewProfile}${edit}${profile ? '<a data-route href="/shop">Customize profile</a>' : ''}<button type="button" data-act="receipts">Payment receipts</button>${session.isAdmin ? '<a href="/admin">Admin</a>' : ''}<button type="button" data-act="sign-out">Sign out</button></div>
    </details>`;
  } else if (session.authMode !== 'disabled') {
    account = `<button type="button" class="nav-login" data-act="login" aria-label="Sign in"><span class="sign-in-icon" aria-hidden="true"></span><span class="account-label">Sign in</span> ${returnArrow}</button>`;
  }
  const mode = sessionMode(session);
  const activeSection = view.type;
  const link = (id, href, label) => `<a data-route href="${href}"${activeSection === id ? ' aria-current="page"' : ''}><span>${label}</span></a>`;
  return `<header class="masthead"><div class="page-width mast-inner">
    <a data-route class="wordmark" href="/" aria-label="Spotlight home">${brand}</a>
    <nav aria-label="Main navigation" class="mast-nav">
      <button type="button" class="mast-menu-toggle" id="navigation-button" data-act="navigation" aria-label="Menu" aria-expanded="false" aria-controls="mast-links"><span class="hamburger-icon" aria-hidden="true"></span></button>
      <div class="mast-links" id="mast-links">${link('funds', '/funds', 'Funds')}${link('list', '/leaderboard', 'Leaderboard')}${link('xp', '/xp', 'Get XP')}${link('shop', '/shop', 'Shop')}${link('help', '/how-to-use', 'How to use')}${link('about', '/about', 'About')}${link('contact', '/contact', 'Contact')}${motionButton(true)}</div>
    </nav>
    <div class="mast-actions">${mode ? `<span class="mode"><span class="status-dot"></span>${esc(mode)}</span>` : ''}${motionButton()}${themeMenu()}${account}</div>
  </div></header>`;
}

function menuOpen(menu) {
  return menu.localName === 'details' ? menu.open : menu.firstElementChild.getAttribute('aria-expanded') === 'true';
}

function setMenuOpen(menu, open) {
  if (menu.localName === 'details') menu.open = open;
  else menu.firstElementChild.setAttribute('aria-expanded', String(open));
}

const earnLink = `<a class="button button-accent" href="/xp#tasks" data-route>Earn XP ${returnArrow}</a>`;

function poster(slot, milestones) {
  const person = slot?.profile;
  const destination = person ? profilePath(person.handle) : '';
  const holder = person
    ? `<a data-route href="${esc(destination)}" class="poster-person" aria-label="View ${esc(person.name)}’s profile">${avatar(person)}<span class="poster-person-copy"><strong class="poster-name">${studentName(person,milestones)}</strong><small>@${esc(person.handle)}</small></span></a>`
    : '<div class="poster-person"><span class="open-avatar" aria-hidden="true">◇</span><span class="poster-person-copy"><strong class="poster-name">No leader yet</strong><small>Earn XP to take the lead</small></span></div>';
  const score = person ? `<span class="poster-score"><strong>${xp(person.xp)}</strong><small>XP</small></span>` : '';
  return `<article class="feature-poster" data-holder="${esc(person?.handle || '')}" aria-label="Current number one">
    <div class="poster-space"><div class="poster-grid" aria-hidden="true"></div><span class="stage-registration" aria-hidden="true"></span>
      <div class="poster-top"><span class="poster-label"><span class="poster-rank">#1</span> Spotlight</span></div>
      <div class="sculpture-stage" data-sculpture>
        <img class="sculpture-poster" src="/art/spotlight-crystal.webp" alt="" width="1280" height="810" fetchpriority="high">
        <canvas class="sculpture-canvas" aria-hidden="true"></canvas>
        <button type="button" class="sculpture-turn" aria-label="Rotate the Spotlight crystal"><span aria-hidden="true">↻</span> Rotate</button>
      </div>
    </div>
    <div class="poster-bottom">${holder}${score}</div>
  </article>`;
}

function podium(slots, appearance) {
  const cards = [1, 2, 3].map(rank => {
    const p = slots[rank - 1]?.profile;
    const badge = `<span class="podium-rank">#${rank}</span>`;
    const border = rankBorder(appearance.rankBorders.find(item => item.rank === rank));
    const card = p
      ? `<a data-route class="podium-card" href="${esc(profilePath(p.handle))}">
          ${border}
          <span class="podium-top">${badge}${returnArrow}</span>
          <span class="podium-person">${avatar(p)}<span><strong>${studentName(p,appearance.milestones)}</strong><small>@${esc(p.handle)}</small></span></span>
          <span class="podium-score"><strong>${xp(p.xp)}</strong> <small>XP</small></span>
        </a>`
      : `<div class="podium-card podium-open">${border}${badge}<span>Open spot</span></div>`;
    return `<li class="podium-place" data-rank="${rank}">${card}</li>`;
  });
  return `<section class="podium-section" data-reveal aria-labelledby="podium-title">
    <div class="section-top"><h2 id="podium-title">The podium<span class="heading-period">.</span></h2><a class="text-button guide-link" data-route href="/how-to-use">How to use ${returnArrow}</a></div>
    <ol class="podium" aria-label="Top three students">${cards.join('')}</ol>
  </section>`;
}

function table(slotList, current, view, query, limit, appearance) {
  const all = view === 'list';
  const term = query.toLowerCase().trim().replace(/^@/, '');
  const filtered = term ? slotList.filter(slot => slot.profile && (slot.profile.name.toLowerCase().includes(term) || slot.profile.handle.toLowerCase().includes(term))) : slotList;
  const visible = filtered.slice(0, all ? limit : 15);
  if (!visible.length) return `<div class="empty-pane"><h3>${term ? 'No matching profiles' : 'The board is open'}</h3><p>${term ? 'Try another name or username.' : 'Earn your first XP to join the leaderboard.'}</p></div>`;
  const rows = visible.map(slot => {
    const p = slot.profile;
    const own = current?.id === p.id;
    const plate = nameplateArt(p.cosmetics?.nameplate,p.videos?.nameplate,p.cosmeticArt?.nameplate);
    const border = rankBorder(appearance.rankBorders.find(item => item.rank === slot.rank));
    const classes = [own && 'my-board-row',plate && 'nameplate-row',border && 'rank-border-row'].filter(Boolean).join(' ');
    const person = `<a data-route href="${esc(profilePath(p.handle))}" class="person-cell">${avatar(p)}<span class="person-copy"><strong>${studentName(p,appearance.milestones)}${own ? '<span class="row-you">You</span>' : ''}</strong><small>${esc(p.slogan || p.bio || '@' + p.handle)}</small></span></a>`;
    return `<tr data-rank="${slot.rank}" data-student-id="${esc(p.id)}"${classes ? ` class="${classes}"` : ''}>
      <th scope="row">${plate}${border}<span class="position${slot.rank === 1 ? ' position-first' : ''}" aria-label="Rank ${slot.rank}">${number(slot.rank)}</span></th>
      <td>${person}</td><td><span class="row-xp">${xp(p.xp)}</span></td></tr>`;
  }).join('');
  const bottom = all && filtered.length > visible.length ? `<button class="table-more" data-act="more">Show more <span aria-hidden="true">↓</span></button>` : '';
  return `<table class="rank-table"><caption class="sr-only">${all ? 'Full campus leaderboard' : 'Top fifteen positions'}</caption><thead><tr><th scope="col">Rank</th><th scope="col">Student</th><th scope="col">Total XP</th></tr></thead><tbody>${rows}</tbody></table>${bottom}`;
}

function activity(entries) {
  const rows = entries.length ? entries.map(item => {
    const p = item.profile;
    if (!p) return '';
    return `<li><span class="activity-marker" aria-hidden="true"></span><div><a data-route href="${esc(profilePath(p.handle))}">${esc(p.name)}</a> gained <strong>${xp(item.xp)} XP</strong><small>${timeMarkup(item.at)}</small></div></li>`;
  }).join('') : '<li class="activity-empty">XP gained in the last 24 hours appears here.</li>';
  return `<section id="activity" class="activity-panel" data-reveal aria-labelledby="activity-title" tabindex="-1"><div class="section-top"><h2 id="activity-title">Recent activity<span class="heading-period">.</span></h2><span class="period-label">24 hours</span></div><ol class="activity-feed">${rows}</ol></section>`;
}

function campusPick(p) {
  if (!p?.handle) return '';
  const text = p.slogan || p.bio;
  return `<section class="pick-panel" data-reveal aria-labelledby="pick-title"><div class="pick-heading"><span class="pick-star" aria-hidden="true"></span><h2 id="pick-title">Campus pick</h2></div><a data-route href="${esc(profilePath(p.handle))}" class="pick-person">${avatar(p)}<span><strong>${esc(p.name)}</strong><small>@${esc(p.handle)}</small></span>${returnArrow}</a>${text ? `<p>${esc(text)}</p>` : ''}</section>`;
}

function homePage(board, session, funds, appearance) {
  const current = session.profile;
  return `<main class="page-width home-page" id="main-content" tabindex="-1">
    <div class="hero"><section class="hero-text" aria-labelledby="home-heading">${locationLabel}
      <h1 class="reward-heading" id="home-heading"><span>Total reward</span> ${rewardAmount(funds.prizePoolPaise, 'reward-value')}</h1>
      <p>The top ${funds.prizePlaces} at the end of the one-month run share ${funds.prizeShare}% of confirmed XP sales after refunds.</p>
      <div class="reward-details"><span><small>Total collected</small><strong>${price(funds.totalPaise)}</strong></span>
        <span class="reward-timing">${campaignLabel(funds)}</span></div>
      <div class="hero-actions"><a class="button button-reward" href="/funds" data-route>View funds ${returnArrow}</a>
        <a class="button button-outline" href="/xp#tasks" data-route>Earn XP ${rightArrow}</a></div>
    </section>${poster(board.slots[0],appearance.milestones)}</div>
    ${podium(board.slots,appearance)}
    <div class="board-layout"><section class="board-panel" aria-labelledby="board-title"><div class="section-top" data-reveal><div class="board-heading"><h2 id="board-title">Leaderboard<span class="heading-period">.</span></h2></div><span class="range-label">Top 15</span></div><div id="table-results">${table(board.slots,current,'home','',15,appearance)}</div><a class="table-more" data-route href="/leaderboard">View full leaderboard ${rightArrow}</a></section><aside class="side-panel">${activity(board.recent)}${campusPick(board.pick)}</aside></div>
  </main>`;
}

function fullPage(board, session, query, limit, appearance) {
  return `<main id="main-content" tabindex="-1" class="page-width full-page">
    <a class="back-link" data-route href="/"><span aria-hidden="true">←</span> Campus board</a>
    <div class="list-intro"><div>${locationLabel}<h1>Full <em>leaderboard<span class="heading-period">.</span></em></h1><p>Up to 1,000 students, ranked by all-time XP.</p></div>${earnLink}</div>
    <div class="list-controls"><label class="search-field"><span class="search-icon" aria-hidden="true"></span><span class="sr-only">Search names or usernames</span><input type="search" data-board-search autocomplete="off" placeholder="Search names or usernames" value="${esc(query)}"></label><button class="button button-outline" data-act="find-me">Find my rank <span aria-hidden="true">◎</span></button></div>
    <div id="board-notice" role="status" class="board-notice"></div>
    <div id="table-results">${table(board.slots,session.profile,'list',query,limit,appearance)}</div>
  </main>`;
}

function xpPage(data, session) {
  const tasks = data.tasks.map(task => {
    const action = task.status === 'collected' ? '<span class="task-collected">✓ Collected</span>' :
      `<button type="button" class="button button-outline" data-act="earn" data-task="${esc(task.id)}">${task.status === 'ready' ? 'Collect XP' : esc(task.action)}</button>`;
    return `<li class="task-card"><div class="task-description"><span class="task-cadence">${esc(task.cadence)}</span>
      <h3>${esc(task.title)}</h3><p>${esc(task.description)}</p></div>
      <div class="task-action"><strong>+${xp(task.xp)} XP</strong>${action}</div></li>`;
  });
  const packs = data.packs.map(pack => `<li class="xp-pack">
    <span class="pack-gem" aria-hidden="true"></span><span class="pack-amount"><strong>${xp(pack.xp)}</strong> <small>XP</small></span>
    <button type="button" class="button button-outline" data-act="buy" data-pack="${esc(pack.id)}" aria-label="Buy ${xp(pack.xp)} XP for ${esc(price(pack.amountPaise))}">${esc(price(pack.amountPaise))} ${returnArrow}</button>
  </li>`);
  const balance = data.xp !== null
    ? `<div class="xp-balance"><span>Your XP</span><strong>${xp(data.xp)}</strong><small>${session.profile?.rank ? 'Campus rank #' + session.profile.rank : 'Unranked'}</small></div>`
    : '';
  const checkoutLabel = { demo: 'Test checkout', 'razorpay-test': 'Test checkout', 'razorpay-live': 'Razorpay' }[session.paymentMode];
  const accountNote = session.profileHidden ? 'Your profile is hidden.' :
    session.authMode === 'disabled' ? 'Sign-in is currently unavailable.' : '';
  const taskNote = accountNote || { scheduled:'XP tasks open when the one-month run begins.', closed:'The one-month XP run has closed.' }[data.campaignStatus];
  return `<main id="main-content" tabindex="-1" class="page-width xp-page">
    <a class="back-link" data-route href="/"><span aria-hidden="true">←</span> Campus board</a>
    <div class="list-intro"><div>${locationLabel}<h1>Get <em>XP<span class="heading-period">.</span></em></h1>
      <p>Your total XP determines your campus rank.</p></div>${balance}</div>
    <div class="xp-layout">
      <section class="xp-panel" id="tasks" aria-labelledby="tasks-title" tabindex="-1">
        <div class="section-top"><h2 id="tasks-title">Earn XP<span class="heading-period">.</span></h2><span class="range-label">Free tasks</span></div>
        ${taskNote ? `<p class="board-notice">${taskNote}</p>` : `<ul class="task-list">${tasks.join('')}</ul>`}
      </section>
      <section class="xp-panel" id="packs" aria-labelledby="packs-title" tabindex="-1">
        <div class="section-top"><h2 id="packs-title">${checkoutLabel ? 'Buy XP' : 'XP sales'}<span class="heading-period">.</span></h2>${checkoutLabel ? `<span class="range-label">${checkoutLabel}</span>` : ''}</div>
        ${accountNote || !checkoutLabel ? `<div class="empty-pane"><p class="payment-copy">${accountNote || (data.campaignStatus === 'active' && data.instructions
          ? esc(data.instructions) : 'Sales will open once the team announces a payment method.')}</p><a class="table-more" href="/funds" data-route>View funds ${rightArrow}</a></div>` : `<ul class="pack-list">${packs.join('')}</ul>`}
      </section>
    </div>
  </main>`;
}

function profilePage(p, session, milestones) {
  if (!p) return missingPage('Profile unavailable', 'This profile may have moved or been removed.');
  const owner = session.profile?.id === p.id;
  const url = safeLink(p.linkUrl);
  const instagram = String(p.instagram || '').replace(/^@/, '');
  const place = p.rank ? `<span class="profile-rank"><small>Campus rank</small><strong>#${number(Number(p.rank))}</strong></span>` : '<span class="profile-rank"><small>Campus rank</small><strong class="unranked">Unranked</strong></span>';
  const background = p.cosmetics?.background ? ` data-profile-background="${esc(p.cosmetics.background)}"` : '';
  const banner = p.videos?.banner ? cosmeticVideo(p.videos.banner) : p.cosmetics?.banner ? bannerArt(p.cosmetics.banner,p.cosmeticArt?.banner) : '';
  return `<main id="main-content" tabindex="-1" class="page-width profile-page">
    <a class="back-link" data-route href="/leaderboard"><span aria-hidden="true">←</span> Leaderboard</a>
    <article class="profile-feature"${background}>
    <div class="profile-cover${p.rank === 1 ? ' cover-crystal' : ''}"${background}>${artworkLayer(p.cosmeticArt?.background,'profile-background-art')}${background ? '<div class="profile-background-effect" aria-hidden="true"></div>' : ''}<div class="cover-lines" aria-hidden="true"></div><div class="profile-cover-label"><span class="tiny-sun" aria-hidden="true"></span>Campus profile</div><div class="profile-portrait">${avatar(p,true)}</div><div class="profile-score">${place}<span class="profile-rank profile-xp"><small>Total XP</small><strong>${xp(p.xp)}</strong></span></div></div>
    <div class="profile-info${banner ? ' has-profile-banner' : ''}">${banner ? `<div class="profile-banner" aria-hidden="true">${banner}</div>` : ''}
    <div class="profile-identity"><span class="profile-handle">@${esc(p.handle)}</span>${shopBadge(p)}</div><h1>${esc(p.name)}</h1>${p.course || p.year ? `<p class="profile-course">${[p.course,p.year].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
    ${p.bio ? `<p class="profile-bio">${esc(p.bio)}</p>` : ''}${p.slogan ? `<div class="profile-slogan"><span class="eyebrow">Today's slogan</span><p>${esc(p.slogan)}</p></div>` : ''}
    ${url || instagram ? `<div class="profile-links">${url ? `<a class="button button-ink" target="_blank" rel="noopener noreferrer" href="${esc(url)}">${esc(p.linkLabel || 'Featured link')} ${returnArrow}</a>` : ''}${instagram ? `<a class="button button-outline" target="_blank" rel="noopener noreferrer" href="https://www.instagram.com/${encodeURIComponent(instagram)}/">Instagram ${returnArrow}</a>` : ''}</div>` : ''}
    ${profileMilestones(p.xp,owner,milestones)}
    <div class="profile-actions">${owner ? '<button data-act="edit" class="text-button">Edit profile</button><a data-route href="/shop" class="text-button">Customize</a>' : ''}<button data-act="share" class="text-button">Share card ${returnArrow}</button><button data-act="copy" class="text-button">Copy link</button>${owner ? '' : '<button data-act="report" class="subtle-button">Report profile</button>'}</div><p class="action-feedback" role="status"></p>
    </div></article></main>`;
}

function missingPage(title, description) {
  return `<main class="page-width missing-page" id="main-content" tabindex="-1"><h1>${esc(title)}</h1><p>${esc(description)}</p><a class="button button-ink" href="/" data-route>Campus board ${rightArrow}</a></main>`;
}

function footer(session) {
  const mode = sessionMode(session);
  const note = mode === 'Local demo' ? 'Test accounts' : mode;
  return `<footer class="footer"><div class="page-width footer-inner"><a class="footer-credit" data-route href="/about"><span class="brand-sun" aria-hidden="true"></span>DoomSlayers · Led by CyroByte</a>${note ? `<span class="footer-note">${note}</span>` : ''}</div></footer>`;
}

import { createBoardMotion } from './motion.js';

export function mountBoard(root, actions = {}) {
  let board = defaultBoard, session = {}, detail = null, search = '', limit = 40;
  let generation = 0, fingerprint = '', lastLocation = '', lastPath = '', waitingForRank = false;
  let disposed = false, navigation = null, ownedNameplates = false, appearance = defaultAppearance;
  const motion = createBoardMotion(root);
  const studio = mountVideoStudio(root, () => refresh(true));
  const skeleton = root.querySelector('.route-skeleton')?.cloneNode(true);
  const routeStatus = document.getElementById('route-status');
  const pageAnchors = ['#activity', '#tasks', '#packs', '#shop-nameplate', '#shop-avatar', '#shop-frame', '#shop-banner', '#shop-background', '#shop-badge', '#shop-perk', '#video-library'];
  if (route().type === 'home') {
    const poster = document.createElement('link');
    poster.rel = 'preload'; poster.as = 'image'; poster.href = '/art/spotlight-crystal.webp';
    document.head.append(poster);
  }

  function loadingView(type) {
    let main = root.querySelector('main');
    if (!main || !skeleton) return;
    const focused = main.contains(document.activeElement) && !document.querySelector('dialog[open]');
    const message = {
      profile:'Loading student profile', list:'Loading the full leaderboard', xp:'Loading XP tasks',
      funds:'Loading collected funds', shop:'Loading the shop', about:'Loading About Spotlight',
      help:'Loading the guide', contact:'Loading contact',
    }[type] || 'Loading the campus board';
    if (!main.classList.contains('route-skeleton')) {
      const copy = skeleton.cloneNode(true);
      main.replaceWith(copy);
      main = copy;
      motion.sync(location.pathname);
    }
    main.dataset.layout = type;
    main.setAttribute('aria-label', message);
    if (routeStatus && routeStatus.textContent !== message) routeStatus.textContent = message;
    if (focused && document.activeElement !== main) main.focus({preventScroll:true});
  }

  function updateSearch() {
    const container = root.querySelector('#table-results');
    if (container && route().type === 'list') {
      container.innerHTML = table(board.slots,session.profile,'list',search,limit,appearance);
      motion.syncVideos();
    }
  }

  function findMine() {
    if (!session.user) {
      waitingForRank = true;
      actions.onLogin?.();
      return;
    }
    waitingForRank = false;
    const notice = root.querySelector('#board-notice');
    if (!notice) return;
    const rank = board.slots.find(slot => slot.profile?.id === session.profile?.id && slot.profile)?.rank;
    if (!rank) {
      notice.textContent = session.profile?.xp ? 'The leaderboard shows the top 1,000 students.' : 'Earn XP to join the leaderboard.';
      return;
    }
    search = '';
    limit = Math.max(40, board.slots.findIndex(slot => slot.rank === rank) + 1);
    const input = root.querySelector('[data-board-search]');
    if (input) input.value = '';
    updateSearch();
    notice.textContent = 'Your profile is at #' + rank + '.';
    const row = root.querySelector(`[data-rank="${rank}"]`);
    row?.scrollIntoView({ block: 'center' });
    row?.querySelector('a')?.focus({preventScroll:true});
  }

  function resumeFindMine() {
    if (!disposed && waitingForRank && session.user && route().type === 'list') findMine();
  }

  function focusKey(element) {
    if (!element || !root.contains(element)) return null;
    return {
      tag:element.localName, id:element.id, classes:element.className,
      action:element.dataset.act, href:element.getAttribute('href'), item:element.dataset.item,
      nameplateFilter:element.dataset.nameplateFilter,
      themeChoice:element.dataset.themeChoice,
      student:element.closest('tr[data-student-id]')?.dataset.studentId,
      region:element.closest('#activity') ? 'activity' :
        element.closest('.masthead') ? 'header' : 'main'
    };
  }

  function findFocus(key) {
    if (!key) return null;
    if (key.id) {
      const element = document.getElementById(key.id);
      if (root.contains(element)) return element;
    }
    let scope = root.querySelector(({activity:'#activity', header:'.masthead'})[key.region] || 'main');
    if (key.student) {
      scope = [...root.querySelectorAll('tr[data-student-id]')].find(row => row.dataset.studentId === key.student);
      if (scope && key.tag === 'a') return scope.querySelector('.person-cell');
    }
    return [...(scope?.querySelectorAll('a,button,summary,input,[tabindex]') || [])].find(element =>
      element.localName === key.tag && element.className === key.classes &&
      element.dataset.act === key.action && element.dataset.item === key.item &&
      element.dataset.nameplateFilter === key.nameplateFilter && element.dataset.themeChoice === key.themeChoice &&
      element.getAttribute('href') === key.href);
  }

  function updatePage(render, intent, initialAnchor = false) {
    // Read focus inside the transition callback. The reader may have moved since the fetch resolved.
    const active = document.activeElement;
    const dialog = document.querySelector('dialog[open]');
    const outside = active && active !== document.body && !root.contains(active) && !active.closest('dialog:not([open])');
    const moved = intent && active && active !== document.body && active !== intent.active && !active.closest('.route-skeleton');
    const preserve = !intent || Boolean(dialog) || moved;
    const key = preserve ? focusKey(active) : null;
    const selection = active?.matches('[data-board-search]') ? [active.selectionStart, active.selectionEnd] : null;
    const openMenu = preserve && [...root.querySelectorAll(headerMenus)].find(menuOpen);

    render();
    root.removeAttribute('aria-busy');
    if (openMenu) {
      const replacement = root.querySelector('.' + openMenu.className);
      if (replacement) setMenuOpen(replacement,true);
    }
    if (outside || dialog) return;

    const replacement = findFocus(key);
    if (replacement) {
      replacement.focus({preventScroll:true});
      if (selection) replacement.setSelectionRange(...selection);
      return;
    }
    if (!intent && !initialAnchor && !key) return;

    const section = pageAnchors.includes(location.hash) && root.querySelector(location.hash);
    const saved = intent?.returnTo;
    let restored = findFocus(saved?.focus);
    if (restored?.closest('.mast-links') && window.matchMedia?.('(max-width: 1000px)').matches) {
      restored = root.querySelector('.mast-menu-toggle');
    }
    const target = restored || section || root.querySelector('#main-content');
    if (!target) return;
    const menu = target.closest('.account-popover')?.closest('details');
    if (menu) menu.open = true;
    if ((intent && !intent.traverse && !moved) || (initialAnchor && section)) {
      if (section) section.scrollIntoView();
      else window.scrollTo(0,0);
    } else if (intent?.traverse && !moved && Number.isFinite(saved?.scrollY)) {
      // Native Back can restore scroll while the shorter profile or skeleton is still visible.
      const y = restored && Number.isFinite(saved.linkTop)
        ? window.scrollY + restored.getBoundingClientRect().top - saved.linkTop : saved.scrollY;
      if (Math.abs(y - window.scrollY) > 1) window.scrollTo(0, Math.max(0,y));
    }
    target.focus({preventScroll:true});
  }

  async function refresh(force = false) {
    const request = ++generation;
    const intent = navigation;
    const view = route(), path = window.location.pathname, locationKey = path + window.location.search + window.location.hash;
    const changingPage = Boolean(lastPath && lastPath !== path);
    const pendingView = !lastPath || changingPage || Boolean(root.querySelector('.route-skeleton'));
    let pendingTimer, announcement = '';
    if (intent || pendingView) root.setAttribute('aria-busy','true');
    if (pendingView) {
      if (root.querySelector('.route-skeleton')) loadingView(view.type);
      else pendingTimer = setTimeout(() => {
        if (!disposed && request === generation) loadingView(view.type);
      }, 160);
    }
    try {
      const [responseBoard, responseSession, responseDetail, responseXp, responseFunds, responseShop, responseAppearance] = await Promise.all([
        ['home', 'list'].includes(view.type) ? getJSON('/api/board') : defaultBoard, getJSON('/api/session'),
        view.type === 'profile' ? getJSON('/api/profiles/' + encodeURIComponent(view.handle)).catch(error => {
          if (error.status === 404) return { profile: null };
          throw error;
        }) : null,
        view.type === 'xp' ? getJSON('/api/xp') : null,
        ['home','funds'].includes(view.type) ? getJSON('/api/funds') : null,
        view.type === 'shop' ? getJSON('/api/shop') : null,
        ['home','list','profile'].includes(view.type) ? getJSON('/api/appearance') : defaultAppearance,
      ]);
      if (disposed || request !== generation) return;
      clearTimeout(pendingTimer);
      const nextBoard = { slots: responseBoard.slots || [], recent: responseBoard.recent || [], pick: responseBoard.pick || null };
      const nextDetail = responseDetail?.profile || null;
      const snapshot = JSON.stringify([nextBoard, responseSession, nextDetail, responseXp, responseFunds, responseShop, responseAppearance, locationKey]);
      const loading = Boolean(root.querySelector('.route-skeleton'));
      if (!force && !intent && fingerprint === snapshot && !loading) {
        root.querySelectorAll('.activity-feed time[datetime]').forEach(time => { time.textContent = age(time.dateTime); });
        return;
      }
      const viewChanged = locationKey !== lastLocation;
      const initialAnchor = !lastPath && !intent && pageAnchors.includes(window.location.hash);
      const sharedHandle = view.type === 'profile' ? view.handle : detail?.handle;
      const previousRows = !changingPage && !loading ? motion.captureRows() : null;
      const commit = () => {
        if (disposed || request !== generation) return false;
        board = nextBoard; session = responseSession; detail = nextDetail;
        appearance = responseAppearance;
        if (viewChanged || intent?.traverse) {
          const saved = view.type === 'list' && intent?.returnTo;
          search = saved?.search || ''; limit = saved?.limit || 40;
          if (saved?.focus?.student) {
            const index = board.slots.findIndex(slot => slot.profile?.id === saved.focus.student);
            limit = Math.max(limit, index + 1);
          }
        }
        lastLocation = locationKey; lastPath = path; fingerprint = snapshot;
        const body = view.type === 'home' ? homePage(board,session,responseFunds,appearance) :
          view.type === 'list' ? fullPage(board,session,search,limit,appearance) :
          view.type === 'xp' ? xpPage(responseXp,session) :
          view.type === 'funds' ? fundsPage(responseFunds) :
          view.type === 'shop' ? shopPage(responseShop,session) :
          view.type === 'about' ? aboutPage() :
          view.type === 'help' ? helpPage() :
          view.type === 'contact' ? contactPage(session) :
          view.type === 'profile' ? profilePage(detail,session,appearance.milestones) : missingPage('Page unavailable', 'Open the campus board to find a profile.');
        updatePage(() => {
          root.innerHTML = header(session,view) + body + footer(session);
          if (view.type === 'shop' && ownedNameplates) filterNameplates(root,true);
          const title = view.type === 'profile' ? detail?.name : { list:'Full leaderboard', xp:'Get XP', funds:'Funds', shop:'Shop', about:'About DoomSlayers',
            help:'How to use', contact:'Contact' }[view.type];
          document.title = (title ? title + ' — ' : '') + 'Spotlight · UPES';
          motion.sync(path);
        }, intent, initialAnchor);
        motion.moveRows(previousRows);
        if (waitingForRank && session.user && view.type === 'list') {
          const dialog = document.querySelector('dialog[open]');
          if (dialog) dialog.addEventListener('close', resumeFindMine, {once:true});
          else findMine();
        }
        return true;
      };
      if (changingPage && !loading) await motion.changePage(commit, sharedHandle, intent?.avatar);
      else commit();
    } catch {
      if (disposed || request !== generation) return;
      if (lastLocation === locationKey && !root.querySelector('.route-skeleton, .route-error') && root.querySelector('.masthead')) {
        let note = root.querySelector('.connection-note');
        if (!note) { note = document.createElement('div'); note.className = 'connection-note'; note.setAttribute('role','status'); root.querySelector('main')?.prepend(note); }
        note.textContent = 'Connection interrupted. Showing the last available board.';
        fingerprint = '';
      } else {
        fingerprint = '';
        announcement = 'Board unavailable. Check your connection and try again.';
        const body = '<main class="page-width missing-page route-error" id="main-content" tabindex="-1"><h1>Board unavailable</h1><p>Check your connection and try again.</p><button class="button button-ink" data-act="retry">Try again</button></main>';
        updatePage(() => {
          root.innerHTML = lastPath ? header(session,view) + body + footer(session) : body;
          document.title = 'Board unavailable — Spotlight · UPES';
          motion.sync(path);
        }, intent);
      }
    } finally {
      clearTimeout(pendingTimer);
      if (!disposed && request === generation) {
        navigation = null;
        root.removeAttribute('aria-busy');
        if (routeStatus && routeStatus.textContent !== announcement) routeStatus.textContent = announcement;
      }
    }
  }

  async function navigate(path, source = null) {
    const target = new URL(path, window.location.origin);
    if (target.origin !== window.location.origin) return;
    const current = location.pathname + location.search + location.hash;
    const link = source?.closest('a[data-route]');
    if (current !== target.pathname + target.search + target.hash) {
      if (lastLocation === current) {
        const returnTo = {focus:focusKey(link || document.activeElement), scrollY:window.scrollY};
        const rect = link?.getBoundingClientRect();
        if (rect && rect.bottom > 0 && rect.top < window.innerHeight) returnTo.linkTop = rect.top;
        if (route().type === 'list') { returnTo.search = search; returnTo.limit = limit; }
        history.replaceState({...history.state, spotlightReturn:returnTo}, '');
      }
      history.pushState(null,'',target.pathname + target.search + target.hash);
    }
    navigation = {active:document.activeElement, avatar:source?.matches('.avatar') ? source : link?.querySelector('.avatar')};
    await refresh(true);
  }

  async function copyLink() {
    if (!detail) return;
    const feedback = root.querySelector('.action-feedback');
    const url = new URL(profilePath(detail.handle), window.location.origin).href;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(url);
      if (feedback) feedback.textContent = 'Profile link copied.';
    } catch {
      if (feedback) {
        feedback.textContent = 'Profile link ';
        const input = document.createElement('input');
        input.value = url; input.readOnly = true;
        input.setAttribute('aria-label', 'Profile link');
        feedback.append(input); input.focus(); input.select();
      }
    }
  }

  function click(event) {
    const link = event.target.closest?.('a[data-route]');
    if (link && !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey && event.button === 0) {
      event.preventDefault();
      void navigate(link.getAttribute('href'), link);
      const menu = link.closest(headerMenus);
      if (menu && menuOpen(menu)) setMenuOpen(menu,false);
      return;
    }
    const control = event.target.closest?.('[data-act]');
    if (!control) return;
    switch (control.dataset.act) {
      case 'buy': actions.onBuy?.(control.dataset.pack); break;
      case 'earn': actions.onEarn?.(control.dataset.task); break;
      case 'cosmetic': actions.onCosmetic?.(control.dataset.item, control.dataset.shopAction); break;
      case 'preview-nameplate': actions.onNameplatePreview?.(control.dataset.item,session.profile); break;
      case 'filter-nameplates':
        ownedNameplates = control.dataset.nameplateFilter === 'owned';
        filterNameplates(root,ownedNameplates);
        break;
      case 'login': actions.onLogin?.(); break;
      case 'edit': actions.onEdit?.(); break;
      case 'receipts': actions.onReceipts?.(); break;
      case 'motion': motion.toggle(); break;
      case 'navigation': {
        const menu = control.closest('.mast-nav');
        setMenuOpen(menu,!menuOpen(menu));
        break;
      }
      case 'sign-out': actions.onSignOut?.(); break;
      case 'share': if (detail) actions.onShare?.(detail); break;
      case 'report': if (detail) actions.onReport?.(detail.handle); break;
      case 'copy': void copyLink(); break;
      case 'find-me': findMine(); break;
      case 'more': limit += 40; updateSearch(); break;
      case 'retry': void refresh(true); break;
    }
    if (control.closest('.account-popover')) control.closest('details').open = false;
  }

  function closeOtherMenus(event) {
    const current = event.target.closest?.(headerMenus);
    for (const menu of root.querySelectorAll(headerMenus)) {
      if (menu !== current && menuOpen(menu)) setMenuOpen(menu,false);
    }
  }

  function closeMenuOnEscape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const open = [...root.querySelectorAll(headerMenus)].find(menuOpen);
    if (!open) return;
    event.preventDefault();
    setMenuOpen(open,false);
    open.firstElementChild.focus({preventScroll:true});
  }

  function input(event) {
    if (event.target.matches('[data-board-search]')) {
      search = event.target.value; limit = 40; updateSearch();
      const notice = root.querySelector('#board-notice');
      if (notice) notice.textContent = '';
    }
  }

  async function submit(event) {
    const form = event.target;
    if (!form.matches('[data-contact-form]')) return;
    event.preventDefault();
    const send = form.querySelector('button[type=submit]');
    const status = form.querySelector('[data-contact-status]');
    if (send.disabled) return;
    send.disabled = true;
    status.textContent = 'Sending…';
    try {
      const response = await fetch('/api/contact', {
        method:'POST', headers:{ 'Content-Type':'application/json', 'X-Spotlight-Request':'1' },
        body:JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Your message could not be sent.');
      form.reset();
      status.textContent = 'Message sent to DoomSlayers.';
    } catch (error) { status.textContent = error.message || 'Your message could not be sent. Try again.'; }
    finally { send.disabled = false; }
  }

  const pop = event => {
    navigation = {active:document.activeElement, traverse:true, returnTo:event.state?.spotlightReturn};
    void refresh(true);
  };
  const onVisible = () => {
    if (!document.hidden && !studio.busy() && !document.querySelector('dialog[open], [data-contact-form]:focus-within, [data-studio-upload]:focus-within')) void refresh();
  };
  const onImageError = event => { if (event.target instanceof HTMLImageElement && event.target.closest('.avatar')) event.target.hidden = true; };
  root.addEventListener('click',click);
  root.addEventListener('input',input);
  root.addEventListener('submit',submit);
  root.addEventListener('error',onImageError,true);
  window.addEventListener('popstate',pop);
  document.addEventListener('click',closeOtherMenus);
  document.addEventListener('keydown',closeMenuOnEscape);
  document.addEventListener('visibilitychange',onVisible);
  const timer = window.setInterval(onVisible,30_000);
  return {refresh,navigate,dispose() {
    disposed = true;
    motion.dispose();
    studio.dispose();
    clearInterval(timer);
    root.removeEventListener('click',click); root.removeEventListener('input',input); root.removeEventListener('submit',submit);
    root.removeEventListener('error',onImageError,true);
    document.removeEventListener('click',closeOtherMenus);
    document.removeEventListener('keydown',closeMenuOnEscape);
    window.removeEventListener('popstate',pop); document.removeEventListener('visibilitychange',onVisible);
  }};
}
