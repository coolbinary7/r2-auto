const STATUSES = new Set(["new", "in_progress", "done"]);
const MAX_BODY_BYTES = 100_000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = env.PUBLIC_ORIGIN || "https://coolbinary7.github.io";
    const cors = {
      "Access-Control-Allow-Origin": origin === allowedOrigin ? origin : allowedOrigin,
      "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Authorization",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    };
    if (request.method === "OPTIONS") return new Response(null, {status: 204, headers: cors});
    const respond = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
      status, headers: {...cors, "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store", ...extra}
    });
    try {
      if (url.pathname === "/api/health" && request.method === "GET") return respond({ok:true});
      if (url.pathname === "/api/submissions" && request.method === "POST") {
        if (origin && origin !== allowedOrigin) return respond({error:"Origine non autorisée."}, 403);
        const body = await readJson(request);
        if (body.honeypot) return respond({id:"received"});
        const payload = validateSubmission(body);
        const id = crypto.randomUUID();
        const createdAt = new Date().toISOString();
        const title = payload.releaseType === "single" ? payload.tracks[0].title : (payload.releaseType === "free" ? "Free — " + payload.primaryArtist : payload.releaseTitle);
        const mail = formatAutoR2(payload);
        await env.DB.prepare("INSERT INTO submissions (id, created_at, updated_at, status, release_type, release_title, primary_artist, release_date, contact_name, contact_email, payload_json, auto_r2_text, email_status) VALUES (?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, 'pending')")
          .bind(id, createdAt, createdAt, payload.releaseType, title, payload.primaryArtist, payload.releaseDate, payload.contactName, payload.contactEmail, JSON.stringify(payload), mail)
          .run();
        const emailStatus = await notify(env, {id, title, payload});
        await env.DB.prepare("UPDATE submissions SET email_status=? WHERE id=?").bind(emailStatus, id).run();
        return respond({id, emailStatus}, 201);
      }
      if (url.pathname === "/api/admin/login" && request.method === "POST") {
        const body = await readJson(request);
        if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) return respond({error:"Connexion interne non configurée."}, 503);
        if (String(body.password || "") !== env.ADMIN_PASSWORD) return respond({error:"Mot de passe incorrect."}, 401);
        const token = await createToken(env.SESSION_SECRET);
        return respond({token});
      }
      if (url.pathname === "/api/admin/submissions" && request.method === "GET") {
        if (!await authorized(request, env)) return respond({error:"Session expirée. Reconnecte-toi."}, 401);
        const result = await env.DB.prepare("SELECT id, created_at, status, release_type, release_title, primary_artist, release_date, contact_name, contact_email, payload_json, auto_r2_text, email_status FROM submissions ORDER BY created_at DESC LIMIT 500").all();
        return respond({submissions:(result.results || []).map(row => ({
          ...row, payload: safeParse(row.payload_json), payload_json: undefined
        }))});
      }
      const match = url.pathname.match(/^\/api\/admin\/submissions\/([a-f0-9-]+)$/i);
      if (match && request.method === "PATCH") {
        if (!await authorized(request, env)) return respond({error:"Session expirée. Reconnecte-toi."}, 401);
        const body = await readJson(request);
        if (!STATUSES.has(body.status)) return respond({error:"État invalide."}, 400);
        const result = await env.DB.prepare("UPDATE submissions SET status=?, updated_at=? WHERE id=?").bind(body.status, new Date().toISOString(), match[1]).run();
        if (!result.meta?.changes) return respond({error:"Demande introuvable."}, 404);
        return respond({ok:true});
      }
      return respond({error:"Route introuvable."}, 404);
    } catch (error) {
      const status = Number(error.status) || 500;
      return respond({error:error.message || "Erreur Track ID."}, status);
    }
  }
};

async function readJson(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BODY_BYTES) throw httpError("Demande trop volumineuse.", 413);
  let raw;
  try { raw = await request.text(); } catch { throw httpError("Corps de demande illisible.", 400); }
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) throw httpError("Demande trop volumineuse.", 413);
  let value;
  try { value = JSON.parse(raw); } catch { throw httpError("Données JSON invalides.", 400); }
  return value && typeof value === "object" ? value : {};
}

