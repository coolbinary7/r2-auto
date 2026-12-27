// Clic sur l'icône : ouvre / ferme le panneau latéral R2 Auto
browser.browserAction.onClicked.addListener(() => { browser.sidebarAction.toggle(); });

// ---------- Sauvegarde automatique du carnet ----------
// Une extension « temporaire » (about:debugging) est désinstallée à la fermeture de Firefox, et Firefox efface alors
// ses données. Le carnet est donc recopié dans un fichier : Téléchargements › Auto-R2 › carnet-sauvegarde.json
// (le même fichier est remplacé à chaque changement). Au besoin : panneau › Mon carnet › Importer ce fichier.
(function () {
  const KEY = 'r2auto-carnet', AT = 'r2auto-carnet-backupAt';
  let t = null;
  async function backup() {
    const d = await browser.storage.local.get(KEY);
    const c = d[KEY];
    if (!c || !Array.isArray(c.people) || !c.people.length) return; // on n'écrase jamais une sauvegarde avec un carnet vide
    const json = JSON.stringify({ app: 'Auto R2', kind: 'carnet', exportedAt: new Date().toISOString(), ...c }, null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    try {
      const id = await browser.downloads.download({ url, filename: 'Auto-R2/carnet-sauvegarde.json', conflictAction: 'overwrite', saveAs: false });
      const done = (delta) => {
        if (delta.id !== id || !delta.state || delta.state.current === 'in_progress') return;
        browser.downloads.onChanged.removeListener(done);
        URL.revokeObjectURL(url);
        browser.downloads.erase({ id }).catch(() => {}); // le fichier reste, seule la ligne de l'historique disparaît
        if (delta.state.current === 'complete') browser.storage.local.set({ [AT]: Date.now() });
      };
      browser.downloads.onChanged.addListener(done);
    } catch (e) { URL.revokeObjectURL(url); }
  }
  browser.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local' || !ch[KEY]) return;
    clearTimeout(t); t = setTimeout(backup, 8000);
  });
})();

// ---------- Pont direct vers Auto Release (version Firefox) ----------
// La page R2 demande d'envoyer la ligne de fin de sortie à Auto Release ; s'il n'est pas installé dans Firefox, on répond « non ».
browser.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== 'toAutoRelease' || !/^AUTO-R2\t/.test(String(msg.line || ''))) return;
  return browser.runtime.sendMessage('auto-release@bigced.reviews', { type: 'r2bridge', line: msg.line })
    .then(r => ({ ok: !!(r && r.ok) }))
    .catch(() => ({ ok: false }));
});

// ---------- Notifications (surveillance R2 : assets live → passer en A) ----------
browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'notify') return;
  const id = 'r2w-' + Date.now();
  if (sender && sender.tab) notifTabs[id] = sender.tab.id;
  return browser.notifications.create(id, { type: 'basic', iconUrl: browser.runtime.getURL('icons/48.png'), title: String(msg.title || 'Auto R2'), message: String(msg.message || '') }).then(() => ({ ok: true }));
});
const notifTabs = {};
browser.notifications.onClicked.addListener(async (id) => {
  const tabId = notifTabs[id];
  if (!tabId) return;
  try { const t = await browser.tabs.update(tabId, { active: true }); await browser.windows.update(t.windowId, { focused: true }); } catch (e) { /* onglet fermé */ }
});
