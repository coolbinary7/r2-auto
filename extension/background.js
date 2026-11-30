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
