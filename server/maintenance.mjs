import { log } from './http.mjs';

export function startMaintenance(app, logger = console) {
  const jobs = [
    { run:app.prune, failure:'maintenance_prune_failed' },
    { run:app.reconcile, failure:'gateway_reconciliation_failed' },
  ].filter(job => job.run);
  function tick() {
    for (const job of jobs) {
      job.active ??= Promise.resolve().then(job.run)
        .catch(() => log(logger, 'error', job.failure)).finally(() => { job.active = undefined; });
    }
  }
  const timer = setInterval(tick, 60_000);
  timer.unref();
  tick();
  return async () => {
    clearInterval(timer);
    await Promise.all(jobs.map(job => job.active));
  };
}
