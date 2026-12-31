/* Auto R2 — bandeau dans R2 qui enchaîne la saisie d'une sortie à partir de la fiche du panneau.
 * Tout est calé sur un enregistrement réel (R2 Recorder) : copie de release, ménage, copie de la piste,
 * ISRC / durée / auteurs / mix, copie pour la cover, puis rattachement par glisser-déposer et sauvegarde.
 * Le Submit Release n'est jamais cliqué.
 */
(() => {
  if (window.top !== window) return; // seulement la page principale de R2
  if (window.__r2auto) return;
  window.__r2auto = true;

  const VERSION = (() => { try { return browser.runtime.getManifest().version; } catch (e) { return '?'; } })();
  // Un seul bandeau : après une mise à jour (« Actualiser ») l'ancienne copie du script reste dans la page.
  // La plus récente prend la main, les anciennes se retirent d'elles-mêmes.
  const GEN = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  document.documentElement.setAttribute('data-r2auto-gen', GEN);
  document.querySelectorAll('#r2auto-host').forEach(h => h.remove());
  let dead = false;
  function alive() {
    if (dead) return false;
    let ok = document.documentElement.getAttribute('data-r2auto-gen') === GEN;
    try { void browser.runtime.getURL(''); } catch (e) { ok = false; } // copie orpheline après une mise à jour
    if (!ok) { dead = true; try { mo && mo.disconnect(); } catch (e) { /* rien */ } try { if (host) host.remove(); } catch (e) { /* rien */ } }
    return ok;
  }
  const JOB = 'r2job', SET = 'r2settings', STATE = 'r2state', PROJ = 'r2projects', CMD = 'r2cmd';
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const norm = (t) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘`]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim();
  const $id = (id) => document.getElementById(id);
  const txt = (el) => (el && (el.innerText || el.textContent) || '').replace(/\s+/g, ' ').trim();
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const page = (o) => (o && o.wrappedJSObject) || o; // objets de la page R2 (Firefox)
  const forPage = (o) => { try { return typeof cloneInto === 'function' ? cloneInto(o, window) : o; } catch (e) { return o; } };

  // ---------- Journal (repris dans « Copier le diagnostic ») ----------
  const LOGS = [];
  const notes = []; // messages affichés par R2 pendant le déroulé
  function log(m) {
    LOGS.push(new Date().toTimeString().slice(0, 8) + ' ' + m);
    if (LOGS.length > 400) LOGS.shift();
  }

  class Stop extends Error { constructor() { super('arrêté à ta demande'); } }
  let stopRequested = false;

  function visible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest && el.closest('#r2auto-host')) return false;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  const vis = (sel) => [...document.querySelectorAll(sel)].find(visible) || null;

  async function waitFor(fn, timeout = 10000, step = 250) {
    const t0 = Date.now();
    for (;;) {
      if (stopRequested) throw new Stop();
      try { const v = fn(); if (v) return v; } catch (e) { if (e instanceof Stop) throw e; }
      if (Date.now() - t0 >= timeout) return null;
      await sleep(step);
    }
  }

  function mouse(el, type, extra = {}) {
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, view: window,
      clientX: r.left + Math.min(r.width / 2, 60), clientY: r.top + r.height / 2, button: 0, ...extra
    }));
  }

  // Clic « comme à la souris » : survol, appui, focus, relâchement, clic
  function click(el) {
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* tant pis */ }
    mouse(el, 'mouseover'); mouse(el, 'mousemove'); mouse(el, 'mousedown');
    if (/^(INPUT|SELECT|TEXTAREA|A|BUTTON)$/.test(el.tagName)) { try { el.focus(); } catch (e) { /* rien */ } }
    mouse(el, 'mouseup');
    el.click();
  }

  function fire(el, ...types) { types.forEach(t => el.dispatchEvent(new Event(t, { bubbles: true }))); }
  function blur(el) {
    el.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    try { el.blur(); } catch (e) { /* rien */ }
  }

  function setText(el, value) {
    try { el.focus(); } catch (e) { /* rien */ }
    el.value = value;
    fire(el, 'input', 'keyup', 'change');
    blur(el);
  }

  // <select> classique : choisit l'option par son texte
  function setSelect(el, wanted) {
    const w = norm(wanted);
    const opts = [...el.options];
    const o = opts.find(x => norm(x.textContent) === w) || opts.find(x => norm(x.textContent).startsWith(w)) || opts.find(x => norm(x.textContent).includes(w));
    if (!o) throw new Error(`« ${wanted} » absent de la liste`);
    if (el.value === o.value && el.selectedIndex === o.index) return;
    try { el.focus(); } catch (e) { /* rien */ }
    el.selectedIndex = o.index;
    fire(el, 'input', 'change');
  }

  function pressKey(el, key, extra = {}) {
    const code = { ArrowDown: 40, Enter: 13, Escape: 27, Tab: 9 }[key] || 0;
    ['keydown', 'keyup'].forEach(t => el.dispatchEvent(new KeyboardEvent(t, { key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true, ...extra })));
  }

  // ---------- Listes maison de R2 (input.r2ComboInput + div#ID_option_N) : elles s'ouvrent au focus ----------
  const lastAdded = [];
  function comboOptions(id) {
    const own = [...document.querySelectorAll(`[id^="${id}_option_"]`)];
    const box = $id(id + '_options');
    const inBox = box ? [...box.querySelectorAll('div, li, td, span')].filter(e => !e.children.length) : [];
    return [...new Set([...own, ...inBox])].filter(e => visible(e) && txt(e));
  }
  // Listes R2 (r2ComboInput). R2 peut : afficher une valeur sans l'avoir vraiment sélectionnée, garder l'option dans le DOM
  // sans la rendre visible, ou ne rendre que les premières options d'une grande liste. On cherche donc l'option EXACTE
  // dans le DOM, on tape le libellé pour faire filtrer R2 si elle n'y est pas, et on ne continue qu'une fois la sélection
  // confirmée par R2 (valeur du champ + option marquée « selectedOption »). Sinon : pause, choix à la main.
  async function setCombo(id, wanted, label, { optional = false } = {}) {
    const input = await waitFor(() => { const e = $id(id); return e && visible(e) ? e : null; }, 8000);
    if (!input) {
      if (optional) { log(`liste ${id} absente (ignorée)`); return false; }
      throw new Error(`champ ${id} introuvable`);
    }
    const isRe = wanted instanceof RegExp;
    const w = isRe ? '' : norm(wanted);
    let target = null; // libellé exact de l'option retenue (si ce n'est pas mot pour mot celui demandé)
    const matches = (t) => target ? norm(t) === norm(target) : (isRe ? wanted.test(String(t || '').trim()) : norm(t) === w);
    const allOpts = () => {
      const own = [...document.querySelectorAll(`[id^="${id}_option_"]`)];
      const box = $id(id + '_options');
      const inBox = box ? [...box.querySelectorAll('div, li, td, span')].filter(e => !e.children.length) : [];
      return [...new Set([...own, ...inBox])].filter(e => txt(e));
    };
    // R2 a-t-il validé ? valeur du champ + (si la liste est dans la page) l'option marquée sélectionnée
    const confirmed = () => {
      if (!matches(input.value)) return false;
      const opts = allOpts();
      if (!opts.length) return true;
      const sel = opts.filter(o => /(^|\s)selectedOption(\s|$)/.test(o.className || ''));
      return !sel.length || sel.some(o => matches(txt(o)));
    };
    if (confirmed()) return true;
    const pick = () => {
      const opts = allOpts();
      if (!opts.length) return null;
      const exact = opts.filter(o => matches(txt(o)));
      if (exact.length) return exact.find(o => visible(o)) || exact[0];
      if (isRe) return 'none';
      // pas de libellé exact : une seule option qui le contient (« Rap » → « Hip Hop/Rap »), sinon rien
      const near = opts.filter(o => norm(txt(o)).startsWith(w));
      const near2 = near.length ? near : opts.filter(o => norm(txt(o)).includes(w));
      return near2.length === 1 ? near2[0] : 'none';
    };
    const mo = new MutationObserver(muts => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType === 1 && lastAdded.length < 40) lastAdded.push(`${n.tagName.toLowerCase()}${n.id ? '#' + n.id : ''}${typeof n.className === 'string' && n.className ? '.' + n.className.split(' ')[0] : ''} « ${txt(n).slice(0, 40)} »`);
      }
    });
    lastAdded.length = 0;
    mo.observe(document.body, { childList: true, subtree: true });
    const pg = page(input);
    const arrow = $id(id + '_comboArrow');
    const typeLabel = () => {
      if (isRe) return;
      try { input.focus(); } catch (e) { /* rien */ }
      const lab = String(wanted);
      try { input.value = ''; fire(input, 'input'); } catch (e) { /* rien */ }
      for (const ch of lab) { input.value += ch; for (const t of ['keydown', 'keypress']) input.dispatchEvent(new KeyboardEvent(t, { key: ch, bubbles: true })); fire(input, 'input'); input.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true })); }
      try { if (pg && typeof pg.onkeyup === 'function') pg.onkeyup.call(pg, new (page(window)).KeyboardEvent('keyup', forPage({ key: lab.slice(-1) }))); } catch (e) { /* rien */ }
    };
    const tries = [
      ['clic', () => click(input)],
      ['focus', () => { input.dispatchEvent(new FocusEvent('focus')); input.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); }],
      ['onfocus R2', () => { if (pg && typeof pg.onfocus === 'function') pg.onfocus.call(pg, new (page(window)).FocusEvent('focus')); }],
      ['flèche', () => { if (arrow) click(arrow); }],
      ['clavier', () => { try { input.focus(); } catch (e) {} pressKey(input, 'ArrowDown'); }],
      ['onclick R2', () => { if (pg && typeof pg.onclick === 'function') pg.onclick.call(pg, new (page(window)).MouseEvent('click', forPage({ bubbles: true }))); }],
      ['saisie du libellé (filtre R2)', typeLabel]
    ];
    let opt = null, how = '';
    for (const [name, t] of tries) {
      try { t(); } catch (e) { /* méthode suivante */ }
      opt = await waitFor(() => { const o = pick(); return o && o !== 'none' ? o : null; }, 1300, 120) || pick();
      if (opt && opt !== 'none') { how = name; break; }
    }
    mo.disconnect();
    if (opt && opt !== 'none') {
      if (!matches(txt(opt))) target = txt(opt);
      try { opt.scrollIntoView({ block: 'nearest' }); } catch (e) { /* rien */ }
      mouse(opt, 'mouseover'); mouse(opt, 'mousemove');
      await sleep(80);
      click(opt);
      if (await waitFor(confirmed, 3000)) {
        log(`liste ${id} = ${input.value} (${how}, confirmé)`);
        await sleep(300);
        return true;
      }
      log(`liste ${id} : « ${txt(opt)} » cliqué mais R2 ne l’a pas validé`);
    }
    log(`liste ${id} : ${opt === 'none' ? '« ' + wanted + ' » absent des choix' : 'ne s’ouvre pas'}`);
    if (optional && opt === 'none') { try { pressKey(input, 'Escape'); blur(input); } catch (e) {} return false; }
    const name = label || id;
    target = null;
    const r = await pause(`Choisis « ${isRe ? String(wanted).replace(/^\/\^?|\$?\/[a-z]*$/g, '') : wanted} » dans la liste « ${name} » (clique l’option elle-même). Je continue dès que R2 l’a validée.`, confirmed);
    if (r === 'stop') throw new Stop();
    say('Je continue…');
    await sleep(300);
    return true;
  }

  function check(el, on = true) {
    if (!el) return false;
    if (el.checked !== on) click(el);
    if (el.checked !== on) {
      el.checked = on; fire(el, 'change');
      try { const pg = page(el); if (pg && typeof pg.onclick === 'function') pg.onclick.call(pg); } catch (e) { /* rien */ }
    }
    return true;
  }

  // ---------- Attente de R2 (« Loading page, please wait… ») ----------
  let overlayIgnored = false;
  function covering(el) {
    if (!visible(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
    return getComputedStyle(el).opacity !== '0';
  }
  function loadingShown() {
    if (overlayIgnored) return false;
    const d = $id('actionLoadingPage_trackingDiv');
    if (d && covering(d)) return true;
    return [...document.querySelectorAll('div[id*="oading"], div[class*="oading"]')]
      .some(x => covering(x) && txt(x).length < 140 && /please wait/i.test(txt(x)));
  }
  async function waitIdle(timeout = 45000) {
    await sleep(350);
    const t0 = Date.now();
    let calm = 0;
    while (Date.now() - t0 < timeout) {
      if (stopRequested) throw new Stop();
      calm = loadingShown() ? 0 : calm + 1;
      if (calm >= 2) return true;
      await sleep(250);
    }
    // le voile de chargement ne disparaît jamais : on ne s'y fie plus
    overlayIgnored = true;
    log('voile de chargement toujours affiché après ' + Math.round(timeout / 1000) + ' s : ignoré pour la suite');
    return false;
  }

  const durationDigits = (d) => {
    const p = (d || '').split(':').map(s => s.trim()).filter(Boolean);
    if (p.length === 3) return `${+p[0]}${p[1].padStart(2, '0')}${p[2].padStart(2, '0')}`;
    if (p.length === 2) return `${+p[0]}${p[1].padStart(2, '0')}`;
    return (d || '').replace(/\D/g, '');
  };
  const durationFull = (d) => {
    const p = (d || '').split(':').map(s => +s.trim() || 0);
    while (p.length < 3) p.unshift(0);
    return `${p[0]}:${String(p[1]).padStart(2, '0')}:${String(p[2]).padStart(2, '0')}`;
  };
  const seconds = (d) => (String(d || '').match(/\d+/g) || []).reduce((a, n) => a * 60 + +n, 0);

  // ---------- Fenêtres de R2 (Yes / No / Ok) ----------
  function dialog() {
    // la fenêtre du dessus (la dernière ouverte)
    const b = [...document.querySelectorAll('a#yesButton, a#okButton')].filter(visible).pop();
    if (!b) return null;
    const yes = b.id === 'yesButton' ? b : null, ok = b.id === 'okButton' ? b : null;
    // Le bouton porte lui-même une classe « modal… » : on remonte jusqu'au bloc qui contient le message
    let box = b.parentElement, text = '';
    for (let i = 0; i < 6 && box && box !== document.body; i++, box = box.parentElement) {
      const t = txt(box);
      if (t.length > 1500) break;
      const buttons = [...box.querySelectorAll('a, button')].map(txt).join('');
      if (t.replace(/\s/g, '').length - buttons.replace(/\s/g, '').length > 3) {
        const c = box.cloneNode(true);
        c.querySelectorAll('a, button').forEach(x => x.remove());
        text = (c.textContent || '').replace(/\s+/g, ' ').trim();
        break;
      }
    }
    return { yes, ok, text: text.slice(0, 300), onclick: b.getAttribute('onclick') || '' };
  }

  const YES_SAVE = /isClipTabEditable|checkClosedCaptionedFields/;          // « enregistrer avant de quitter ? »
  const YES_DELETE = /deleteTrack|processUnlinkCoverArt|removeContributorsConfirmed|removeTrack|removeWorkContributor/;
  const YES_DELETE_TXT = /remove (this|these) (track|contributor)|unlink/i;
  const NEVER = /validationTranslationToMain|submit/i;                      // le Submit reste à l'utilisateur
  let expectDeleteUntil = 0;
  const expectDelete = () => { expectDeleteUntil = Date.now() + 12000; };
  let dialogSeen = null, watcher = null;

  function watchDialogs() {
    const d = dialog();
    if (!d) { dialogSeen = null; if (ui.ask) { ui.ask = null; render(); } return; }
    const key = d.onclick + '|' + d.text;
    if (!dialogSeen || dialogSeen.key !== key) { dialogSeen = { key, t: Date.now() }; return; } // laisse R2 finir d'afficher
    if (Date.now() - dialogSeen.t < 350) return;
    if (NEVER.test(d.onclick) || /submit/i.test(d.text)) return;
    const answer = (btn, why) => { log(`fenêtre R2 « ${d.text.slice(0, 120)} » → ${why}`); dialogSeen = null; click(btn); };
    if (d.yes) {
      if (YES_SAVE.test(d.onclick) || SAVE_PROMPT.test(d.text)) return answer(d.yes, 'Yes (enregistrer et continuer)');
      if (/embargo/i.test(d.text)) return answer(d.yes, 'Yes (embargo)');
      if (Date.now() < expectDeleteUntil && (YES_DELETE.test(d.onclick) || YES_DELETE_TXT.test(d.text))) { expectDeleteUntil = 0; return answer(d.yes, 'Yes (retrait demandé)'); }
      if (Date.now() - dialogSeen.t > 2500 && !ui.ask) {
        log(`fenêtre R2 inconnue : « ${d.text.slice(0, 160)} » [${d.onclick.slice(0, 80)}]`);
        ui.ask = `R2 pose une question${d.text ? ' : « ' + d.text.slice(0, 140) + ' »' : ''}. Réponds dans R2, je continue ensuite.`;
        render();
      }
      return;
    }
    if (d.ok) {
      const t = d.text.replace(/^alert\s*/i, '').trim();
      if (t && !notes.includes(t)) notes.push(t);
      return answer(d.ok, 'Ok');
    }
  }

  // Message d'erreur de validation affiché par R2 après un Save
  function validationText() {
    for (const el of document.querySelectorAll('div, span, td, li, p, b, font')) {
      if (el.childElementCount > 4) continue;
      const t = el.textContent;
      if (!t || t.length > 500 || !/validation error/i.test(t)) continue;
      if (visible(el)) return txt(el.parentElement && txt(el.parentElement).length < 500 ? el.parentElement : el).slice(0, 300);
    }
    return '';
  }

  // ---------- Reconnaissance de l'écran ----------
  const identifyFrame = () => [...document.querySelectorAll('iframe')].find(f => /identify|party-workspace/i.test((f.getAttribute('src') || '') + ' ' + (f.src || '') + ' ' + f.id + ' ' + (f.name || '')) && visible(f)) || null;
  function screen() {
    if (identifyFrame()) return 'identify';
    if (vis('a#saveButton[onclick*="copyRelease"]')) return 'copyRelease';
    if (vis('a#saveButton[onclick*="copyResource"]')) return 'copyResource';
    if (vis('a#saveButton[onclick*="saveContributor"]')) return 'contributor';
    if (vis('img#img_saveActionIcon')) {
      if (vis('input#width') || vis('input#height')) return 'resourceImage';
      if (vis('input#duration') || vis('#isrc_id_type_third') || vis('#tabBar_resources_contributors_tab_div_a')) return 'resourceAudio';
    }
    if (vis('img#img_saveReleaseButton') && vis('input#title')) return 'release';
    return null;
  }
  const titleValue = () => (($id('title') && $id('title').value) || '').trim();
  const titleIs = (t) => norm(titleValue()) === norm(t);

  // ---------- Données ----------
  const get = async () => {
    const d = await browser.storage.local.get([JOB, SET, STATE]);
    return { job: d[JOB] || {}, set: d[SET] || {}, state: d[STATE] || { steps: {} } };
  };
  async function step(name, value) {
    const d = await browser.storage.local.get(STATE);
    const st = d[STATE] || { steps: {} };
    st.steps = st.steps || {};
    st.steps[name] = value;
    await browser.storage.local.set({ [STATE]: st });
  }
  async function saveRun(run) {
    const d = await browser.storage.local.get(STATE);
    const st = d[STATE] || { steps: {} };
    st.run = run;
    await browser.storage.local.set({ [STATE]: st });
    ui.run = run;
  }

  // ---------- Pause : on attend l'utilisateur (ex. choix dans Identify), reprise automatique ----------
  let pauseResolve = null;
  function pause(message, autoUntil) {
    log('PAUSE : ' + message);
    return new Promise(resolve => {
      pauseResolve = resolve;
      ui.status = { kind: 'pause', text: message };
      render();
      if (autoUntil) {
        (async () => {
          const t0 = Date.now();
          while (pauseResolve === resolve && Date.now() - t0 < 45 * 60 * 1000) {
            let ok = false;
            try { ok = autoUntil(); } catch (e) { /* on réessaie */ }
            if (ok) { if (pauseResolve === resolve) { pauseResolve = null; log('reprise automatique'); resolve('auto'); } return; }
            await sleep(500);
          }
        })();
      }
    });
  }
  // Pause avec plusieurs choix (boutons) : renvoie la clé du bouton cliqué
  function choose(message, choices) {
    log('CHOIX : ' + message);
    return new Promise(resolve => {
      pauseResolve = (v) => { ui.choices = null; resolve(v === 'stop' ? 'stop' : v); };
      ui.choices = choices;
      ui.status = { kind: 'pause', text: message };
      render();
    });
  }
  function say(t) { ui.status = { kind: 'run', text: t }; log(t); render(); }

  // Attend une condition ; si elle n'arrive pas, explique quoi faire et reprend tout seul dès que c'est bon
  async function until(fn, timeout, message) {
    const v = await waitFor(fn, timeout, 300);
    if (v) return v;
    const r = await pause(message, fn);
    if (r === 'stop') throw new Stop();
    say('Je continue…');
    await sleep(400);
    try { return fn() || true; } catch (e) { return true; }
  }

  async function saveAndCheck(sel, what) {
    const b = await until(() => vis(sel), 10000, `Je ne vois pas le bouton Save (${what}). Affiche ${what}, je continue ensuite.`);
    click(b === true ? vis(sel) : b);
    await sleep(700);
    await waitIdle();
    await sleep(500);
    if (!await waitFor(() => !dialog(), 8000)) {
      const d = dialog();
      await until(() => !dialog(), 500, `R2 pose une question avant d’enregistrer ${what}${d && d.text ? ' : « ' + d.text.slice(0, 140) + ' »' : ''}. Réponds dans R2, je continue ensuite.`);
    }
    await waitIdle();
    const v = validationText();
    if (v) {
      log('validation R2 : ' + v);
      const r = await pause(`R2 refuse d’enregistrer ${what} : ${v.slice(0, 200)} — corrige dans R2, clique Save, puis Continuer.`);
      if (r === 'stop') throw new Stop();
      say('Je continue…');
    }
  }

  // ---------- Onglets ----------
  async function openTab(id, shown, label) {
    if (shown()) return true;
    const attempts = [
      () => { const a = $id(id); if (a) click(a); },
      () => { const a = $id(id); if (a && a.parentElement) click(a.parentElement); },
      () => { const a = $id(id); const li = a && a.closest('li'); if (li) click(li); },
      () => { for (let n = $id(id), i = 0; n && i < 3; n = n.parentElement, i++) { const p = page(n); if (p && typeof p.onclick === 'function') { p.onclick.call(p, new (page(window)).MouseEvent('click', forPage({ bubbles: true }))); break; } } }
    ];
    for (const a of attempts) {
      try { a(); } catch (e) { /* suivante */ }
      await sleep(500);
      await waitIdle();
      if (await waitFor(shown, 9000)) return true;
    }
    await until(shown, 2000, `Ouvre l’onglet « ${label} », je continue dès qu’il est affiché.`);
    return true;
  }

  // ---------- Arbre (Explorer) ----------
  const treeRows = () => [...document.querySelectorAll('td.standartTreeRow')];

  async function expandFolder(re) {
    const td = treeRows().find(x => re.test(txt(x)));
    if (!td) return false;
    const row = td.closest('tr');
    const plus = row && [...row.querySelectorAll('img')].find(i => /plus/i.test(i.getAttribute('src') || ''));
    if (!plus) return false;
    log('ouverture du dossier ' + txt(td).slice(0, 30));
    click(plus);
    await sleep(900);
    await waitIdle();
    return true;
  }

  // Ressources de l'arbre : « Titre | ISRC | 0:02:12 » ou « Titre [Cover Art] (3000w x 3000h pixels) | code | 0:00:00 »
  function resourceList() {
    const out = [];
    const push = (el, td, id) => {
      const t = txt(el);
      const parts = t.split('|').map(x => x.trim());
      if (parts.length < 3 || !/^\d{1,2}:\d{2}(:\d{2})?$/.test(parts[parts.length - 1])) return;
      const full = parts.slice(0, -2).join(' | ');
      const cover = /\[cover art\]/i.test(full);
      out.push({ el, td, id, text: t, code: parts[parts.length - 2], cover, title: cover ? full.replace(/\s*\[cover art\].*$/i, '') : full });
    };
    const spans = [...document.querySelectorAll('span[id^="resource_"]')];
    if (spans.length) {
      for (const s of spans) {
        const el = [...s.children].reverse().find(c => txt(c)) || s;
        push(el, s.closest('td') || s, +(s.id.replace(/\D/g, '')) || 0);
      }
    } else {
      treeRows().forEach((td, i) => { if (!td.querySelector('[id^="digital_"],[id^="physical_"]')) push(td.querySelector('div') || td, td, i); });
    }
    return out;
  }

  async function findResourceNode(title, { cover = false, codes = [], timeout = 60000, oldest = false } = {}) {
    const w = norm(title);
    codes = codes.filter(Boolean).map(c => String(c).toUpperCase());
    const pick = () => {
      const all = resourceList().filter(r => r.cover === cover);
      const byCode = codes.length ? all.find(r => codes.includes(String(r.code).toUpperCase())) : null;
      if (byCode) return byCode;
      let list = all.filter(r => norm(r.title) === w);
      // secours : « Titre - Version » (version recopiée par erreur), la ressource la plus récente
      if (!list.length && w) { list = all.filter(r => norm(r.title).startsWith(w + ' - ')); if (list.length) { list.sort((a, b) => b.id - a.id); return list[0]; } }
      if (!list.length) return null;
      return list.sort((a, b) => oldest ? a.id - b.id : b.id - a.id)[0];
    };
    let hit = pick();
    if (!hit || !visible(hit.el)) {
      if (await expandFolder(/^RESOURCES\s*\(/i) || !hit) hit = await waitFor(pick, hit ? 5000 : timeout, 500);
    }
    return hit;
  }

  // Releases de l'arbre : « Titre | UPC | Artiste(s) | Config »
  function releaseList() {
    const out = [];
    for (const el of document.querySelectorAll('[id^="digital_"][id$="_text"]')) {
      const parts = txt(el).split('|').map(x => x.trim());
      if (parts.length < 3) continue;
      const artists = parts[2];
      const names = artists.split(/\s*(?:,|&|\/|\bfeat\.?|\bft\.?|\sx\s)\s*/i).map(n => norm(n.replace(/\*+/g, ''))).filter(Boolean);
      out.push({ el, td: el.closest('td') || el, title: parts[0], upc: parts[1], artists, names, cfg: parts.slice(3).join(' | '), snippet: /snippet/i.test(parts.slice(3).join(' ')), id: +((el.id.match(/digital_(\d+)/) || [])[1] || 0) });
    }
    return out;
  }
  let WANT_SNIPPET = false;
  let scanArtistReleases = function (artist, excludeTitle, feats) {
    const a = norm(artist);
    const wanted = [a, ...(feats || []).map(norm)].sort().join('|');
    return releaseList()
      .filter(r => r.names.includes(a) && !/\[copy\]/i.test(r.title) && !(excludeTitle && norm(r.title) === norm(excludeTitle)))
      .map(r => ({ ...r, main: r.names[0] === a, exact: [...r.names].sort().join('|') === wanted, kind: r.snippet === WANT_SNIPPET }))
      // même type de sortie (single / snippet), mêmes artistes que la fiche, artiste principal, puis la plus récente
      .sort((x, y) => (y.kind - x.kind) || (y.exact - x.exact) || (y.main - x.main) || (y.id - x.id));
  };
  async function findLatestArtistRelease(artist, excludeTitle, feats) {
    const scan = scanArtistReleases;
    scanArtistReleases = (a, e) => scan(a, e, feats);
    try { return await findLatest0(artist, excludeTitle); } finally { scanArtistReleases = scan; }
  }
  async function findLatest0(artist, excludeTitle) {
    let list = scanArtistReleases(artist, excludeTitle);
    if (!list.length && await expandFolder(/^RELEASES\s*\(/i)) {
      list = (await waitFor(() => { const l = scanArtistReleases(artist, excludeTitle); return l.length ? l : null; }, 25000, 500)) || [];
    }
    return list[0] || null;
  }
  // une copie « … [Copy] » de la release modèle restée d'un essai précédent (pas encore renommée)
  const copyOfModel = (model) => model ? releaseList().filter(r => /\[copy\]/i.test(r.title) && norm(r.title.replace(/\s*\[copy\]\s*/ig, '')) === norm(model.title)).sort((a, b) => b.id - a.id)[0] || null : null;
  const newReleaseNode = (job, notId) => releaseList()
    .filter(r => norm(r.title) === norm(job.title) && r.id !== notId && (!job.artist || r.names.includes(norm(job.artist))) && (job.mode !== 'snippet' || r.snippet))
    .sort((a, b) => b.id - a.id)[0] || null;

  // Clic droit → Copy
  async function contextCopy(target) {
    try { target.scrollIntoView({ block: 'center' }); } catch (e) { /* rien */ }
    click(target); await sleep(450);
    const r = target.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + 12, clientY: r.top + r.height / 2, button: 2, buttons: 2 };
    target.dispatchEvent(new MouseEvent('mousedown', o));
    target.dispatchEvent(new MouseEvent('mouseup', o));
    target.dispatchEvent(new MouseEvent('contextmenu', o));
    const item = await waitFor(() => vis('td#menuItem_copyResource') ||
      [...document.querySelectorAll('table.menuTable td.defaultMenuText')].find(td => visible(td) && /^copy$/i.test(txt(td))), 5000);
    if (!item) { log('menu clic droit : « Copy » introuvable'); return false; }
    click(item.querySelector('img') || item);
    return true;
  }

  async function toolbarCopy() {
    const ic = vis('img#img_copy_resource_icon');
    if (!ic) return false;
    log('copie par le bouton « Copy Resource »');
    click(ic);
    return !!(await waitScreen('copyResource', 10000));
  }

  // Double-clic dans l'arbre (ouvre la release / la ressource)
  // « You have made changes to this Release. Would you like to save your changes? » → Yes (on garde ce qui a été fait)
  const SAVE_PROMPT = /made changes|save (your|the) changes|enregistrer (vos|les) modifications/i;
  async function acceptSavePrompt(wait = 2500) {
    const d = await waitFor(() => { const x = dialog(); return x && x.yes && SAVE_PROMPT.test(x.text || '') && !NEVER.test(x.onclick) ? x : null; }, wait, 200);
    if (!d) return false;
    log('R2 demande d’enregistrer les modifications : Yes');
    click(d.yes); await sleep(800); await waitIdle(); await sleep(400);
    return true;
  }
  async function openNode(el) {
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* rien */ }
    click(el); await sleep(150); click(el);
    mouse(el, 'dblclick', { detail: 2 });
    await acceptSavePrompt();
  }

  const waitScreen = (name, timeout = 30000) => waitFor(() => screen() === name, timeout, 300);

  // ---------- Grilles de la release ----------
  function tracksBox() {
    const anchor = vis('img#img_add_tracks') || vis('img#img_delete_tracks');
    if (!anchor) return null;
    for (let n = anchor.parentElement, i = 0; n && i < 12; n = n.parentElement, i++) {
      const box = [...n.querySelectorAll('div.objbox')].filter(visible)
        .find(b => (anchor.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && !b.querySelector('tr.coverArtRow'));
      if (box) return box;
    }
    return null;
  }
  // Pistes de la release ouverte (onglet Tracks)
  function readTracks(wantedTitle) {
    const box = tracksBox();
    if (!box) return [];
    const out = [];
    for (const tr of box.querySelectorAll('tr')) {
      if (!visible(tr) || tr.classList.contains('coverArtRow')) continue;
      const links = [...tr.querySelectorAll('a[href]')].map(a => a.getAttribute('href') || '');
      if (!links.some(h => /loadTrack|removeTrack/.test(h))) continue;
      const isNew = links.some(h => /removeTrackFromNewRelease|resource_new_/.test(h));
      const cells = [...tr.querySelectorAll('td')].map(txt);
      let title = '';
      const hist = links.map(h => h.match(/loadTrackHistory\('\d+',\s*'((?:[^'\\]|\\.)*)'/)).find(Boolean);
      if (hist) title = hist[1].replace(/\\'/g, "'");
      if (!title && wantedTitle) title = cells.find(c => norm(c) === norm(wantedTitle)) || '';
      if (!title) title = cells.filter(c => c && !/^[\d:.\s]+$/.test(c) && c.length > 1).sort((a, b) => b.length - a.length)[0] || '?';
      const isrcLink = [...tr.querySelectorAll('a[href*="cmd=loadTrack"]')].map(txt).find(Boolean) || '';
      const resourceRef = links.map(h => h.match(/(?:loadTrackHistory|loadTrack)\(['"]?(\d+)/)).find(Boolean);
      out.push({ row: tr, title, isrc: isrcLink, resourceId: resourceRef ? +resourceRef[1] : 0, isNew, cells });
    }
    return out;
  }
  const waitTracks = async (timeout = 15000) => (await waitFor(() => { const t = readTracks(); return t.length ? t : null; }, timeout, 400)) || [];

  function selectRow(row, text) {
    const tds = [...row.querySelectorAll('td')].filter(td => visible(td) && !td.querySelector('a, img, input'));
    const cell = (text && tds.find(td => norm(txt(td)) === norm(text))) || tds.find(td => txt(td).length > 1) || tds[0] || row;
    click(cell);
  }

  async function deleteOldTracks(keepTitle) {
    let removed = 0;
    for (let i = 0; i < 12; i++) {
      const all = readTracks();
      const olds = all.filter(t => !t.isNew && !(keepTitle && norm(t.title) === norm(keepTitle)));
      if (!olds.length) break;
      const t = olds[0], n = all.length;
      log(`retrait de l’ancienne piste « ${t.title} »`);
      selectRow(t.row, t.title);
      await sleep(500);
      const del = vis('img#img_delete_tracks');
      expectDelete();
      if (del) click(del);
      let ok = await waitFor(() => readTracks().length < n, 8000);
      if (!ok) {
        const a = t.row.isConnected && t.row.querySelector('a[title="Remove Track"], a[href*="removeTrack("]');
        if (a) { expectDelete(); click(a.querySelector('img') || a); ok = await waitFor(() => readTracks().length < n, 8000); }
      }
      if (!ok) { log('retrait de piste non confirmé'); break; }
      await waitIdle();
      removed++;
    }
    return removed;
  }

  const unseqTab = () => $id('tabBar_releases_unsequenced_tab_div_a');
  const unseqCount = () => { const m = txt(unseqTab()).match(/\((\d+)\)/); return m ? +m[1] : null; };
  const coverRows = () => [...document.querySelectorAll('tr.coverArtRow')].filter(visible);
  const unseqShown = () => !tracksBox() || coverRows().length > 0;
  async function showUnseq() {
    const tab = unseqTab();
    if (!tab) return false;
    if (!unseqShown()) {
      click(tab);
      await sleep(600); await waitIdle();
      if (!await waitFor(unseqShown, 5000)) { click(tab.parentElement || tab); await sleep(600); await waitIdle(); }
      if (!await waitFor(unseqShown, 4000)) log('onglet Unseq : affichage non confirmé');
    }
    await sleep(700);
    await waitIdle();
    return true;
  }
  async function showTracks() {
    if (tracksBox()) return true;
    if ($id('tabBar_releases_tracks_tab_div_a')) { await openTab('tabBar_releases_tracks_tab_div_a', () => !!tracksBox(), 'Tracks'); return !!tracksBox(); }
    const tab = [...document.querySelectorAll('a[id^="tabBar_releases_"][id$="_tab_div_a"]')].find(a => /^(tracks?|seq)/i.test(txt(a)) && a !== unseqTab());
    if (tab) await openTab(tab.id, () => !!tracksBox(), 'Tracks');
    return !!tracksBox();
  }
  function unseqBox() {
    const row = coverRows()[0];
    if (row) return row.closest('div.objbox');
    const tab = unseqTab(), tb = tracksBox();
    return [...document.querySelectorAll('div.objbox')].filter(visible)
      .find(b => b !== tb && !b.querySelector('td.standartTreeRow') && !b.closest('#r2auto-host') && (!tab || (tab.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING))) || null;
  }
  // une ressource est posée dans Unseq (ligne de cover, ou toute ligne avec un lien)
  const unseqHasRow = () => coverRows().length > 0 || (!tracksBox() && !!unseqBox() && [...unseqBox().querySelectorAll('tr')].some(tr => visible(tr) && tr.querySelector('a[href]')));

  async function unlinkOldCover() {
    if (unseqCount() === 0) return 0;
    if (!await showUnseq()) return 0;
    await waitFor(() => coverRows().length, 8000);
    let removed = 0;
    for (let i = 0; i < 4; i++) {
      const rows = coverRows();
      if (!rows.length) break;
      const row = rows[0], n = rows.length;
      const link = row.querySelector('a[title="Remove Resource"]') || [...row.querySelectorAll('a')].find(a => /trash/i.test((a.querySelector('img') || a).getAttribute('src') || ''));
      const trash = (link && (link.querySelector('img') || link)) || [...row.querySelectorAll('img')].find(im => /trash/i.test(im.getAttribute('src') || ''));
      if (!trash) { log('cover : corbeille introuvable'); break; }
      log('retrait de l’ancienne cover');
      expectDelete();
      click(trash);
      if (!await waitFor(() => coverRows().length < n, 9000)) { log('retrait de cover non confirmé'); break; }
      await waitIdle();
      removed++;
    }
    return removed;
  }

  // ---------- Glisser-déposer de l'arbre vers une grille (c'est ainsi que R2 rattache piste et cover) ----------
  function dropTarget(box) {
    if (!box) return null;
    const big = (el) => { if (!el || !visible(el)) return false; const r = el.getBoundingClientRect(); return r.height >= 8 && r.width >= 30; };
    const cell = [...box.querySelectorAll('tr')].filter(tr => visible(tr) && tr.querySelector('td')).map(tr => [...tr.querySelectorAll('td')].find(big)).find(Boolean);
    return [cell, box, box.parentElement, box.parentElement && box.parentElement.parentElement].find(big) || box;
  }
  const chain = (el, prop) => { for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const p = page(n); try { if (p && p[prop]) return n; } catch (e) { /* suivant */ } } return null; };
  function dndInfo(src, target) {
    let w = false;
    try { w = !!page(window).dhtmlDragAndDrop; } catch (e) { /* rien */ }
    const d = (el) => el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : ''}` : 'aucun';
    return `dhtmlDragAndDrop=${w} · source=${d(src)} prise=${d(chain(src, 'onmousedown'))} départ=${d(chain(src, 'dragStarter'))} · cible=${d(target)} dépôt=${d(chain(target, 'dragLanding'))}`;
  }

  async function dragSynthetic(src, target) {
    const ev = (el, type, x, y, buttons = 1) => el.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons
    }));
    host.style.display = 'none'; // le bandeau ne doit pas se trouver sous le « curseur »
    try {
      try { target.scrollIntoView({ block: 'nearest' }); src.scrollIntoView({ block: 'center' }); } catch (e) { /* rien */ }
      await sleep(250);
      const a = src.getBoundingClientRect();
      const x1 = a.left + Math.min(20, a.width / 2), y1 = a.top + a.height / 2;
      ev(src, 'mouseover', x1, y1, 0); ev(src, 'mousemove', x1, y1, 0);
      ev(src, 'mousedown', x1, y1);
      await sleep(280); // dhtmlx ignore les mouvements des 100 premières ms
      for (const d of [6, 14, 26, 40]) { ev(src, 'mousemove', x1 + d, y1 + d / 3); await sleep(55); }
      const b = target.getBoundingClientRect();
      const x2 = b.left + Math.min(80, b.width / 2), y2 = b.top + Math.min(12, b.height / 2);
      for (let i = 1; i <= 4; i++) {
        const x = x1 + (x2 - x1) * i / 5, y = y1 + (y2 - y1) * i / 5;
        ev(document.elementFromPoint(x, y) || document.body, 'mousemove', x, y);
        await sleep(45);
      }
      ev(target, 'mouseover', x2, y2);
      for (const d of [0, 2, 4]) { ev(target, 'mousemove', x2 + d, y2 + d / 2); await sleep(75); }
      await sleep(140);
      ev(target, 'mouseup', x2 + 4, y2 + 2, 0);
    } finally { host.style.display = ''; }
  }

  // Secours : on appelle directement le glisser-déposer de R2 (dhtmlx)
  function dragInternal(src, target) {
    const s = chain(src, 'dragStarter') || chain(src, 'dragLanding');
    const l = chain(target, 'dragLanding');
    if (!s || !l) return false;
    const ps = page(s), pl = page(l), landing = pl.dragLanding;
    const r = target.getBoundingClientRect();
    const e = new (page(window)).MouseEvent('mousemove', forPage({ bubbles: true, clientX: r.left + 20, clientY: r.top + 8 }));
    try { if (typeof landing._dragIn === 'function') landing._dragIn(pl, ps, r.left + 20, r.top + 8, e); } catch (err) { log('dragIn : ' + err.message); }
    landing._drag(ps, ps.dragStarter || ps.dragLanding, pl, page(target));
    try { if (typeof landing._dragOut === 'function') landing._dragOut(pl); } catch (err) { /* rien */ }
    return true;
  }

  async function dropInto(node, getTarget, done, what, manual) {
    if (done()) return true;
    const src = node.el;
    let target = getTarget();
    log(`glisser ${what} : ${dndInfo(src, target)}`);
    if (target) {
      await dragSynthetic(src, target);
      await sleep(400); await waitIdle();
      if (await waitFor(done, 7000)) { log(`${what} : déposé (souris simulée)`); return true; }
      // deuxième essai, plus lent, sur la zone de la grille elle-même
      target = getTarget();
      const alt = target && (target.closest('div.objbox') || target);
      if (alt) {
        await dragSynthetic(src, alt);
        await sleep(400); await waitIdle();
        if (await waitFor(done, 6000)) { log(`${what} : déposé (2e essai)`); return true; }
      }
      try {
        if (dragInternal(src, getTarget() || target)) {
          await sleep(400); await waitIdle();
          if (await waitFor(done, 7000)) { log(`${what} : déposé (appel direct R2)`); return true; }
        }
      } catch (e) { log(`${what} : appel direct R2 impossible (${e.message})`); }
    }
    log(`${what} : dépôt automatique sans effet`);
    try { src.scrollIntoView({ block: 'center' }); } catch (e) { /* rien */ }
    await until(done, 500, manual);
    return true;
  }

  // ---------- Contributeurs ----------
  const contribRows = (kind) => [...new Set([...document.querySelectorAll(`a[href*="${kind}"]`)].filter(visible).map(a => a.closest('tr')).filter(Boolean))];
  const hasContributor = (kind, name) => contribRows(kind).some(tr => norm(txt(tr)).includes(norm(name)) || [...tr.querySelectorAll('a')].some(a => norm(a.getAttribute('title') || '').includes(norm(name))));

  // Ajoute un contributeur : nom → Tab (R2 cherche) → Identify si besoin (choix par l'utilisateur) → Save
  async function addContributor(kind, name, group, role, opt = {}) {
    const addSel = kind === 'writer' ? 'img#img_writers_composers_add' : kind === 'primary' ? 'img#img_primary_contributors_add' : 'img#img_secondary_contributors_add';
    const modalSave = () => vis('a#saveButton[onclick*="saveContributor"]');
    const nameInput = () => { const e = $id('contributor_name_0'); return e && visible(e) ? e : null; };
    // carnet : un alias (« Natou ») devient le nom de la fiche, et on connaît son Party ID
    const carnet = await R2Carnet.load();
    const who = R2Carnet.findIn(carnet, name);
    if (who && R2Carnet.norm(who.name) !== R2Carnet.norm(name)) { log(`carnet : « ${name} » = ${who.name}`); name = who.name; }
    const t0 = Date.now();
    log(`contributeur ${kind} : ${name}${who && who.partyId ? ' (Party ID ' + who.partyId + ')' : ''}${opt.editRow ? ' (à la place de « ' + opt.oldName + ' »)' : ''}`);
    if (opt.editRow) {
      // on modifie la ligne héritée : son rôle et son type restent, seul le nom change
      const ed = opt.editRow.querySelector('a[href*="editSecondaryContributor"], a[title="Edit Contributor"]');
      if (ed) { click(ed.querySelector('img') || ed); await waitFor(nameInput, 10000); }
      if (!nameInput()) { log('fenêtre d’édition introuvable : ajout d’une nouvelle ligne'); opt = { ...opt, editRow: null }; }
    }
    if (!opt.editRow && !modalSave()) {
      await until(() => vis(addSel), 25000, `Je ne vois pas le bouton + (${kind === 'writer' ? 'Add Writer/Composer' : 'Add Secondary Contributor'}). Affiche l’onglet Contributors, je continue ensuite.`);
      click(vis(addSel));
    }
    const inp0 = await until(nameInput, 15000, `La fenêtre « New Contributor » ne s’ouvre pas : clique le + pour ajouter « ${name} », je prends la suite.`);
    const inp = inp0 === true ? nameInput() : inp0;
    if (!inp) throw new Error('fenêtre « New Contributor » introuvable');
    await sleep(500);
    try { inp.focus(); } catch (e) { /* rien */ }
    inp.value = name;
    fire(inp, 'input', 'keyup');
    await sleep(300);
    if (group && !opt.editRow) {
      const g = await setCombo('role_group_0', group, 'Role Group', { optional: !!opt.optional });
      await sleep(600);
      const r = role ? await setCombo('role_0', role, 'Role', { optional: !!opt.optional }) : true;
      if (opt.optional && (!g || !r)) notes.push(`« ${name} » : rôle à choisir à la main (${opt.roleLabel || 'rôle'})`);
      await sleep(300);
      if (nameInput() && norm(nameInput().value) !== norm(name)) { nameInput().value = name; fire(nameInput(), 'input', 'keyup'); }
    }
    // main levée : on dit à la fenêtre Identify quelle fiche choisir
    const wantId = 'w' + Date.now() + Math.random().toString(36).slice(2, 6);
    const handsFree = !!(who && who.partyId && carnet.defaults.mainLevee);
    if (handsFree) await browser.storage.local.set({ 'r2auto-idwant': { id: wantId, name, names: [who.name, ...(who.aliases || [])], partyId: who.partyId, ts: Date.now() } });
    else await browser.storage.local.remove('r2auto-idwant');
    // Tab : R2 retrouve la personne tout seul, ou ouvre Identify
    const field = nameInput() || inp;
    try { field.focus(); } catch (e) { /* rien */ }
    pressKey(field, 'Tab');
    fire(field, 'change');
    blur(field);
    let idf = await waitFor(identifyFrame, 2500);
    if (!idf && modalSave()) {
      // R2 n'a pas lancé la recherche tout seul : la loupe
      const loupe = vis('img#contributor_name_0_img');
      if (loupe) { click(loupe); idf = await waitFor(identifyFrame, 12000); }
    }
    const choose = async () => {
      if (handsFree) {
        say(`Identify : sélection de ${name} (Party ID ${who.partyId})…`);
        await browser.storage.local.set({ 'r2auto-idwant': { id: wantId, name, names: [who.name, ...(who.aliases || [])], partyId: who.partyId, ts: Date.now() } });
        const t1 = Date.now();
        while (Date.now() - t1 < 30000 && identifyFrame()) {
          const res = (await browser.storage.local.get('r2auto-idres'))['r2auto-idres'];
          if (res && res.id === wantId && !res.ok) { log('Identify : ' + res.msg); break; }
          await sleep(500);
        }
        if (!identifyFrame()) {
          log(`Identify : ${name} sélectionné automatiquement`); await sleep(900);
          return;
        }
        const res0 = (await browser.storage.local.get('r2auto-idres'))['r2auto-idres'];
        const why = res0 && res0.id === wantId && !res0.ok ? res0.msg : `Party ID ${who.partyId} pas trouvé dans Identify`;
        notes.push(`${name} : ${why}`);
        await browser.storage.local.remove('r2auto-idwant'); // plus d'automatisme : c'est toi qui choisis
        say(`Identify : ${why}. Choisis la bonne fiche à la main.`);
      }
      const r = await pause(`Choisis « ${name} » dans Identify (bouton Select). Je continue dès que c’est fait.${who && who.partyId ? ' (Party ID attendu : ' + who.partyId + ')' : ''}`, () => !identifyFrame());
      if (r === 'stop') throw new Stop();
      say('Je continue…');
      await sleep(900);
    };
    if (idf) await choose(); else log('Identify ne s’est pas ouvert pour ' + name);
    await browser.storage.local.remove('r2auto-idwant');
    // apprentissage : la fiche que tu as choisie à la main entre dans le carnet
    if (idf && carnet.defaults.learn !== false) {
      const pk = (await browser.storage.local.get('r2auto-idpicked'))['r2auto-idpicked'];
      if (pk && pk.partyId && pk.ts >= t0) {
        const c3 = await R2Carnet.load();
        const f = R2Carnet.findIn(c3, name);
        const canon = (pk.label || '').trim() || name;
        if (f) {
          if (f.partyId !== pk.partyId || R2Carnet.norm(f.name) !== R2Carnet.norm(canon)) {
            if (R2Carnet.norm(f.name) !== R2Carnet.norm(canon) && !f.aliases.some(a => R2Carnet.norm(a) === R2Carnet.norm(f.name))) f.aliases.push(f.name);
            log(`carnet : ${f.name} → ${canon} · Party ID ${pk.partyId} (confirmé à la main)`);
            f.name = canon; f.partyId = pk.partyId; f.learned = true;
            await R2Carnet.save(c3);
          }
        } else { await R2Carnet.upsert({ name: canon, partyId: pk.partyId, aliases: R2Carnet.norm(canon) !== R2Carnet.norm(name) ? [name] : [], learned: true }); log(`carnet : ${canon} → Party ID ${pk.partyId} (appris)`); }
      }
    }
    // crédit (« Vocals: Josey » → « Vocals: Ntaba 2 London », « Produced by … »)
    const cr = $id('contributor_credit_0');
    if (cr && visible(cr)) {
      let want = cr.value;
      if (opt.oldName && want && norm(want).includes(norm(opt.oldName))) want = want.replace(new RegExp(opt.oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), name);
      else if (opt.credit && (!want || (opt.oldName && !norm(want).includes(norm(name))))) want = opt.credit;
      if (want !== cr.value) { setText(cr, want); log(`crédit : ${want}`); }
    }
    const trySave = async () => {
      const b = modalSave();
      if (!b) return true;
      click(b);
      await waitFor(() => !modalSave() || identifyFrame(), 8000);
      return !modalSave();
    };
    let saved = await trySave();
    for (let i = 0; i < 2 && !saved && identifyFrame(); i++) { await choose(); saved = await trySave(); }
    if (!saved && modalSave()) {
      await until(() => !modalSave(), 500, `Je n’arrive pas à enregistrer « ${name} » : dans la fenêtre New Contributor, clique la loupe, choisis la personne (Select) puis Save — ou Cancel pour passer. Je continue ensuite.`);
    }
    await waitIdle();
    await sleep(400);
  }

  // Artistes hérités de la sortie copiée et absents de la fiche (ex. un featuring) : on les retire
  async function removeExtraArtists(job, where) {
    const wanted = [job.artist, ...(job.feats || [])].map(norm).filter(Boolean);
    if (!wanted.length) return 0;
    const rows = () => contribRows('editPrimaryContributor');
    await waitFor(() => rows().length, 4000);
    const isWanted = (tr) => { const t = norm(txt(tr)); return wanted.some(w => t.includes(w)); };
    let removed = 0;
    for (let i = 0; i < 8; i++) {
      const rs = rows();
      const extra = rs.filter(tr => !isWanted(tr));
      if (!extra.length) break;
      if (!rs.some(isWanted)) { log(`${where} : artiste principal introuvable dans la grille, je ne retire rien`); break; }
      const row = extra[0], n = rs.length;
      const who = [...row.querySelectorAll('td')].map(txt).filter(t => t.length > 1 && !/^\d+$/.test(t))[0] || '?';
      log(`${where} : retrait de l’artiste en trop « ${who} »`);
      selectRow(row);
      await sleep(400);
      const del = vis('img#img_primary_contributors_delete');
      if (!del) { log('corbeille des artistes introuvable'); break; }
      expectDelete();
      click(del);
      if (!await waitFor(() => rows().length < n, 8000)) { log('retrait d’artiste non confirmé'); notes.push(`${where} : artiste « ${who} » à retirer à la main`); break; }
      await waitIdle();
      removed++;
    }
    return removed;
  }

  // Lignes « Secondary » : rôle, nom, crédit (colonnes : catégorie, groupe, rôle, type, nom, id, crédit, actions)
  function secondaryInfo(tr) {
    const tds = [...tr.querySelectorAll('td')];
    const idx = tds.findIndex(td => td.querySelector('a[href*="loadTalent"]'));
    const name = idx > 0 ? txt(tds[idx - 1]) : '';
    const all = norm(tds.map(txt).join(' | '));
    const kind = /vocal/.test(all) ? 'vocal' : /produc/.test(all) ? 'producer' : /master|mix/.test(all) ? 'mix' : 'other';
    return { tr, name, kind, credit: idx >= 0 && tds[idx + 1] ? txt(tds[idx + 1]) : '' };
  }
  async function deleteSecondaryRow(tr, label) {
    const rows = () => contribRows('editSecondaryContributor');
    const n = rows().length;
    selectRow(tr); await sleep(400);
    const del = vis('img#img_secondary_contributors_delete');
    expectDelete();
    if (del) click(del);
    let ok = await waitFor(() => rows().length < n, 7000);
    if (!ok) {
      const a = tr.isConnected && tr.querySelector('a[title="Remove Contributor"]');
      if (a) { selectRow(tr); await sleep(200); expectDelete(); click(a.querySelector('img') || a); ok = await waitFor(() => rows().length < n, 7000); }
    }
    if (ok) { log(`retrait de ${label}`); await waitIdle(); } else notes.push(`${label} à retirer à la main`);
    return ok;
  }
  // Piste : featurings (primary), voix, producteurs et mix/master (secondary) alignés sur la fiche ;
  // les lignes héritées de la piste copiée sont renommées (rôle et type gardés) ou retirées.
  // ---------- Primary Contributors : lecture, retrait, featurings d'album en Artist / Artist ----------
  function primaryRowsInfo() {
    return contribRows('editPrimaryContributor').map(tr => {
      const tds = [...tr.querySelectorAll('td')];
      const idx = tds.findIndex(td => td.querySelector('a[href*="loadTalent"]'));
      let name = idx > 0 ? txt(tds[idx - 1]) : '';
      if (!name) name = tds.map(txt).filter(t => t.length > 1 && !/^\d+$/.test(t) && !/^(artists?|featuring|with|primary|category)$/i.test(t))[0] || '';
      const all = norm(tds.map(txt).join(' | '));
      return { tr, name, featuring: /featur/.test(all), artist: /artist/.test(all) };
    }).filter(r => r.name);
  }
  async function deletePrimaryRow(tr, label) {
    const n = contribRows('editPrimaryContributor').length;
    selectRow(tr); await sleep(400);
    const del = vis('img#img_primary_contributors_delete');
    if (!del) { notes.push(`${label} : à retirer à la main des Primary Contributors`); return false; }
    expectDelete(); click(del);
    const ok = await waitFor(() => contribRows('editPrimaryContributor').length < n, 8000);
    await waitIdle();
    if (!ok) notes.push(`${label} : retrait non confirmé dans les Primary Contributors`);
    return ok;
  }
  async function canonFn() { let C = null; try { C = await R2Carnet.load(); } catch (e) { /* rien */ } return (n) => { const f = C && R2Carnet.findIn(C, n); return norm(f ? f.name : n); }; }
  // Pistes d'album : les featurings vont dans Primary Contributors en Role Group « Artist », Role « Artist »
  async function syncAlbumPrimaryFeatures(feats) {
    const can = await canonFn();
    for (const f of (feats || []).filter(Boolean)) {
      const r = primaryRowsInfo().find(x => can(x.name) === can(f));
      if (r && !r.featuring) { log(`piste d’album : ${f} déjà en Artist`); continue; }
      if (r && r.featuring) { log(`piste d’album : ${f} passe de Featuring à Artist`); await deletePrimaryRow(r.tr, f); }
      await addContributor('primary', f, /^artists?$/i, /^artists?$/i, { optional: true, roleLabel: 'Artist' });
    }
  }
  // Release : Primary Contributors = exactement ces artistes, tous en Artist / Artist
  async function replaceReleasePrimaryContributors(names, label) {
    const can = await canonFn();
    const want = [];
    for (const n of names.filter(Boolean)) if (!want.some(w => can(w) === can(n))) want.push(n);
    await openTab('tabBar_releases_contributors_tab_div_a', () => vis('img#img_primary_contributors_add') || vis('img#img_primary_contributors_delete'), 'Contributors');
    await sleep(600);
    for (const n of want) {
      const r = primaryRowsInfo().find(x => can(x.name) === can(n));
      if (r && !r.featuring) continue;
      if (r && r.featuring) await deletePrimaryRow(r.tr, n);
      await addContributor('primary', n, /^artists?$/i, /^artists?$/i, { optional: true, roleLabel: 'Artist' });
    }
    for (let g = 0; g < 10; g++) {
      const extra = primaryRowsInfo().find(x => !want.some(w => can(w) === can(x.name)));
      if (!extra) break;
      log(`${label} : retrait de « ${extra.name} » (pas un artiste de la piste)`);
      if (!await deletePrimaryRow(extra.tr, extra.name)) break;
    }
    log(`${label} : artistes de la release = ${want.join(', ')}`);
  }
  // lecture seule, sans jamais bloquer : si l'onglet n'est pas là, on renvoie une liste vide
  async function readResourcePrimaryArtists() {
    const shown = () => vis('img#img_secondary_contributors_add') || vis('img#img_primary_contributors_add');
    if (!shown()) {
      const a = $id('tabBar_resources_contributors_tab_div_a');
      if (!a) return [];
      click(a); await sleep(500); await waitIdle();
      if (!await waitFor(shown, 8000)) { log('artistes de la piste : onglet Contributors pas affiché'); return []; }
    }
    await sleep(500);
    return primaryRowsInfo().filter(r => r.artist || r.featuring).map(r => r.name);
  }

  async function syncTrackContributors(job, set) {
    let C0 = null; try { C0 = await R2Carnet.load(); } catch (e) { /* rien */ }
    const can = (n) => { const f = C0 && R2Carnet.findIn(C0, n); return norm(f ? f.name : n); };
    const feats = (job.feats || []).filter(Boolean);
    // 1. featurings en artiste principal (album : Artist / Artist ; single : Featuring)
    if (job.featAsArtist) await syncAlbumPrimaryFeatures(feats);
    else for (const f of feats) {
      if (contribRows('editPrimaryContributor').some(tr => norm(txt(tr)).includes(norm(f)))) { log(`featuring déjà présent : ${f}`); continue; }
      await addContributor('primary', f, /^artists?$/i, /feat/i, { optional: true, roleLabel: 'Featuring' });
    }
    // 2. secondaires
    const groups = [
      { kind: 'vocal', want: [job.artist, ...feats].filter(Boolean), keepUnlisted: false, group: 'Musicians - Vocal', role: 'Vocalist', credit: (n) => `Vocals: ${n}`, label: 'voix', addMissing: feats },
      { kind: 'producer', want: job.producers || [], group: 'Producers', role: 'Producer', credit: (n) => `Produced by ${n}`, label: 'producteur', addMissing: job.producers || [] },
      { kind: 'mix', want: job.mix || [], group: set.mixGroup || 'Mastering Engineers', role: set.mixRole || 'Mastering Engineer', credit: null, label: 'mix/master', addMissing: job.mix || [] }
    ];
    await waitFor(() => vis('img#img_secondary_contributors_add'), 8000);
    for (const g of groups) {
      const rowsOf = () => contribRows('editSecondaryContributor').map(secondaryInfo).filter(r => r.kind === g.kind);
      const isWanted = (n) => g.want.some(w => can(w) === can(n));
      // a) lignes héritées → renommées vers les noms manquants, sinon retirées
      for (let guard = 0; guard < 10; guard++) {
        const rows = rowsOf();
        const stale = rows.find(r => r.name && !isWanted(r.name));
        if (!stale) break;
        const missing = g.addMissing.filter(n => !rows.some(r => can(r.name) === can(n)));
        if (missing.length && can(missing[0]) === can(stale.name)) break; // même personne (alias) : rien à renommer
        if (missing.length) await addContributor('secondary', missing[0], null, null, { editRow: stale.tr, oldName: stale.name, credit: g.credit ? g.credit(missing[0]) : '' });
        else if (!await deleteSecondaryRow(stale.tr, `${g.label} hérité « ${stale.name} »`)) break;
        await sleep(500);
      }
      // b) noms encore absents → nouvelles lignes
      for (const n of g.addMissing) {
        if (rowsOf().some(r => can(r.name) === can(n))) continue;
        await addContributor('secondary', n, g.group, g.role, { optional: true, roleLabel: `${g.group} / ${g.role}`, credit: g.credit ? g.credit(n) : '' });
      }
    }
    const others = contribRows('editSecondaryContributor').map(secondaryInfo).filter(r => r.kind === 'other' && r.name);
    if (others.length) notes.push(`autres contributeurs hérités à vérifier : ${others.map(r => r.name).join(', ')}`);
  }

  async function removeSecondaryContributors() {
    await openTab('tabBar_resources_contributors_tab_div_a', () => vis('img#img_secondary_contributors_add') || vis('img#img_secondary_contributors_delete'), 'Contributors');
    await sleep(900);
    const rows = () => contribRows('editSecondaryContributor');
    await waitFor(() => rows().length, 3000);
    for (let i = 0; i < 12; i++) {
      const rs = rows();
      if (!rs.length) return true;
      const row = rs[0], n = rs.length;
      log('cover : retrait d’un contributeur secondaire copié');
      selectRow(row);
      await sleep(400);
      const del = vis('img#img_secondary_contributors_delete');
      expectDelete();
      if (del) click(del);
      let ok = await waitFor(() => rows().length < n, 7000);
      if (!ok) {
        const a = row.isConnected && row.querySelector('a[title="Remove Contributor"]');
        if (a) { selectRow(row); await sleep(200); expectDelete(); click(a.querySelector('img') || a); ok = await waitFor(() => rows().length < n, 7000); }
      }
      if (!ok) { log('retrait de contributeur non confirmé'); return false; }
      await waitIdle();
    }
    return !rows().length;
  }

  // ---------- Remplissages, écran par écran ----------
  const yearOf = (job) => (job.date || '').slice(0, 4);
  function fixYear(id, job, set) {
    const el = $id(id), y = yearOf(job);
    if (!el || !visible(el) || set.fixYears === false || !/^\d{4}$/.test(y)) return;
    if (/^\d{4}$/.test(el.value.trim()) && el.value.trim() !== y) { log(`${id} : ${el.value} → ${y}`); setText(el, y); }
  }

  const ACTIONS = {
    async copyRelease({ job, set }) {
      await setCombo('configGroup_1', set.configGroup || 'e-Product', 'Config Group');
      await sleep(600);
      await setCombo('configuration_1', job && job.mode === 'snippet' ? (set.snippetConfiguration || 'eSnippet Audio') : (set.configuration || 'eSingle Audio'), 'Configuration');
      await step('copyRelease', 'ok');
      if (set.autoSave === false) return 'Rempli. Clique « Save » pour créer la copie.';
      const save = () => vis('a#saveButton[onclick*="copyRelease"]');
      click(save());
      await waitFor(() => !save(), 20000);
      await waitIdle();
      return 'Release copiée.';
    },

    // Titre, UPC Auto, date, (genre), puis retrait de l'ancienne piste et de l'ancienne cover, puis Save
    async release({ job, set }, arg, run) {
      if (!job.title) throw new Error('la fiche n’a pas de titre (panneau Auto R2)');
      const tracks = await waitTracks(run ? 15000 : 6000);
      if (run) {
        const copied = titleValue().replace(/\s*\[copy\]\s*$/i, '').trim();
        run.old = [...new Set([...tracks.filter(t => !t.isNew).map(t => t.title), copied, run.modelTitle].filter(t => t && norm(t) !== norm(job.title)))];
        run.oldCodes = tracks.map(t => t.isrc).filter(Boolean);
        log('ancienne(s) piste(s) : ' + run.old.join(' / ') + ' ' + run.oldCodes.join(','));
      }
      setText($id('title'), job.title);
      const upc = $id('upc_type');
      if (upc && visible(upc)) { try { setSelect(upc, 'Auto'); } catch (e) { log('UPC Auto : ' + e.message); } }
      if (job.date) {
        const [y, m, d] = job.date.split('-');
        if ($id('original_release_date_month')) setSelect($id('original_release_date_month'), MONTHS[+m - 1]);
        if ($id('original_release_date_day')) setText($id('original_release_date_day'), String(+d));
        if ($id('original_release_date_year') && $id('original_release_date_year').value.trim() !== y) setText($id('original_release_date_year'), y);
      }
      if (job.genre && $id('genre') && $id('genre').tagName === 'SELECT') {
        try { setSelect($id('genre'), job.genre); } catch (e) { log('genre release : ' + e.message); notes.push(`Genre « ${job.genre} » introuvable dans la liste de la release`); }
      }
      fixYear('p_notice_year', job, set); fixYear('c_notice_year', job, set);
      await sleep(400);
      if (run && run.modelArtists && $id('tabBar_releases_contributors_tab_div_a')) {
        await openTab('tabBar_releases_contributors_tab_div_a', () => vis('img#img_primary_contributors_add') || vis('img#img_primary_contributors_delete'), 'Contributors');
        await sleep(700);
        await removeExtraArtists(job, 'release');
        await showTracks();
        await sleep(600);
      }
      const nT = await deleteOldTracks(null);
      const left = readTracks().filter(t => !t.isNew).length;
      let nC = 0;
      if (job.mode !== 'snippet') {
        if (job.mode === 'album' && job.reissue) {
          await showUnseq();
          run.reissueHasCover = coverRows().length > 0;
          await showTracks();
          if (run.reissueHasCover) log('réédition : cover de l’ancienne release conservée');
          else nC = await unlinkOldCover();
        } else nC = await unlinkOldCover();
      }
      log(`ménage : ${nT} piste(s), ${nC} cover retirée(s)`);
      if (set.autoSave !== false) await saveAndCheck('img#img_saveReleaseButton', 'la release');
      await step('release', left ? 'ancienne piste à retirer à la main' : 'ok');
      return 'Release enregistrée : titre, UPC Auto, date' + (nT || nC ? ', ancienne piste / cover retirées.' : '.');
    },

    async copyResource({ job, set }, kind) {
      if (!job.title) throw new Error('la fiche n’a pas de titre (panneau Auto R2)');
      const type = $id('copy_resource_type_0');
      if (kind === 'image') {
        if (type) setSelect(type, 'Image');
        await sleep(900);
        await setCombo('copy_resource_category_0', 'Cover Art', 'Category');
      } else if (type) {
        setSelect(type, 'Audio');
        await sleep(400);
      }
      const t = $id('copy_resource_title_0');
      setText(t, job.title);
      // la piste modèle peut porter une version (« Remix », « Acoustique »…) : on ne la recopie pas
      const v = $id('copy_resource_version_title_0');
      const wantV = job.version || '';
      if (v && norm(v.value) !== norm(wantV)) { log(`version recopiée « ${v.value} » → « ${wantV} »`); setText(v, wantV); await sleep(200); }
      await sleep(300);
      if (t.value !== job.title) setText(t, job.title);
      await step(kind === 'image' ? 'copyImage' : 'copyAudio', 'ok');
      if (set.autoSave === false) return 'Rempli. Clique « Save » pour créer la copie.';
      const save = () => vis('a#saveButton[onclick*="copyResource"]');
      click(save());
      await waitFor(() => !save(), 20000);
      await waitIdle();
      return kind === 'image' ? 'Copie pour la cover créée.' : 'Piste copiée.';
    },

    async resourceAudio({ job, set }) {
      const vt = $id('version_title');
      if (vt && visible(vt) && norm(vt.value) !== norm(job.version || '')) { log(`version de la piste « ${vt.value} » → « ${job.version || ''} »`); setText(vt, job.version || ''); await sleep(300); }
      // ISRC : 3rd Party + Auto-Generate, ou 3rd Party + ISRC fourni (album : enregistrement du 24/11)
      const third = $id('isrc_id_type_third');
      const given = String(job.isrc || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (job.isrcAuto === false && given && third) {
        const cur = (($id('isrc_resource_id') || {}).value || '').replace(/\W/g, '').toUpperCase();
        if (cur !== given) {
          check(third, true); await sleep(600);
          const auto = $id('auto_gen'); if (auto && auto.checked) { check(auto, false); await sleep(400); }
          const f = await waitFor(() => { const e = $id('isrc_resource_id'); return e && visible(e) && !e.disabled ? e : null; }, 4000);
          if (f) { setText(f, given); await sleep(300); log('ISRC fourni : ' + given); }
          else notes.push(`ISRC ${given} à saisir à la main (champ ISRC/ID bloqué)`);
          // Code/Year = l'année codée DANS l'ISRC (FR9W1 18 33625 → 2018), pas la date de sortie : sinon R2 refuse (enregistrement du 30/11)
          const yy = +given.slice(5, 7), cy = new Date().getFullYear() % 100;
          const isrcYear = String(yy <= cy + 1 ? 2000 + yy : 1900 + yy);
          const y = $id('year');
          if (y && visible(y) && !y.disabled && y.value.trim() !== isrcYear) { setText(y, isrcYear); await sleep(250); log(`Code/Year : ${isrcYear} (année de l’ISRC)`); }
        }
      } else if (job.isrcAuto !== false && third) {
        check(third, true);
        await sleep(600);
        const auto = await waitFor(() => { const a = $id('auto_gen'); return a && visible(a) && !a.disabled ? a : null; }, 4000);
        if (auto) { check(auto, true); await sleep(500); } else log('case Auto-Generate indisponible');
      }
      // Durée (R2 la met en forme tout seul : 313 → 0:03:13)
      if (job.duration) {
        const dur = await waitFor(() => { const d = $id('duration'); return d && visible(d) && !d.disabled ? d : null; }, 5000);
        if (dur) {
          setText(dur, durationDigits(job.duration));
          await sleep(500);
          if (seconds(dur.value) !== seconds(job.duration)) { log(`durée affichée « ${dur.value} » → saisie complète`); setText(dur, durationFull(job.duration)); await sleep(300); }
          log('durée : ' + dur.value);
        } else log('champ durée indisponible');
      }
      await step('audio', job.duration ? 'ok' : 'durée manquante (ajoute le WAV)');
      if (job.genre && $id('genre') && $id('genre').tagName === 'INPUT') {
        if (!await setCombo('genre', job.genre, 'Genre', { optional: true })) notes.push(`Genre « ${job.genre} » introuvable dans la liste de la piste`);
      }
      fixYear('pc_notice_year', job, set);

      // Contributeurs : onglet, puis Auto Work Creation (nouvelle œuvre), puis auteurs et mix/master
      await openTab('tabBar_resources_contributors_tab_div_a', () => vis('img#img_secondary_contributors_add') || vis('img#img_primary_contributors_add'), 'Contributors');
      const autoWork = $id('automatic_work_flag');
      if (autoWork && !autoWork.checked && !autoWork.disabled) {
        check(autoWork, true);
        log('Auto Work Creation cochée');
        await sleep(700);
        await waitIdle();
      }
      await removeExtraArtists(job, 'piste');
      const writers = [];
      if (set.artistWriter !== false && job.artist) writers.push(job.artist);
      for (const w of (job.writers || [])) if (!writers.some(x => norm(x) === norm(w))) writers.push(w);
      if (writers.length) {
        await until(() => vis('img#img_writers_composers_add'), 30000,
          'Je ne vois pas le bouton « Add Writer/Composer » (onglet Contributors, Auto Work Creation cochée). Affiche-le, je continue ensuite.');
        await sleep(500);
      }
      for (const name of writers) {
        if (hasContributor('editWorkContributor', name)) { log(`auteur déjà présent : ${name}`); continue; }
        await addContributor('writer', name, null, null);
      }
      await syncTrackContributors(job, set);
      await step('contributors', 'ok');
      if (set.autoSave === false) return 'Piste remplie. Vérifie puis clique « Save ».';
      await saveAndCheck('img#img_saveActionIcon', 'la piste');
      const isrc = $id('isrc_resource_id') && $id('isrc_resource_id').value;
      if (isrc) log('ISRC : ' + isrc);
      return 'Piste enregistrée : ISRC, durée, auteurs, mix/master.';
    },

    async resourceImage({ job, set }, arg) {
      const size = set.coverSize || '3000';
      const sel = (id, v) => { const el = $id(id); if (el && visible(el)) { try { setSelect(el, v); } catch (e) { log(`${id} : ${e.message}`); } } };
      sel('measurement2', 'pixels');
      sel('resolution', set.coverDpi || '300 dpi');
      sel('measurement', 'pixels');
      sel('color_mode', set.coverColor || 'RGB');
      if ($id('height')) setText($id('height'), size);
      if ($id('width')) setText($id('width'), size);
      if ($id('format')) await setCombo('format', (!set.v && set.coverFormat === 'JPEG') ? 'TIFF' : (set.coverFormat || 'TIFF'), 'Format');
      let cleaned = true;
      if (arg === 'cleanup') { cleaned = await removeSecondaryContributors(); await removeExtraArtists(job, 'cover'); }
      await step('image', cleaned ? 'ok' : 'contributeurs secondaires à retirer à la main');
      if (!cleaned) notes.push('Cover : contributeurs secondaires copiés à retirer à la main');
      if (set.autoSave === false) return 'Cover remplie. Vérifie puis clique « Save ».';
      await saveAndCheck('img#img_saveActionIcon', 'la cover');
      return 'Cover enregistrée' + (arg === 'cleanup' && cleaned ? ' (contributeurs secondaires retirés).' : '.');
    },

    // Sur la release ouverte : glisse la piste dans Tracks et la cover dans Unseq, puis Save
    async link({ job, set }) {
      if (!job.title) throw new Error('la fiche n’a pas de titre (panneau Auto R2)');
      await showTracks();
      await waitFor(() => readTracks(job.title).length, 4000);
      const hasTrack = () => readTracks(job.title).some(t => t.isNew || norm(t.title) === norm(job.title));
      if (!hasTrack()) {
        say('7/7 · Rattachement de la piste à la release…');
        const node = await findResourceNode(job.title, { cover: false });
        const label = node ? node.text : `${job.title} | ISRC | durée`;
        const manual = `Glisse la piste « ${label} » depuis RESOURCES (arbre de gauche) jusque dans la grille des pistes de la release. Je continue dès qu’elle y est.`;
        if (node) await dropInto(node, () => dropTarget(tracksBox()), hasTrack, 'piste', manual);
        else await until(hasTrack, 500, manual);
      } else log('piste déjà rattachée');
      await sleep(600);

      const coverCount = () => Math.max(coverRows().length, unseqCount() || 0);
      if (!coverCount()) {
        say('7/7 · Rattachement de la cover à la release…');
        await showUnseq();
        const hasCover = unseqHasRow;
        const node = await findResourceNode(job.title, { cover: true });
        const label = node ? node.text : `${job.title} [Cover Art]`;
        const manual = `Onglet Unseq : glisse la cover « ${label} » depuis RESOURCES (arbre de gauche) jusque dans la grille. Je continue dès qu’elle y est.`;
        if (node) await dropInto(node, () => dropTarget(unseqBox()), hasCover, 'cover', manual);
        else await until(hasCover, 500, manual);
      } else log('cover déjà rattachée');
      await sleep(500);
      if (set.autoSave !== false) await saveAndCheck('img#img_saveReleaseButton', 'la release');
      await step('link', 'ok');
      return 'Piste et cover rattachées, release enregistrée.';
    }
  };

  // ---------- Projet ----------
  const projectCode = () => { const m = (treeRows().map(txt).find(t => /^\S*PJ-\d+\s+-\s+/.test(t)) || '').match(/^(\S+)/); return m ? m[1] : ''; };
  const projectLinks = () => [...document.querySelectorAll('a[href*="loadProjectByUniqueId"]')].filter(visible);
  async function ensureProject(job) {
    if (releaseList().length || treeRows().some(td => /^RELEASES\s*\(/i.test(txt(td)))) return;
    const d = await browser.storage.local.get(PROJ);
    const fiche = await R2Carnet.find(job.artist);
    const code = (fiche && fiche.project) || (d[PROJ] || {})[norm(job.artist)];
    const link = code && projectLinks().find(a => txt(a) === code);
    if (!link) return;
    say(`Ouverture du projet ${code}…`);
    click(link);
    await sleep(800);
    await waitIdle();
    await waitFor(() => treeRows().some(td => /^RELEASES\s*\(/i.test(txt(td))), 30000);
  }
  async function rememberProject(job) {
    const code = projectCode();
    if (!code || !job.artist) return;
    const d = await browser.storage.local.get(PROJ);
    const map = d[PROJ] || {};
    map[norm(job.artist)] = code;
    await browser.storage.local.set({ [PROJ]: map });
    try { await R2Carnet.upsert({ name: job.artist, project: code, learned: true }); } catch (e) { /* rien */ }
  }


  // ---------- Snippets (enregistrement du 11/11 : copie de la piste complète, onglet Clip, glisser dans Tracks) ----------
  const snipTitle = (job, k) => `${job.title} - Snippet ${k}`;
  const snipName = (k) => `Snippet ${k}`;
  function snippetDurations(job) {
    return (job.snippets || []).map(d => String(d).trim()).filter(Boolean);
  }
  async function fillCopySnippet(job, k) {
    while (!$id('copy_resource_title_0')) {
      await until(() => !!$id('copy_resource_title_0'), 500, `La fenêtre de copie n’est pas ouverte : ouvre « ${k === 1 ? job.title : snipTitle(job, k - 1)} » puis clique l’icône « Copy Resource » (ou clic droit → Copy dans RESOURCES). Je reprends.`);
    }
    const type = $id('copy_resource_type_0');
    if (type && visible(type)) { try { setSelect(type, 'Audio'); } catch (e) { /* déjà Audio */ } await sleep(400); }
    const t = $id('copy_resource_title_0');
    setText(t, job.title);
    const v = $id('copy_resource_version_title_0');
    if (v) { setText(v, snipName(k)); await sleep(200); if (v.value !== snipName(k)) setText(v, snipName(k)); }
    else log('champ Version Title absent de la copie : il sera rempli sur la ressource');
    await sleep(300);
    if (t.value !== job.title) setText(t, job.title);
    const save = () => vis('a#saveButton[onclick*="copyResource"]');
    click(save());
    await waitFor(() => !save(), 20000);
    await waitIdle();
  }
  async function fillSnippet(job, k, srcIsrc) {
    const dur = snippetDurations(job)[k - 1];
    // ISRC : 3rd Party + Auto-Generate (la copie repart d'un ISRC existant)
    const third = $id('isrc_id_type_third');
    if (third) {
      check(third, true); await sleep(600);
      const auto = await waitFor(() => { const a = $id('auto_gen'); return a && visible(a) && !a.disabled ? a : null; }, 4000);
      if (auto) { check(auto, true); await sleep(500); } else log('case Auto-Generate indisponible');
    }
    const d = await waitFor(() => { const e = $id('duration'); return e && visible(e) && !e.disabled ? e : null; }, 5000);
    if (d && dur) {
      setText(d, durationDigits(dur)); await sleep(500);
      if (seconds(d.value) !== seconds(dur)) setText(d, durationFull(dur));
      log(`snippet ${k} : durée ${d.value}`);
    } else log(`snippet ${k} : durée non saisie`);
    const vt = $id('version_title');
    if (vt && norm(vt.value) !== norm(snipName(k))) { setText(vt, snipName(k)); await sleep(300); }
    // onglet Clip : ISRC de la piste complète + type Snippet
    await openTab('tabBar_resources_mobile_tab_div_a', () => vis('input#mobile_resource_isrc') || vis('select#clip_type'), 'Clip');
    await sleep(500);
    const mi = $id('mobile_resource_isrc');
    if (mi && srcIsrc && mi.value.replace(/\W/g, '') !== srcIsrc.replace(/\W/g, '')) {
      setText(mi, srcIsrc);
      await waitFor(() => /validateSuccess/.test(mi.className) || ($id('mobile_resource_name') && $id('mobile_resource_name').value), 8000);
      await waitIdle();
    }
    if (!srcIsrc) notes.push(`Snippet ${k} : ISRC de la piste complète introuvable, à saisir dans l’onglet Clip`);
    const ct = $id('clip_type');
    if (ct) { try { setSelect(ct, 'Snippet'); } catch (e) { log('Clip Type : ' + e.message); } }
    const vt2 = $id('version_title');
    if (vt2 && norm(vt2.value) !== norm(snipName(k))) setText(vt2, snipName(k));
    await sleep(400);
    await saveAndCheck('img#img_saveActionIcon', `le snippet ${k}`);
    const isrc = $id('isrc_resource_id') && $id('isrc_resource_id').value;
    if (isrc) log(`snippet ${k} : ISRC ${isrc}`);
  }
  async function makeSnippet(job, run, k) {
    // déjà créé (reprise) ?
    if (resourceList().some(r => !r.cover && norm(r.title) === norm(snipTitle(job, k)))) { log(`snippet ${k} déjà présent`); return; }
    // Chaque snippet est une copie de LA ressource de la piste complète, retrouvée par son ISRC (c'est elle qui porte le work).
    // Jamais par le titre, jamais depuis le snippet précédent.
    const isrc = String(job.srcIsrc || run.srcIsrc || '').toUpperCase();
    say(`Snippet ${k} · copie de la piste ISRC ${isrc}…`);
    const openIsrc = () => (($id('isrc_resource_id') || {}).value || '').replace(/\W/g, '').toUpperCase();
    const srcOpen = () => screen() === 'resourceAudio' && openIsrc() === isrc;
    if (screen() !== 'copyResource') {
      let node = await findResourceNode('', { cover: false, timeout: 30000, codes: [isrc] });
      if (node && String(node.code).toUpperCase() !== isrc) node = null;
      if (!node) {
        log(`ressource ISRC ${isrc} introuvable dans RESOURCES`);
        const r = await pause(`Je ne trouve pas la ressource ISRC ${isrc} dans RESOURCES. Déplie RESOURCES du bon projet (ou ouvre cette ressource) : je continue tout seul.`,
          () => srcOpen() || !!(node = resourceList().find(x => !x.cover && String(x.code).toUpperCase() === isrc)));
        if (r === 'stop') throw new Stop();
      }
      if (node) log(`snippet ${k} : copie de ${node.text}`);
      // 1) on ouvre la ressource de l'ISRC et on vérifie son ISRC à l'écran, puis bouton « Copy Resource »
      for (let i = 0; i < 2 && screen() !== 'copyResource'; i++) {
        if (!srcOpen() && node) { await openNode(node.el); await waitIdle(); await waitFor(srcOpen, 15000); }
        if (srcOpen()) { await toolbarCopy(); if (await waitScreen('copyResource', 8000)) break; }
        // 2) secours : clic droit → Copy sur la ressource de l'ISRC
        if (node && await contextCopy(node.el)) await waitScreen('copyResource', 8000);
      }
      if (screen() !== 'copyResource') {
        if (srcOpen()) await toolbarCopy();
        await until(() => screen() === 'copyResource', 500, `Ouvre la ressource ISRC ${isrc} (la piste complète, celle qui a le work) et clique « Copy Resource ». Je reprends.`);
      }
      log(`snippet ${k} : copie lancée depuis l’ISRC ${isrc}`);
    }
    await fillCopySnippet(job, k);
    await until(() => screen() === 'resourceAudio' && titleIs(job.title), 60000, `Ouvre la nouvelle ressource « ${snipTitle(job, k)} » (double-clic dans RESOURCES), je continue ensuite.`);
    await waitIdle();
    say(`Snippet ${k} · ISRC, durée, onglet Clip…`);
    await fillSnippet(job, k, run.srcIsrc);
  }
  async function linkSnippets(job, run, n) {
    await showTracks();
    await sleep(600);
    for (let k = 1; k <= n; k++) {
      const node = await findResourceNode(snipTitle(job, k), { cover: false, timeout: 30000 });
      const inTracks = () => readTracks().some(t => (node && t.isrc && t.isrc === node.code) || norm(t.title).includes(norm(snipName(k))));
      if (inTracks()) { log(`snippet ${k} déjà rattaché`); continue; }
      const before = readTracks().length;
      say(`Rattachement du snippet ${k} à la release…`);
      const manual = `Glisse « ${node ? node.text : snipTitle(job, k)} » depuis RESOURCES jusque dans la grille des pistes, après les précédents. Je continue ensuite.`;
      if (node) await dropInto(node, () => dropTarget(tracksBox()), () => readTracks().length > before || inTracks(), `snippet ${k}`, manual);
      else await until(() => readTracks().length > before, 500, manual);
      await sleep(500);
    }
    await saveAndCheck('img#img_saveReleaseButton', 'la release');
  }
  async function runSnippetStages(job, run, done, total) {
    const durs = snippetDurations(job), n = durs.length;
    for (let k = 1; k <= n; k++) {
      if (run.stage < 2 + k) { await makeSnippet(job, run, k); await done(2 + k); }
    }
    if (run.stage < total) {
      say(`${total}/${total} · Retour sur la release…`);
      if (!(screen() === 'release' && titleIs(job.title))) {
        const rel = newReleaseNode(job, run.modelId || 0);
        if (rel) { log('ouverture de la release ' + rel.id); await openNode(rel.el); }
        await until(() => screen() === 'release' && titleIs(job.title), 45000, `Ouvre la release « ${job.title} » (eSnippet Audio), je continue ensuite.`);
      }
      await waitIdle(); await sleep(800);
      await linkSnippets(job, run, n);
      await done(total);
    }
  }

  // ---------- ISRC vidéo (clip) : enregistrement de Ced du 23/11/2026 ----------
  // piste audio (par ISRC) → Copy Resource en « Video » → ISRC 3rd Party + Auto-Generate → Assoc (piste audio)
  // → Linked ISRCs (ISRC audio) → durée, Video Type, Category → Video Director / Video Producer → Save
  async function runVideo(job, resume) {
    const data = await get();
    const isrc = String(job.srcIsrc || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!isrc) throw new Error('mode ISRC vidéo : indique l’ISRC de la piste audio dans le panneau');
    const vVersion = job.videoVersion || 'Official Music Video';
    const vIsrc = String(job.videoIsrc || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const vCategory = job.videoCategory || 'Official Music Video';
    const TOTAL = 5;
    const prev = data.state.run;
    const run = (resume && prev && prev.video && prev.srcIsrc === isrc) ? prev : { video: true, srcIsrc: isrc, stage: 0 };
    if (!resume) await browser.storage.local.set({ [STATE]: { steps: {}, run } });
    const done = async (n) => { run.stage = n; run.total = TOTAL; await saveRun(run); log(`étape ${n}/${TOTAL} terminée`); };
    log(`=== ${resume ? 'reprise à l’étape ' + (run.stage + 1) : 'départ'} : ISRC vidéo pour ${isrc} (Auto R2 ${VERSION})`);
    const onVideo = () => screen() === 'resourceAudio' && run.title && titleIs(run.title) && norm(($id('version_title') || {}).value || '') === norm(vVersion);

    // 1. piste audio → copie en vidéo
    say(`1/${TOTAL} · Recherche de la piste audio ${isrc}…`);
    await ensureProject(job);
    let audio = await findResourceNode('', { cover: false, codes: [isrc], timeout: 20000 });
    if (!audio) {
      const r = await pause(`Je ne trouve pas l’ISRC ${isrc} dans RESOURCES. Ouvre le projet du label où se trouve la piste (et déplie RESOURCES) : je continue tout seul.`,
        () => !!(audio = resourceList().find(x => !x.cover && String(x.code).toUpperCase() === isrc)));
      if (r === 'stop') throw new Stop();
    }
    run.title = audio.title; run.audioText = audio.text;
    run.audioDur = (audio.text.split('|').pop() || '').trim();
    await saveRun(run);
    log('piste audio : ' + audio.text);
    if (run.stage < 1) {
      const existing = resourceList().find(r => !r.cover && norm(r.title) === norm(`${audio.title} - ${vVersion}`));
      if (existing) {
        const r = await pause(`Une ressource « ${audio.title} - ${vVersion} » existe déjà (essai précédent ?). « Continuer » en crée une nouvelle ; « Arrêter » pour garder l’existante.`);
        if (r === 'stop') throw new Stop();
      }
      say(`1/${TOTAL} · Copie de « ${audio.title} » en vidéo…`);
      if (!(screen() === 'resourceAudio' && titleIs(audio.title) && !norm(($id('version_title') || {}).value || ''))) { await openNode(audio.el); await waitIdle(); }
      await waitFor(() => screen() === 'resourceAudio' && titleIs(audio.title), 20000);
      if (!await toolbarCopy()) { await contextCopy(audio.el); await waitScreen('copyResource', 8000); }
      while (screen() !== 'copyResource') await until(() => screen() === 'copyResource', 500, `Ouvre « ${audio.title} » puis clique l’icône « Copy Resource ». Je reprends.`);
      const type = $id('copy_resource_type_0');
      if (type) { try { setSelect(type, 'Video'); } catch (e) { log('type : ' + e.message); } await sleep(700); await waitIdle(); }
      const t = $id('copy_resource_title_0'); if (t) { setText(t, audio.title); await sleep(300); }
      const v = $id('copy_resource_version_title_0'); if (v) { setText(v, vVersion); await sleep(300); }
      log(`copie : Video · « ${audio.title} » · version « ${vVersion} »`);
      const sv = vis('a#saveButton[onclick*="copyResource"]'); if (sv) click(sv);
      await waitIdle();
      await until(onVideo, 60000, `Ouvre la nouvelle ressource « ${audio.title} - ${vVersion} » (Video), je continue ensuite.`);
      await done(1);
    }
    if (!onVideo()) {
      const node = resourceList().filter(r => !r.cover && norm(r.title) === norm(`${audio.title} - ${vVersion}`)).sort((a, b) => b.id - a.id)[0];
      if (node) { await openNode(node.el); await waitIdle(); }
      await until(onVideo, 30000, `Ouvre la ressource vidéo « ${audio.title} - ${vVersion} », je continue ensuite.`);
    }

    // 2. fiche vidéo : ISRC, durée, type, catégorie
    if (run.stage < 2) {
      say(`2/${TOTAL} · ISRC ${vIsrc ? 'vidéo fourni (' + vIsrc + ')' : 'auto'}, durée, Video Type, Category…`);
      const third = $id('isrc_id_type_third');
      if (third) {
        check(third, true); await sleep(600);
        const auto = await waitFor(() => { const a = $id('auto_gen'); return a && visible(a) && !a.disabled ? a : null; }, 4000);
        if (vIsrc) {
          // ISRC fourni par le partenaire : 3rd Party, sans Auto-Generate, saisi tel quel
          if (auto && auto.checked) { check(auto, false); await sleep(500); }
          const f = await waitFor(() => { const e = $id('isrc_resource_id'); return e && !e.disabled ? e : null; }, 4000);
          if (f) { setText(f, vIsrc); await sleep(400); log('ISRC vidéo fourni : ' + vIsrc); }
          else {
            const r = await pause(`Saisis l’ISRC vidéo ${vIsrc} dans le champ ISRC/ID (3rd Party, sans Auto-Generate), puis Continuer.`);
            if (r === 'stop') throw new Stop();
          }
        } else if (auto) { check(auto, true); await sleep(500); } else log('case Auto-Generate indisponible');
      }
      const vt0 = $id('version_title'); if (vt0 && norm(vt0.value) !== norm(vVersion)) setText(vt0, vVersion);
      const dur = job.videoDuration || run.audioDur;
      const d = await waitFor(() => { const e = $id('duration'); return e && visible(e) && !e.disabled ? e : null; }, 5000);
      if (d && dur) { setText(d, durationDigits(dur)); await sleep(500); if (seconds(d.value) !== seconds(dur)) setText(d, durationFull(dur)); log(`durée : ${d.value}`); }
      const vt = $id('video_type'); if (vt) { try { setSelect(vt, 'Video'); } catch (e) { notes.push('Video Type à choisir à la main'); } }
      const cat = $id('category'); if (cat) { try { setSelect(cat, vCategory); } catch (e) { notes.push(`Category « ${vCategory} » absente : à choisir à la main`); } }
      await sleep(400);
      await saveAndCheck('img#img_saveActionIcon', 'la vidéo');
      const code = $id('isrc_resource_id') && $id('isrc_resource_id').value;
      if (code) { run.videoIsrc = code; log(`ISRC vidéo : ${code}`); }
      await done(2);
    }

    // 3. Assoc : la piste audio
    if (run.stage < 3) {
      say(`3/${TOTAL} · Onglet Assoc : association à la piste audio…`);
      await openTab('tabBar_resources_associations_tab_div_a', () => vis('#assoicated_resources_grid') || vis('#associated_resources_grid'), 'Assoc');
      await sleep(600);
      const grid = () => $id('assoicated_resources_grid') || $id('associated_resources_grid');
      const inGrid = () => { const g = grid(); return !!g && norm(txt(g)).includes(isrc.toLowerCase()); };
      const node = resourceList().find(r => !r.cover && String(r.code).toUpperCase() === isrc) || audio;
      await dropInto(node, () => { const g = grid(); return g && (g.querySelector('div.objbox') || g); }, inGrid, 'piste audio (Assoc)',
        `Onglet Assoc : glisse la piste « ${audio.text} » depuis RESOURCES jusque dans la grille. Je continue dès qu’elle y est.`);
      await waitIdle();
      await saveAndCheck('img#img_saveActionIcon', 'l’association (Assoc)');
      await done(3);
    }

    // 4. Linked ISRCs : l'ISRC audio
    if (run.stage < 4) {
      say(`4/${TOTAL} · Onglet Linked ISRCs : ISRC audio ${isrc}…`);
      await openTab('tabBar_resources_linked_tab_div_a', () => vis('img#img_linked_audio_label_add'), 'Linked ISRCs');
      const linked = () => [...document.querySelectorAll('td')].some(td => visible(td) && td.textContent.trim().toUpperCase() === isrc && !td.closest('#isrcLookupGrid, .modal, [id*="lookup" i]'));
      if (!linked()) {
        click(vis('img#img_linked_audio_label_add'));
        const box = await until(() => vis('input#isrc_no'), 10000, 'La fenêtre « Add Linked Audio ISRC » ne s’ouvre pas : clique le + des Linked Audio ISRCs, je continue.');
        const inp = box === true ? vis('input#isrc_no') : box;
        setText(inp, isrc); await sleep(300);
        click(vis('a#modalSearchButton'));
        await waitIdle();
        let scope = inp; while (scope.parentElement && !scope.querySelector('a#modalTransferDataButton')) scope = scope.parentElement;
        const hit = await waitFor(() => [...scope.querySelectorAll('td')].find(td => visible(td) && td.closest('tr') && !td.closest('tr').querySelector('input') && norm(txt(td.closest('tr'))).includes(isrc.toLowerCase())), 15000)
          || [...scope.querySelectorAll('td')].find(td => visible(td) && td.closest('tr') && !td.closest('tr').querySelector('input') && norm(txt(td.closest('tr'))).includes(norm(audio.title)));
        if (hit) { const tr = hit.closest('tr'); selectRow(tr); click(hit); await sleep(300); mouse(hit, 'dblclick', { detail: 2 }); await sleep(500); }
        const add = vis('a#modalTransferDataButton');
        if (add) click(add);
        await waitIdle();
        if (!await waitFor(() => !vis('input#isrc_no') && linked(), 10000)) await until(() => !vis('input#isrc_no') && linked(), 500, `Dans « Add Linked Audio ISRC », sélectionne la piste ${isrc} puis « Add Resource ». Je continue ensuite.`);
        log('ISRC audio lié');
      }
      await done(4);
    }

    // 5. Contributors : Video Director / Video Producer
    if (run.stage < 5) {
      say(`5/${TOTAL} · Réalisateur et producteur vidéo…`);
      await openTab('tabBar_resources_contributors_tab_div_a', () => vis('img#img_secondary_contributors_add'), 'Contributors');
      const people = [[job.videoProducer, 'Video Producer'], [job.director, 'Video Director']].filter(([n]) => n);
      for (const [name, role] of people) {
        if (contribRows('editSecondaryContributor').some(tr => norm(txt(tr)).includes(norm(name)) && norm(txt(tr) + ' ' + [...tr.querySelectorAll('a')].map(a => a.title + ' ' + (a.getAttribute('label') || '')).join(' ')).includes(norm(role)))) { log(`${role} déjà présent : ${name}`); continue; }
        await addContributor('secondary', name, 'Video Professionals', role, { optional: true, roleLabel: `Video Professionals / ${role}` });
      }
      if (!people.length) notes.push('pas de « Video Producer / Video Director » dans la fiche : crédit vidéo à ajouter à la main');
      await saveAndCheck('img#img_saveActionIcon', 'la vidéo');
      await done(5);
    }
    const code = ($id('isrc_resource_id') && $id('isrc_resource_id').value) || run.videoIsrc || '';
    const brV = await makeBridge(job, 'video', { key: code, isrcs: [isrc] });
    return (`Terminé ✓ ${vIsrc ? 'ISRC fourni' : 'ISRC généré'} · vidéo « ${run.title} - ${vVersion} »${code ? ' : ' + code : ''}. Associée à la piste ${isrc} (Assoc + Linked ISRCs).${notes.length ? ' À vérifier : ' + notes.join(' ; ') + '.' : ''}${brV}`);
  }

  // ---------- Première sortie : tout créer de zéro (enregistrement du 17/12/2026, projet LAFEF DISTRIBUTION) ----------
  // Ligne P / C : société « Indie » (Party ID 101920119 dans Identify) + « Distributed by Virgin Music Africa »
  const LINE_CO = (set) => ({ name: set.lineCompany || 'Indie', partyId: set.lineCompanyId || '101920119', text: set.lineLicensing || 'Distributed by Virgin Music Africa' });
  const selIf = (id, v) => { const el = $id(id); if (el && visible(el)) { try { setSelect(el, v); return true; } catch (e) { log(`${id} : ${e.message}`); } } return false; };
  async function comboIf(id, v, label) { const el = $id(id); if (el && visible(el) && norm(el.value) !== norm(v)) return setCombo(id, v, label, { optional: true }); return true; }
  function setDate(prefix, ymd) {
    const [y, m, d] = ymd.split('-');
    if ($id(prefix + '_month')) setSelect($id(prefix + '_month'), MONTHS[+m - 1]);
    if ($id(prefix + '_day')) setText($id(prefix + '_day'), String(+d));
    if ($id(prefix + '_year')) setText($id(prefix + '_year'), y);
  }
  const ymd = (dt) => `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  function pad2(n) { return String(n).padStart(2, '0'); }
  // société (P-Line / C-Line) : saisie + Tab → Identify → Select sur la bonne fiche (Party ID)
  async function pickCompany(id, co) {
    const el = $id(id);
    if (!el || !visible(el)) { log(`${id} absent`); return; }
    if (norm(el.value) === norm(co.name)) return;
    const wantId = 'c' + Date.now();
    await browser.storage.local.set({ 'r2auto-idwant': { id: wantId, name: co.name, names: [co.name], partyId: co.partyId, ts: Date.now() } });
    try { el.focus(); } catch (e) { /* rien */ }
    setText(el, co.name);
    pressKey(el, 'Tab'); fire(el, 'change'); blur(el);
    const idf = await waitFor(identifyFrame, 6000);
    if (idf) {
      say(`Identify : société ${co.name} (Party ID ${co.partyId})…`);
      if (!await waitFor(() => !identifyFrame(), 30000)) {
        const r = await pause(`Choisis la société « ${co.name} » dans Identify (Party ID ${co.partyId}, bouton Select). Je continue dès que c’est fait.`, () => !identifyFrame());
        if (r === 'stop') throw new Stop();
      }
      await sleep(800);
    } else log(`Identify ne s’est pas ouvert pour ${co.name} (${id})`);
    await browser.storage.local.remove('r2auto-idwant');
  }
  async function confirmYes() { const y = await waitFor(() => vis('a#yesButton'), 3000); if (y) { click(y); await sleep(600); await waitIdle(); } }
  async function openFolder(rx) {
    const td = treeRows().find(t => rx.test(txt(t)));
    if (!td) return false;
    const el = td.querySelector('span') || td;
    await openNode(el); await sleep(700); await waitIdle();
    return true;
  }
  async function explicitOf(job, run) {
    if (run.explicit) return run.explicit;
    if (job.explicit) return (run.explicit = job.explicit);
    const r = await choose(`Parental Advisory de « ${job.title} » ?`, [['Explicit', 'Explicit'], ['Non-Applicable', 'Non explicite (Non-Applicable)'], ['Edited', 'Edited (version clean)']]);
    if (r === 'stop') throw new Stop();
    run.explicit = r; await saveRun(run);
    return r;
  }
  async function scratchRelease(job, set, run) {
    const co = LINE_CO(set);
    say(`Première sortie : nouvelle release « ${job.title} »…`);
    await ensureProject(job);
    if (!(screen() === 'release' && (!titleValue() || titleIs(job.title)))) {
      await until(() => treeRows().some(t => /^RELEASES\s*\(/i.test(txt(t))), 500, `Ouvre le projet de ${job.artist} (où la release doit être créée), je continue dès qu’il est affiché.`);
      await openFolder(/^RELEASES\s*\(/i);
      const add = await waitFor(() => vis('img#img_add_release_icon') || vis('img[title="Add Release"]'), 8000);
      if (add) click(add);
      await until(() => screen() === 'release' && !titleValue(), 30000, 'Clique « Add Release » (le + de RELEASES), je remplis la nouvelle release.');
      await waitIdle(); await sleep(600);
    }
    const ex = await explicitOf(job, run);
    setText($id('title'), job.title);
    selIf('release_scope', 'Digital'); await sleep(500); await waitIdle();
    await setCombo('configGroup', set.configGroup || 'e-Product', 'Config Group'); await sleep(600);
    await setCombo('configuration', set.configuration || 'eSingle Audio', 'Configuration'); await sleep(500);
    selIf('upc_type', 'Auto');
    if (job.date) setDate('original_release_date', job.date);
    selIf('explicit', ex);
    if (job.genre && !selIf('genre', job.genre)) notes.push(`Genre « ${job.genre} » introuvable dans la liste de la release`);
    await comboIf('metadata_language', set.language || 'French', 'Metadata Language');
    selIf('p_notice_compilation', 'Standard');
    fixYear('p_notice_year', job, set); fixYear('c_notice_year', job, set);
    await pickCompany('p_notice_company', co);
    if ($id('p_notice_local_licensing')) setText($id('p_notice_local_licensing'), co.text);
    await pickCompany('c_notice_company', co);
    if ($id('c_notice_local_licensing')) setText($id('c_notice_local_licensing'), co.text);
    await sleep(400);
    const sb = await until(() => vis('img#img_saveReleaseButton'), 10000, 'Je ne vois pas le bouton Save de la release.');
    click(sb === true ? vis('img#img_saveReleaseButton') : sb);
    await sleep(800); await confirmYes();
    await saveAndCheckAfter('la release');
    log('release créée de zéro (artiste principal : celui du projet)');
    await rememberProject(job);
  }
  // après un Save déjà cliqué : questions et refus de R2
  async function saveAndCheckAfter(what) {
    await waitIdle(); await sleep(500);
    if (!await waitFor(() => !dialog(), 6000)) {
      const d = dialog();
      await until(() => !dialog(), 500, `R2 pose une question en enregistrant ${what}${d && d.text ? ' : « ' + d.text.slice(0, 140) + ' »' : ''}. Réponds dans R2, je continue ensuite.`);
    }
    await waitIdle();
    const v = validationText();
    if (v) {
      log('validation R2 : ' + v);
      const r = await pause(`R2 refuse d’enregistrer ${what} : ${v.slice(0, 200)} — corrige dans R2, clique Save, puis Continuer.`);
      if (r === 'stop') throw new Stop();
    }
  }
  async function newResource(kind) {
    await openFolder(/^RESOURCES\s*\(/i);
    const add = await waitFor(() => vis('img#img_add_resource_icon') || vis('img[title="Add Resource"]'), 8000);
    if (add) click(add);
    await until(() => vis('select#resource_type') && !titleValue(), 30000, 'Clique « Add Resource » (le + de RESOURCES), je remplis la nouvelle ressource.');
    await waitIdle(); await sleep(500);
    if (kind === 'Image') { selIf('resource_type', 'Image'); await sleep(900); await waitIdle(); await waitFor(() => vis('input#width') || vis('input#height'), 8000); }
  }
  async function scratchCover(job, set, run) {
    const co = LINE_CO(set);
    say('Première sortie : nouvelle cover…');
    await newResource('Image');
    setText($id('title'), job.title);
    selIf('category', 'Cover Art'); await sleep(400);
    selIf('rights_type', set.coverRights || 'Owned by UMG');
    fixYear('pc_notice_year', job, set);
    await pickCompany('pc_notice_company', co);
    if ($id('pc_notice_extension')) setText($id('pc_notice_extension'), co.text);
    await ACTIONS.resourceImage({ job, set }, '');   // format, couleur, taille + Save
    log('cover créée de zéro');
  }
  async function scratchAudio(job, set, run) {
    const co = LINE_CO(set);
    say('Première sortie : nouvelle piste audio…');
    await newResource('Audio');
    const ex = await explicitOf(job, run);
    setText($id('title'), job.title);
    selIf('rights_type', set.audioRights || 'Non-UMG');
    selIf('cleanExplicitIndicator', ex);
    fixYear('pc_notice_year', job, set);
    await pickCompany('pc_notice_company', co);
    if ($id('pc_notice_extension')) setText($id('pc_notice_extension'), co.text);
    await comboIf('metadata_language_rsc', set.language || 'French', 'Metadata Language');
    await comboIf('audio_language_rsc', set.language || 'French', 'Audio Language');
    selIf('tech_format', 'Stereo');
    selIf('session_perf_type', 'Vocal');
    selIf('session_live_studio', 'Studio');
    // fin d'enregistrement : R2 refuse une date future → la veille
    const y = new Date(); y.setDate(y.getDate() - 1);
    if ($id('rec_end_date_day')) setDate('rec_end_date', ymd(y));
    await sleep(400);
    log('piste vierge préparée (le reste : ISRC, durée, genre, auteurs → étape suivante)');
  }

  // ---------- Pont vers Auto Release (Chrome) : une ligne à coller, avec l'UPC et les ISRC créés ----------
  // Format : AUTO-R2 [tab] type [tab] artiste(s) [tab] titre [tab] UPC (ou ISRC vidéo) [tab] JJ/MM/AAAA [tab] ISRC1,ISRC2…
  const frDate = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  const digits = (v) => String(v || '').replace(/\D/g, '');
  async function makeBridge(job, kind, { upc = '', isrcs = [], key = '' } = {}) {
    if (!upc && kind !== 'video') {
      // l'UPC généré s'affiche dans l'arbre : « Titre | UPC | Artiste | … »
      const rel = newReleaseNode(job, 0);
      if (rel && digits(rel.upc).length >= 12) upc = digits(rel.upc);
    }
    const artists = job.artist + ((job.feats || []).length ? ' feat. ' + job.feats.join(' & ') : '');
    const id = kind === 'video' ? key : upc;
    const line = ['AUTO-R2', kind, artists, job.title, id || '', frDate(job.date), isrcs.filter(Boolean).join(',')].join('\t');
    ui.bridge = { line, missing: !id };
    log('pont Auto Release : ' + line);
    try { await navigator.clipboard.writeText(line); ui.bridge.copied = true; } catch (e) { ui.bridge.copied = false; }
    // Auto Release installé dans Firefox : envoi direct, rien à coller
    if (id) { try { const r = await browser.runtime.sendMessage({ type: 'toAutoRelease', line }); ui.bridge.sent = !!(r && r.ok); } catch (e) { ui.bridge.sent = false; } }
    if (ui.bridge.sent) return ' ➜ Envoyée à Auto Release (Firefox) : RWS et Linkfire sont pré-remplis dans sa barre latérale. (Aussi copiée, pour AIT dans Chrome.)';
    return ui.bridge.copied ? ` 📋 Ligne pour Auto Release copiée${id ? '' : ' (UPC pas encore visible : clique « Copier pour Auto Release » quand il apparaît dans l’arbre)'} : colle-la dans Auto Release.` : ' Clique « Copier pour Auto Release » pour passer la sortie à Auto Release.';
  }
  // Ligne Auto Release construite depuis la release ouverte dans R2 (sans passer par un parcours complet)
  async function bridgeFromOpenRelease() {
    const t = (screen() === 'release' && titleValue()) || (roSourceRelease() || {}).title || '';
    const rel = releaseList().filter(r => norm(r.title) === norm(t)).sort((a, b) => b.id - a.id)[0] || roSourceRelease();
    if (!rel) { ui.status = { kind: 'err', text: 'Ouvre la release dans R2 (double-clic dans RELEASES), puis reclique.' }; render(); return false; }
    const rows = roTrackRows(await gridOfTab(tracksTabA()) || releaseGrid());
    const d = await get();
    const job = d.job || {};
    const kind = /snippet/i.test(rel.cfg) ? 'snippet' : /album|\bep\b/i.test(rel.cfg) ? 'album' : 'single';
    const main = cleanName(rel.artists.split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0] || job.artist || '');
    const feats = kind === 'album' ? [] : [...new Set(rows.flatMap(x => x.artists).filter(a => norm(a) !== norm(main)))];
    const date = norm(job.title) === norm(rel.title) ? job.date : '';
    const upc = digits(rel.upc).length >= 12 ? digits(rel.upc) : '';
    const line = ['AUTO-R2', kind, main + (feats.length ? ' feat. ' + feats.join(' & ') : ''), cleanName(rel.title), upc, date ? frDate(date) : '', rows.map(x => x.isrc).join(',')].join('\t');
    ui.bridge = { line, missing: !upc };
    log('pont Auto Release (release ouverte) : ' + line);
    return true;
  }
  async function copyBridge() {
    if (!ui.bridge && !(await bridgeFromOpenRelease())) return;
    // l'UPC a pu apparaître depuis : on relit l'arbre
    const parts = ui.bridge.line.split('\t');
    if (!parts[4] && parts[1] !== 'video') {
      const rel = releaseList().filter(r => norm(r.title) === norm(parts[3])).sort((a, b) => b.id - a.id)[0];
      if (rel && digits(rel.upc).length >= 12) { parts[4] = digits(rel.upc); ui.bridge.line = parts.join('\t'); ui.bridge.missing = false; }
    }
    let sent = false;
    if (!ui.bridge.missing) { try { const r = await browser.runtime.sendMessage({ type: 'toAutoRelease', line: ui.bridge.line }); sent = !!(r && r.ok); } catch (e) { /* rien */ } }
    try { await navigator.clipboard.writeText(ui.bridge.line); ui.status = { kind: 'ok', text: `${sent ? 'Envoyée à Auto Release (Firefox) ✓ et copiée' : 'Copié ✓ colle-le dans Auto Release (carte « Depuis Auto R2 »)'}.${ui.bridge.missing ? ' L’UPC n’est pas encore visible dans l’arbre : recopie quand il apparaît.' : ''}` }; }
    catch (e) { ui.status = { kind: 'err', text: 'Copie impossible : ' + ui.bridge.line }; }
    render();
  }


  // ---------- Surveillance R2 : assets « live » (voyants verts + cover chargée) → Approve Release (Q → A) ----------
  // Approve = pouce vert « Approve Release » dans la barre d'icônes de la release, puis « Oui ».
  const WKEY = 'r2auto-watch';
  const W_EVERY = 3 * 60 * 1000, W_MAX = 12 * 3600 * 1000;
  let lastUserAct = 0;
  ['mousedown', 'keydown'].forEach(ev => document.addEventListener(ev, (e) => { if (!e.composedPath().includes(host)) lastUserAct = Date.now(); }, true));
  const releaseTitleNow = () => (($id('title') || {}).value || '').trim();
  function coverLoaded() {
    const im = $id('releaseCoverArt');
    if (!im) return null;
    const src = im.getAttribute('src') || '';
    return !!src && !/default_TH|loading|no_?image|blank/i.test(src) && (im.naturalWidth || 1) > 0;
  }
  // voyant d'une ligne : rouge / vert, d'après l'image (src, title, alt) ou la classe
  function lampOf(el) {
    const t = [el.getAttribute('src'), el.getAttribute('title'), el.getAttribute('alt'), typeof el.className === 'string' ? el.className : '', el.getAttribute('style')].join(' ').toLowerCase();
    if (/explicit|parental|\bpa\b|clean/.test(t)) return null; // le carré rouge « EX » = Parental Advisory, pas un voyant d'asset
    if (/(not|non|un)[ _-]?(available|delivered|received|live|ingested)|missing|pending|(^|[^a-z])red([^a-z]|$)|rouge|error|fail|absent|no[ _-]?asset/.test(t)) return 'red';
    if (/(available|delivered|received|\blive\b|ingested|(^|[^a-z])ok([^a-z]|$)|green|\bvert\b|success|complete)/.test(t)) return 'green';
    return null;
  }
  function gridLamps(box) {
    if (!box) return { rows: 0, red: 0, green: 0 };
    const rows = [...box.querySelectorAll('tr')].filter(tr => visible(tr) && tr.querySelector('a[href], img'));
    let red = 0, green = 0, seen = 0;
    for (const tr of rows) {
      const lamps = [...tr.querySelectorAll('img, span, div, a')].map(lampOf).filter(Boolean);
      if (!lamps.length) continue;
      seen++;
      if (lamps.includes('red')) red++; else green++;
    }
    return { rows: seen, red, green };
  }
  // En statut Q, R2 cache les boutons d'édition : on repère les grilles sans eux, et sans jamais se mettre en pause
  const tracksTabA = () => $id('tabBar_releases_tracks_tab_div_a') || [...document.querySelectorAll('a[id^="tabBar_releases_"][id$="_tab_div_a"]')].find(a => /^(tracks?|seq)/i.test(txt(a)) && a !== unseqTab());
  const releaseGrid = () => [...document.querySelectorAll('div.objbox')].filter(b => visible(b) && !b.querySelector('td.standartTreeRow') && !b.closest('#r2auto-host') && b.querySelector('tr td'))
    .sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0] || null; // la grille du bas = celle de l'onglet affiché
  async function gridOfTab(tabA) {
    if (!tabA) return null;
    click(tabA); await sleep(900); await acceptSavePrompt(600); await waitIdle(); await sleep(400);
    return releaseGrid();
  }
  async function readReleaseLamps() {
    const out = { cover: coverLoaded(), tracks: null, unseq: null };
    out.tracks = gridLamps(await gridOfTab(tracksTabA()));
    if (unseqCount() !== 0 && unseqTab()) out.unseq = gridLamps(await gridOfTab(unseqTab()));
    await gridOfTab(tracksTabA());
    return out;
  }
  const lampsReady = (l) => l.cover === true && l.tracks && l.tracks.rows > 0 && l.tracks.red === 0 && (!l.unseq || l.unseq.red === 0);
  const lampsText = (l) => `cover ${l.cover ? '✓' : '…'} · pistes ${l.tracks ? (l.tracks.rows ? (l.tracks.red ? l.tracks.red + ' rouge(s)' : '✓') : 'voyants non reconnus') : '?'}${l.unseq ? ' · unseq ' + (l.unseq.red ? l.unseq.red + ' rouge(s)' : '✓') : ''}`;
  function approveIcon() {
    return [...document.querySelectorAll('img, a, input[type=image]')].filter(visible)
      .find(e => /approve\s*release/i.test([e.getAttribute('title'), e.getAttribute('alt'), e.getAttribute('label'), e.id, e.getAttribute('onclick')].join(' ')) && !/reject/i.test(e.getAttribute('title') || ''));
  }
  async function approveRelease(title) {
    if (norm(releaseTitleNow()) !== norm(title)) throw new Error(`la release ouverte n’est pas « ${title} »`);
    const ic = approveIcon();
    if (!ic) throw new Error('bouton « Approve Release » (pouce vert) introuvable — release déjà en A, ou pas encore en Q ?');
    click(ic.closest('a') || ic);
    // R2 peut demander « Oui » ou approuver directement : on accepte les deux
    const r = await waitFor(() => vis('a#yesButton') || (!approveIcon() && 'gone'), 10000);
    if (r && r !== 'gone') { click(r); await sleep(1200); }
    await waitIdle(); await sleep(800);
    const v = validationText();
    if (v) throw new Error('R2 refuse : ' + v.slice(0, 160));
    if (approveIcon() && !(await waitFor(() => !approveIcon(), 8000))) throw new Error('le pouce vert est toujours là : vérifie le statut (Q ou A) dans R2');
    return true;
  }
  async function getWatch() { return ((await browser.storage.local.get(WKEY))[WKEY]) || null; }
  async function setWatch(w) { if (w) await browser.storage.local.set({ [WKEY]: w }); else await browser.storage.local.remove(WKEY); }
  async function startWatch() {
    if (screen() !== 'release' || !releaseTitleNow()) { ui.status = { kind: 'err', text: 'Ouvre d’abord la release à surveiller (en statut Q, après ton Submit).' }; return render(); }
    const title = releaseTitleNow();
    const r = await choose(`Surveiller « ${title} » : quand la cover est chargée et que les voyants des pistes sont verts…`,
      [['notify', '🔔 Me prévenir (j’approuve moi-même)'], ['approve', '✅ Approuver tout seul (Q → A)']]);
    if (r === 'stop' || !r) { ui.status = null; return render(); }
    const rel = releaseList().filter(x => norm(x.title) === norm(title)).sort((a, b) => b.id - a.id)[0];
    await setWatch({ title, upc: rel ? digits(rel.upc) : '', mode: r, started: Date.now(), last: 0, n: 0, state: 'démarrage' });
    ui.status = { kind: 'run', text: `👀 Surveillance de « ${title} » lancée (${r === 'approve' ? 'approbation automatique' : 'notification'}). Laisse cet onglet R2 ouvert ; idéalement un onglet R2 réservé à ça.` };
    render();
    watchTick(true);
  }
  async function stopWatch(msg) { await setWatch(null); ui.watch = null; ui.status = { kind: 'ok', text: msg || 'Surveillance arrêtée.' }; render(); }
  let ticking = false;
  async function watchTick(force) {
    const w = await getWatch();
    ui.watch = w; if (!w) return;
    if (ticking || ui.busy) return;
    if (!force && Date.now() - (w.last || 0) < W_EVERY) return;
    if (!force && Date.now() - lastUserAct < 90 * 1000) return; // tu travailles dans R2 : on attend
    if (Date.now() - w.started > W_MAX) return stopWatch(`Surveillance de « ${w.title} » arrêtée après 12 h sans assets complets.`);
    ticking = true;
    try {
      // rouvrir la release (recharge ses données)
      const rel = releaseList().filter(x => norm(x.title) === norm(w.title) && (!w.upc || digits(x.upc) === w.upc)).sort((a, b) => b.id - a.id)[0];
      if (!rel) { w.state = 'release introuvable dans l’arbre (ouvre son projet dans cet onglet)'; return; }
      await openNode(rel.el); await waitIdle(); await sleep(800);
      if (!await waitFor(() => screen() === 'release' && norm(releaseTitleNow()) === norm(w.title), 20000)) { w.state = 'release pas affichée'; return; }
      await sleep(1000);
      const l = await readReleaseLamps();
      w.n++; w.state = lampsText(l);
      log('surveillance : ' + w.state);
      if (!lampsReady(l)) { ui.status = { kind: 'run', text: `👀 « ${w.title} » : ${w.state} (vérif. n°${w.n}, toutes les 3 min).` }; return; }
      if (w.mode === 'approve') {
        try {
          await approveRelease(w.title);
          await setWatch(null); ui.watch = null;
          ui.status = { kind: 'ok', text: `✅ « ${w.title} » : assets live, release approuvée (Q → A).` };
          browser.runtime.sendMessage({ type: 'notify', title: 'Auto R2', message: `« ${w.title} » approuvée (Q → A) : assets live.` }).catch(() => {});
          return;
        } catch (e) { w.mode = 'notify'; log('approbation : ' + e.message); ui.status = { kind: 'err', text: `Assets live, mais approbation impossible : ${e.message}. Clique toi-même le pouce vert.` }; }
      }
      w.ready = true;
      if (!w.notified) { w.notified = true; browser.runtime.sendMessage({ type: 'notify', title: 'Auto R2 — prête pour A', message: `« ${w.title} » : cover et assets live. Clique « Approuver » dans R2.` }).catch(() => {}); }
      if (!ui.status || ui.status.kind !== 'err') ui.status = { kind: 'ok', text: `🔔 « ${w.title} » : cover chargée, voyants verts. Tu peux l’approuver (Q → A).` };
    } catch (e) { w.state = 'erreur : ' + e.message; log('surveillance : ' + e.message); }
    finally { w.last = Date.now(); if (await getWatch()) await setWatch(w); ui.watch = w; ticking = false; render(); }
  }
  setInterval(() => { if (alive()) watchTick(false).catch(() => {}); }, 30 * 1000);
  setInterval(() => { if (alive() && (ui.watch || ui.busy)) acceptSavePrompt(0).catch(() => {}); }, 5000);
  setTimeout(() => getWatch().then(w => { ui.watch = w; render(); }).catch(() => {}), 1500);
  async function copyLampDiag() {
    const rows = [];
    const dump = (label, box) => { if (!box) return; [...box.querySelectorAll('tr')].filter(visible).slice(0, 12).forEach(tr => { const imgs = [...tr.querySelectorAll('img')].map(i => `${i.getAttribute('src')}|${i.getAttribute('title') || ''}|${i.getAttribute('alt') || ''}|${i.className}`); if (imgs.length) rows.push(label + ' : ' + txt(tr).slice(0, 40).replace(/\s+/g, ' ') + ' → ' + imgs.join(' ; ')); }); };
    dump('TRACKS', await gridOfTab(tracksTabA()));
    if (unseqTab()) dump('UNSEQ', await gridOfTab(unseqTab()));
    await gridOfTab(tracksTabA());
    const ic = approveIcon();
    const out = `Auto R2 ${VERSION} — voyants R2\ncover : ${($id('releaseCoverArt') || {}).src || '?'}\napprove : ${ic ? (ic.getAttribute('title') || ic.id) : 'introuvable'}\nicônes barre : ${[...document.querySelectorAll('img[title]')].filter(visible).map(i => i.title).filter(t => /release|approve|reject|submit/i.test(t)).join(' | ')}\n${rows.join('\n')}`;
    try { await navigator.clipboard.writeText(out); ui.status = { kind: 'ok', text: 'Diagnostic des voyants copié : colle-le à Claude.' }; } catch (e) { ui.status = { kind: 'err', text: 'Copie impossible.' }; }
    render();
  }

  // ---------- Reprise d'une release existante : on regarde ce qui est déjà fait dans R2 ----------
  // la piste de CETTE sortie : même titre, pas une piste de la release modèle (ses ISRC sont connus)
  function ownAudio(job, run) {
    const old = new Set((run.oldCodes || []).map(c => String(c).toUpperCase()));
    const want = String(job.isrc || '').toUpperCase();
    const same = resourceList().filter(r => !r.cover && norm(r.title) === norm(job.title) && !old.has(String(r.code).toUpperCase()));
    return (want && same.find(r => String(r.code).toUpperCase() === want)) || same.sort((a, b) => b.id - a.id)[0] || null;
  }
  function ownCover(job) { return resourceList().filter(r => r.cover && norm(r.title).startsWith(norm(job.title))).sort((a, b) => b.id - a.id)[0] || null; }
  async function resumeExisting(job, dup, run, done, SNIP) {
    say('Reprise : je regarde ce qui est déjà fait…');
    await openNode(dup.el); await waitIdle();
    await until(() => screen() === 'release', 45000, `Ouvre la release « ${dup.title} » (double-clic dans l’arbre). Je vérifie ce qui est déjà fait.`);
    await waitIdle(); await sleep(600);
    run.resumed = true;
    const filled = titleIs(job.title) && !/\[copy\]/i.test(titleValue());
    const bits = [];
    // release copiée : faite. Release remplie (titre) : faite si le titre est déjà le bon.
    let stage = filled ? 2 : 1;
    bits.push(filled ? 'release remplie' : 'release copiée (à remplir)');
    if (filled && !SNIP) {
      await findResourceNode(job.title, { cover: false, timeout: 8000 });
      const au = ownAudio(job, run), cov = ownCover(job);
      if (au) { stage = 3; bits.push(`piste ${au.code || 'sans ISRC'} créée (je la complète)`); } else bits.push('piste à créer');
      if (au && cov) { stage = 5; bits.push('cover créée (je la complète)'); }
      else if (!cov) bits.push('cover à créer');
    }
    await done(stage);
    log('reprise : ' + bits.join(' · '));
    say(`Reprise : ${bits.join(' · ')}. Je continue à l’étape ${stage + 1}.`);
    await sleep(800);
  }

  // ---------- Album (enregistrement eAlbum Audio du 24/11/2026) ----------
  // 1 copie de la release (eAlbum Audio) · 2 release (titre, UPC, date, ménage) · une étape par piste (copie + ISRC, durée, crédits)
  // · cover (copie + réglages) · rattachement des pistes dans l'ordre + cover. Reprise possible à chaque étape, sans doublon.
  const trackJob = (job, t) => ({
    ...job, mode: 'single', tracks: undefined,
    title: t.title, version: t.version || '', artist: t.artist || job.artist,
    feats: t.feats || [], writers: t.writers || [], producers: t.producers || [], mix: t.mix || [],
    genre: t.genre || job.genre, duration: t.duration || '',
    isrc: t.isrc || '', isrcAuto: !t.isrc, featAsArtist: true
  });
  const albumSig = (job) => (job.tracks || []).map(t => norm(t.title) + '|' + norm(t.version || '')).join('#') + '|reissue:' + (job.reissue === true ? '1' : '0');
  async function runAlbum(job, data, resume) {
    const set = { ...data.set, configuration: data.set.albumConfiguration || 'eAlbum Audio' };
    const tracks = job.tracks || [];
    if (!tracks.length) throw new Error('album sans pistes : ajoute les pistes dans le panneau');
    const N = tracks.length, TOTAL = N + 5;
    const prev = data.state.run;
    const run = (resume && prev && prev.album && norm(prev.title) === norm(job.title) && prev.sig === albumSig(job)) ? prev
      : { album: true, reissue: job.reissue === true, title: job.title, sig: albumSig(job), stage: 0, old: [], oldCodes: [], tracks: tracks.map(() => ({})) };
    if (!resume) await browser.storage.local.set({ [STATE]: { steps: {}, run } });
    const done = async (n) => { run.stage = n; run.total = TOTAL; await saveRun(run); log(`étape ${n}/${TOTAL} terminée`); };
    const D = { ...data, set, job };
    log(`=== ${resume ? 'reprise à l’étape ' + (run.stage + 1) : 'départ'} : album ${job.artist} – ${job.title} · ${N} piste(s) (Auto R2 ${VERSION})`);

    // 1. Copie de la release modèle ou, en mode réédition, de l’ancienne release choisie dans R2
    if (run.stage < 1) {
      if (screen() !== 'copyRelease') {
        await ensureProject(job);
        let model = null;
        if (job.reissue) {
          const isAlbumRelease = (r) => /album|\bep\b/i.test(r.cfg || '') && !/\[copy\]/i.test(r.title);
          const isSelected = (r) => r.td && (r.td.classList.contains('selectedTreeRow') || r.td.querySelector('.selectedTreeRow') || r.el.closest('.selectedTreeRow'));
          const openReissueModel = () => {
            if (screen() !== 'release' || !titleValue() || /\[copy\]/i.test(titleValue())) return null;
            const activeTitle = norm(titleValue());
            const matches = releaseList().filter(r => isAlbumRelease(r) && norm(r.title) === activeTitle && (!job.artist || r.names.includes(norm(job.artist))));
            return matches.find(isSelected) || (matches.length === 1 ? matches[0] : null);
          };
          if (!run.reissueTrackMap) {
            if (screen() === 'copyRelease') throw new Error('Pour une réédition, relance depuis la fiche et ouvre l’ancienne release album/EP dans R2 avant de copier.');
            say('Réédition · ouvre l’album ou l’EP précédent dans R2 pour sélectionner ses ressources…');
            let source = openReissueModel();
            if (!source) {
              const r = await pause('Réédition : ouvre la release précédente de cet album/EP dans R2. Je lis sa tracklist et ses ISRC avant de copier.',
                () => !!(source = openReissueModel()));
              if (r === 'stop') throw new Stop();
            }
            if (!source) throw new Error('Ancienne release non identifiée. Ouvre une release album/EP de cet artiste, puis reprends.');
            await showTracks();
            const sourceTracks = await waitTracks(15000);
            if (!sourceTracks.length) throw new Error('Tracklist de l’ancienne release illisible. Ouvre son onglet Tracks puis reprends.');
            const firstTrack = sourceTracks.find(t => t.title && !t.isNew);
            if (firstTrack) await findResourceNode(firstTrack.title, { cover: false, timeout: 10000 });
            const nodes = resourceList().filter(r => !r.cover);
            const codeOf = (row) => {
              const m = String(row.isrc || '').match(/\b[A-Z]{2}[A-Z0-9]{3}\d{7}\b/i) ||
                String((row.cells || []).join(' ')).match(/\b[A-Z]{2}[A-Z0-9]{3}\d{7}\b/i);
              return m ? m[0].toUpperCase() : '';
            };
            const trackMap = tracks.map((t, k) => {
              const matches = sourceTracks.filter(r => !r.isNew && norm(r.title) === norm(t.title));
              const supplied = String(t.isrc || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
              if (!matches.length) return { reuse: false, code: supplied };
              if (matches.length > 1 && !supplied) {
                throw new Error(`Réédition interrompue : « ${t.title} » apparaît plusieurs fois dans l’ancienne release. Renseigne l’ISRC exact dans la ligne de la piste ${k + 1}, puis relance.`);
              }
              if (matches.length && t.version && !supplied) {
                throw new Error(`Réédition interrompue : « ${t.title} » comporte une version distincte. Renseigne son ISRC exact dans la ligne de la piste ${k + 1}, puis relance.`);
              }
              let matched = matches[0];
              if (supplied) {
                const exact = matches.find(r => codeOf(r) === supplied || nodes.some(n => n.id === r.resourceId && String(n.code).toUpperCase() === supplied));
                if (exact) matched = exact;
                else return { reuse: false, code: supplied };
              }
              let node = nodes.find(n => matched.resourceId && n.id === matched.resourceId);
              const rowCode = codeOf(matched);
              if (!node && rowCode) node = nodes.find(n => String(n.code).toUpperCase() === rowCode);
              if (!node) {
                const sameTitle = nodes.filter(n => norm(n.title) === norm(t.title));
                if (sameTitle.length === 1) node = sameTitle[0];
                else if (sameTitle.length > 1) {
                  throw new Error(`Réédition interrompue : plusieurs ressources correspondent à « ${t.title} ». Renseigne l’ISRC exact dans la ligne de la piste ${k + 1}, puis relance.`);
                }
              }
              const code = rowCode || (node && String(node.code || '').toUpperCase()) || supplied;
              if (!code) {
                throw new Error(`Réédition interrompue : je n’ai pas pu identifier l’ISRC de « ${t.title} ». Renseigne l’ISRC exact dans la ligne de la piste ${k + 1}, puis relance.`);
              }
              return { reuse: true, code, sourceTitle: matched.title, resourceId: matched.resourceId || (node && node.id) || 0 };
            });
            run.reissueSource = { id: source.id, title: source.title, cfg: source.cfg };
            run.reissueTrackMap = trackMap;
            await saveRun(run);
            say(`Réédition confirmée : « ${source.title} » · ${trackMap.filter(x => x.reuse).length} piste(s) réutilisée(s), ${trackMap.filter(x => !x.reuse).length} nouvelle(s).`);
          }
          tracks.forEach((t, k) => {
            const mapping = run.reissueTrackMap[k];
            if (mapping && mapping.code) t.isrc = mapping.code;
          });
          model = releaseList().find(r => r.id === run.reissueSource.id) || null;
          if (!model) {
            const r = await pause(`Ouvre à nouveau l’ancienne release « ${run.reissueSource.title} » dans R2. Je reprends sa copie.`,
              () => !!(model = releaseList().find(x => x.id === run.reissueSource.id)));
            if (r === 'stop') throw new Stop();
          }
          if (!model) throw new Error('Ancienne release introuvable dans l’arbre R2. Ouvre le projet correspondant puis reprends.');
          if (/^e(?:album|ep) audio$/i.test(model.cfg || '')) set.configuration = model.cfg;
        } else {
          say(`1/${TOTAL} · Recherche de la dernière sortie de ${job.artist}…`);
          let found = await findLatestArtistRelease(job.artist, job.title, job.feats);
          if (!found) {
            const r = await pause(`Pas de sortie de « ${job.artist} » dans ce que je vois. Ouvre le projet du label (ou clic droit → Copy sur la release à copier) : je continue tout seul.`,
              () => screen() === 'copyRelease' || !!(found = scanArtistReleases(job.artist, job.title, job.feats)[0]));
            if (r === 'stop') throw new Stop();
          }
          model = found;
        }
        const dup = newReleaseNode(job, model ? model.id : 0) || copyOfModel(model);
        if (dup && screen() !== 'copyRelease') {
          const r = await choose(`Une release « ${dup.title} » existe déjà (essai précédent ?). Je reprends là où ça s’était arrêté (je vérifie piste par piste ce qui est déjà fait), ou j’en crée une nouvelle ?`,
            [['resume', '↻ Reprendre celle-ci'], ['new', '＋ En créer une nouvelle']]);
          if (r === 'stop') throw new Stop();
          if (r === 'resume') {
            if (model) { run.modelTitle = model.title; run.modelId = model.id; }
            say('Reprise : je regarde ce qui est déjà fait…');
            await openNode(dup.el); await waitIdle();
            await until(() => screen() === 'release', 45000, `Ouvre la release « ${dup.title} » (double-clic dans l’arbre).`);
            await waitIdle(); await sleep(600);
            run.resumeScan = true;
            const filled = titleIs(job.title) && !/\[copy\]/i.test(titleValue());
            await done(filled ? 2 : 1);
            say(`Reprise : release ${filled ? 'remplie' : 'copiée (à remplir)'}. Je vérifie chaque piste avant de la créer.`);
          }
        }
        if (model && screen() !== 'copyRelease' && run.stage < 1) {
          run.modelTitle = model.title; run.modelId = model.id;
          if (!model.exact && !job.reissue) run.modelArtists = model.artists;
          say(job.reissue ? `1/${TOTAL} · Copie de « ${model.title} » pour la réédition…` : `1/${TOTAL} · Modèle : « ${model.title} ». Copie…`);
          for (let i = 0; i < 2 && screen() !== 'copyRelease'; i++) { await contextCopy(model.el); await waitScreen('copyRelease', 8000); }
        }
        if (run.stage < 1) await until(() => screen() === 'copyRelease', 500, 'Fais clic droit → Copy sur la release à copier, je prends la suite.');
      }
      if (run.stage < 1) {
        say(`1/${TOTAL} · Copie de la release (${set.configuration})…`);
        await ACTIONS.copyRelease(D);
        await done(1);
      }
    }
    // 2. Release : titre, UPC, date, retrait des anciennes pistes et de l'ancienne cover
    if (run.stage < 2) {
      say(`2/${TOTAL} · Ouverture de la release copiée…`);
      await until(() => screen() === 'release' && (/\[copy\]/i.test(titleValue()) || titleIs(job.title)), 60000,
        'Ouvre la release copiée (« … [Copy] », double-clic dans l’arbre). Je continue dès qu’elle s’affiche.');
      await waitIdle();
      say(`2/${TOTAL} · Release : titre, UPC, date, retrait des anciennes pistes et de l’ancienne cover…`);
      await ACTIONS.release(D, null, run);
      await done(2);
    }
    // 3 → 2+N. Une piste par étape, dans l'ordre
    for (let k = 0; k < N; k++) {
      const st = 3 + k;
      if (run.stage >= st) continue;
      const t = tracks[k], tj = trackJob(job, t);
      const DJ = { ...D, job: tj };
      const lab = `${st}/${TOTAL} · Piste ${k + 1}/${N} « ${t.title} »`;
      // une piste que NOUS avons créée (copie faite lors de ce lancement ou d'un précédent)
      const mine = () => run.tracks[k].created ? resourceList().filter(r => !r.cover && norm(r.title) === norm(t.title)).sort((a, b) => b.id - a.id)[0] : null;
      const onIt = () => screen() === 'resourceAudio' && titleIs(t.title);
      // piste déjà existante dans R2 (sortie en single, par ex.) : on la reprend telle quelle, on ne la recrée pas
      if (!run.tracks[k].created) {
        const want = String(t.isrc || '').toUpperCase();
        const reissueMap = job.reissue && run.reissueTrackMap ? run.reissueTrackMap[k] : null;
        const allowTitleReuse = !job.reissue || !!(reissueMap && reissueMap.reuse);
        let ex = null;
        if (want) ex = await findResourceNode('', { cover: false, codes: [want], timeout: 8000 });
        if (ex && String(ex.code).toUpperCase() !== want) ex = null;
        if (!ex && allowTitleReuse) {
          await findResourceNode(t.title, { cover: false, timeout: 6000 });
          const same = resourceList().filter(r => !r.cover && norm(r.title) === norm(t.title) && (!t.version || norm(r.text).includes(norm(t.version))));
          const created = new Set(run.tracks.filter(x => x.resCode).map(x => x.resCode));
          ex = same.filter(r => !created.has(r.code)).sort((a, b) => b.id - a.id)[0] || null;
        }
        if (ex && run.resumeScan) {
          await openNode(ex.el); await waitIdle();
          if (await waitFor(() => screen() === 'resourceAudio' && titleIs(t.title), 20000)) {
            const ti1 = $id('title');
            if (!(ti1 && /viewOnlyInput/.test(ti1.className))) {
              log(`piste ${k + 1} « ${t.title} » créée lors de l’essai précédent (${ex.code || 'sans ISRC'}) : je la complète`);
              run.tracks[k] = { created: true, copied: true };
              await saveRun(run);
              ex = null;
            }
          }
        }
        if (ex) {
          run.tracks[k] = { existing: true, ok: true, isrc: ex.code, resCode: ex.code, resText: ex.text };
          log(`piste ${k + 1} « ${t.title} » existe déjà dans R2 (${ex.text}) : reprise telle quelle dans l’album`);
          try {
            await openNode(ex.el); await waitIdle();
            if (await waitFor(() => screen() === 'resourceAudio' && titleIs(t.title), 20000)) {
              const ti0 = $id('title'); const locked = ti0 && /viewOnlyInput/.test(ti0.className);
              if (!job.reissue && !locked && (t.feats || []).length) {
                say(`${lab} : featurings en Artist sur la piste existante…`);
                await openTab('tabBar_resources_contributors_tab_div_a', () => vis('img#img_secondary_contributors_add'), 'Contributors');
                const can = await canonFn();
                const tj = trackJob(job, t);
                await syncAlbumPrimaryFeatures(tj.feats.map(f => f));
                await saveAndCheck('img#img_saveActionIcon', 'la piste');
              } else if (locked && (t.feats || []).length) notes.push(`piste ${k + 1} « ${t.title} » verrouillée : featurings laissés tels quels`);
              run.tracks[k].primary = await readResourcePrimaryArtists();
            }
          } catch (e) { log(`piste existante ${k + 1} : ${e.message}`); }
          notes.push(`piste ${k + 1} « ${t.title} » reprise d’une ressource existante (${ex.code}) : vérifie qu’il s’agit bien de la bonne version`);
          await done(st);
          continue;
        }
      }
      if (!run.tracks[k].created) {
        say(`${lab} : copie…`);
        if (screen() !== 'copyResource') {
          // source : la piste précédente de l'album (déjà nettoyée), sinon une piste de la sortie copiée
          let node = null;
          for (let j = k - 1; j >= 0 && !node; j--) { if (!run.tracks[j] || run.tracks[j].existing) continue; const pt = tracks[j]; const c = run.tracks[j].resCode; node = (c && resourceList().find(r => r.code === c)) || resourceList().filter(r => !r.cover && norm(r.title) === norm(pt.title)).sort((a, b) => b.id - a.id)[0] || null; }
          if (!node) for (const tt of [...new Set([...(run.old || []), run.modelTitle].filter(Boolean))]) { node = await findResourceNode(tt, { codes: run.oldCodes || [], timeout: 20000 }); if (node) break; }
          if (node) {
            log(`piste ${k + 1} : copie de ${node.text}`);
            if (screen() === 'resourceAudio' && node.title && titleIs(node.title)) { await toolbarCopy(); await waitScreen('copyResource', 8000); }
            for (let i = 0; i < 2 && screen() !== 'copyResource'; i++) { await contextCopy(node.el); await waitScreen('copyResource', 8000); }
          }
          await until(() => screen() === 'copyResource', 500, `Fais clic droit → Copy sur une piste audio de l’artiste dans RESOURCES : je crée « ${t.title} » à partir d’elle.`);
        }
        await ACTIONS.copyResource(DJ, 'audio');
        run.tracks[k].created = true; run.tracks[k].copied = true; await saveRun(run);
      } else log(`piste ${k + 1} « ${t.title} » déjà créée : je la complète`);
      if (!onIt()) {
        const node = mine();
        if (node) { await openNode(node.el); await waitIdle(); }
        await until(onIt, 60000, `Ouvre la piste « ${t.title} » (double-clic dans RESOURCES). Je continue dès qu’elle s’affiche.`);
      }
      await waitIdle();
      // ressource verrouillée (déjà livrée) : on ne la modifie pas, elle est reprise telle quelle
      const ti = $id('title');
      if (ti && /viewOnlyInput/.test(ti.className) && !run.tracks[k].copied) {
        const code = (($id('isrc_resource_id') || {}).value || '').toUpperCase();
        run.tracks[k] = { existing: true, ok: true, isrc: code, resCode: code };
        log(`piste ${k + 1} « ${t.title} » : ressource verrouillée (déjà livrée) → reprise telle quelle`);
        await done(st); continue;
      }
      say(`${lab} : ISRC, durée, crédits…`);
      await ACTIONS.resourceAudio(DJ);
      run.tracks[k].isrc = ($id('isrc_resource_id') && $id('isrc_resource_id').value) || t.isrc || '';
      run.tracks[k].resCode = run.tracks[k].isrc;
      try { run.tracks[k].primary = await readResourcePrimaryArtists(); } catch (e) { log('lecture des artistes de la piste : ' + e.message); }
      run.tracks[k].ok = true;
      await done(st);
    }
    // Cover de l’album : en réédition, garder celle copiée avec l’ancienne release si elle existe
    if (job.reissue && run.reissueHasCover) {
      if (run.stage < N + 3) { say(`${N + 3}/${TOTAL} · Cover de l’ancienne release conservée…`); await done(N + 3); }
      if (run.stage < N + 4) await done(N + 4);
    } else {
    const albumJob = { ...job, mode: 'single', version: job.version || '' };
    if (run.stage < N + 3) {
      const cov0 = run.resumeScan ? ownCover(job) : null;
      if (cov0 && screen() !== 'copyResource') { log(`cover « ${cov0.text} » déjà créée : je la reprends`); await openNode(cov0.el); await waitIdle(); await done(N + 3); }
    }
    if (run.stage < N + 3) {
      say(`${N + 3}/${TOTAL} · Copie pour la cover…`);
      if (screen() !== 'copyResource') {
        const last = tracks[N - 1];
        if (screen() === 'resourceAudio' && titleIs(last.title) && vis('img#img_copy_resource_icon')) { click(vis('img#img_copy_resource_icon')); await waitScreen('copyResource', 8000); }
        if (screen() !== 'copyResource') { const node = await findResourceNode(last.title, { timeout: 30000 }); for (let i = 0; node && i < 2 && screen() !== 'copyResource'; i++) { await contextCopy(node.el); await waitScreen('copyResource', 8000); } }
        await until(() => screen() === 'copyResource', 500, `Fais clic droit → Copy sur la piste « ${last.title} », je reprends pour la cover.`);
      }
      await ACTIONS.copyResource({ ...D, job: albumJob }, 'image');
      await done(N + 3);
    }
    if (run.stage < N + 4) {
      if (screen() !== 'resourceImage') { const c0 = ownCover(job); if (c0) { await openNode(c0.el); await waitIdle(); } }
      await until(() => screen() === 'resourceImage', 60000, `Ouvre la ressource cover « ${job.title} [Cover Art] » (double-clic dans RESOURCES). Je continue dès qu’elle s’affiche.`);
      await waitIdle();
      say(`${N + 4}/${TOTAL} · Cover : taille, résolution, format…`);
      await ACTIONS.resourceImage({ ...D, job: albumJob }, 'cleanup');
      await done(N + 4);
    }
    }
    // Rattachement : toutes les pistes dans l'ordre, puis la cover
    if (run.stage < N + 5) {
      say(`${TOTAL}/${TOTAL} · Retour sur la release…`);
      if (!(screen() === 'release' && titleIs(job.title))) {
        const rel = newReleaseNode(job, run.modelId || 0);
        if (rel) await openNode(rel.el);
        await until(() => screen() === 'release' && titleIs(job.title), 45000, `Ouvre la release « ${job.title} » (double-clic dans l’arbre). Je continue dès qu’elle s’affiche.`);
      }
      await waitIdle(); await sleep(800);
      await showTracks();
      for (let k = 0; k < N; k++) {
        const t = tracks[k];
        const has = () => readTracks(t.title).some(x => norm(x.title) === norm(t.title));
        if (has()) { log(`piste ${k + 1} déjà rattachée`); continue; }
        say(`${TOTAL}/${TOTAL} · Rattachement piste ${k + 1}/${N} « ${t.title} »…`);
        const code = run.tracks[k] && run.tracks[k].resCode;
        let node = code ? resourceList().find(r => !r.cover && String(r.code).toUpperCase() === String(code).toUpperCase()) : null;
        if (!node && code) node = await findResourceNode('', { cover: false, codes: [code], timeout: 8000 });
        if (!node) node = resourceList().filter(r => !r.cover && norm(r.title) === norm(t.title)).sort((a, b) => b.id - a.id)[0];
        const manual = `Glisse la piste « ${node ? node.text : t.title} » depuis RESOURCES jusque dans la grille des pistes (en position ${k + 1}). Je continue dès qu’elle y est.`;
        if (node) await dropInto(node, () => dropTarget(tracksBox()), has, 'piste ' + (k + 1), manual); else await until(has, 500, manual);
        await sleep(500);
      }
      // ordre final
      const order = readTracks().map(x => norm(x.title));
      const want = tracks.map(t => norm(t.title));
      const pos = want.map(w => order.indexOf(w));
      if (pos.some((p, i) => i && p < pos[i - 1])) notes.push('ordre des pistes différent de la fiche dans l’onglet Tracks : à remettre dans l’ordre');
      const coverCount = () => Math.max(coverRows().length, unseqCount() || 0);
      if (!coverCount()) {
        say(`${TOTAL}/${TOTAL} · Rattachement de la cover…`);
        await showUnseq();
        const node = await findResourceNode(job.title, { cover: true });
        const manual = `Onglet Unseq : glisse la cover « ${node ? node.text : job.title + ' [Cover Art]'} » dans la grille. Je continue dès qu’elle y est.`;
        if (node) await dropInto(node, () => dropTarget(unseqBox()), unseqHasRow, 'cover', manual); else await until(unseqHasRow, 500, manual);
      }
      await sleep(500);
      await saveAndCheck('img#img_saveReleaseButton', 'la release');
      await done(N + 5);
    }
    // fin de l'album = pistes + cover rattachées : on passe tout de suite la sortie à Auto Release
    const brA = await makeBridge(job, 'album', { isrcs: tracks.map((t, k) => (run.tracks[k] && (run.tracks[k].isrc || run.tracks[k].resCode)) || t.isrc || '') });
    // singles satellites : seulement si tu les as demandés (case décochée par défaut), jamais à cause d'un featuring
    const sats = job.createSatellites === true ? await runSatelliteSingles(job, data, run, tracks) : [];
    run.finished = true; await saveRun(run);
    await rememberProject(job);
    const res = tracks.map((t, k) => `${k + 1}. ${t.title}${run.tracks[k] && run.tracks[k].isrc ? ' (' + run.tracks[k].isrc + (run.tracks[k].existing ? ', existante' : '') + ')' : ''}`).join(' · ');
    const extra = notes.length ? ' À vérifier : ' + notes.map(n => '« ' + n.slice(0, 120) + ' »').join(' ; ') + '.' : '';
    return `Terminé ✓ album « ${job.title} » : ${N} piste(s) créées et rattachées dans l’ordre — ${res}. Cover rattachée.${sats.length ? ' Singles satellites : ' + sats.join(', ') + '.' : ''}${extra} Vérifie, puis fais toi-même les Submit Release.${brA}`;
  }

  // ---------- Singles satellites depuis un album / EP existant ----------
  // Release verrouillée (statut Q / A / F) : pas de champs modifiables, on lit l'arbre et la grille des pistes
  const ISRC_RX = /\b[A-Z]{2}[A-Z0-9]{3}\d{7}\b/;
  const cleanName = (n) => (n || '').replace(/\*+/g, '').trim();
  function roSourceRelease() {
    const albums = releaseList().filter(r => /album|\bep\b/i.test(r.cfg || '') && !/\[copy\]/i.test(r.title));
    const sel = albums.find(r => r.td && (r.td.classList.contains('selectedTreeRow') || r.td.querySelector('.selectedTreeRow') || (r.el.closest('.selectedTreeRow'))));
    if (sel) return sel;
    const page = norm(document.body.innerText.slice(0, 4000));
    const named = albums.filter(r => page.includes(norm(r.title)));
    if (named.length === 1) return named[0];
    return albums.length === 1 ? albums[0] : null;
  }
  const roReady = () => screen() !== 'release' && !!tracksTabA() && !!roSourceRelease();
  function roTrackRows(box) {
    if (!box) return [];
    const grid = box.parentElement;
    const hdr = grid && [...grid.querySelectorAll('.xhdr tr, table.hdr tr')].map(tr => [...tr.querySelectorAll('td')].map(txt)).sort((a, b) => b.length - a.length)[0] || [];
    const artCol = hdr.findIndex(h => /^artists?$/i.test(h));
    const out = [];
    for (const tr of box.querySelectorAll('tr')) {
      if (!visible(tr)) continue;
      const cells = [...tr.querySelectorAll('td')].map(txt);
      const iIsrc = cells.findIndex(c => ISRC_RX.test(c));
      if (iIsrc < 0) continue;
      const isrc = cells[iIsrc].match(ISRC_RX)[0];
      const links = [...tr.querySelectorAll('a[href]')].map(a => a.getAttribute('href') || '');
      const hist = links.map(h => h.match(/loadTrackHistory\('\d+',\s*'((?:[^'\\]|\\.)*)'/)).find(Boolean);
      let title = hist ? hist[1].replace(/\\'/g, "'") : '';
      if (!title) title = cells.slice(0, iIsrc).filter(c => c && !/^\[?blank\]?$/i.test(c) && !/^[\d:.\s]+$/.test(c)).map(c => c.replace(/^\d{1,3}\s+/, ''))[0] || '';
      let artCell = artCol >= 0 && artCol < cells.length ? cells[artCol] : '';
      if (!artCell || ISRC_RX.test(artCell)) artCell = cells.slice(0, iIsrc).reverse().find(c => c && !/^\[?blank\]?$/i.test(c) && !/^[\d:.\s]+$/.test(c) && c !== title) || '';
      const artists = artCell.split(/\s*(?:,|&|\/|\bfeat\.?|\bft\.?|\sx\s)\s*/i).map(cleanName).filter(Boolean);
      out.push({ title: title.trim(), isrc, artists });
    }
    return out;
  }
  async function roReadSource() {
    const source = roSourceRelease();
    const box = await gridOfTab(tracksTabA());
    const rows = (await waitFor(() => { const r = roTrackRows(releaseGrid() || box); return r.length ? r : null; }, 10000, 400)) || [];
    const artists = (source.artists || '').split(/\s*(?:,|&|\/|\bfeat\.?|\bft\.?|\sx\s)\s*/i).map(cleanName).filter(Boolean);
    return { source, title: source.title, rows, artists };
  }
  async function runExistingSatelliteSingles(job, data, resume) {
    const ready = () => screen() === 'release' && !!titleValue() && !/\[copy\]/i.test(titleValue());
    if (!ready() && !roReady()) {
      const r = await pause('Dans R2, ouvre l’album ou l’EP existant (double-clic dans RELEASES). Je lis ses pistes dès qu’il s’affiche.', () => ready() || roReady());
      if (r === 'stop') throw new Stop();
    }
    await waitIdle(); await sleep(500);
    if (!ready() && roReady()) return runLockedSatelliteSingles(job, data, resume);
    const title = titleValue();
    await showTracks();
    const rows = await waitTracks(12000);
    if (!rows.length) throw new Error('Aucune piste lisible dans la release ouverte ; sélectionne un album ou un EP dans R2.');
    await openTab('tabBar_releases_contributors_tab_div_a', () => vis('img#img_primary_contributors_add') || vis('img#img_primary_contributors_delete'), 'Contributors de la release');
    const artists = primaryRowsInfo().filter(x => x.artist && !x.featuring).map(x => x.name);
    const matching = releaseList().filter(r => norm(r.title) === norm(title));
    let source = matching.length === 1 ? matching[0] : matching.find(r => artists.length && artists.some(a => r.names.includes(norm(a))));
    if (!source) throw new Error('Release ambiguë ou non identifiée ; sélectionne une release dont le titre est unique dans R2.');
    if (!artists.length) throw new Error('Artiste principal non identifié dans les Primary Contributors de la release ; vérifie-la dans R2.');
    if (!/album/i.test(source.cfg || '')) throw new Error('La release sélectionnée ne semble pas être un album ou un EP ; ouvre la bonne release puis reprends.');
    const providedFeats = [...(job.satelliteFeats || []), ...(job.tracks || []).map(t => ({ title: t.title, feats: t.feats || [] }))];
    const tracks = rows.map(x => {
      const provided = providedFeats.find(p => norm(p.title) === norm(x.title));
      return { title: x.title, version: '', artist: '', feats: provided ? provided.feats : [], writers: [], producers: [], mix: [], isrc: x.isrc || '', duration: '', genre: '' };
    });
    const sig = tracks.map(t => norm(t.title) + '|' + norm(t.isrc)).join('#');
    const prev = data.state.run;
    const run = (resume && prev && prev.satellitesOnly && prev.sourceReleaseId === source.id && prev.sig === sig)
      ? prev : { album: true, satellitesOnly: true, title, sig, sourceReleaseId: source.id, mainArtists: artists, stage: tracks.length + 5, tracks: tracks.map(t => ({ resCode: t.isrc })), sats: {} };
    if (!resume) await browser.storage.local.set({ [STATE]: { steps: {}, run } });
    run.mainArtists = artists;
    run.sourceReleaseId = source.id;
    const runData = { ...data, set: { ...data.set, configuration: data.set.configuration || 'eSingle Audio' } };
    const result = await runSatelliteSingles({ ...job, mode: 'album', title, artist: artists[0], mainArtists: artists, tracks }, runData, run, tracks);
    run.finished = true; await saveRun(run);
    if (result.length) return 'Terminé : ' + result.length + ' single(s) satellite(s) créé(s) depuis « ' + title + ' » : ' + result.join(', ') + '. L’album existant n’a pas été recréé. Vérifie, puis fais toi-même les Submit Release.';
    return run.satellitesSkipped ? 'Création annulée pour « ' + title + ' ». Aucun satellite n’a été créé.' : 'Aucune piste avec featuring détecté dans « ' + title + ' ».';
  }

  // Album déjà validé (Q / A) : artistes lus dans la colonne Artist des pistes, l'album n'est jamais modifié
  async function runLockedSatelliteSingles(job, data, resume) {
    say('Album verrouillé (déjà validé) : je lis ses pistes en lecture seule…');
    const { source, title, rows, artists } = await roReadSource();
    if (!rows.length) throw new Error('Je ne lis pas les pistes de « ' + title + ' ». Clique sur l’onglet Tracks puis « Copier le diagnostic ».');
    if (!artists.length) throw new Error('Artiste principal non lu dans l’arbre RELEASES pour « ' + title + ' ».');
    const providedFeats = [...(job.satelliteFeats || []), ...(job.tracks || []).map(t => ({ title: t.title, feats: t.feats || [] }))];
    const tracks = rows.map(x => {
      const provided = providedFeats.find(p => norm(p.title) === norm(x.title));
      return { title: x.title, version: '', artist: '', feats: provided ? provided.feats : [], writers: [], producers: [], mix: [], isrc: x.isrc || '', duration: '', genre: '' };
    });
    const sig = tracks.map(t => norm(t.title) + '|' + norm(t.isrc)).join('#');
    const prev = data.state.run;
    const fresh = () => ({ album: true, satellitesOnly: true, locked: true, title, sig, sourceReleaseId: source.id, mainArtists: artists, stage: tracks.length + 5, sats: {},
      tracks: rows.map(x => ({ resCode: x.isrc, primary: x.artists.length ? x.artists : artists.slice() })) });
    const run = (resume && prev && prev.satellitesOnly && prev.sourceReleaseId === source.id && prev.sig === sig) ? prev : fresh();
    if (!resume) await browser.storage.local.set({ [STATE]: { steps: {}, run } });
    log('pistes lues : ' + rows.map(x => x.title + ' — ' + (x.artists.join(', ') || '?')).join(' · '));
    const runData = { ...data, set: { ...data.set, configuration: data.set.configuration || 'eSingle Audio' } };
    const result = await runSatelliteSingles({ ...job, mode: 'album', title, artist: artists[0], mainArtists: artists, tracks }, runData, run, tracks);
    run.finished = true; await saveRun(run);
    if (result.length) return 'Terminé : ' + result.length + ' single(s) satellite(s) créé(s) depuis « ' + title + ' » : ' + result.join(', ') + '. L’album existant n’a pas été touché. Vérifie, puis fais toi-même les Submit Release.';
    return run.satellitesSkipped ? 'Création annulée pour « ' + title + ' ». Aucun satellite n’a été créé.' : 'Aucune piste avec featuring dans « ' + title + ' » (colonne Artist : ' + rows.map(x => x.artists.join(', ')).join(' / ') + ').';
  }

  // ---------- Singles satellites : une release single par piste en featuring ----------
  // Copie de la release album en eSingle Audio, titre = titre de la piste, seule cette piste gardée, cover de l'album gardée,
  // Primary Contributors de la release = tous les artistes de la ressource + artistes du mail, en Artist / Artist.
  async function runSatelliteSingles(job, data, run, tracks) {
    const can = await canonFn();
    run.sats = run.sats || {};
    const made = [];
    // Relire les crédits des pistes reprises et interrompre si la ressource n'est pas certaine.
    for (let k = 0; k < tracks.length; k++) {
      const info = run.tracks[k] = run.tracks[k] || {};
      if (info.primary && info.primary.length) continue;
      const t = tracks[k];
      let nodes = info.resCode ? resourceList().filter(r => !r.cover && String(r.code).toUpperCase() === String(info.resCode).toUpperCase()) : [];
      if (!nodes.length) nodes = resourceList().filter(r => !r.cover && norm(r.title) === norm(t.title));
      const node = nodes.length === 1 ? nodes[0] : null;
      if (!node) {
        await until(() => screen() === 'resourceAudio' && titleIs(t.title), 500,
          'Ressource non identifiée avec certitude pour « ' + t.title + ' ». Ouvre manuellement la bonne piste dans RESOURCES ; je reprends quand son titre s’affiche.');
      } else { await openNode(node.el); await waitIdle(); }
      if (!(screen() === 'resourceAudio' && titleIs(t.title))) throw new Error('Ressource ouverte différente de « ' + t.title + ' » ; sélection manuelle requise.');
      const prim = await readResourcePrimaryArtists();
      if (!prim.length) throw new Error('Primary Contributors introuvables pour « ' + t.title + ' » ; vérifie la ressource dans R2 puis reprends.');
      info.primary = prim; info.resCode = info.resCode || (node && node.code) || '';
      await saveRun(run);
    }
    const candidates = tracks.map((t, k) => {
      const prim = (run.tracks[k] || {}).primary || [];
      const mains = [...(job.mainArtists || []), job.artist, t.artist].filter(Boolean).map(can);
      return ((t.feats || []).length || prim.some(n => !mains.includes(can(n)))) ? k : -1;
    }).filter(k => k >= 0);
    if (candidates.length && !run.satConfirmed) {
      const list = candidates.map(k => '• ' + tracks[k].title + ' — ' + (run.tracks[k].primary || []).join(', ')).join('\n');
      const answer = await choose('Pistes avec featuring détecté :\n' + list + '\n\nConfirmer la création des singles satellites ?', [['createSatellites', 'Créer les singles'], ['skipSatellites', 'Annuler cette partie']]);
      if (answer !== 'createSatellites') { await saveRun(run); throw new Stop(); }
      run.satConfirmed = true; await saveRun(run);
    }
    for (let k = 0; k < tracks.length; k++) {
      const t = tracks[k], info = run.tracks[k] || {};
      const prim = info.primary || [];
      const mains = [...(job.mainArtists || []), job.artist, t.artist].filter(Boolean).map(can);
      const others = prim.filter(n => !mains.includes(can(n)));
      if (!(t.feats || []).length && !others.length) continue;
      const sat = run.sats[k] = run.sats[k] || {};
      const label = `Single satellite « ${t.title} »`;
      if (sat.done) { made.push(t.title); continue; }
      const names = [...prim, ...(t.feats || [])];
      // Une release single existante ou une copie interrompue est reprise au lieu d'être dupliquée.
      if (!sat.copied && sat.copyStartedAt) {
        const pending = releaseList().filter(r => r.id > (sat.copyStartId || 0) && /\[copy\]/i.test(r.title)
          && norm(r.title.replace(/\s*\[copy\]\s*/ig, '')) === norm(run.sourceReleaseTitle || job.title))
          .sort((a, b) => b.id - a.id)[0];
        if (pending) {
          await openNode(pending.el); await waitIdle();
          await until(() => screen() === 'release' && /\[copy\]/i.test(titleValue()), 10000, 'Ouvre la copie interrompue de l’album dans R2.');
          sat.copied = true; sat.copyAt = Date.now(); await saveRun(run);
        }
      }
      if (!sat.copied) {
        const already = releaseList().find(r => norm(r.title) === norm(t.title) && !/\[copy\]/i.test(r.title) && r.names.includes(norm(job.artist)));
        if (already) { log(`${label} : une release « ${already.title} » existe déjà (${already.upc}) : pas de satellite`); notes.push(`${label} non créé : la release « ${already.title} » existe déjà`); sat.done = true; sat.skipped = true; await saveRun(run); continue; }
      }
      // 1. Copie de la release album (configuration single), avec repérage durable d'une copie inachevée.
      if (!sat.copied) {
        say(`${label} : copie de la release album…`);
        const alb = (run.sourceReleaseId && releaseList().find(r => r.id === run.sourceReleaseId)) || newReleaseNode(job, run.modelId || 0);
        sat.copyStartedAt = Date.now();
        sat.copyStartId = Math.max(0, ...releaseList().map(r => r.id || 0));
        run.sourceReleaseTitle = alb && alb.title || job.title;
        await saveRun(run);
        if (screen() !== 'copyRelease') {
          if (alb) for (let i = 0; i < 2 && screen() !== 'copyRelease'; i++) { await contextCopy(alb.el); await waitScreen('copyRelease', 8000); }
          await until(() => screen() === 'copyRelease', 500, `Fais clic droit → Copy sur la release album « ${job.title} » : je crée le single « ${t.title} » à partir d’elle.`);
        }
        await ACTIONS.copyRelease({ ...data, job: { ...job, mode: 'single' }, set: data.set });
        sat.copied = true; sat.copyAt = Date.now(); await saveRun(run);
      }
      // 2. la copie : titre, UPC Auto, seule la piste gardée, cover gardée
      if (!sat.filled) {
        const onCopy = () => screen() === 'release' && (titleIs(t.title) || (/\[copy\]/i.test(titleValue()) && norm(titleValue()).includes(norm(job.title))));
        if (!onCopy()) {
          const node = releaseList().filter(r => /\[copy\]/i.test(r.title) && norm(r.title).includes(norm(job.title))).sort((a, b) => b.id - a.id)[0]
            || releaseList().filter(r => norm(r.title) === norm(t.title)).sort((a, b) => b.id - a.id)[0];
          if (node) { await openNode(node.el); await waitIdle(); }
          await until(onCopy, 45000, `Ouvre la copie de l’album (« ${job.title} [Copy] ») : j’en fais le single « ${t.title} ».`);
        }
        await waitIdle();
        say(`${label} : titre, UPC, piste…`);
        setText($id('title'), t.title);
        const vt = $id('version_title'); if (vt && visible(vt)) setText(vt, t.version || '');
        const upc = $id('upc_type'); if (upc && visible(upc)) { try { setSelect(upc, 'Auto'); } catch (e) { log('UPC Auto : ' + e.message); } }
        await sleep(300);
        await showTracks(); await waitTracks(10000);
        for (let g = 0; g < 40; g++) {
          const all = readTracks();
          const other = all.find(x => norm(x.title) !== norm(t.title));
          if (!other) break;
          const n = all.length;
          log(`${label} : retrait de « ${other.title} »`);
          selectRow(other.row, other.title); await sleep(400);
          const del = vis('img#img_delete_tracks'); expectDelete(); if (del) click(del);
          let ok = await waitFor(() => readTracks().length < n, 8000);
          if (!ok) { const a = other.row.isConnected && other.row.querySelector('a[title="Remove Track"], a[href*="removeTrack("]'); if (a) { expectDelete(); click(a.querySelector('img') || a); ok = await waitFor(() => readTracks().length < n, 8000); } }
          if (!ok) { notes.push(`${label} : piste « ${other.title} » à retirer à la main`); break; }
          await waitIdle();
        }
        if (!readTracks().some(x => norm(x.title) === norm(t.title))) {
          const node = resourceList().find(r => !r.cover && info.resCode && r.code === info.resCode) || resourceList().filter(r => !r.cover && norm(r.title) === norm(t.title)).sort((a, b) => b.id - a.id)[0];
          const has = () => readTracks().some(x => norm(x.title) === norm(t.title));
          const manual = `Glisse la piste « ${t.title} » dans la grille des pistes du single. Je continue dès qu’elle y est.`;
          if (node) await dropInto(node, () => dropTarget(tracksBox()), has, 'piste du single', manual); else await until(has, 500, manual);
        }
        await saveAndCheck('img#img_saveReleaseButton', 'le single');
        sat.filled = true; await saveRun(run);
      }
      // 3. Primary Contributors de la release : tous les artistes de la ressource + ceux du mail, en Artist / Artist
      if (!sat.credited) {
        if (!(screen() === 'release' && titleIs(t.title))) {
          const node = releaseList().filter(r => norm(r.title) === norm(t.title)).sort((a, b) => b.id - a.id)[0];
          if (node) { await openNode(node.el); await waitIdle(); }
          await until(() => screen() === 'release' && titleIs(t.title), 45000, `Ouvre le single « ${t.title} » : j’y mets les artistes.`);
        }
        say(`${label} : artistes de la release (Artist / Artist)…`);
        await replaceReleasePrimaryContributors(names, label);
        await saveAndCheck('img#img_saveReleaseButton', 'le single');
        sat.credited = true; await saveRun(run);
      }
      const cov = Math.max(coverRows().length, unseqCount() || 0);
      if (!cov) notes.push(`${label} : cover de l’album à rattacher (onglet Unseq)`);
      sat.done = true; await saveRun(run);
      made.push(t.title);
    }
    return made;
  }

  // ---------- Tout enchaîner ----------
  const STAGES = ['copie de la release', 'release', 'copie de la piste', 'piste', 'copie pour la cover', 'cover', 'rattachement'];
  async function runAll(resume) {
    const data = await get();
    const job = data.job;
    data.set = { ...data.set, autoSave: true };
    const set = data.set;
    // carnet : les alias deviennent les noms des fiches (« Natou » → le nom exact), pour toute la saisie
    try {
      const c = await R2Carnet.load();
      const canon = (n) => { const f = R2Carnet.findIn(c, n); return f ? f.name : n; };
      for (const k of ['feats', 'writers', 'producers', 'mix']) if (Array.isArray(job[k])) job[k] = [...new Set(job[k].map(canon))];
      for (const k of ['director', 'videoProducer']) if (job[k]) job[k] = canon(job[k]);
      for (const t of (job.tracks || [])) {
        for (const k of ['feats', 'writers', 'producers', 'mix']) if (Array.isArray(t[k])) t[k] = [...new Set(t[k].map(canon))];
        if (t.artist) t.artist = canon(t.artist);
      }
      const fa = R2Carnet.findIn(c, job.artist);
      if (fa && !job.genre && fa.genre) job.genre = fa.genre;
      if (!job.genre && c.defaults.genre) job.genre = c.defaults.genre;
    } catch (e) { log('carnet illisible : ' + e.message); }
    if (job.mode === 'video') return runVideo(job, resume);
    if (job.mode === 'satellites') return runExistingSatelliteSingles(job, data, resume);
    if (job.mode === 'album') return runAlbum(job, data, resume);
    const SNIP = job.mode === 'snippet';
    if (SNIP) job.srcIsrc = String(job.srcIsrc || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (SNIP && !job.srcIsrc) throw new Error('mode Snippets : indique l’ISRC de la piste complète dans le panneau');
    if (!job.artist || (!job.title && !SNIP)) throw new Error('fiche incomplète : remplis au moins le titre et l’artiste dans le panneau');
    WANT_SNIPPET = SNIP;
    if (SNIP && !snippetDurations(job).length) throw new Error('mode Snippets : indique au moins une durée de snippet dans le panneau');
    const TOTAL = SNIP ? 3 + snippetDurations(job).length : 7;
    const prev = data.state.run;
    const run = (resume && prev && (norm(prev.title) === norm(job.title) || (SNIP && prev.srcIsrc === job.srcIsrc))) ? prev : { title: job.title, stage: 0, old: [], oldCodes: [] };
    if (!resume) await browser.storage.local.set({ [STATE]: { steps: {}, run } });
    const done = async (n) => { run.stage = n; run.total = TOTAL; await saveRun(run); log(`étape ${n}/${TOTAL} terminée`); };
    log(`=== ${resume ? 'reprise à l’étape ' + (run.stage + 1) : 'départ'} : ${job.artist} – ${job.title}${SNIP ? ' · ' + snippetDurations(job).length + ' snippet(s)' : ''} (Auto R2 ${VERSION})`);

    // Snippets : la piste complète est retrouvée par son ISRC ; son titre (tel qu'écrit dans R2) devient celui de la release et des snippets
    if (SNIP && run.stage < 1 && !run.srcTitle) {
      say(`Recherche de la piste ISRC ${job.srcIsrc} dans R2…`);
      await ensureProject(job);
      let src = await findResourceNode('', { cover: false, codes: [job.srcIsrc], timeout: 20000 });
      if (!src) {
        const r = await pause(`Je ne trouve pas l’ISRC ${job.srcIsrc} dans RESOURCES. Ouvre le projet du label où se trouve la piste complète (et déplie RESOURCES) : je continue tout seul.`,
          () => !!(src = resourceList().find(x => !x.cover && String(x.code).toUpperCase() === job.srcIsrc)));
        if (r === 'stop') throw new Stop();
      }
      if (!src) throw new Error(`piste ISRC ${job.srcIsrc} introuvable dans R2`);
      if (job.title && job.title !== src.title) log(`titre du panneau « ${job.title} » remplacé par celui de R2 : « ${src.title} »`);
      job.title = src.title;
      run.title = src.title; run.srcTitle = src.title; run.srcIsrc = job.srcIsrc; await saveRun(run);
      await browser.storage.local.set({ [JOB]: job });
      log('piste complète trouvée : ' + src.text);
    } else if (SNIP && run.srcTitle) job.title = run.srcTitle;

    // 1. Copie de la release modèle : la dernière sortie de l'artiste dans le projet
    if (run.stage < 1) {
      if (screen() !== 'copyRelease') {
        run.resumed = false;
        say(`1/${TOTAL} · Recherche de la dernière sortie de ${job.artist}…`);
        await ensureProject(job);
        let model = await findLatestArtistRelease(job.artist, job.title, job.feats);
        if (!model && !SNIP && !newReleaseNode(job, 0)) {
          // aucune sortie à copier : première sortie (nouveau projet / nouveau label) → on peut tout créer de zéro (enregistrement du 17/12)
          const c0 = await choose(`Pas de sortie de « ${job.artist} » à copier dans ce projet. Première sortie ? Je peux tout créer de zéro (release, cover, piste), ou tu ouvres le bon projet / fais clic droit → Copy sur une release.`,
            [['scratch', '✚ Créer de zéro (1re sortie)'], ['wait', 'J’ouvre le bon projet']]);
          if (c0 === 'stop') throw new Stop();
          if (c0 === 'scratch') run.scratch = true;
        }
        if (!model && !run.scratch) {
          const r = await pause(`Pas de sortie de « ${job.artist} » dans ce que je vois. Ouvre le projet du label de l’artiste (ou fais clic droit → Copy sur la release à copier) : je continue tout seul.`,
            () => screen() === 'copyRelease' || !!(model = scanArtistReleases(job.artist, job.title, job.feats)[0]));
          if (r === 'stop') throw new Stop();
          if (!model && screen() !== 'copyRelease') model = await findLatestArtistRelease(job.artist, job.title, job.feats);
        }
        if (run.scratch) {
          await scratchRelease(job, set, run);
          await done(2);
        }
        const dup = newReleaseNode(job, model ? model.id : 0) || copyOfModel(model);
        if (dup && screen() !== 'copyRelease' && run.stage < 1) {
          const r = await choose(`Une release « ${dup.title} » de ${job.artist} existe déjà (essai précédent ?). Je reprends là où ça s’était arrêté (je vérifie ce qui est déjà fait), ou j’en crée une nouvelle ?`,
            [['resume', '↻ Reprendre celle-ci'], ['new', '＋ En créer une nouvelle']]);
          if (r === 'stop') throw new Stop();
          if (r === 'resume') {
            if (model) { run.modelTitle = model.title; run.modelId = model.id; if (!model.exact) run.modelArtists = model.artists; }
            await resumeExisting(job, dup, run, done, SNIP);
          }
        }
        if (model && screen() !== 'copyRelease' && run.stage < 1) {
          run.modelTitle = model.title; run.modelId = model.id;
          if (!model.exact) { run.modelArtists = model.artists; log('modèle avec d’autres artistes : ' + model.artists); }
          say(`1/${TOTAL} · Modèle : « ${model.title} » (${model.artists}). Copie…`);
          await sleep(600);
          for (let i = 0; i < 2 && screen() !== 'copyRelease'; i++) {
            await contextCopy(model.el);
            await waitScreen('copyRelease', 8000);
          }
        }
        if (run.stage < 1 && !run.scratch) await until(() => screen() === 'copyRelease', 500, model
          ? `Je n’ai pas réussi à ouvrir la copie de « ${model.title} ». Fais clic droit dessus → Copy, je prends la suite.`
          : 'Fais clic droit → Copy sur la release à copier, je prends la suite.');
      }
      if (run.stage < 1) {
        say(`1/${TOTAL} · Copie de la release…`);
        await ACTIONS.copyRelease(data);
        await done(1);
      }
    }

    // 2. Release copiée : titre, UPC, date + retrait de l'ancienne piste et de l'ancienne cover
    if (run.stage < 2) {
      say(`2/${TOTAL} · Ouverture de la release copiée…`);
      await until(() => screen() === 'release' && (/\[copy\]/i.test(titleValue()) || titleIs(job.title)), 60000,
        'Ouvre la release copiée (« … [Copy] », double-clic dans l’arbre). Je continue dès qu’elle s’affiche.');
      await waitIdle();
      say(`2/${TOTAL} · Release : titre, UPC, date, retrait de l’ancienne piste${SNIP ? '' : ' et de l’ancienne cover'}…`);
      await ACTIONS.release(data, null, run);
      await done(2);
    }

    if (SNIP) {
      await runSnippetStages(job, run, done, TOTAL);
      await rememberProject(job);
      const extraS = notes.length ? ' R2 a signalé : ' + notes.map(n => '« ' + n.slice(0, 120) + ' »').join(' ; ') + '.' : '';
      const brS = await makeBridge(job, 'snippet');
      return `Terminé ✓ release snippet « ${job.title} » : ${snippetDurations(job).length} snippet(s) créés (ISRC, durée, onglet Clip) et rattachés. La cover est celle de la sortie copiée : vérifie-la.${extraS} Fais toi-même le Submit Release.${brS}`;
    }

    // 3 bis. Première sortie : nouvelle piste vierge (Add Resource), champs qu'une copie aurait hérités
    if (run.stage < 3 && run.scratch && !SNIP) {
      await scratchAudio(job, set, run);
      await done(3);
    }
    // 3. Copie de l'ancienne piste (clic droit → Copy dans RESOURCES)
    if (run.stage < 3) {
      const already = run.resumed ? ownAudio(job, run) : null;
      if (already && screen() !== 'copyResource') {
        log(`piste « ${already.text} » déjà créée lors d’un essai précédent : je la reprends (pas de nouvelle copie)`);
        await openNode(already.el); await waitIdle();
        await done(3);
      }
    }
    if (run.stage < 3) {
      if (screen() !== 'copyResource') {
        const titles = [...new Set([...(run.old || []), run.modelTitle].filter(Boolean))];
        let node = null;
        for (const t of titles) {
          say(`3/7 · Recherche de la piste « ${t} » dans RESOURCES…`);
          node = await findResourceNode(t, { codes: run.oldCodes || [], timeout: node === null && t === titles[0] ? 60000 : 8000 });
          if (node) break;
        }
        if (node) {
          log('piste modèle : ' + node.text);
          for (let i = 0; i < 2 && screen() !== 'copyResource'; i++) {
            await contextCopy(node.el);
            await waitScreen('copyResource', 8000);
          }
        }
        await until(() => screen() === 'copyResource', 500,
          `${node ? 'Je n’arrive pas à copier' : 'Je ne trouve pas'} la piste « ${titles[0] || '?'} » dans RESOURCES. Fais clic droit dessus → Copy, je reprends.`);
      }
      say('3/7 · Copie de la piste…');
      await ACTIONS.copyResource(data, 'audio');
      await done(3);
    }

    // 4. Piste : ISRC, durée, auteurs, mix/master (pause seulement pour Identify)
    if (run.stage < 4) {
      if (!(screen() === 'resourceAudio' && titleIs(job.title))) { const n0 = ownAudio(job, run); if (n0) { await openNode(n0.el); await waitIdle(); } }
      await until(() => screen() === 'resourceAudio' && titleIs(job.title), 60000,
        `Ouvre la nouvelle piste « ${job.title} » (double-clic dans RESOURCES). Je continue dès qu’elle s’affiche.`);
      await waitIdle();
      say('4/7 · Piste : ISRC, durée, auteurs, mix/master…');
      await ACTIONS.resourceAudio(data);
      await done(4);
    }

    // 5-6 bis. Première sortie : cover créée de zéro (Add Resource → Image)
    if (run.stage < 5 && run.scratch && !SNIP) {
      const cov0 = ownCover(job);
      if (cov0) { log(`cover « ${cov0.text} » déjà créée : je la garde`); await done(6); }
      else { await scratchCover(job, set, run); await done(6); }
    }
    // 5. Copie de la piste en image (Cover Art) — sauf si la cover existe déjà (essai précédent)
    if (run.stage < 5) {
      const cov0 = run.resumed ? ownCover(job) : null;
      if (cov0 && screen() !== 'copyResource') { log(`cover « ${cov0.text} » déjà créée : je la reprends`); await openNode(cov0.el); await waitIdle(); await done(5); }
    }
    if (run.stage < 5) {
      say('5/7 · Copie pour la cover…');
      if (screen() !== 'copyResource') {
        const btn = screen() === 'resourceAudio' && titleIs(job.title) && vis('img#img_copy_resource_icon');
        if (btn) { click(btn); await waitScreen('copyResource', 8000); }
        if (screen() !== 'copyResource') {
          const node = await findResourceNode(job.title, { timeout: 30000 });
          for (let i = 0; node && i < 2 && screen() !== 'copyResource'; i++) {
            await contextCopy(node.el);
            await waitScreen('copyResource', 8000);
          }
        }
        await until(() => screen() === 'copyResource', 500,
          `Fais clic droit → Copy sur la piste « ${job.title} » dans RESOURCES, je reprends pour la cover.`);
      }
      await ACTIONS.copyResource(data, 'image');
      await done(5);
    }

    // 6. Cover : taille, résolution, format + retrait des contributeurs secondaires copiés
    if (run.stage < 6) {
      if (screen() !== 'resourceImage') { const c0 = ownCover(job); if (c0) { await openNode(c0.el); await waitIdle(); } }
      await until(() => screen() === 'resourceImage', 60000,
        `Ouvre la ressource cover « ${job.title} [Cover Art] » (double-clic dans RESOURCES). Je continue dès qu’elle s’affiche.`);
      await waitIdle();
      say('6/7 · Cover : taille, résolution, format…');
      await ACTIONS.resourceImage(data, 'cleanup');
      await done(6);
    }

    // 7. Retour sur la release : piste dans Tracks, cover dans Unseq, Save. Le Submit reste manuel.
    if (run.stage < 7) {
      say('7/7 · Retour sur la release…');
      if (!(screen() === 'release' && titleIs(job.title))) {
        const rel = newReleaseNode(job, run.modelId || 0);
        if (rel) { log('ouverture de la release ' + rel.id); await openNode(rel.el); }
        await until(() => screen() === 'release' && titleIs(job.title), 45000,
          `Ouvre la release « ${job.title} » (double-clic dans l’arbre). Je continue dès qu’elle s’affiche.`);
      }
      await waitIdle();
      await sleep(800);
      await ACTIONS.link(data);
      await done(7);
    }
    await rememberProject(job);
    const art = run.modelArtists ? ` La sortie copiée avait d’autres artistes (${run.modelArtists}) : je n’ai gardé que ceux de la fiche, vérifie-les.` : '';
    const extra = notes.length ? ' R2 a signalé : ' + notes.map(n => '« ' + n.slice(0, 120) + ' »').join(' ; ') + '.' : '';
    const au = ownAudio(job, run);
    const br = await makeBridge(job, 'single', { isrcs: [(au && au.code) || job.isrc || ''] });
    return `Terminé ✓ « ${job.title} » est prête : release, piste (ISRC, durée, auteurs, mix/master) et cover rattachées et enregistrées.${art}${extra} Vérifie, puis fais toi-même le Submit Release.${br}`;
  }

  // ---------- Bandeau ----------
  const ui = { screen: null, busy: false, status: null, collapsed: false, ask: null, run: null, jobTitle: '' };
  let host, shadow;

  const SCREEN_LABELS = {
    copyRelease: 'Copie de release',
    release: 'Release',
    copyResource: 'Copie de ressource',
    resourceAudio: 'Piste audio',
    resourceImage: 'Ressource image (cover)',
    contributor: 'Nouveau contributeur',
    identify: 'Recherche Identify'
  };

  function buttonsFor(s) {
    const b = [['run', '▶ Lancer tout']];
    if (ui.run && ui.run.stage > 0 && ui.run.stage < (ui.run.total || 7) && norm(ui.run.title) === norm(ui.jobTitle)) b.push(['resume', `↻ Reprendre (étape ${ui.run.stage + 1}/${ui.run.total || 7})`]);
    else if (ui.run && ui.run.album && !ui.run.finished && ui.run.stage >= (ui.run.total || 7) && norm(ui.run.title) === norm(ui.jobTitle)) b.push(['resume', ui.jobSats ? '↻ Reprendre (singles satellites)' : '↻ Finir l’album (→ Auto Release)']);
    switch (s) {
      case 'copyRelease': b.push(['copyRelease', 'Remplir la copie']); break;
      case 'release': b.push(['release', 'Remplir la release'], ['link', 'Rattacher piste + cover']); break;
      case 'copyResource': b.push(['copyResource:audio', 'Copie : piste'], ['copyResource:image', 'Copie : cover']); break;
      case 'resourceAudio': b.push(['resourceAudio', 'Remplir la piste']); break;
      case 'resourceImage': b.push(['resourceImage:cleanup', 'Remplir la cover']); break;
    }
    return b;
  }

  function esc(t) { return String(t || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function placeHost(x, y) {
    const w = host.offsetWidth || 300, h = host.offsetHeight || 40;
    x = Math.max(0, Math.min(x, window.innerWidth - Math.min(w, 120)));
    y = Math.max(0, Math.min(y, window.innerHeight - Math.min(h, 30)));
    host.style.left = x + 'px'; host.style.top = y + 'px'; host.style.right = 'auto';
  }
  function render() {
    if (!alive()) return;
    if (!host || !host.isConnected) {
      document.querySelectorAll('#r2auto-host').forEach(h => h.remove());
      host = document.createElement('div');
      host.id = 'r2auto-host';
      host.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483647;';
      // position choisie par l'utilisateur (bandeau déplaçable)
      try { const p = JSON.parse(localStorage.getItem('r2auto-pos') || 'null'); if (p) placeHost(p.x, p.y); } catch (e) { /* rien */ }
      shadow = host.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(host);
      shadow.addEventListener('pointerdown', (e) => {
        if (!e.composedPath().some(n => n.dataset && n.dataset.drag !== undefined)) return;
        e.preventDefault(); e.stopPropagation();
        const r = host.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
        const move = (ev) => placeHost(ev.clientX - dx, ev.clientY - dy);
        const up = () => {
          window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
          const q = host.getBoundingClientRect();
          try { localStorage.setItem('r2auto-pos', JSON.stringify({ x: q.left, y: q.top })); } catch (er) { /* rien */ }
        };
        window.addEventListener('pointermove', move, true); window.addEventListener('pointerup', up, true);
      }, true);
    }
    const s = ui.screen;
    const st = ui.status;
    const btns = ui.busy ? [] : buttonsFor(s);
    const paused = st && st.kind === 'pause' && pauseResolve;
    shadow.innerHTML = `
      <style>
        .b{font:12px/1.4 system-ui,"Segoe UI",sans-serif;background:#0f2747;color:#fff;border-radius:10px;padding:8px 10px;width:${ui.collapsed ? 'auto' : '300px'};box-shadow:0 8px 24px rgba(0,0,0,.3)}
        .h{display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer}
        .t{font-weight:800}
        .g2{cursor:grab;font-size:16px;line-height:1;padding:0 4px 0 0;color:#93b4e0;user-select:none;touch-action:none}
        .s{font-size:11px;color:#bcd3f5}
        .m{margin-top:6px;padding:6px 8px;border-radius:7px;font-size:12px}
        .run{background:#1e4f8f}.pause{background:#92400e}.err{background:#7f1d1d}.ok{background:#065f46}
        .r{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
        button{font:700 12px system-ui,sans-serif;border:0;border-radius:7px;padding:7px 9px;cursor:pointer;background:#fff;color:#0f2747}
        button.g{background:#2d4a72;color:#fff}
      </style>
      <div class="b">
        <div class="h" data-a="toggle"><span class="g2" data-drag title="Glisser pour déplacer (double-clic : remettre en haut à droite)">⠿</span><span class="t" style="flex:1">Auto R2 <span class="s">${VERSION}</span></span><span class="s">${s ? esc(SCREEN_LABELS[s]) : (ui.busy ? 'en cours' : 'prêt')} ${ui.collapsed ? '▸' : '▾'}</span></div>
        ${ui.collapsed ? '' : `
          ${st ? `<div class="m ${st.kind}">${esc(st.text)}</div>` : ''}
          ${ui.ask ? `<div class="m pause">${esc(ui.ask)}</div>` : ''}
          <div class="r">
            ${btns.map(([a, l]) => `<button data-a="${a}">${esc(l)}</button>`).join('')}
            ${paused && ui.choices ? ui.choices.map(([k, l]) => `<button data-a="choice:${k}">${esc(l)}</button>`).join('') : paused ? '<button data-a="continue">Continuer</button>' : ''}
            ${ui.busy ? '<button class="g" data-a="stop">Arrêter</button>' : ''}
            ${!ui.busy && (ui.bridge || screen() === 'release' || (() => { try { return roReady(); } catch (e) { return false; } })()) ? '<button data-a="bridge">📋 Envoyer à Auto Release</button>' : ''}
            ${!ui.busy && ui.watch && ui.watch.ready && norm(releaseTitleNow()) === norm(ui.watch.title) ? '<button data-a="approveNow">✅ Approuver maintenant (Q → A)</button>' : ''}
            ${!ui.busy && ui.watch ? `<button class="g" data-a="watchStop">⏹ Arrêter la surveillance (${esc(ui.watch.title)})</button>` : ''}
            ${!ui.busy && !ui.watch && s === 'release' ? '<button class="g" data-a="watch">👀 Surveiller les assets (→ A)</button>' : ''}
            ${!ui.busy && s === 'release' ? '<button class="g" data-a="lampDiag">Diagnostic voyants</button>' : ''}
            <button class="g" data-a="diag">Copier le diagnostic</button>
          </div>`}
      </div>`;
    shadow.querySelectorAll('[data-a]').forEach(el => el.addEventListener('click', (e) => { if (e.composedPath().some(n => n.dataset && n.dataset.drag !== undefined)) return; e.stopPropagation(); onAction(el.dataset.a); }));
    const grip = shadow.querySelector('[data-drag]');
    if (grip) grip.addEventListener('dblclick', (e) => { e.stopPropagation(); host.style.left = ''; host.style.top = '8px'; host.style.right = '8px'; try { localStorage.removeItem('r2auto-pos'); } catch (er) { /* rien */ } });
  }

  function startBusy() {
    ui.busy = true; stopRequested = false; ui.ask = null; notes.length = 0; dialogSeen = null;
    clearInterval(watcher);
    watcher = setInterval(() => { try { watchDialogs(); } catch (e) { /* rien */ } }, 300);
  }
  function endBusy() {
    clearInterval(watcher); watcher = null;
    ui.busy = false; ui.ask = null; pauseResolve = null; ui.choices = null;
    ui.screen = screen();
    render();
  }

  async function onAction(a) {
    if (a === 'toggle') { ui.collapsed = !ui.collapsed; return render(); }
    if (a.startsWith('choice:')) { if (pauseResolve) { const r = pauseResolve; pauseResolve = null; log('Choix : ' + a.slice(7)); r(a.slice(7)); } return; }
    if (a === 'continue') { if (pauseResolve) { const r = pauseResolve; pauseResolve = null; log('Continuer (manuel)'); r('manual'); } return; }
    if (a === 'stop') { stopRequested = true; log('Arrêt demandé'); if (pauseResolve) { const r = pauseResolve; pauseResolve = null; r('stop'); } return; }
    if (a === 'diag') return copyDiag();
    if (a === 'bridge') return copyBridge();
    if (a === 'watch') return startWatch();
    if (a === 'watchStop') return stopWatch();
    if (a === 'lampDiag') return copyLampDiag();
    if (a === 'approveNow') { const w = ui.watch; if (!w) return; startBusy(); try { await approveRelease(w.title); await setWatch(null); ui.watch = null; ui.status = { kind: 'ok', text: `✅ « ${w.title} » approuvée (Q → A).` }; } catch (e) { ui.status = { kind: 'err', text: 'Approbation : ' + e.message }; } finally { endBusy(); } return; }
    if (ui.busy) return;
    const [name, arg] = a.split(':');
    if (name === 'run' || name === 'resume') {
      ui.bridge = null;
      startBusy();
      try {
        ui.status = { kind: 'ok', text: await runAll(name === 'resume') };
        log('FIN : ' + ui.status.text);
      } catch (e) {
        const msg = (e && e.message) || String(e);
        log('ARRÊT : ' + msg);
        const d = await browser.storage.local.get(STATE).catch(() => ({}));
        ui.run = (d[STATE] || {}).run || ui.run;
        ui.status = { kind: 'err', text: `Arrêté : ${msg}. Corrige si besoin puis clique « Reprendre » : je repars de l’étape en cours, sans refaire ce qui est fait.` };
      } finally { endBusy(); }
      return;
    }
    if (!ACTIONS[name]) return;
    startBusy();
    say('Remplissage en cours… ne touche pas à R2 un instant.');
    try {
      const data = await get();
      ui.status = { kind: 'ok', text: await ACTIONS[name](data, arg) };
    } catch (e) {
      const msg = (e && e.message) || String(e);
      log('BLOQUÉ : ' + msg);
      ui.status = { kind: 'err', text: `Bloqué : ${msg}. Fais cette partie à la main, ou clique « Copier le diagnostic » et envoie-le à Claude.` };
      const stepName = { copyRelease: 'copyRelease', release: 'release', resourceAudio: 'audio', resourceImage: 'image', link: 'link' }[name]
        || (name === 'copyResource' ? (arg === 'image' ? 'copyImage' : 'copyAudio') : name);
      await step(stepName, msg);
    } finally { endBusy(); }
  }

  async function copyDiag() {
    const rows = [];
    const inTree = (el) => /^(digital|resource|side|physical|project|releases|resources)_?[\w]*_img$/.test(el.id || '') || !!el.closest('td.standartTreeRow, td.standartTreeImage');
    for (const el of document.querySelectorAll('input, select, textarea, a[onclick], img[onclick], img[id], a[id], iframe')) {
      if (inTree(el) || !visible(el) || el.type === 'hidden' || el.type === 'password') continue;
      rows.push(JSON.stringify({
        tag: el.tagName.toLowerCase(), id: el.id || undefined,
        cls: (typeof el.className === 'string' ? el.className : '').trim().slice(0, 50) || undefined,
        title: el.getAttribute('title') || undefined, onclick: (el.getAttribute('onclick') || '').slice(0, 90) || undefined,
        src: el.tagName === 'IFRAME' ? el.src.slice(0, 90) : undefined,
        value: el.tagName === 'SELECT' ? (el.options[el.selectedIndex] || {}).text : (el.type === 'checkbox' || el.type === 'radio' ? el.checked : (el.value !== undefined ? String(el.value).slice(0, 40) : undefined))
      }));
      if (rows.length > 260) break;
    }
    const grids = [...document.querySelectorAll('div.objbox')].filter(visible).map((b, i) => {
      const trs = [...b.querySelectorAll('tr')].filter(visible);
      const hrefs = [...new Set([...b.querySelectorAll('a[href]')].map(a => (a.getAttribute('href') || '').replace(/^javascript:\s*/, '').split('(')[0]))].slice(0, 8).join(',');
      return `grille ${i} : ${trs.length} ligne(s) · ${trs.slice(0, 3).map(t => `[${(t.className || '').trim()}] ${txt(t).slice(0, 70)}`).join(' ¦ ')} · liens : ${hrefs}`;
    });
    const tree = `arbre : ${releaseList().length} release(s), ${resourceList().length} ressource(s), dossiers : ${treeRows().map(txt).filter(t => /^(RELEASES|RESOURCES)/i.test(t)).join(' / ')}`;
    const d = dialog();
    const data = await browser.storage.local.get([JOB, STATE]).catch(() => ({}));
    const job = data[JOB] || {};
    const out = [`AUTO R2 — DIAGNOSTIC (${VERSION})`,
      'Écran reconnu : ' + (screen() || 'aucun') + ' · titre affiché : ' + titleValue(),
      'Message : ' + (ui.status ? ui.status.text : ''),
      'Fiche : ' + JSON.stringify({ title: job.title, artist: job.artist, date: job.date, writers: job.writers, mix: job.mix, duration: job.duration, genre: job.genre }),
      'Étape : ' + JSON.stringify((data[STATE] || {}).run || {}),
      d ? `Fenêtre R2 ouverte : « ${d.text} » [${d.onclick.slice(0, 100)}]` : 'Fenêtre R2 ouverte : aucune',
      tree, ...grids,
      '--- journal', ...LOGS.slice(-160),
      '--- dernière liste ouverte', ...lastAdded.slice(0, 12),
      '--- éléments visibles', ...rows].join('\n');
    try {
      await navigator.clipboard.writeText(out);
      ui.status = { kind: ui.busy ? 'run' : 'ok', text: 'Diagnostic copié : colle-le à Claude.' };
    } catch (e) {
      window.__r2autoDiag = out;
      ui.status = { kind: 'err', text: 'Copie impossible : ' + e.message };
    }
    render();
  }

  // Commandes envoyées par le panneau (« Lancer dans R2 »)
  browser.storage.onChanged.addListener((ch) => {
    if (!alive()) return;
    if (ch[JOB] && ch[JOB].newValue) { ui.jobTitle = ch[JOB].newValue.title || ''; ui.jobSats = ch[JOB].newValue.createSatellites === true; if (!ui.busy) render(); }
    if (ch[STATE] && ch[STATE].newValue && !ui.busy) { ui.run = ch[STATE].newValue.run || null; render(); }
    if (ch[CMD] && ch[CMD].newValue && document.visibilityState === 'visible') {
      const c = ch[CMD].newValue;
      if (Date.now() - (c.t || 0) < 5000 && /^(run|resume|stop)$/.test(c.name)) onAction(c.name);
    }
  });

  // Suivre l'écran affiché
  let timer = null;
  var mo = new MutationObserver(() => {
    if (!alive() || ui.busy) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const s = screen();
      if (s !== ui.screen) { ui.screen = s; render(); }
    }, 400);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  ui.screen = screen();
  render();
  // fenêtre redimensionnée : le bandeau reste visible
  window.addEventListener('resize', () => { if (!alive() || !host || !host.style.left) return; const r = host.getBoundingClientRect(); placeHost(r.left, r.top); });
  browser.storage.local.get([JOB, STATE]).then(d => {
    ui.jobTitle = (d[JOB] || {}).title || ''; ui.jobSats = (d[JOB] || {}).createSatellites === true;
    ui.run = (d[STATE] || {}).run || null;
    render();
  }).catch(() => {});

  window.__r2autoTest = { screen, ACTIONS, setCombo, setSelect, durationDigits, runAll, readTracks, findResourceNode, scanArtistReleases, resourceList, dialog, LOGS };
})();
