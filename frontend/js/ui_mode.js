// ═══════════════════════════════════════════════════════════════════════
// APPARENCE : Classique (par défaut) ou Pro (css/skin_pro.css)
// ═══════════════════════════════════════════════════════════════════════
// Clé `allure_ui` = 'pro' (durable : suit le compte d'un PC à l'autre) ; absente =
// apparence Classique. Pro pose html[data-ui="pro"]. Le skin M8 (skins.js) prime :
// tant qu'il est actif, Pro n'est pas appliqué. Les thèmes de saison sont écartés
// en Pro (themes.js lit isProUi). Chargé dans <head> après skins.js.
(function () {
  const LS_KEY = 'allure_ui';
  const LS_PHOTOS = 'allure_ui_photos'; // '1' = garder les photos de fond en apparence Pro
  const read = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };

  function wanted() { return read(LS_KEY) === 'pro'; }
  function active() { return wanted() && !(typeof isSkinActive === 'function' && isSkinActive()); }
  window.isProUi = active;

  function photosWanted() { return read(LS_PHOTOS) === '1'; }

  function render() {
    const ph = document.getElementById('ui-photos-check');
    if (ph) { ph.checked = photosWanted(); ph.disabled = !wanted(); ph.closest('.ui-photos-row')?.classList.toggle('is-off', !wanted()); }
    document.querySelectorAll('#ui-mode-card .ui-opt').forEach(b => {
      b.classList.toggle('on', (b.dataset.mode === 'pro') === wanted());
    });
    const note = document.getElementById('ui-mode-note');
    if (note) note.hidden = !(wanted() && !active());
  }

  function apply() {
    const root = document.documentElement;
    const was = root.dataset.ui === 'pro';
    if (active()) root.dataset.ui = 'pro'; else delete root.dataset.ui;
    if (active() && photosWanted()) root.dataset.uiPhotos = '1'; else delete root.dataset.uiPhotos;
    render();
    // La saison s'efface en Pro et revient en Classique.
    if ((root.dataset.ui === 'pro') !== was && typeof applySeason === 'function') applySeason();
  }

  window.setUiMode = function (mode) {
    try {
      if (mode === 'pro') localStorage.setItem(LS_KEY, 'pro');
      else localStorage.removeItem(LS_KEY);
    } catch (e) { /* silencieux */ }
    apply();
  };

  window.setUiPhotos = function (on) {
    try {
      if (on) localStorage.setItem(LS_PHOTOS, '1');
      else localStorage.removeItem(LS_PHOTOS);
    } catch (e) { /* silencieux */ }
    apply();
  };

  // Attribut posé tout de suite (avant le premier rendu) : pas de flash.
  if (active()) {
    document.documentElement.dataset.ui = 'pro';
    if (photosWanted()) document.documentElement.dataset.uiPhotos = '1';
  }

  document.addEventListener('DOMContentLoaded', apply);
  window.addEventListener('durable-sync-restored', apply);
  // Le skin M8 peut s'allumer / s'éteindre après coup : on se réaligne.
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin'] });
  // La synchro serveur des clés durables peut rapporter le choix d'un autre PC.
  window.addEventListener('load', () => {
    if (typeof _userDataSyncPromise !== 'undefined' && _userDataSyncPromise && _userDataSyncPromise.then) {
      _userDataSyncPromise.then(apply, () => {});
    }
  });
})();

// ═══ Profil (apparence Pro) : Apparence / Thème de saison / Applications connectées s'ouvrent en modale ═══
(function () {
  let open = null, backdrop = null;
  function close() {
    if (open) open.classList.remove('pro-panel-open');
    open = null;
    if (backdrop) { backdrop.remove(); backdrop = null; }
    document.removeEventListener('keydown', onKey);
  }
  function onKey(e) { if (e.key === 'Escape') close(); }
  window.openProfilePanel = function (id) {
    const card = document.getElementById(id);
    if (!card) return;
    close();
    backdrop = document.createElement('div');
    backdrop.className = 'pro-panel-backdrop';
    // Dans la page (même contexte d'empilement que la carte), sinon le voile passe par-dessus et la modale est grisée
    (document.getElementById("page-profile") || document.body).appendChild(backdrop);
    if (typeof attachBackdropClose === 'function') attachBackdropClose(backdrop, close);
    else backdrop.addEventListener('click', close);
    card.classList.add('pro-panel-open');
    if (!card.querySelector('.pro-panel-x')) {
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'pro-panel-x'; x.setAttribute('aria-label', 'Fermer'); x.textContent = '✕';
      x.addEventListener('click', close);
      (card.querySelector('.card-header') || card).appendChild(x);
    }
    open = card;
    document.addEventListener('keydown', onKey);
  };
  window.closeProfilePanel = close;

  // État résumé dans « Mes informations » : Garmin connecté ou non, bouton Thème de saison seulement s'il y a un thème
  function sync() {
    const st = document.getElementById('app-garmin-status');
    const tag = document.getElementById('pro-app-state');
    if (st && tag) {
      const ok = /connect/i.test(st.textContent) && !/non/i.test(st.textContent);
      tag.textContent = ok ? 'Garmin connecté ✓' : 'Garmin à connecter';
      tag.className = ok ? 'ok' : 'warn';
    }
    const card = document.getElementById('season-pref-card');
    const link = document.getElementById('pro-season-link');
    if (link && card && !open) link.hidden = card.hidden;
  }
  document.addEventListener('DOMContentLoaded', () => {
    sync();
    const st = document.getElementById('app-garmin-status');
    if (st) new MutationObserver(sync).observe(st, { childList: true, characterData: true, subtree: true });
    const card = document.getElementById('season-pref-card');
    if (card) new MutationObserver(sync).observe(card, { attributes: true, attributeFilter: ['hidden'] });
  });
})();
