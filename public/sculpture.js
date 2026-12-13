const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const cameraYaw = 0.57;
const cameraPitch = 0.29;

export function mountSculpture(stage, initiallyPaused = false) {
  const canvas = stage.querySelector('.sculpture-canvas');
  const turnButton = stage.querySelector('.sculpture-turn');
  const noop = () => {};
  if (!canvas || !window.matchMedia || !window.requestAnimationFrame) return { dispose:noop, setScroll:noop, setPaused:noop, setHolder:noop };
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  const connection = navigator.connection;
  let visible = true, paused = initiallyPaused, disposed = false, loading = false, failed = false;
  let contextLost = false, renderWidth = 0, renderHeight = 0;
  let view, raf = 0, clock = 0, last = 0, lastDraw = 0, scroll = 0, easedScroll = 0;
  let targetX = 0, targetY = 0, pointerX = 0, pointerY = 0;
  let drag = null, targetAngle = 0, angle = 0;
  function holderPhase(handle) {
    let signature = 0;
    for (const char of String(handle || '')) signature = (signature * 31 + char.charCodeAt(0)) >>> 0;
    return (signature % 1000) / 1000 * TAU;
  }
  let phase = holderPhase(stage.dataset.sculpture), nextPhase = phase, lastPose = [0, cameraYaw, cameraPitch];
  const canRun = () => !disposed && !failed && !contextLost && visible && !paused && !document.hidden && !reduced.matches && !connection?.saveData;

  function resize() {
    if (!view || contextLost) return;
    const bounds = stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.65, 1000 / Math.max(1, bounds.width, bounds.height));
    const w = Math.max(1, Math.round(bounds.width * dpr)), h = Math.max(1, Math.round(bounds.height * dpr));
    if (renderWidth === w && renderHeight === h) return;
    renderWidth = w;
    renderHeight = h;
    view.resize(w, h);
    if (paused && visible && stage.classList.contains('sculpture-live')) view.draw(...lastPose);
  }
  function tick(now) {
    raf = 0;
    if (!canRun() || !view) return;
    const dt = last ? Math.min(now - last, 48) / 1000 : 0;
    last = now;
    clock += dt;
    const mix = 1 - Math.exp(-7 * dt);
    pointerX += (targetX - pointerX) * mix;
    pointerY += (targetY - pointerY) * mix;
    angle += (targetAngle - angle) * mix;
    easedScroll += (scroll - easedScroll) * mix;
    phase += Math.atan2(Math.sin(nextPhase - phase), Math.cos(nextPhase - phase)) * mix;
    if (!lastDraw || now - lastDraw >= 1000 / 32) {
      const ramp = Math.min(clock / 1.2, 1);
      lastPose = [
        clock,
        cameraYaw + angle + ramp * (.14 * Math.sin(clock * .27 + phase) + pointerX * .27 + easedScroll * .52),
        cameraPitch + ramp * (.045 * Math.sin(clock * .34 - phase) - pointerY * .12 + easedScroll * .21)
      ];
      view.draw(...lastPose);
      lastDraw = now;
      stage.classList.add('sculpture-live');
    }
    raf = window.requestAnimationFrame(tick);
  }
  function sync() {
    if (!canRun()) {
      endDrag();
      window.cancelAnimationFrame(raf); raf = 0; last = 0; lastDraw = 0;
      if (reduced.matches || connection?.saveData) stage.classList.remove('sculpture-live');
      return;
    }
    if (view) {
      resize();
      if (!raf) raf = window.requestAnimationFrame(tick);
    } else if (!loading) {
      let context;
      try { context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' }); }
      catch { /* Some browsers block WebGL even when the API is present. */ }
      if (!context) { failed = true; return; }
      loading = true;
      import('./crystal-art.js').then(({ createCrystalScene }) => {
        if (canRun()) view = createCrystalScene(canvas, context);
      }).catch(() => { failed = true; }).finally(() => { loading = false; if (!disposed) sync(); });
    }
  }
  function beginDrag(event) {
    if (!view || !canRun() || drag || event.button !== 0 || event.isPrimary === false ||
        event.target.closest?.('.sculpture-turn')) return;
    drag = { id:event.pointerId, x:event.clientX, y:event.clientY, angle:targetAngle,
      width:Math.max(1, stage.getBoundingClientRect().width), horizontal:false };
    stage.setPointerCapture?.(event.pointerId);
  }
  function endDrag(event) {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    const id = drag.id;
    drag = null;
    delete stage.dataset.dragging;
    if (stage.hasPointerCapture?.(id)) stage.releasePointerCapture(id);
  }
  function pointer(event) {
    if (!canRun()) return;
    if (drag) {
      if (drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!drag.horizontal) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
        if (Math.abs(dy) > Math.abs(dx)) { endDrag(event); return; }
        drag.horizontal = true;
        stage.dataset.dragging = '';
        leave();
      }
      targetAngle = drag.angle + TAU * dx / drag.width;
      return;
    }
    if (!finePointer.matches || event.pointerType === 'touch') return;
    const rect = stage.getBoundingClientRect();
    targetX = clamp((event.clientX - rect.left) / Math.max(rect.width, 1) * 2 - 1, -1, 1);
    targetY = clamp((event.clientY - rect.top) / Math.max(rect.height, 1) * 2 - 1, -1, 1);
  }
  function leave() { targetX = targetY = 0; }
  function turn() { if (canRun() && view) targetAngle += Math.PI / 2; }
  function lost(event) {
    event.preventDefault();
    contextLost = true;
    stage.classList.remove('sculpture-live');
    sync();
  }
  function restored() {
    contextLost = false;
    // Three restores its renderer from the same event before the next frame.
    sync();
  }
  const intersection = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting); sync();
  }) : null;
  const sizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  if (intersection) {
    const bounds = stage.getBoundingClientRect();
    visible = bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight;
    intersection.observe(stage);
  }
  sizeObserver?.observe(stage);
  window.addEventListener('resize', resize, {passive:true});
  stage.addEventListener('pointerdown', beginDrag, {passive:true});
  stage.addEventListener('pointermove', pointer, {passive:true});
  stage.addEventListener('pointerleave', leave);
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('lostpointercapture', endDrag);
  turnButton?.addEventListener('click', turn);
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', sync);
  connection?.addEventListener?.('change', sync);
  sync();
  return {
    setScroll(value) { scroll = clamp(Number.isFinite(value) ? value : 0, 0, 1); },
    setPaused(value) { paused = Boolean(value); sync(); },
    setHolder(handle) { nextPhase = holderPhase(handle); },
    dispose() {
      disposed = true; window.cancelAnimationFrame(raf);
      endDrag();
      intersection?.disconnect(); sizeObserver?.disconnect();
      window.removeEventListener('resize', resize);
      stage.removeEventListener('pointerdown', beginDrag);
      stage.removeEventListener('pointermove', pointer); stage.removeEventListener('pointerleave', leave);
      stage.removeEventListener('pointerup', endDrag);
      stage.removeEventListener('pointercancel', endDrag);
      stage.removeEventListener('lostpointercapture', endDrag);
      turnButton?.removeEventListener('click', turn);
      canvas.removeEventListener('webglcontextlost', lost); canvas.removeEventListener('webglcontextrestored', restored);
      document.removeEventListener('visibilitychange', sync);
      reduced.removeEventListener('change', sync); connection?.removeEventListener?.('change', sync);
      stage.classList.remove('sculpture-live');
      view?.dispose();
    }
  };
}
