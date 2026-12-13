import { esc } from './format.js';
import { videoSource } from './cosmetics.js';

const placements = { nameplate:'Nameplate', banner:'Banner' };

export function videoLibrary(studio, session) {
  if (!studio || !session.profile || (!studio.slots && !studio.clips.length)) return '';
  const used = studio.clips.filter(clip => clip.slot <= studio.slots).length;
  const controls = (clip, key, label) => {
    const equipped = clip.placements.includes(key);
    return `<button type="button" class="button button-outline" data-studio-action="${equipped ? 'remove' : 'equip'}"
      data-video="${esc(clip.id)}" data-placement="${key}">${equipped ? 'Remove from ' + label.toLowerCase() : 'Use as ' + label.toLowerCase()}</button>`;
  };
  const clips = studio.clips.map(clip => `<li class="studio-clip">
    <video controls playsinline muted preload="none" disablepictureinpicture src="${esc(videoSource(clip.id))}" aria-label="${esc(clip.title)} preview"></video>
    <div class="studio-clip-main"><h3>${esc(clip.title)}</h3>
      <p>${Math.ceil(clip.durationMs / 1000)} sec${clip.placements.length ? ' · ' + clip.placements.map(key => placements[key]).filter(Boolean).join(' + ') : ''}</p>
      ${!clip.available ? '<p>Upgrade to equip this saved clip.</p>' : ''}
      <div class="studio-clip-actions">${clip.available ? Object.entries(placements).map(([key,label]) => controls(clip,key,label)).join('') : ''}
      <button type="button" class="text-button" data-studio-action="delete" data-video="${esc(clip.id)}">Delete clip</button></div></div></li>`).join('');
  return `<section class="shop-group studio-library" id="video-library" aria-labelledby="studio-heading" tabindex="-1">
    <div class="studio-heading"><h2 id="studio-heading">Your video library</h2>
      ${studio.slots ? `<p>${used} of ${studio.slots} saved slots used · ${studio.seconds} sec max per clip</p>` : '<p>Activate Video Uploads to equip a saved clip.</p>'}</div>
    ${studio.slots && used < studio.slots ? `<form class="studio-upload" data-studio-upload data-max-bytes="${studio.maxBytes}">
      <label>Clip name <input name="title" type="text" maxlength="60" placeholder="Optional"></label>
      <label>H.264 MP4 file <input name="clip" type="file" accept="video/mp4,.mp4" required></label>
      <button type="submit" class="button button-accent">Save clip</button>
      <p>Up to ${studio.maxBytes / 1024 ** 2} MiB per clip. Nameplates fill your leaderboard row. Banners fill your profile details panel. Both play muted.</p></form>` :
      studio.slots ? '<p>Delete a saved clip to free a slot.</p>' : ''}
    <p data-studio-status class="studio-status" role="status"></p>
    ${clips ? `<ul class="studio-clips">${clips}</ul>` : ''}</section>`;
}

export function mountVideoStudio(root, refresh) {
  let busy = false;
  const feedback = message => {
    const status = root.querySelector('[data-studio-status]');
    if (status) status.textContent = message;
  };
  async function apply(path, options, control, progress, done) {
    if (busy) return;
    busy = true;
    control.disabled = true;
    feedback(progress);
    try {
      const response = await fetch(path,{method:'POST',...options,headers:{ ...options.headers, 'X-Spotlight-Request':'1' }});
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Try again in a moment.');
      await refresh();
      feedback(done);
    } catch (error) { feedback(error.message); }
    finally { busy = false; control.disabled = false; }
  }
  function submit(event) {
    const form = event.target;
    if (!form.matches('[data-studio-upload]')) return;
    event.preventDefault();
    const file = form.elements.clip.files[0];
    if (!file) return feedback('Choose an MP4 video.');
    if (file.size > Number(form.dataset.maxBytes)) return feedback('This file exceeds your upload size limit.');
    const title = form.elements.title.value.trim() || file.name.replace(/\.mp4$/i,'').slice(0,60);
    const path = '/api/me/videos?' + new URLSearchParams({title});
    void apply(path,{body:file,headers:{'Content-Type':'video/mp4'}},form.querySelector('[type=submit]'),'Uploading clip…','Clip saved. Choose where to display it.');
  }
  function click(event) {
    const button = event.target.closest('[data-studio-action]');
    if (!button || busy) return;
    const { video, placement, studioAction:action } = button.dataset;
    if (action === 'delete' && !window.confirm('Delete this saved clip? It will be removed from your profile.')) return;
    const options = {headers:{'Content-Type':'application/json'},body:JSON.stringify({placement})};
    const done = { equip:'Video equipped.', remove:'Video removed from your profile.', delete:'Clip deleted.' }[action];
    void apply('/api/me/videos/' + encodeURIComponent(video) + '/' + action,options,button,'Updating clip…',done);
  }
  root.addEventListener('submit',submit);
  root.addEventListener('click',click);
  return {
    busy:() => busy,
    dispose() { root.removeEventListener('submit',submit); root.removeEventListener('click',click); },
  };
}