function validateSubmission(input) {
  const releaseType = String(input.releaseType || "");
  if (!["single","ep","album","free"].includes(releaseType)) throw httpError("Type de sortie invalide.", 400);
  const primaryArtist = clean(input.primaryArtist, 160);
  const releaseDate = String(input.releaseDate || "");
  if (!primaryArtist) throw httpError("L’artiste principal est obligatoire.", 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDate) || Number.isNaN(Date.parse(releaseDate))) throw httpError("Date de sortie invalide.", 400);
  const contactName = clean(input.contactName, 120);
  const contactEmail = clean(input.contactEmail, 254).toLowerCase();
  if (!contactName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) throw httpError("Nom et e-mail de contact requis.", 400);
  const releaseTitle = clean(input.releaseTitle, 180);
  if (["ep","album"].includes(releaseType) && !releaseTitle) throw httpError("Le titre de la sortie est obligatoire.", 400);
  if (releaseType === "free" && !clean(input.freeDetails, 2000)) throw httpError("Ajoute une précision pour la sortie Free.", 400);
  const tracks = Array.isArray(input.tracks) ? input.tracks.slice(0,60).map((track,index) => {
    const title = clean(track.title, 180);
    const audioUrl = safeUrl(track.audioUrl, "Lien audio");
    if (!title || !audioUrl) throw httpError("Chaque piste doit avoir un titre et un lien audio.", 400);
    return {
      title, version:clean(track.version,120), artist:clean(track.artist,160),
      featuring:clean(track.featuring,500), writers:clean(track.writers,500), composers:clean(track.composers,500),
      producers:clean(track.producers,500), mix:clean(track.mix,500), genre:clean(track.genre,100),
      isrc:clean(track.isrc,20).toUpperCase(), duration:clean(track.duration,10), audioUrl
    };
  }) : [];
  if (releaseType === "single" && tracks.length !== 1) throw httpError("Un single doit contenir une seule piste.", 400);
  if (["album","ep"].includes(releaseType) && tracks.length < 1) throw httpError("Ajoute au moins une piste.", 400);
  if (releaseType === "free" && tracks.length) throw httpError("Le parcours Free doit être précisé avant l’ajout de pistes.", 400);
  const common = input.commonCredits || {};
  return {
    releaseType, releaseTitle, releaseVersion:clean(input.releaseVersion,120), releaseDate, primaryArtist,
    genre:clean(input.genre,100), label:clean(input.label,120), territory:clean(input.territory,100) || "Monde",
    upc:clean(input.upc,20), coverUrl:optionalUrl(input.coverUrl, "Lien de la cover"),
    commonCredits:{writers:clean(common.writers,500),composers:clean(common.composers,500),producers:clean(common.producers,500),mix:clean(common.mix,500)},
    tracks, freeDetails:clean(input.freeDetails,2000), contactName, contactEmail, notes:clean(input.notes,2000)
  };
}

function formatAutoR2(data) {
  if (data.releaseType === "free") return "";
  const date = data.releaseDate.split("-").reverse().join("/");
  const common = data.commonCredits || {};
  const credit = (track,key) => track[key] || common[key] || "";
  if (data.releaseType === "single") {
    const track = data.tracks[0];
    const title = track.title;
    const artist = track.artist || data.primaryArtist;
    return [
      "MISE EN LIGNE – " + artist + " – " + title + " – SORTIE LE " + date, "",
      "Type de sortie : Single", "Date de sortie : " + date, "Artiste principal : " + artist,
      "Featuring : " + track.featuring, "Titre : " + title, "Version : " + track.version,
      "Auteurs : " + credit(track,"writers"), "Compositeurs : " + credit(track,"composers"),
      "Producteurs : " + credit(track,"producers"), "Mix / Master : " + credit(track,"mix"),
      "Genre : " + (track.genre || data.genre), "Label : " + data.label, "Territoire : " + data.territory,
      "UPC : " + (data.upc || "à générer"), "ISRC : " + (track.isrc || "à générer"),
      "Assets : " + track.audioUrl, data.coverUrl ? "Cover URL : " + data.coverUrl : ""
    ].filter(Boolean).join("\n");
  }
  const releaseTitle = data.releaseTitle;
  const typeLabel = data.releaseType === "ep" ? "EP" : "Album";
  const out = [
    "MISE EN LIGNE – " + data.primaryArtist + " – " + releaseTitle + " – SORTIE LE " + date, "",
    "Type de sortie : " + typeLabel, "Date de sortie : " + date, "Artiste principal : " + data.primaryArtist,
    "Titre de l'album : " + releaseTitle, "Version de l'album : " + data.releaseVersion,
    "Genre : " + data.genre, "Label : " + data.label, "Territoire : " + data.territory,
    "UPC : " + (data.upc || "à générer"), "Pochette : " + (data.coverUrl || ""),
    "Auteurs : " + common.writers, "Compositeurs : " + common.composers,
    "Producteurs : " + common.producers, "Mix / Master : " + common.mix
  ];
  data.tracks.forEach((track,index) => {
    out.push("", "PISTE " + String(index+1).padStart(2,"0"),
      "Titre : " + track.title, "Version : " + track.version,
      "Artiste principal : " + track.artist, "Featuring : " + track.featuring,
      "Auteurs : " + track.writers, "Compositeurs : " + track.composers,
      "Producteurs : " + track.producers, "Mix / Master : " + track.mix,
      "Genre : " + track.genre, "ISRC : " + (track.isrc || "à générer"),
      "Durée : " + track.duration, "Lien audio : " + track.audioUrl);
  });
  return out.join("\n");
}

