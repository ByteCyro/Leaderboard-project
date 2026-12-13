import { mountBoard } from './board.js';
import { createFlows } from './flows.js';
import { showShareCard } from './extras.js';
import { mountAdmin, mountAdminVerification } from './admin.js';
import { watchMotion } from './motion.js';

const root = document.getElementById('app');
if (location.pathname === '/admin' || location.pathname === '/admin/verify') {
  watchMotion(() => {});
  if (location.pathname === '/admin/verify') await mountAdminVerification(root);
  else await mountAdmin(root);
} else {
  const board = mountBoard(root, {
    onBuy: pack => flows.buy(pack),
    onEarn: task => flows.earn(task),
    onCosmetic: (item, action) => flows.cosmetic(item, action),
    onNameplatePreview: (item, profile) => flows.previewNameplate(item,profile),
    onEdit: () => flows.edit(),
    onLogin: () => flows.login(),
    onReport: handle => flows.report(handle),
    onSignOut: () => flows.signOut(),
    onShare: profile => showShareCard(profile),
    onReceipts: () => flows.receipts()
  });
  const flows = createFlows({ refresh: () => board.refresh(true), navigate: path => board.navigate(path) });
  await board.refresh();
  await flows.resume();
}
