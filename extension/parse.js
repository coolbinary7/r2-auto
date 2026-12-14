// Lecture du mail de mise en ligne (format libre « Clé : valeur »).
// Utilisé par le panneau ; exporté aussi pour les tests.
(function (root) {
  const MOIS = { janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
    january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
    jan: 1, fev: 2, feb: 2, mar: 3, avr: 4, apr: 4, jun: 6, jui: 7, jul: 7, aou: 8, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

  const norm = (t) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const pad = (n) => String(n).padStart(2, '0');

  function parseDate(t) {
    t = norm(t);
    let m = t.match(/(\d{1,2})\s*(?:er)?\s+([a-z]+)\.?\s+(\d{4})/);
    if (m && MOIS[m[2]] ) return `${m[3]}-${pad(MOIS[m[2]])}-${pad(m[1])}`;
    if (m && MOIS[m[2].slice(0, 3)]) return `${m[3]}-${pad(MOIS[m[2].slice(0, 3)])}-${pad(m[1])}`;
    m = t.match(/(\d{1,2})\s*(?:er)?\s+([a-z]+)\.?(?!\s*\d)/);
    const mo = m && (MOIS[m[2]] || MOIS[m[2].slice(0, 3)]);
    if (mo) { const now = new Date(); let y = now.getFullYear(); if (new Date(y, mo - 1, +m[1]) < new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30)) y++; return `${y}-${pad(mo)}-${pad(m[1])}`; }
    m = t.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
    if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad(m[2])}-${pad(m[1])}`;
    m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    // « 19/12 » sans année : la prochaine fois que cette date arrive
    m = t.match(/(?:^|[^\d])(\d{1,2})[\/.](\d{1,2})(?![\/.\d])/);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) { const now = new Date(); let y = now.getFullYear(); if (new Date(y, m[2] - 1, +m[1]) < new Date(y, now.getMonth(), now.getDate() - 30)) y++; return `${y}-${pad(m[2])}-${pad(m[1])}`; }
    return '';
  }

  const splitNames = (t) => (t || '')
    .split(/\s*(?:,|;|\/|&|\bet\b|\band\b|\+)\s*/i)
    .map(s => s.trim()).filter(Boolean);

  // Retire « (à confirmer) », « à confirmer », « TBC »…
  function clean(v) {
    const flagged = /a confirmer|a preciser|a definir|a venir|tbc|tbd|to be confirmed|\?\s*$/.test(norm(v));
    // « (vidéo seulement) », « (vide = celui de l'album) », « (lien) » : consignes du modèle, pas des valeurs
    if (/^\s*\([^)]*\)\s*$/.test(v)) return { value: '', flagged: false };
    // « voir crédits par titre ci-dessous », « cf. plus bas » : renvoi, pas une valeur
    if (/^\s*(voir|cf\.?|see)\b/i.test(v) || /ci-?dessous|plus bas|par titre/i.test(v) && !/[,&]/.test(v.replace(/\([^)]*\)/g, ''))) return { value: '', flagged: false };
    const value = v.replace(/\(?\s*(à|a)\s+(confirmer|préciser|preciser|définir|definir|venir)\s*\)?/ig, '').replace(/\(?\s*(tbc|tbd|n\/a)\s*\)?/ig, '').replace(/\s+/g, ' ').trim();
    return { value, flagged };
  }

  // HTML encodé par Outlook (« &#x3a; » = « : »)
  const decode = (t) => (t || '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'");

  const KEYS = [
    ['albumTitle', /^(titre de l'?album|titre album|album|nom de l'?album|titre de l'?ep|projet( \(album ?\/ ?ep\))?|titre du projet)$/],
    ['albumVersion', /^(version de l'?album|version album)$/],
    ['trackNo', /^(n ?° ?(de )?piste|no (de )?piste|numero de piste|n piste|track ?(n ?°|no|number|#)|#)$/],
    ['duration', /^(duree|duration|duree du titre|duree de la piste|temps)$/],
    ['title', /^(titre|title|nom du titre|single|titre du son|titre de la piste)$/],
    ['artists', /^(artistes|artists|interpretes)$/],
    ['artist', /^(artiste principal|artiste|main artist|artist|artiste\(s\)|artiste interprete|interprete principal|interprete)$/],
    ['prodmix', /^(production et ingenierie( du son)?|prod(uction)? (et|&|\/) ?(ingenierie|ingenieur)( du son)?|production et mix(age)?|production (et|&|\/) ?mix ?(\/|et|&)? ?master)$/],
    ['mode', /^(type de sortie|type|format|type de release)$/],
    ['version', /^(version|version title|titre de version)$/],
    ['snippets', /^(durees?( des (snippets?|extraits?))?|snippets?|extraits?|durees? snippets?)$/],
    ['videoCredit', /^((credits? )?video (producer|director)\s*(\/|et|&|-|and)\s*(video )?(director|producer)|credits? video|realisateur\s*(\/|et|&)\s*producteur( video)?|producteur( video)?\s*(\/|et|&)\s*realisateur)$/],
    ['videoDirector', /^(video director|director|realisateur (du clip|video|de la video)|realisation( du clip)?)$/],
    ['videoProducer', /^(video producer|producteur (video|du clip|de la video)|production (video|du clip))$/],
    ['videoCategory', /^(categorie( video| du clip)?|category|type de video)$/],
    ['realisateur', /^(realisateurs?)$/],
    ['audioIsrc', /^(isrc audio( a rattacher| associe| lie| de la piste)?|isrc (de la )?piste( audio)?|isrc a rattacher|isrc du son|isrc audio associe)$/],
    ['videoIsrc', /^(isrc (video|clip|du clip|de la video))$/],
    ['producers', /^(producteurs?|prod|producers?|beatmakers?|arrangeurs?)$/],
    ['feats', /^(featuring|feat|feats|ft|artiste invite|artistes invites|invite\(s\)|featured artist)s?$/],
    ['date', /^(date de sortie|sortie|release date|date)$/],
    ['writers', /^(auteurs?|auteurs? compositeurs?|auteurs?\s*[\/&-]\s*compositeurs?|auteur-compositeur|compositeurs?|paroles et musique|paroles|paroliers?|writers?|songwriters?|composers?|ecriture|composition et paroles)$/],
    ['mix', /^(mix ?(&|et|and|\/)? ?master(ing)?|mix|mixage|mastering|master|ingenieur du son|mix\/master)$/],
    ['isrc', /^(isrc)$/],
    ['upc', /^(upc|ean|code barre)$/],
    ['territory', /^(territoires?|territory|zone)$/],
    ['assets', /^(assets|lien des assets|lien des assets \(pochette\)|pochette|liens?|wav|fichiers|lien audio|asset audio|fichier audio|lien du fichier)$/],
    ['label', /^(label)$/],
    ['genre', /^(genre|genre musical|style)$/]
  ];

  // catégories vidéo R2 et version (Version Title) associée
  const VIDEO_CATS = [
    ['Official Music Video', 'Official Music Video', /official|clip|music video|officiel/],
    ['Lyric Video (Vertical)', 'Lyric Video', /lyric.*vertical|vertical.*lyric/],
    ['Lyric Video', 'Lyric Video', /lyric/],
    ['Visualizer', 'Visualizer', /visuali[sz]er/],
    ['Live Performance', 'Live Performance', /live/],
    ['Behind the Scenes', 'Behind The Scenes', /behind|coulisse|making/],
    ['Documentary', 'Documentary', /docu/],
    ['EPK', 'EPK', /epk/],
    ['Interview', 'Interview', /interview/]
  ];
  function videoCategoryOf(v) { const n = norm(v); const hit = VIDEO_CATS.find(c => n === norm(c[0]) || c[2].test(n)); return hit ? hit[0] : ''; }
  const keyOf = (t) => { const k = norm(t).replace(/\s+/g, ' ').replace(/[\s:：]+$/, ''); const hit = KEYS.find(([, re]) => re.test(k)); return hit ? hit[0] : null; };
  const LIST = new Set(['feats', 'writers', 'mix', 'producers', 'artists']);
  const NOTE = /\s*\((?:\d+\s*titres?|tous les titres|production[^)]*|prod[^)]*|ingenierie[^)]*|ingénierie[^)]*|mix[^)]*|beat[^)]*|compo[^)]*|auteur[^)]*|paroles[^)]*|sur [^)]*|titres? [^)]*)\)/gi;

  function put(out, field, rawValue) {
    let { value, flagged } = clean(rawValue);
    if (!value) return;
    if (flagged) out.toConfirm.push(field);
    if (field === 'prodmix') { put(out, 'producers', rawValue); put(out, 'mix', rawValue); return; }
    if (LIST.has(field)) {
      value = value.replace(NOTE, '').trim(); if (!value) return;
      // « 1er prod Shado », « 2e prod Nokuji » → Shado, Nokuji
      const v = value.replace(/^\s*\d+\s*(?:er|ere|re|e|eme|ème|nd|nde)?\s+(?:prod(?:ucteur|uction)?|beat(?:maker)?)?\s*[:\-–]?\s*|^\s*\d+\s*(?:er|ere|re|e|eme|ème|nd|nde)?\s*(?:prod(?:ucteur|uction)?|beat(?:maker)?)\s*[:\-–]?\s*/i, '');
      out[field] = out[field].concat(splitNames(v));
    } else if (field === 'snippets') {
      out.snippets = out.snippets.concat((value.match(/\d{1,2}:\d{2}/g) || []));
    } else if (field === 'date') {
      out.date = out.date || parseDate(value);
    } else if (field === 'audioIsrc' || field === 'videoIsrc') {
      const m = value.match(/[A-Z]{2}-?[A-Z0-9]{3}-?\d{2}-?\d{5}/i);
      out[field] = m ? m[0].replace(/-/g, '').toUpperCase() : '';
    } else if (field === 'videoCredit' || field === 'videoDirector' || field === 'videoProducer' || field === 'realisateur') {
      const v = String(value).replace(/^[-–:\s]+/, '').trim();
      if (field === 'videoCredit') { out.videoDirector = out.videoDirector || v; out.videoProducer = out.videoProducer || v; }
      else out[field] = out[field] || v;
    } else if (field === 'videoCategory') {
      out.videoCategory = videoCategoryOf(value);
    } else if (field === 'isrc') {
      // ISRC fourni (avec ou sans tirets/espaces : GB-2DY-26-14999, GB2DY2614999) ou à générer
      const m = value.match(/[A-Z]{2}[\s-]?[A-Z0-9]{3}[\s-]?\d{2}[\s-]?\d{5}/i);
      out.isrcAuto = !m || /generer|generate|a creer|nouveau/.test(norm(value));
      if (m && !out.isrcAuto) out.isrc = m[0].replace(/[\s-]/g, '').toUpperCase();
    } else if (field === 'duration') {
      const m = value.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
      if (m && !out.duration) out.duration = m[3] !== undefined ? `${+m[1]}:${m[2]}:${m[3]}` : `0:${pad(+m[1])}:${m[2]}`;
    } else if (field === 'trackNo') {
      const m = value.match(/\d+/); if (m && !out.trackNo) out.trackNo = +m[0];
    } else if (field === 'mode') {
      const v = norm(value);
      out.mode = /snippet|extrait/.test(v) ? 'snippet' : /video|clip/.test(v) ? 'video' : /album|ep\b|deluxe/.test(v) ? 'album' : 'single';
      out.type = value;
    } else if (!out[field]) {
      out[field] = value;
    }
  }

  // Une ligne collée depuis le tableau modèle (en-têtes + valeurs séparés par des tabulations)
  function parseTable(text, out) {
    const rows = text.split(/\r?\n/).filter(l => l.includes('\t')).map(l => l.split('\t'));
    const hi = rows.findIndex(r => r.filter(c => keyOf(c)).length >= 3);
    if (hi < 0 || !rows[hi + 1]) return false;
    const head = rows[hi].map(keyOf);
    const row = rows[hi + 1];
    head.forEach((f, i) => { if (f && row[i] && String(row[i]).trim()) put(out, f, String(row[i])); });
    return true;
  }

  function parseMail(text) {
    const out = { snippets: [], title: '', artist: '', feats: [], artists: [], date: '', writers: [], mix: [], producers: [], isrcAuto: true, isrc: '', duration: '', albumTitle: '', albumVersion: '', trackNo: 0, audioIsrc: '', videoIsrc: '', videoDirector: '', videoProducer: '', videoCategory: '', realisateur: '', upc: '', territory: '', label: '', genre: '', version: '', mode: '', type: '', assets: '', toConfirm: [], notes: [] };
    // mise en forme ajoutée par Copilot / ChatGPT / Outlook : **gras**, __gras__, # titres, `code`
    text = decode(text).replace(/\*\*|__|`/g, '').replace(/^\s*#{1,6}\s*/gm, '').replace(/\u00a0/g, ' ');
    if (!parseTable(text, out)) {
      const lines = text.split(/\r?\n/);
      let block = null;   // titre seul sur sa ligne (« Artistes », « Beatmaker »…) : les lignes suivantes sont ses valeurs
      for (const raw of lines) {
        const line = raw.replace(/^\s*[-•*▪◦]\s*/, '').trim();
        if (!line) { block = null; continue; }
        const m = line.match(/^([^:：]{2,40}?)\s*[:：]\s*(.*)$/);
        const f = m ? keyOf(m[1]) : null;
        if (f) { if (m[2].trim()) { put(out, f, m[2]); block = LIST.has(f) ? f : null; } else block = f; continue; }
        const alone = keyOf(line);
        if (alone) { block = alone; continue; }
        // « Mix master Shado » sans deux-points
        const mm = line.match(/^(mix\s*(?:&|et|\/)?\s*master(?:ing)?|mixage|mastering|mix)\s+(.+)$/i);
        if (mm) { put(out, 'mix', mm[2].replace(/^[\s:：-]+/, '')); continue; }
        const pm = line.match(/^(?:\d+\s*(?:er|e|eme|ème)?\s*)?(?:prod(?:ucteur|uction)?|beatmaker)\s+(.+)$/i);
        if (pm) { put(out, 'producers', pm[1]); continue; }
        if (block) put(out, block, line);
      }
    }
    // Objet du mail : « MISE EN DISTRIBUTION – ARTISTE – TITRE – SORTIE LE 11/11/2026 »
    const subj = text.match(/mise en (?:distribution|ligne)\s*[–-]\s*([^–\n-]+?)\s*[–-]\s*([^–\n]+?)\s*[–-]\s*sortie le\s*([0-9\/.\-]+)/i);
    if (subj) {
      if (!out.artist) out.artist = subj[1].trim();
      if (!out.title) out.title = subj[2].trim();
      if (!out.date) out.date = parseDate(subj[3]);
    }
    // Nom de dossier / objet : « 20261212-SINDIKA - ZRAI - TRK - DIDI B - TEAM PAIYA : SKELELU »
    const folder = text.match(/(\d{4})(\d{2})(\d{2})\s*-\s*([^:\n]+?)\s*:\s*([^\n]+)/);
    let order = [];
    if (folder) {
      if (!out.date) out.date = `${folder[1]}-${folder[2]}-${folder[3]}`;
      order = folder[4].split(/\s+-\s+/).map(s => s.trim()).filter(Boolean);
      if (!out.title) out.title = folder[5].replace(/\s*[-–]\s*(?:sortie|release).*$/i, '').trim();
    }
    // Liste « Artistes » sans artiste principal : l'ordre du nom de dossier fait foi, sinon le premier de la liste
    if (!out.artist && (out.artists.length || order.length)) {
      const list = out.artists.length ? out.artists : order;
      const key = (s) => norm(s).replace(/[^a-z0-9]/g, '');
      let main = list[0];
      if (order.length) { const o = list.find(a => key(a) === key(order[0])); main = o || order[0]; }
      else out.toConfirm.push('artist');
      out.artist = main;
      out.feats = out.feats.concat(list.filter(a => key(a) !== key(main)));
      out.notes.push(`artiste principal pris ${order.length ? 'dans le nom du dossier' : 'en premier de la liste'} : ${main}`);
    }
    // « feat. X » collé au nom de l'artiste
    const f = out.artist.match(/^(.+?)\s+(?:feat\.?|ft\.?|featuring|x)\s+(.+)$/i);
    if (f) { out.artist = f[1].trim(); out.feats = out.feats.concat(splitNames(f[2])); }
    const uniq = (a) => { const seen = new Set(); return a.filter(x => { const k = norm(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
    out.feats = uniq(out.feats); out.writers = uniq(out.writers); out.mix = uniq(out.mix); out.producers = uniq(out.producers);
    // vidéo : dès qu'un champ propre à la vidéo est là, ce n'est pas un single
    const vidField = !!(out.audioIsrc || out.videoIsrc || out.videoDirector || out.videoProducer || out.videoCategory);
    if (vidField && out.mode !== 'snippet') out.mode = 'video';
    if (out.mode === 'video') {
      if (out.realisateur && !out.videoDirector) out.videoDirector = out.realisateur;
      if (!out.audioIsrc && out.isrc && !out.videoIsrc) out.audioIsrc = out.isrc; // « ISRC : … » seul dans un mail vidéo = la piste audio
      if (!out.videoCategory && out.version) out.videoCategory = videoCategoryOf(out.version);
    } else if (out.realisateur) out.producers = uniq(out.producers.concat(splitNames(out.realisateur)));
    if (out.mode === 'snippet' && !out.snippets.length && out.duration) out.snippets = [out.duration.replace(/^0:0?/, '')];
    if (out.albumTitle && !out.mode) out.mode = 'album';
    if (!out.writers.length && out.mode !== 'video' && out.mode !== 'album') out.toConfirm.push('writers');
    // « Artiste principal : DIBY PROD » alors que c'est le label
    const k2 = (x) => norm(x).replace(/[^a-z0-9]/g, '').replace(/prod(uction)?s?$/, '');
    if (out.artist && out.label && k2(out.artist) === k2(out.label)) { out.toConfirm.push('artist'); out.notes.push(`l’artiste principal « ${out.artist} » est le nom du label : mets le vrai artiste`); }
    out.toConfirm = [...new Set(out.toConfirm)];
    return out;
  }

  // ---------- Album : une release + une liste de pistes ----------
  // Mail : informations communes, puis « PISTE 01 », « PISTE 02 »… (une section par piste, sans limite de nombre)
  // Tableau : une ligne par piste (en-têtes + lignes), les colonnes communes sont lues sur la 1re ligne.
  const TRACK_MARK = /^\s*(?:[-•*#]+\s*)?(?:piste|track|trk|titre|morceau)\s*(?:n\s*°|no\.?|#)?\s*0*(\d{1,3})\b\s*[:\-–.)]?\s*(.*)$/i;
  const trackOf = (p, no, inline) => ({
    no, title: p.title || inline || '', version: p.version || '', artist: p.artist || '', feats: p.feats || [],
    writers: p.writers || [], producers: p.producers || [], mix: p.mix || [], genre: p.genre || '',
    isrc: p.isrcAuto === false ? p.isrc : '', duration: p.duration || '', assets: p.assets || ''
  });
  function parseAlbum(text) {
    const clean0 = decode(text).replace(/\*\*|__|`/g, '').replace(/\u00a0/g, ' ');
    // tableau à plusieurs lignes
    const rows = clean0.split(/\r?\n/).filter(l => l.includes('\t')).map(l => l.split('\t'));
    const hi = rows.findIndex(r => r.filter(c => keyOf(c)).length >= 3);
    if (hi >= 0 && rows.length - hi - 1 >= 2) {
      const head = rows[hi].map(keyOf);
      const data = rows.slice(hi + 1).filter(r => r.some(c => String(c).trim()));
      const hasAlbumCol = head.includes('albumTitle') || head.includes('trackNo');
      const firstMode = (() => { const i = head.indexOf('mode'); return i >= 0 ? norm(data[0][i] || '') : ''; })();
      if (hasAlbumCol || /album|ep\b/.test(firstMode)) {
        const tsv = (r) => rows[hi].join('\t') + '\n' + r.join('\t');
        const common = parseMail(tsv(data[0]));
        const tracks = data.map((r, i) => { const p = parseMail(tsv(r)); return trackOf(p, p.trackNo || i + 1, ''); }).sort((a, b) => a.no - b.no);
        return finishAlbum(common, tracks);
      }
    }
    const lines = clean0.split(/\r?\n/);
    const marks = [];
    lines.forEach((l, i) => { const m = l.replace(/^\s*#{1,6}\s*/, '').match(TRACK_MARK); if (m && !/[:：]/.test(l.split(m[1])[0])) marks.push({ i, no: +m[1], inline: (m[2] || '').replace(/^[:\-–\s]+/, '').trim() }); });
    // « 01 — Question bête » (sections numérotées sans le mot PISTE), si le mail est un album/EP ou annonce des crédits par titre
    if (!marks.length) {
      const NUM = /^\s*(?:piste\s*|track\s*)?0*(\d{1,3})\s*[—–\-.)]\s+(\S.{0,120})$/i;
      const ISRC = /[A-Z]{2}[\s-]?[A-Z0-9]{3}[\s-]?\d{2}[\s-]?\d{5}/i;
      const nm = [];
      lines.forEach((l, i) => {
        const m = l.replace(/^\s*[-•*#]+\s*/, '').trim().match(NUM); if (!m) return;
        let rest = m[2].trim(), isrc = '', dur = '';
        // « TITRE : ISRC », « TITRE – ISRC – 3:12 », « TITRE (ISRC) »
        const ci = rest.search(/\s*[:：]\s*/);
        if (ci > 0) {
          const after = rest.slice(ci).replace(/^\s*[:：]\s*/, '');
          if (keyOf(rest.slice(0, ci))) return;            // « 1. Titre : … » = un champ, pas une piste
          const im = after.match(ISRC), dm = after.match(/\b(\d{1,2}:\d{2})\b/);
          if (im || dm || !after.trim()) { isrc = im ? im[0].replace(/[\s-]/g, '').toUpperCase() : ''; dur = dm ? dm[1] : ''; rest = rest.slice(0, ci); }
        } else {
          const im = rest.match(ISRC);
          if (im) { isrc = im[0].replace(/[\s-]/g, '').toUpperCase(); rest = rest.replace(im[0], ''); }
          const dm = rest.match(/\b(\d{1,2}:\d{2})\b/); if (dm) { dur = dm[1]; rest = rest.replace(dm[0], ''); }
        }
        rest = rest.replace(/[\s\-–—|()\[\]]+$/, '').replace(/\(\s*\)/g, '').trim();
        if (rest) nm.push({ i, no: +m[1], inline: rest, isrc, dur });
      });
      const seq = new Set(nm.map(m => m.no)).size >= 2;  // numéros répétés permis (liste des titres puis crédits par titre)
      const albumish = /\balbum\b|\bep\b|cr[ée]dits par titre|tracklist|track list|liste des titres|\btitres\b/i.test(clean0);
      if (seq && albumish) nm.forEach(m => marks.push(m));
    }
    if (!marks.length) return null;
    const common = parseMail(lines.slice(0, marks[0].i).join('\n'));
    const tracks0 = marks.map((mk, k) => {
      const end = k + 1 < marks.length ? marks[k + 1].i : lines.length;
      // le corps d'une piste s'arrête à une ligne vide suivie d'un titre de section (« CRÉDITS PAR TITRE »)
      let stop = end; for (let j = mk.i + 1; j < end; j++) if (!lines[j].trim() && lines[j + 1] && /^[^:：a-z]{4,}$/.test(lines[j + 1].trim()) && !keyOf(lines[j + 1])) { stop = j; break; }
      const p = parseMail(lines.slice(mk.i + 1, stop).join('\n'));
      const inline = keyOf((mk.inline.split(/[:：]/)[0] || '')) ? '' : mk.inline;
      const t = trackOf(p, mk.no, inline);
      if (mk.isrc && !t.isrc) t.isrc = mk.isrc;
      if (mk.dur && !t.duration) { const d = mk.dur.split(':'); t.duration = `0:${pad(+d[0])}:${d[1]}`; }
      return t;
    });
    // même numéro deux fois (liste des titres + crédits par titre) : une seule piste
    const tracks = [];
    for (const t of tracks0) {
      const o = tracks.find(x => x.no === t.no);
      if (!o) { tracks.push(t); continue; }
      for (const k of Object.keys(t)) { if (Array.isArray(t[k])) { if (!o[k].length) o[k] = t[k]; } else if (!o[k] && t[k]) o[k] = t[k]; }
    }
    return finishAlbum(common, tracks);
  }
  function finishAlbum(common, tracks) {
    common.mode = 'album';
    common.title = common.albumTitle || common.title;
    common.version = common.albumVersion || (common.albumTitle ? '' : common.version);
    // « Artiste interprète » d'une piste = l'artiste de l'album : vide (= celui de l'album)
    tracks.forEach(t => { if (t.artist && norm(t.artist) === norm(common.artist)) t.artist = ''; });
    // crédits donnés une fois pour tout l'album : chaque piste sans crédit propre les reprend
    for (const k of ['writers', 'producers', 'mix']) if ((common[k] || []).length) tracks.forEach(t => { if (!t[k].length) t[k] = common[k].slice(); });
    common.tracks = tracks;
    common.toConfirm = common.toConfirm.filter(k => k !== 'writers');
    return common;
  }
  function albumProblems(job) {
    const errs = [];
    if (!job.title) errs.push({ track: 0, msg: 'titre de l’album manquant' });
    if (!job.artist) errs.push({ track: 0, msg: 'artiste principal manquant' });
    if (!job.date) errs.push({ track: 0, msg: 'date de sortie manquante' });
    const tr = job.tracks || [];
    if (!tr.length) errs.push({ track: 0, msg: 'aucune piste' });
    const seen = new Set();
    tr.forEach((t, i) => {
      const n = i + 1;
      if (!t.title) errs.push({ track: n, msg: 'titre manquant' });
      if (!t.duration) errs.push({ track: n, msg: 'durée manquante' });
      if (t.isrc && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(t.isrc)) errs.push({ track: n, msg: `ISRC « ${t.isrc} » invalide` });
      if (t.isrc && seen.has(t.isrc)) errs.push({ track: n, msg: `ISRC ${t.isrc} déjà utilisé par une autre piste` });
      if (t.isrc) seen.add(t.isrc);
      const k = norm(t.title) + '|' + norm(t.version);
      if (t.title && tr.findIndex(x => norm(x.title) + '|' + norm(x.version) === k) !== i) errs.push({ track: n, msg: 'même titre et version qu’une autre piste' });
    });
    return errs;
  }
  // Modèle de mail album : une section commune, puis une section par piste
  function albumModel(n) {
    const head = `MISE EN LIGNE – ARTISTE PRINCIPAL – TITRE DE L'ALBUM – SORTIE LE JJ/MM/AAAA

Type de sortie : Album
Date de sortie : JJ/MM/AAAA
Artiste principal :
Titre de l'album :
Version de l'album :
Genre :
Label :
Territoire : Monde
UPC : à générer
Pochette : (lien)
`;
    const piste = (k) => `
PISTE ${String(k).padStart(2, '0')}
Titre :
Version :
Artiste principal : (vide = celui de l'album)
Featuring :
Auteurs :
Compositeurs :
Producteurs :
Mix / Master :
Genre : (vide = celui de l'album)
ISRC : à générer
Durée : M:SS
Lien audio :
`;
    return head + Array.from({ length: n }, (_, i) => piste(i + 1)).join('');
  }

  // Durée d'un WAV en secondes, lue dans l'en-tête (le fichier n'est jamais envoyé)
  async function wavDuration(file) {
    const read = async (start, len) => new DataView(await file.slice(start, start + len).arrayBuffer());
    const head = await read(0, 12);
    const tag = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
    if (tag(head, 0) !== 'RIFF' || tag(head, 8) !== 'WAVE') throw new Error('pas un WAV');
    let pos = 12, byteRate = 0, dataSize = 0;
    while (pos + 8 <= file.size && !(byteRate && dataSize)) {
      const ch = await read(pos, 8);
      const id = tag(ch, 0), size = ch.getUint32(4, true);
      if (id === 'fmt ') byteRate = (await read(pos + 8, 16)).getUint32(8, true);
      if (id === 'data') dataSize = size === 0xFFFFFFFF ? file.size - pos - 8 : size;
      pos += 8 + size + (size % 2);
    }
    if (!byteRate || !dataSize) throw new Error('en-tête WAV incomplet');
    return dataSize / byteRate;
  }

  const fmtDuration = (sec) => {
    const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
  };

  const api = { VIDEO_CATS, videoCategoryOf, parseMail, parseAlbum, albumProblems, albumModel, parseDate, wavDuration, fmtDuration, splitNames };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.R2Parse = api;
})(typeof window !== 'undefined' ? window : globalThis);
