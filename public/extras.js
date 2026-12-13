const el = (tag, text, className) => {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (className) item.className = className;
  return item;
};
function button(text, listener, className = 'button button-outline') {
  const item = el('button', text, className);
  item.type = 'button';
  item.addEventListener('click', listener);
  return item;
}
const date = when => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(when);
const formatXp = amount => Number(amount ?? 0).toLocaleString('en-IN') + ' XP';

const cardFont = '"Helvetica Neue", Arial, sans-serif';
const cardMono = 'ui-monospace, Menlo, monospace';

function crystalMark(ctx, x, y, r) {
  const points = [[0,-1],[.77,-.50],[.89,.37],[0,1],[-.89,.37],[-.77,-.50]];
  const facets = ['#d8b6ff','#aa73f0','#7044ab','#502b82','#915cc9','#f0ddff'];
  points.forEach((p, index) => {
    const next = points[(index + 1) % points.length];
    ctx.beginPath();
    ctx.moveTo(x, y + r * .12);
    ctx.lineTo(x + p[0] * r, y + p[1] * r);
    ctx.lineTo(x + next[0] * r, y + next[1] * r);
    ctx.closePath();
    ctx.fillStyle = facets[index];
    ctx.fill();
  });
}

async function imageAsset(src) {
  if (!src) return null;
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    await img.decode();
    return img;
  } catch { return null; }
}

function localPhoto(value) {
  if (!value) return '';
  try {
    const url = new URL(value, location.origin);
    return url.origin === location.origin ? url.href : '';
  } catch { return ''; }
}

