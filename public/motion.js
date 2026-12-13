import { createCosmeticPlayback } from './cosmetics.js';

// The board remains readable and navigable when these browser APIs are unavailable.
const reducedMotion = '(prefers-reduced-motion: reduce)';
const preferenceKey = 'spotlight.motion';
const easeOut = 'cubic-bezier(.2,.74,.22,1)';

export function watchMotion(onChange) {
  const html = document.documentElement;
  const media = window.matchMedia?.(reducedMotion);
  let manualPause = false;
  try { manualPause = window.localStorage.getItem(preferenceKey) === 'off'; } catch { /* Storage can be disabled. */ }
  const enabled = () => !manualPause && !media?.matches;
  function apply() {
    html.dataset.motion = enabled() ? 'on' : 'off';
    onChange(enabled());
  }
  function storage(event) {
    if (event.key !== preferenceKey && event.key !== null) return;
    manualPause = event.newValue === 'off';
    apply();
  }
  media?.addEventListener?.('change', apply);
  window.addEventListener('storage', storage);
  apply();
  return {
    enabled,
    systemReduced: () => Boolean(media?.matches),
    toggle() {
      if (media?.matches) return;
      manualPause = !manualPause;
      try { window.localStorage.setItem(preferenceKey, manualPause ? 'off' : 'on'); } catch { /* Still works for this page. */ }
      apply();
    },
    dispose() { media?.removeEventListener?.('change', apply); window.removeEventListener('storage', storage); }
  };
}

