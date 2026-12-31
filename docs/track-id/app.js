(() => {
  const apiBase = String(window.TRACK_ID_API_BASE || "").replace(/\/$/, "");
  const form = document.querySelector("#release-form");
  const type = document.querySelector("#release-type");
  const tracks = document.querySelector("#tracks");
  const freeSection = document.querySelector("#free-section");
  const trackSection = document.querySelector("#track-section");
  const titleWrap = document.querySelector("#release-title-wrap");
  const versionWrap = document.querySelector("#release-version-wrap");
  const addButton = document.querySelector("#add-track");
  const message = document.querySelector("#form-message");
  const submitButton = document.querySelector("#submit-button");
  const template = document.querySelector("#track-template");

  function addTrack(values = {}) {
    const node = template.content.firstElementChild.cloneNode(true);
    for (const [key, value] of Object.entries(values)) {
      const field = node.querySelector('[data-field="' + key + '"]');
      if (field) field.value = value;
    }
    node.querySelector(".remove-track").addEventListener("click", () => {
      if (tracks.children.length > 1) { node.remove(); updateTracks(); }
    });
    tracks.append(node);
    updateTracks();
  }
  function updateTracks() {
    [...tracks.children].forEach((card, index) => {
      card.querySelector(".track-number").textContent = String(index + 1).padStart(2, "0");
      const remove = card.querySelector(".remove-track");
      remove.disabled = tracks.children.length <= 1;
      remove.style.visibility = tracks.children.length <= 1 ? "hidden" : "visible";
    });
  }
  function updateType() {
    const value = type.value;
    const isAlbum = value === "album" || value === "ep";
    const isFree = value === "free";
    titleWrap.hidden = !isAlbum;
    versionWrap.hidden = !isAlbum;
    document.querySelector("#release-title").required = isAlbum;\n    document.querySelector("[name=\\"coverUrl\\"]").required = isAlbum;
    trackSection.hidden = isFree;
    freeSection.hidden = !isFree;
    document.querySelector('[name="freeDetails"]').required = isFree;
    addButton.hidden = value === "single";
    document.querySelector("#track-heading").textContent = value === "single" ? "La piste" : "La tracklist";
    document.querySelector("#track-sub").textContent = value === "single" ? "Un single correspond à une piste." : "Ajoute les pistes dans l’ordre final de la sortie.";
    const cards = [...tracks.children];
    if (value === "single" && cards.length > 1) cards.slice(1).forEach(card => card.remove());
    if (!tracks.children.length && !isFree) addTrack();
  }
  type.addEventListener("change", updateType);
  addButton.addEventListener("click", () => {
    if (tracks.children.length >= 60) return;
    addTrack();
    tracks.lastElementChild.scrollIntoView({behavior:"smooth",block:"center"});
  });
  addTrack();
  updateType();

  function splitNames(value) {
    return String(value || "").split(/[;,\n]+/).map(x => x.trim()).filter(Boolean);
  }
  function getTrack(card) {
    const result = {};
    card.querySelectorAll("[data-field]").forEach(field => result[field.dataset.field] = field.value.trim());
    return result;
  }
  function buildPayload() {
    const data = new FormData(form);
    const releaseType = data.get("releaseType");
    return {
      releaseType,
      releaseTitle: String(data.get("releaseTitle") || "").trim(),
      releaseVersion: String(data.get("releaseVersion") || "").trim(),
      releaseDate: String(data.get("releaseDate") || ""),
      primaryArtist: String(data.get("primaryArtist") || "").trim(),
      genre: String(data.get("genre") || "").trim(),
      label: String(data.get("label") || "").trim(),
      territory: String(data.get("territory") || "Monde").trim(),
      upc: String(data.get("upc") || "").trim(),
      coverUrl: String(data.get("coverUrl") || "").trim(),
      commonCredits: {
        writers: splitNames(data.get("commonWriters")),
        composers: splitNames(data.get("commonComposers")),
        producers: splitNames(data.get("commonProducers")),
        mix: splitNames(data.get("commonMix"))
      },
      tracks: releaseType === "free" ? [] : [...tracks.children].map(getTrack),
      freeDetails: String(data.get("freeDetails") || "").trim(),
      contactName: String(data.get("contactName") || "").trim(),
      contactEmail: String(data.get("contactEmail") || "").trim(),
      notes: String(data.get("notes") || "").trim(),
      honeypot: String(data.get("website") || "")
    };
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    message.className = "form-message";
    message.textContent = "";
    if (!form.reportValidity()) return;
    if (!apiBase || apiBase.includes("REPLACE_WITH")) {
      message.classList.add("error");
      message.textContent = "Le service Track ID n’est pas encore raccordé. La page sera activée après le déploiement du serveur.";
      return;
    }
    submitButton.disabled = true;
    submitButton.textContent = "Envoi en cours…";
    try {
      const response = await fetch(apiBase + "/api/submissions", {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify(buildPayload())
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "L’envoi n’a pas abouti.");
      form.reset();
      tracks.replaceChildren();
      addTrack();
      updateType();
      message.classList.add("success");
      message.textContent = "Demande enregistrée dans Track ID — référence " + result.id + ".";
    } catch (error) {
      message.classList.add("error");
      message.textContent = error.message || "Impossible de joindre Track ID. Réessaie dans un instant.";
    } finally {
      submitButton.disabled = false;
      submitButton.innerHTML = 'Envoyer la release <span>→</span>';
    }
  });
})();