function wrapText(ctx, text, width, count) {
  const lines = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      if (lines.length === count) {
        let last = lines.pop();
        while (last && ctx.measureText(last + '…').width > width) last = Array.from(last).slice(0, -1).join('');
        lines.push(last + '…');
        return lines;
      }
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

async function story(profile, canvas, when) {
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image preview is unavailable in this browser.');
  const [art, avatar] = await Promise.all([imageAsset('/art/spotlight-crystal.webp'), imageAsset(localPhoto(profile.avatar))]);
  const accent = '#c9a0ff', cream = '#f6f1ff', muted = '#bfb1ca';
  ctx.fillStyle = '#0d0a12';
  ctx.fillRect(0, 0, 1080, 1920);
  const aura = ctx.createRadialGradient(725,815,16,725,815,670);
  aura.addColorStop(0,'#392251'); aura.addColorStop(.52,'#22172f'); aura.addColorStop(1,'#0d0a12');
  ctx.fillStyle = aura;
  ctx.fillRect(0,0,1080,1920);
  crystalMark(ctx,100,103,37);
  ctx.fillStyle = cream;
  ctx.font = 'bold 58px ' + cardFont;
  ctx.fillText('Spotlight', 153, 122);
  ctx.textAlign = 'right';
  ctx.font = '27px ' + cardMono;
  ctx.fillText('UPES / DEHRADUN', 1006, 114);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#4b3a5b';
  ctx.fillRect(74,174,932,2);
  const artWidth = 1070;
  if (art) {
    const height = artWidth * art.naturalHeight / art.naturalWidth;
    ctx.drawImage(art, (1080-artWidth)/2, (profile.rank ? 785 : 695) - height/2, artWidth, height);
  } else crystalMark(ctx,560,profile.rank ? 790 : 705,270);
  if (profile.rank) {
    ctx.fillStyle = muted;
    ctx.font = '28px ' + cardMono;
    ctx.fillText('CAMPUS RANK',76,261);
    ctx.fillStyle = cream;
    ctx.font = 'bold 179px ' + cardFont;
    ctx.fillText('#' + profile.rank,63,431,942);
  }
  ctx.fillStyle = accent;
  ctx.textAlign = 'right';
  ctx.font = 'bold 36px ' + cardMono;
  ctx.fillText(formatXp(profile.xp), 1004, 260, 470);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#4b3a5b';
  ctx.fillRect(74,1210,932,2);
  ctx.save();
  ctx.beginPath(); ctx.arc(124,1317,48,0,Math.PI*2); ctx.clip();
  if (avatar) {
    const edge = Math.min(avatar.naturalWidth, avatar.naturalHeight);
    ctx.drawImage(avatar,(avatar.naturalWidth-edge)/2,(avatar.naturalHeight-edge)/2,edge,edge,76,1269,96,96);
  } else {
    ctx.fillStyle = '#302041'; ctx.fillRect(76,1269,96,96);
    ctx.fillStyle = accent; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '600 36px ' + cardFont;
    ctx.fillText(profile.name.trim().split(/\s+/).slice(0,2).map(part => Array.from(part)[0] || '').join('').toUpperCase(),124,1318,79);
  }
  ctx.restore();
  ctx.strokeStyle = '#826e95'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(124,1317,48,0,Math.PI*2); ctx.stroke();
  ctx.fillStyle = muted; ctx.font = '36px ' + cardMono;
  ctx.fillText('@' + profile.handle,198,1330,798);
  ctx.fillStyle = cream;
  let size = 112;
  const name = profile.name.trim().replace(/\s+/g, ' ');
  let nameLines;
  do {
    ctx.font = 'bold ' + size + 'px ' + cardFont;
    nameLines = wrapText(ctx,name,932,2);
    size -= 3;
  } while (size >= 35 && nameLines.join(' ') !== name);
  nameLines.forEach((line,index) => ctx.fillText(line,70,1493+index*101,935));
  const slogan = profile.slogan || profile.bio;
  if (slogan) {
    ctx.fillStyle = '#d9cde2'; ctx.font = '43px ' + cardFont;
    const first = nameLines.length > 1 ? 1681 : 1612;
    wrapText(ctx,slogan,922,2).forEach((line,index) => ctx.fillText(line,76,first+index*55,927));
  }
  ctx.fillStyle = '#4b3a5b'; ctx.fillRect(74,1790,932,2);
  ctx.fillStyle = accent; ctx.font = '28px ' + cardMono;
  ctx.fillText(date(when).toLocaleUpperCase('en-IN'),76,1860);
}

export function showShareCard(profile) {
  const dialog = el('dialog', null, 'utility-dialog');
  dialog.setAttribute('aria-labelledby', 'share-heading');
  const close = button('×', () => dialog.close(), 'utility-close');
  close.setAttribute('aria-label', 'Close share card');
  const title = el('h2', 'Share profile card');
  title.id = 'share-heading';
  title.tabIndex = -1;
  const head = el('div', null, 'utility-head');
  head.append(title, close);
  const canvas = el('canvas', null, 'story-preview');
  canvas.setAttribute('role','img');
  canvas.setAttribute('aria-label', 'Story card for ' + profile.name + ' with ' + formatXp(profile.xp) + (profile.rank ? ' at rank ' + profile.rank : ''));
  const frame = el('div', null, 'story-frame');
  frame.setAttribute('aria-busy','true');
  frame.append(canvas);
  const actions = el('div', null, 'utility-actions');
  const status = el('p', '', 'utility-note');
  status.setAttribute('role', 'status');
  const link = new URL('/u/' + encodeURIComponent(profile.handle), location.origin).href;
  const when = Date.now();
  const filename = 'spotlight-' + profile.handle + '.png';
  let exportBlob, shareFile;
  const blobReady = () => new Promise(resolve => canvas.toBlob(resolve,'image/png'));
  const save = button('Download Story card', () => {
    if (!exportBlob) return;
    const objectURL = URL.createObjectURL(exportBlob);
    const a = el('a');
    a.href = objectURL; a.download = filename;
    dialog.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(objectURL), 15000);
    status.textContent = 'Story card download started.';
    save.dataset.done = 'true';
  }, 'button button-accent');
  save.disabled = true;
  const share = button('Share Story card', async () => {
    if (!shareFile) return;
    share.disabled = true;
    try { await navigator.share({ files: [shareFile] }); status.textContent = 'Story card shared.'; }
    catch (error) { if (error.name !== 'AbortError') status.textContent = 'Download the card to share it from your device.'; }
    finally { share.disabled = false; }
  }, 'button button-accent');
  share.hidden = true;
  const copy = button('Copy profile link', async () => {
    try { await navigator.clipboard.writeText(link); status.textContent = 'Profile link copied.'; copy.dataset.done = 'true'; }
    catch { const field = el('input'); field.value = link; field.readOnly = true; field.setAttribute('aria-label','Profile link'); status.replaceChildren(field); field.select(); }
  });
  actions.append(share, save, copy);
  dialog.append(head, frame, actions, status);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
  title.focus({preventScroll:true});
  status.textContent = 'Preparing your Story card…';
  story(profile, canvas, when).then(blobReady).then(blob => {
    if (!dialog.open) return;
    if (!blob) throw new Error('Image export failed. You can still copy the profile link.');
    exportBlob = blob;
    save.disabled = false;
    frame.setAttribute('aria-busy','false');
    status.textContent = '';
    if (typeof navigator.canShare === 'function' && typeof navigator.share === 'function' && typeof File === 'function') {
      const file = new File([blob],filename,{type:'image/png'});
      if (navigator.canShare({files:[file]})) {
        shareFile = file;
        share.hidden = false;
        save.className = 'button button-outline';
      }
    }
  }).catch(error => {
    if (!dialog.open) return;
    frame.setAttribute('aria-busy','false');
    status.textContent = error.message;
  });
}
