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
  // Le skin M8 peut s'allumer / s'éteindre après coup : on se réaligne.
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin'] });
  // La synchro serveur des clés durables peut rapporter le choix d'un autre PC.
  window.addEventListener('load', () => {
    if (typeof _userDataSyncPromise !== 'undefined' && _userDataSyncPromise && _userDataSyncPromise.then) {
      _userDataSyncPromise.then(apply, () => {});
    }
  });
})();