export function createBoardMotion(root) {
  const videos = createCosmeticPlayback(root);
  let stage = null, sculpture = null, hero = null;
  let observer = null, modalObserver = null;
  let frame = 0, previousProgress = -1, turningPage = null, routeVersion = 0;
  let holder = null, page = '', enabled = true;
  const seen = new Set();
  const activeAnimations = new Set();
  const rowSelector = 'tr[data-student-id]';
  const frameRequest = callback => window.requestAnimationFrame?.(callback) ?? 0;

  function animate(element, keyframes, options) {
    if (!enabled || !element?.animate) return;
    const animation = element.animate(keyframes, options);
    activeAnimations.add(animation);
    const release = () => activeAnimations.delete(animation);
    animation.finished?.then(release, release);
  }

  function syncButtons() {
    for (const button of root.querySelectorAll('[data-act="motion"]')) {
      const reduced = window.matchMedia?.(reducedMotion).matches;
      button.setAttribute('aria-pressed', String(enabled));
      button.disabled = Boolean(reduced);
      button.setAttribute('aria-label', reduced ? 'Motion paused by your device preference' : 'Animated effects');
      button.dataset.motionHint = reduced ? 'Reduced motion' : enabled ? 'Pause motion' : 'Resume motion';
      const label = button.querySelector('[data-motion-label]');
      if (label) label.textContent = enabled ? 'Motion on' : 'Motion off';
    }
  }

  function scenePaused() { return !enabled || document.hidden || Boolean(document.querySelector('dialog[open]')); }
  function pauseScene() {
    const paused = scenePaused();
    sculpture?.setPaused(paused);
    videos.setEnabled(!paused);
  }

  function updateScroll() {
    frame = 0;
    if (!hero || !enabled || document.hidden) return;
    const rect = hero.getBoundingClientRect();
    const progress = Math.max(0, Math.min(1, -rect.top / Math.max(1, rect.height)));
    if (Math.abs(progress - previousProgress) < .002) return;
    previousProgress = progress;
    hero.style.setProperty('--hero-drift', (progress * 19).toFixed(2) + 'px');
    sculpture?.setScroll(progress);
  }
  function scheduleScroll() {
    if (hero && enabled && !frame && !document.hidden) frame = frameRequest(updateScroll);
  }

  function setEnabled(value) {
    enabled = value;
    syncButtons();
    if (enabled) {
      previousProgress = -1;
      scheduleScroll();
      if (page) observeSections(page);
    } else {
      observer?.disconnect();
      finishTransition(turningPage, true);
      for (const animation of activeAnimations) animation.cancel();
      activeAnimations.clear();
      hero?.style.removeProperty('--hero-drift');
      sculpture?.setScroll(0);
    }
    pauseScene();
  }
  const preference = watchMotion(setEnabled);

  function attachStage() {
    const next = root.querySelector('[data-sculpture]');
    hero = next?.closest('.hero') || null;
    const nextHolder = next?.closest('[data-holder]')?.dataset.holder ?? null;
    if (next) next.dataset.sculpture = nextHolder ?? '';
    if (next && stage) {
      // Preserve the GL context, mesh and current pose through background refreshes.
      if (next !== stage) next.replaceWith(stage);
      stage.dataset.sculpture = nextHolder ?? '';
      if (holder !== null && nextHolder !== holder) {
        sculpture?.setHolder?.(nextHolder || '');
        animate(hero?.querySelector('.poster-person'), [
          { opacity:.5, transform:'translateY(7px)' }, { opacity:1, transform:'translateY(0)' }
        ], { duration:420, easing:easeOut });
      }
    } else if (next) {
      stage = next;
      const element = next;
      import('./sculpture.js').then(({mountSculpture}) => {
        if (stage !== element || !root.contains(element)) return;
        sculpture = mountSculpture(element, scenePaused());
        sculpture.setScroll(enabled ? Math.max(0, previousProgress) : 0);
      }).catch(() => { /* The poster is always available under the canvas. */ });
    } else {
      sculpture?.dispose();
      sculpture = null;
      stage = null;
    }
    holder = nextHolder;
    previousProgress = -1;
    scheduleScroll();
  }

  function observeSections(path) {
    observer?.disconnect();
    if (page !== path) { seen.clear(); page = path; }
    if (!enabled || !window.IntersectionObserver) return;
    observer ??= new window.IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        const key = target.getAttribute('aria-labelledby') || target.id || target.className;
        if (seen.has(key)) continue;
        seen.add(key);
        animate(target, [
          { opacity:.62, transform:'translateY(12px)' }, { opacity:1, transform:'translateY(0)' }
        ], { duration:440, easing:easeOut });
      }
    }, { threshold:.05 });
    for (const target of root.querySelectorAll('[data-reveal]')) observer.observe(target);
  }

  function captureRows() {
    const previous = new Map();
    if (!enabled || document.hidden || !root.querySelector(rowSelector)?.animate) return previous;
    for (const row of root.querySelectorAll(rowSelector)) {
      const rect = row.getBoundingClientRect();
      if (rect.top > window.innerHeight + 120) break;
      if (rect.bottom >= -120) previous.set(row.dataset.studentId, {top:rect.top, rank:row.dataset.rank});
    }
    return previous;
  }
  function moveRows(previous) {
    if (!previous?.size || !enabled) return;
    for (const row of root.querySelectorAll(rowSelector)) {
      const old = previous.get(row.dataset.studentId);
      if (!old || old.rank === row.dataset.rank) continue;
      const rect = row.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const delta = Math.max(-180, Math.min(180, old.top - rect.top));
      animate(row, [{transform:'translateY(' + delta + 'px)'}, {transform:'translateY(0)'}], {duration:440,easing:easeOut});
    }
  }
  function sync(path) {
    attachStage();
    syncButtons();
    observeSections(path);
    videos.sync();
  }

  function portrait(handle) {
    if (!handle) return null;
    const href = '/u/' + encodeURIComponent(handle);
    const main = root.querySelector('.profile-handle')?.textContent.trim() === '@' + handle
      ? root.querySelector('.profile-page .avatar-large') : null;
    if (main) return main;
    const links = [...root.querySelectorAll('a[data-route]')];
    return links.find(link => link.getAttribute('href') === href && link.querySelector('.avatar') &&
      link.getBoundingClientRect().bottom > 0 && link.getBoundingClientRect().top < window.innerHeight)?.querySelector('.avatar');
  }

  function finishTransition(page, skip = false) {
    if (!page || turningPage !== page) return;
    // A new capture can begin before the skipped transition's finished promise settles.
    page.source?.style.removeProperty('view-transition-name');
    page.destination?.style.removeProperty('view-transition-name');
    turningPage = null;
    if (skip) page.transition?.skipTransition?.();
  }

  async function changePage(commit, handle, sourceAvatar) {
    const version = ++routeVersion;
    finishTransition(turningPage, true);
    // Wait for data before capturing the old page. Slow networks get their own pending state.
    if (!enabled || document.hidden || document.querySelector('dialog[open]')) { commit(); return; }
    if (!document.startViewTransition) {
      if (commit() !== false) animate(root.querySelector('main'), [
        { opacity:.7, transform:'translateY(9px)' }, { opacity:1, transform:'translateY(0)' }
      ], {duration:240, easing:easeOut});
      return;
    }
    const source = sourceAvatar && root.contains(sourceAvatar) ? sourceAvatar : portrait(handle);
    const page = {source, destination:null, transition:null};
    turningPage = page;
    if (source) source.style.viewTransitionName = 'spotlight-portrait';
    let attempted = false;
    try {
      page.transition = document.startViewTransition(() => {
        attempted = true;
        if (version !== routeVersion || commit() === false || turningPage !== page) return;
        page.destination = portrait(handle);
        if (page.destination) page.destination.style.viewTransitionName = 'spotlight-portrait';
      });
    } catch (error) {
      finishTransition(page);
      if (attempted) throw error;
      if (version === routeVersion) commit();
      return;
    }
    const transition = page.transition;
    transition.ready.catch(() => {});
    transition.finished.finally(() => finishTransition(page)).catch(() => {});
    await transition.updateCallbackDone;
  }
  function visibility() { pauseScene(); scheduleScroll(); }
  window.addEventListener('scroll', scheduleScroll, {passive:true});
  window.addEventListener('resize', scheduleScroll, {passive:true});
  document.addEventListener('visibilitychange', visibility);
  if (window.MutationObserver) {
    modalObserver = new window.MutationObserver(records => {
      if (records.some(record => record.target.tagName === 'DIALOG' ||
        [...record.addedNodes, ...record.removedNodes].some(node => node.tagName === 'DIALOG'))) pauseScene();
    });
    modalObserver.observe(document.body, {attributes:true,attributeFilter:['open'],childList:true,subtree:true});
  }
  return {
    sync, syncVideos:videos.sync, captureRows, moveRows, changePage, toggle:preference.toggle,
    dispose() {
      stage = null;
      sculpture?.dispose();
      videos.dispose();
      observer?.disconnect();
      modalObserver?.disconnect();
      preference.dispose();
      routeVersion++;
      finishTransition(turningPage, true);
      if (frame) window.cancelAnimationFrame?.(frame);
      for (const animation of activeAnimations) animation.cancel();
      window.removeEventListener('scroll', scheduleScroll);
      window.removeEventListener('resize', scheduleScroll);
      document.removeEventListener('visibilitychange', visibility);
    }
  };
}