async function notify(env, {id,title,payload}) {
  if (!env.RESEND_API_KEY || !env.NOTIFICATION_EMAIL || !env.RESEND_FROM) return "not_configured";
  const lines = [
    "Nouvelle demande Track ID", "Référence : " + id, "Sortie : " + title,
    "Type : " + payload.releaseType, "Artiste principal : " + payload.primaryArtist,
    "Date : " + payload.releaseDate, "Contact : " + payload.contactName + " <" + payload.contactEmail + ">",
    "Pistes : " + payload.tracks.length, payload.notes ? "Note : " + payload.notes : ""
  ].filter(Boolean);
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method:"POST",
      headers:{"Authorization":"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json"},
      body:JSON.stringify({from:env.RESEND_FROM,to:[env.NOTIFICATION_EMAIL],subject:"Track ID — "+title,text:lines.join("\n")})
    });
    return response.ok ? "sent" : "failed";
  } catch { return "failed"; }
}

async function createToken(secret) {
  const payload = b64url(JSON.stringify({exp:Date.now()+8*60*60*1000}));
  return payload + "." + await sign(payload,secret);
}
async function authorized(request,env) {
  const header=request.headers.get("Authorization")||"";
  const token=header.startsWith("Bearer ")?header.slice(7):"";
  const parts=token.split(".");
  if(parts.length!==2||!env.SESSION_SECRET)return false;
  try {
    const expected=await sign(parts[0],env.SESSION_SECRET);
    if(!constantTimeEqual(parts[1],expected))return false;
    const payload=JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
    return Number(payload.exp)>Date.now();
  } catch {return false;}
}
async function sign(value,secret) {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const bytes=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(value)));
  return b64url(bytes);
}
function b64url(value) {
  const bytes=typeof value==="string"?new TextEncoder().encode(value):value;
  let binary="";bytes.forEach(byte=>binary+=String.fromCharCode(byte));
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
function unb64url(value) {
  const normalized=value.replace(/-/g,"+").replace(/_/g,"/");
  const binary=atob(normalized+"=".repeat((4-normalized.length%4)%4));
  return Uint8Array.from(binary,char=>char.charCodeAt(0));
}
function constantTimeEqual(a,b) {
  if(a.length!==b.length)return false;
  let difference=0;for(let i=0;i<a.length;i++)difference|=a.charCodeAt(i)^b.charCodeAt(i);
  return difference===0;
}
function clean(value,max) {return String(value||"").trim().slice(0,max);}
function safeUrl(value,label) {
  const result=clean(value,2048);
  if(!result)return "";
  try {const url=new URL(result);if(url.protocol!=="https:"&&url.protocol!=="http:")throw 0;return url.toString();}
  catch {throw httpError(label+" invalide.",400);}
}
function optionalUrl(value,label) {return value?safeUrl(value,label):"";}
function safeParse(value) {try{return JSON.parse(value||"{}");}catch{return {};}}
function httpError(message,status) {const error=new Error(message);error.status=status;return error;}
