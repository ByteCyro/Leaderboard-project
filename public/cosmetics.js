import { esc, safeLink, xp } from './format.js';

export const videoSource = id => '/media/videos/' + encodeURIComponent(id) + '.mp4';
export const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0] || '').join('').toUpperCase();
export const artworkSource = id => '/media/artwork/' + encodeURIComponent(id);

function artAttributes(art, style = '') {
  const uploaded = art ? ` data-uploaded-art="${art.animated ? 'animated' : 'static'}"` : '';
  const css = (art ? `--uploaded-art:url('${artworkSource(art.id)}');` : '') + style;
  return uploaded + (css ? ` style="${esc(css)}"` : '');
}

export function artworkLayer(art, className) {
  return art ? `<span class="${className}"${artAttributes(art)} aria-hidden="true"></span>` : '';
}

export function rankBorder(border) {
  if (!border?.enabled) return '';
  const values = `--rank-color:${border.color};--rank-thickness:${border.thickness}px;--rank-stroke:${border.stroke};--rank-glow:${border.glow}px;--rank-slice:${border.slice}%;`;
  return `<span class="custom-rank-border" data-rank-border="${esc(border.rank)}"${artAttributes(border.art,values)} aria-hidden="true"></span>`;
}

export function avatarFrame(art) {
  return artworkLayer(art,'avatar-frame-art') || '<span class="avatar-effect" aria-hidden="true"><i></i><i></i></span>';
}

function safeImage(value) {
  if (!value) return '';
  if (/^\/(?!\/)[a-z0-9/_.%~-]+$/i.test(value) || /^data:image\/(png|jpeg|webp);base64,[\w+/=]+$/i.test(value)) return value;
  return safeLink(value);
}

export function avatar(profile, large = false) {
  const handle = profile.handle || profile.name || '?';
  let hash = 0;
  for (const char of handle) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  const source = safeImage(profile.avatar);
  const frame = ['paper', 'ink', 'moss', 'coral', 'ember', 'sunset', 'violet', 'mint', 'classic', 'ocean', 'orchid', 'cobalt', 'sunrise', 'forest', 'mono', 'electric', 'none'].includes(profile.frame) ? profile.frame : 'paper';
  const shopFrame = profile.cosmetics?.frame;
  return `<span class="avatar avatar-${hash % 6} frame-${frame}${large ? ' avatar-large' : ''}${profile.rank === 1 ? ' crystal-frame' : ''}"${shopFrame ? ` data-shop-frame="${esc(shopFrame)}"` : ''} aria-hidden="true"><span>${esc(initials(profile.name))}</span>${source ? `<img alt="" loading="lazy" referrerpolicy="no-referrer" src="${esc(source)}">` : ''}${artworkLayer(profile.cosmeticArt?.avatar,'avatar-image-art')}${shopFrame ? avatarFrame(profile.cosmeticArt?.frame) : ''}</span>`;
}

export function cosmeticVideo(id) {
  return `<video class="cosmetic-video" data-cosmetic-video="${esc(videoSource(id))}" muted loop playsinline preload="none" aria-hidden="true" disablepictureinpicture disableremoteplayback></video>`;
}

export function nameplateArt(item, video, art) {
  if (video) return `<span class="nameplate-art nameplate-video" aria-hidden="true">${cosmeticVideo(video)}</span>`;
  return item ? `<span class="nameplate-art" data-nameplate="${esc(item)}"${artAttributes(art)} aria-hidden="true"><span></span></span>` : '';
}

export function nameplatePreview(profile, item, art) {
  const sample = profile || { name:'Spotlight', course:'UPES' };
  return `<div class="nameplate-sample">${nameplateArt(item,null,art)}${avatar(sample)}
    <span class="nameplate-sample-copy"><strong>${esc(sample.name)}</strong><small>${esc(sample.course || sample.slogan || '@' + sample.handle)}</small></span></div>`;
}

export function bannerArt(item, art) {
  return `<span class="banner-art" data-banner="${esc(item)}"${artAttributes(art)}>${art ? '' : '<span class="banner-light"></span><span class="banner-orbit"><i></i></span>'}</span>`;
}

export function badge(mark) {
  const milestone = mark.xp === undefined ? '' : ` data-milestone="${esc(mark.id)}"`;
  const subtitle = milestone ? ` · ${xp(mark.xp)} XP` : '';
  return `<span class="milestone-emblem"${milestone}${artAttributes(mark.art)} title="${esc(mark.name + subtitle)}" aria-label="${esc(mark.name)} badge" role="img"><span aria-hidden="true">${esc(mark.mark || '✦')}</span></span>`;
}

export function highestBadge(total, milestones) {
  const highest = milestones.findLast(mark => total >= mark.xp);
  return highest ? badge(highest) : '';
}

export function profileMilestones(total, owner, milestones) {
  const earned = milestones.filter(mark => total >= mark.xp);
  const next = milestones[earned.length];
  if (!earned.length && (!owner || !next)) return '';
  return `<section class="profile-milestones" aria-labelledby="milestones-heading"><h2 id="milestones-heading">Milestones</h2>
    ${earned.length ? `<ul>${earned.map(mark => `<li>${badge(mark)}<span>${esc(mark.name)}<small>${xp(mark.xp)} XP</small></span></li>`).join('')}</ul>` : ''}
    ${owner && next ? `<p>Next badge · ${esc(next.name)} at ${xp(next.xp)} XP</p>` : ''}</section>`;
}

export function createCosmeticPlayback(root) {
  const videos = new Map();
  let enabled = false;
  function update(video, visible) {
    if (!enabled || !visible || window.navigator.connection?.saveData) {
      if (!video.paused) video.pause();
      return;
    }
    if (video.dataset.couldNotPlay) return;
    if (!video.hasAttribute('src')) {
      video.addEventListener('playing', () => { video.dataset.playable = ''; }, {once:true});
      video.addEventListener('error', () => { video.dataset.couldNotPlay = 'true'; }, {once:true});
      video.muted = true;
      video.src = video.dataset.cosmeticVideo;
    }
    if (video.paused) video.play()?.catch(() => {});
  }
  const observer = window.IntersectionObserver && new window.IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!videos.has(target)) continue;
      videos.set(target,isIntersecting);
      update(target,isIntersecting);
    }
  });
  function release(video) {
    observer?.unobserve(video);
    update(video,false);
    if (video.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
  }
  return {
    sync() {
      if (!observer) return;
      for (const video of videos.keys()) {
        if (root.contains(video)) continue;
        release(video);
        videos.delete(video);
      }
      for (const video of root.querySelectorAll('[data-cosmetic-video]')) {
        if (videos.has(video)) continue;
        videos.set(video,false);
        observer.observe(video);
      }
    },
    setEnabled(value) {
      if (enabled === value) return;
      enabled = value;
      for (const [video,visible] of videos) update(video,visible);
    },
    dispose() {
      for (const video of videos.keys()) release(video);
      videos.clear();
      observer?.disconnect();
    },
  };
}
