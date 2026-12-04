// ============================================================================
// race_calendar.js — page « Calendrier des courses »
// ----------------------------------------------------------------------------
// Recherche dans les courses à venir (région, période, type, distance, texte) puis modale de détail
// avec le lien vers la fiche de la course. Aucune inscription gérée ici (choix de l'utilisateur).
// Données : /api/races/calendar (Localrun.fr, Licence Ouverte 2.0 → mention de la source affichée).
// Calculs purs dans race_calendar_calc.js.
// ============================================================================
const _rcal = { data: null, loading: false, error: '', criteria: { regions: [], from: '', to: '', activities: [], bands: [], text: '', near: null }, place: null, radius: 30, suggest: [], preset: 'all', openMonths: null, closedYears: new Set() };

function rcEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function rcTodayStr() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function rcAddDays(str, n) { const [y, m, d] = str.split('-').map(Number); const x = new Date(y, m - 1, d + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; }

async function initCalendarPage() {
  const root = document.getElementById('calendar-content');
  if (!root) return;
  if (!root.dataset.wired) {
    root.dataset.wired = '1';
    root.addEventListener('click', rcOnClick);
    root.addEventListener('change', rcOnChange);
    root.addEventListener('input', rcOnInput);
    root.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.rcal-item')) { e.preventDefault(); rcOpenModal(e.target.dataset.id); } });
  }
  if (_rcal.data || _rcal.loading) { rcRender(); return; }
  _rcal.loading = true; _rcal.error = '';
  rcRender();
  try {
    const r = await fetch(`${API}/api/races/calendar`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Erreur');
    _rcal.data = j;
  } catch (e) {
    _rcal.error = e.message || 'Calendrier indisponible';
  }
  _rcal.loading = false;
  rcRender();
}

function rcResults() {
  if (!_rcal.data) return [];
  return RaceCalendarCalc.filterRaces(_rcal.data.courses, _rcal.criteria, rcTodayStr());
}

function rcRender() {
  const root = document.getElementById('calendar-content');
  if (!root) return;
  if (_rcal.loading) { root.innerHTML = '<div class="table-loading">Chargement du calendrier…</div>'; return; }
  if (_rcal.error || !_rcal.data) {
    root.innerHTML = `<div class="card rcal-empty"><p>${rcEsc(_rcal.error || 'Calendrier indisponible')}</p><button class="rcal-btn primary" data-act="retry">Réessayer</button></div>`;
    return;
  }
  const keepFocus = document.activeElement && document.activeElement.id === 'rcal-text';
  const caret = keepFocus ? document.activeElement.selectionStart : 0;
  const results = rcResults();
  root.innerHTML = `${rcFilters()}${rcList(results)}${rcFooter()}`;
  if (keepFocus) { const t = document.getElementById('rcal-text'); if (t) { t.focus(); t.setSelectionRange(caret, caret); } }
}

function rcFilters() {
  const c = _rcal.criteria, today = rcTodayStr();
  const upcoming = _rcal.data.courses.filter(r => r.end >= today);
  const f = RaceCalendarCalc.facets(upcoming);
  const presets = [['all', 'Tout'], ['30', '30 jours'], ['90', '3 mois'], ['180', '6 mois']];
  const chip = (act, val, label, on, n) => `<button type="button" class="rcal-chip${on ? ' on' : ''}" data-act="${act}" data-val="${rcEsc(val)}" aria-pressed="${on}">${rcEsc(label)}${n != null ? ` <span class="rcal-n">${n}</span>` : ''}</button>`;
  return `<div class="card rcal-filters">
    <div class="rcal-row">
      <label class="rcal-lbl" for="rcal-text">Recherche</label>
      <input id="rcal-text" class="form-input rcal-text" type="search" placeholder="Nom, ville, code postal ou département…" value="${rcEsc(c.text)}" autocomplete="off">
    </div>
    <div class="rcal-row">
      <label class="rcal-lbl" for="rcal-place">Autour de</label>
      ${_rcal.place
        ? `<span class="rcal-place-chip">${rcEsc(_rcal.place.name)}${_rcal.place.postcode ? ' (' + rcEsc(_rcal.place.postcode) + ')' : ''}<button type="button" data-act="place-clear" aria-label="Retirer la ville">&times;</button></span>
           <select id="rcal-radius" class="form-input rcal-radius" aria-label="Rayon">${[10, 25, 30, 50, 100, 200].map(k => `<option value="${k}"${_rcal.radius === k ? ' selected' : ''}>dans ${k} km</option>`).join('')}</select>`
        : `<span class="rcal-place-wrap"><input id="rcal-place" class="form-input rcal-text" type="search" placeholder="Ville ou code postal…" autocomplete="off" aria-autocomplete="list"><div id="rcal-suggest" class="rcal-suggest" hidden></div></span>`}
    </div>
    <div class="rcal-row">
      <label class="rcal-lbl" for="rcal-region">Région</label>
      <select id="rcal-region" class="form-input">
        <option value="">Toutes les régions (${upcoming.length})</option>
        ${f.regions.map(r => `<option value="${rcEsc(r.value)}"${c.regions[0] === r.value ? ' selected' : ''}>${rcEsc(r.value)} (${r.n})</option>`).join('')}
      </select>
    </div>
    <div class="rcal-row">
      <span class="rcal-lbl">Période</span>
      <div class="rcal-chips">${presets.map(([k, l]) => chip('preset', k, l, _rcal.preset === k)).join('')}</div>
      <div class="rcal-dates">
        <input id="rcal-from" class="form-input" type="date" value="${rcEsc(c.from)}" min="${today}" aria-label="Du">
        <span>→</span>
        <input id="rcal-to" class="form-input" type="date" value="${rcEsc(c.to)}" min="${c.from || today}" aria-label="Au">
      </div>
    </div>
    <div class="rcal-row">
      <span class="rcal-lbl">Type</span>
      <div class="rcal-chips">${f.activities.slice(0, 10).map(a => chip('act', a.value, a.value, c.activities.includes(a.value), a.n)).join('')}</div>
    </div>
    <div class="rcal-row">
      <span class="rcal-lbl">Distance</span>
      <div class="rcal-chips">${RaceCalendarCalc.DISTANCE_BANDS.map(b => chip('band', b.key, b.label, c.bands.includes(b.key))).join('')}</div>
    </div>
  </div>`;
}

function rcList(results) {
  const head = `<div class="rcal-head"><strong>${results.length}</strong> course${results.length > 1 ? 's' : ''} trouvée${results.length > 1 ? 's' : ''}
    ${results.length ? '<button type="button" class="rcal-reset" data-act="unfold">Tout déplier</button><button type="button" class="rcal-reset" data-act="fold">Tout replier</button>' : ''}
    ${rcHasFilters() ? '<button type="button" class="rcal-reset" data-act="reset">Réinitialiser les filtres</button>' : ''}</div>`;
  if (!results.length) return `${head}<div class="card rcal-empty"><p>Aucune course ne correspond à ces critères. Élargissez la période ou retirez un filtre.</p></div>`;
  // Regroupement année → mois (les résultats sont déjà triés par date)
  const years = [];
  results.forEach(r => {
    const y = r.start.slice(0, 4), m = r.start.slice(0, 7);
    let Y = years[years.length - 1];
    if (!Y || Y.key !== y) { Y = { key: y, n: 0, months: [] }; years.push(Y); }
    let M = Y.months[Y.months.length - 1];
    if (!M || M.key !== m) { M = { key: m, races: [] }; Y.months.push(M); }
    M.races.push(r); Y.n++;
  });
  // Par défaut : seul le premier mois de la période est déplié
  if (!_rcal.openMonths) _rcal.openMonths = new Set([years[0].months[0].key]);
  const plural = n => `${n} course${n > 1 ? 's' : ''}`;
  const html = years.map(Y => {
    const yClosed = _rcal.closedYears.has(Y.key);
    const monthsHtml = yClosed ? '' : Y.months.map(M => {
      const open = _rcal.openMonths.has(M.key);
      const label = new Date(+Y.key, +M.key.slice(5, 7) - 1, 1).toLocaleDateString('fr-FR', { month: 'long' });
      return `<button type="button" class="rcal-month" data-act="toggle-month" data-key="${M.key}" aria-expanded="${open}"><span><span class="rcal-chev" aria-hidden="true">▾</span>${rcEsc(label)}</span><span class="rcal-month-n">${plural(M.races.length)}</span></button>`
        + (open ? M.races.map(rcItem).join('') : '');
    }).join('');
    return `<button type="button" class="rcal-year" data-act="toggle-year" data-key="${Y.key}" aria-expanded="${!yClosed}"><span class="rcal-chev" aria-hidden="true">▾</span>${Y.key}<span class="rcal-year-n">${plural(Y.n)}</span></button>${monthsHtml}`;
  }).join('');
  function rcItem(r) {
    const d = new Date(r.start + 'T00:00:00');
    const dist = RaceCalendarCalc.formatDistances(r.distances);
    const away = (_rcal.criteria.near && r.lat != null) ? Math.round(RaceCalendarCalc.distanceKm(_rcal.criteria.near.lat, _rcal.criteria.near.lon, r.lat, r.lon)) : null;
    const extra = rcExtras(r);
    return `<div class="rcal-item" role="button" tabindex="0" data-act="open" data-id="${rcEsc(r.id)}">
      <span class="rcal-date"><span class="rcal-day">${r.dateApprox ? '?' : d.getDate()}</span><span class="rcal-mon">${rcEsc(d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', ''))}</span></span>
      <span class="rcal-main">
        <span class="rcal-name">${rcEsc(r.name)}</span>
        <span class="rcal-where">${rcEsc(r.city)}${r.dept ? ` (${rcEsc(r.dept)})` : ''}${r.region ? ' · ' + rcEsc(r.region) : ''}${r.dateApprox ? ' · <em>date à confirmer</em>' : (r.unconfirmed ? ' · <em>à confirmer</em>' : '')}${away != null ? ` · <strong>à ${away} km</strong>` : ''}</span>
        ${r.source === 'trailhorizon' && r.url ? `<span class="rcal-credit">${rcCredit(r)}</span>` : ''}
      </span>
      <span class="rcal-tags">${r.activities.slice(0, 2).map(a => `<span class="rcal-tag">${rcEsc(a)}</span>`).join('')}${dist.length ? `<span class="rcal-dist">${rcEsc(dist.slice(0, 4).join(' · '))}${dist.length > 4 ? ' …' : ''}</span>` : ''}${extra ? `<span class="rcal-extra">${rcEsc(extra)}</span>` : ''}</span>
    </div>`;
  }
  return `${head}<div class="card rcal-list">${html}</div>`;
}

function rcResetFold() { _rcal.openMonths = null; _rcal.closedYears = new Set(); }

function rcHasFilters() {
  const c = _rcal.criteria;
  return !!(c.regions.length || c.from || c.to || c.activities.length || c.bands.length || c.text || c.near);
}

// Mention obligatoire Trail Horizon : « Données : Trail Horizon » avec un lien (sans nofollow) vers l'URL de la course, reprise
// TELLE QUELLE (paramètres utm compris : ils servent à Trail Horizon à identifier notre trafic — ne rien retirer ni ajouter).
function rcCredit(r) {
  return `Données : <a href="${rcEsc(r.url)}" target="_blank" rel="noopener">Trail Horizon</a>`;
}
const RC_REG_STATUS = { OPEN: 'Inscriptions ouvertes', CLOSED: 'Inscriptions closes', FULL: 'Complet', SOLD_OUT: 'Complet', NOT_YET_OPEN: 'Inscriptions pas encore ouvertes' };
function rcMoney(v, cur) { return `${Math.round(v * 100) / 100}`.replace('.', ',') + ' ' + (cur === 'EUR' || !cur ? '€' : cur); }
// « ↗ 3 100 m D+ · dès 38 € » : le plus long dénivelé et le prix le plus bas des formats (Trail Horizon seulement)
function rcExtras(r) {
  const f = r.formats || [];
  const el = Math.max(0, ...f.map(x => x.elevation || 0)), prices = f.map(x => x.price).filter(v => v > 0);
  const parts = [];
  if (el > 0) parts.push(`${el.toLocaleString('fr-FR')} m D+`);
  if (prices.length) parts.push(`dès ${rcMoney(Math.min(...prices), (f.find(x => x.currency) || {}).currency)}`);
  return parts.join(' · ');
}

function rcFooter() {
  const d = _rcal.data, n = d.sources || {};
  const when = d.generatedAt ? new Date(d.generatedAt).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  return `<p class="rcal-source">Sources : <a href="${rcEsc(d.sourceUrl)}" target="_blank" rel="noopener noreferrer">Localrun.fr</a> — ${rcEsc(d.licence)}${n.curated ? ` · courses relevées par Allure+ sur les sites des organisateurs${n.curatedUpdatedAt ? ' (mise à jour du ' + new Date(n.curatedUpdatedAt + 'T00:00:00').toLocaleDateString('fr-FR') + ')' : ''}` : ''}${n.trailhorizon ? ' · <a href="https://trailhorizon.fr" target="_blank" rel="noopener">Trail Horizon</a> (trails)' : ''}${when ? ` · données Localrun du ${rcEsc(when)}` : ''}${d.stale ? ' · hors ligne (dernière copie connue)' : ''}.
    Les informations (dates, distances, tarifs, inscriptions) sont à vérifier sur la fiche de la course.</p>`;
}

function rcToggle(arr, v) { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); }

function rcOnClick(e) {
  if (e.target.closest('a')) return; // lien de mention / source : on le laisse s'ouvrir, sans ouvrir la fiche
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act, c = _rcal.criteria;
  if (act === 'retry') { _rcal.data = null; initCalendarPage(); return; }
  if (act === 'open') { rcOpenModal(b.dataset.id); return; }
  if (act === 'place-clear') { _rcal.place = null; c.near = null; _rcal.suggest = []; rcResetFold(); rcRender(); return; }
  if (act === 'place-pick') { rcPickPlace(parseInt(b.dataset.i, 10)); return; }
  if (act === 'toggle-month') { if (_rcal.openMonths.has(b.dataset.key)) _rcal.openMonths.delete(b.dataset.key); else _rcal.openMonths.add(b.dataset.key); rcRender(); return; }
  if (act === 'toggle-year') { if (_rcal.closedYears.has(b.dataset.key)) _rcal.closedYears.delete(b.dataset.key); else _rcal.closedYears.add(b.dataset.key); rcRender(); return; }
  if (act === 'unfold') { _rcal.closedYears = new Set(); _rcal.openMonths = new Set(rcResults().map(r => r.start.slice(0, 7))); rcRender(); return; }
  if (act === 'fold') { _rcal.openMonths = new Set(); rcRender(); return; }
  if (act === 'reset') { _rcal.criteria = { regions: [], from: '', to: '', activities: [], bands: [], text: '', near: null }; _rcal.place = null; _rcal.suggest = []; _rcal.preset = 'all'; rcResetFold(); rcRender(); return; }
  if (act === 'preset') {
    _rcal.preset = b.dataset.val;
    c.from = ''; c.to = b.dataset.val === 'all' ? '' : rcAddDays(rcTodayStr(), parseInt(b.dataset.val, 10));
  } else if (act === 'act') rcToggle(c.activities, b.dataset.val);
  else if (act === 'band') rcToggle(c.bands, b.dataset.val);
  else return;
  rcResetFold();
  rcRender();
}

function rcOnChange(e) {
  const t = e.target, c = _rcal.criteria;
  if (t.id === 'rcal-region') c.regions = t.value ? [t.value] : [];
  else if (t.id === 'rcal-radius') { _rcal.radius = parseInt(t.value, 10) || 30; c.near = { lat: _rcal.place.lat, lon: _rcal.place.lon, radiusKm: _rcal.radius }; }
  else if (t.id === 'rcal-from') { c.from = t.value; _rcal.preset = ''; if (c.to && c.from && c.to < c.from) c.to = ''; }
  else if (t.id === 'rcal-to') { c.to = t.value; _rcal.preset = ''; }
  else return;
  rcResetFold();
  rcRender();
}

let _rcalTextTimer = null;
let _rcalPlaceTimer = null, _rcalPlaceSeq = 0;
function rcRenderSuggest() {
  const box = document.getElementById('rcal-suggest');
  if (!box) return;
  const list = _rcal.suggest;
  box.hidden = !list.length && !_rcal.suggestMsg;
  box.innerHTML = list.length
    ? list.map((p, i) => `<button type="button" class="rcal-sug" data-act="place-pick" data-i="${i}"><strong>${rcEsc(p.name)}</strong> <span>${rcEsc(p.postcode)}${p.dept ? ' · ' + rcEsc(p.deptName || p.dept) : ''}</span></button>`).join('')
    : `<div class="rcal-sug-empty">${rcEsc(_rcal.suggestMsg || '')}</div>`;
}
function rcPickPlace(i) {
  const p = _rcal.suggest[i]; if (!p) return;
  _rcal.place = p; _rcal.suggest = []; _rcal.suggestMsg = '';
  _rcal.criteria.near = { lat: p.lat, lon: p.lon, radiusKm: _rcal.radius };
  rcResetFold();
  rcRender();
}
function rcOnInput(e) {
  if (e.target.id === 'rcal-place') {
    clearTimeout(_rcalPlaceTimer);
    const q = e.target.value.trim(), seq = ++_rcalPlaceSeq;
    if (q.length < 2) { _rcal.suggest = []; _rcal.suggestMsg = ''; rcRenderSuggest(); return; }
    _rcalPlaceTimer = setTimeout(async () => {
      try {
        const r = await fetch(`${API}/api/places/search?q=${encodeURIComponent(q)}`);
        const j = await r.json();
        if (seq !== _rcalPlaceSeq) return; // une saisie plus récente a pris le relais
        _rcal.suggest = j.places || [];
        _rcal.suggestMsg = _rcal.suggest.length ? '' : 'Aucune commune trouvée';
      } catch (err) { if (seq !== _rcalPlaceSeq) return; _rcal.suggest = []; _rcal.suggestMsg = 'Recherche indisponible'; }
      rcRenderSuggest();
    }, 250);
    return;
  }
  if (e.target.id !== 'rcal-text') return;
  clearTimeout(_rcalTextTimer);
  const v = e.target.value;
  _rcalTextTimer = setTimeout(() => { _rcal.criteria.text = v; rcResetFold(); rcRender(); }, 250);
}

// ── Modale de détail ───────────────────────────────────────────────────
function rcFormatsTable(r) {
  const f = (r.formats || []).slice().sort((x, y) => (y.distance || 0) - (x.distance || 0));
  if (!f.length) return '';
  const km = v => v > 0 ? RaceCalendarCalc.formatDistances([v])[0] : '—';
  const hour = x => { if (!x.startAt || x.hasStartTime === false) return ''; const d = new Date(x.startAt); return isNaN(d) ? '' : d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', 'h'); };
  const reg = x => RC_REG_STATUS[x.registrationStatus] ? (x.registrationStatus === 'NOT_YET_OPEN' && x.registrationOpensAt ? `Ouvre le ${new Date(x.registrationOpensAt + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}` : RC_REG_STATUS[x.registrationStatus]) : '';
  return `<div class="rcal-formats"><table class="rcal-ftable"><thead><tr><th>Format</th><th>Distance</th><th>D+</th><th>Prix</th><th>Départ</th></tr></thead><tbody>${f.map(x => `<tr>
      <td>${rcEsc(x.name || x.category || '')}${reg(x) ? `<span class="rcal-freg">${rcEsc(reg(x))}</span>` : ''}</td>
      <td>${km(x.distance)}</td><td>${x.elevation > 0 ? x.elevation.toLocaleString('fr-FR') + ' m' : '—'}</td>
      <td>${x.price > 0 ? rcMoney(x.price, x.currency) : '—'}</td><td>${hour(x) || '—'}</td></tr>`).join('')}</tbody></table></div>`;
}

// Grande pastille de date de la modale : jour en gros, mois/année dessous, jour de la semaine au-dessus ; plage sur plusieurs jours.
function rcHeroDate(r) {
  const p = x => new Date(x + 'T00:00:00');
  const s = p(r.start), e = p(r.end || r.start);
  const mon = d => d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
  if (r.dateApprox) return `<div class="rcal-hero-date rcal-hd-approx"><span class="rcal-hd-wd">date à confirmer</span><span class="rcal-hd-day">?</span><span class="rcal-hd-mon">${rcEsc(s.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }))}</span></div>`;
  const multi = r.end && r.end !== r.start;
  const sameMonth = multi && s.getMonth() === e.getMonth();
  const day = multi ? `${s.getDate()}${sameMonth ? '' : ' ' + mon(s)}–${e.getDate()}` : String(s.getDate());
  const wd = s.toLocaleDateString('fr-FR', { weekday: 'long' }) + (multi ? ' → ' + e.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '') : '');
  return `<div class="rcal-hero-date"><span class="rcal-hd-wd">${rcEsc(wd)}</span><span class="rcal-hd-day${multi ? ' rcal-hd-multi' : ''}">${rcEsc(day)}</span><span class="rcal-hd-mon">${rcEsc((multi ? mon(e) : mon(s)) + ' ' + e.getFullYear())}</span></div>`;
}
// « Dans 24 jours », « Demain », « En cours »… (jours calendaires, heure locale)
function rcCountdown(r) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const s = new Date(r.start + 'T00:00:00'), e = new Date((r.end || r.start) + 'T00:00:00');
  if (r.dateApprox) return '';
  if (t >= s && t <= e) return t.getTime() === s.getTime() && s.getTime() === e.getTime() ? 'Aujourd’hui' : 'En cours';
  const d = Math.round((s - t) / 86400000);
  if (d < 0) return '';
  if (d === 1) return 'Demain';
  if (d < 14) return `Dans ${d} jours`;
  if (d < 60) return `Dans ${Math.round(d / 7)} semaines`;
  return `Dans ${Math.round(d / 30.4)} mois`;
}

function rcOpenModal(id) {
  const r = _rcal.data && _rcal.data.courses.find(x => String(x.id) === String(id));
  if (!r || document.getElementById('rcal-modal')) return;
  const th = r.source === 'trailhorizon';
  const dist = RaceCalendarCalc.formatDistances(r.distances);
  const hasMap = r.lat != null && r.lon != null && typeof L !== 'undefined';
  const mapUrl = r.lat != null ? `https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lon}#map=12/${r.lat}/${r.lon}` : '';
  const row = (k, v) => v ? `<div class="rcal-m-row"><span class="rcal-m-k">${k}</span><span class="rcal-m-v">${v}</span></div>` : '';
  const btn = (href, label, primary) => href ? `<a class="rcal-btn${primary ? ' primary' : ''} rcal-link" href="${rcEsc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : '';
  const bd = document.createElement('div');
  bd.className = 'stats-modal-backdrop';
  bd.id = 'rcal-modal';
  bd.innerHTML = `<div class="stats-modal rcal-modal" role="dialog" aria-modal="true" aria-label="${rcEsc(r.name)}" onclick="event.stopPropagation()">
    <div class="stats-modal-header"><h2>${rcEsc(r.name)}</h2><button class="stats-modal-close" id="rcal-close" aria-label="Fermer">&times;</button></div>
    <div class="rcal-hero">
      ${rcHeroDate(r)}
      <div class="rcal-hero-info">
        ${rcCountdown(r) ? `<span class="rcal-when">${rcEsc(rcCountdown(r))}</span>` : ''}
        <div class="rcal-hero-where"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg><span>${rcEsc(r.city)}${r.postcode ? ` <span class="rcal-hero-cp">${rcEsc(r.postcode)}</span>` : ''}</span></div>
        ${r.region ? `<div class="rcal-m-sub rcal-hero-region">${rcEsc(r.region)}</div>` : ''}
        <div class="rcal-hero-tags">${r.activities.map(a => `<span class="rcal-tag">${rcEsc(a)}</span>`).join('')}${(r.unconfirmed || r.dateApprox) ? '<span class="rcal-tag rcal-tag-warn">À confirmer</span>' : ''}${th && r.rating ? `<span class="rcal-tag">★ ${String(r.rating).replace('.', ',')} / 5</span>` : ''}</div>
      </div>
    </div>
    ${th ? '' : `<div class="rcal-dist-block"><span class="rcal-m-k">Distances</span><div class="rcal-dist-row">${dist.length ? dist.map(d => `<span class="rcal-dist-chip">${rcEsc(d)}</span>`).join('') : '<span class="rcal-m-sub">Non communiquées</span>'}</div></div>`}
    ${th ? rcFormatsTable(r) : ''}
    ${hasMap ? '<div id="rcal-map" class="rcal-map" aria-label="Lieu de la course"></div>' : ''}
    <div class="rcal-m-actions">
      ${th ? btn(r.registrationUrl, 'Inscription ↗', true) + btn(r.siteUrl, 'Site de la course ↗', !r.registrationUrl) : r.source === 'curated' ? btn(r.registrationUrl, 'Inscription ↗', true) + btn(r.url, 'Site de la course ↗', !r.registrationUrl) : (r.registrationUrl || r.siteUrl) ? btn(r.registrationUrl, 'Inscription / infos de la course ↗', true) + btn(r.siteUrl, 'Site de l’organisateur ↗', !r.registrationUrl) : btn(r.url, 'Fiche Localrun ↗', true)}
      ${btn(mapUrl, 'Agrandir la carte ↗')}
    </div>
    <p class="rcal-m-note">${th ? `${rcCredit(r)}${r.verifiedAt ? ' · vérifié le ' + new Date(r.verifiedAt + 'T00:00:00').toLocaleDateString('fr-FR') : ''}. Informations à confirmer sur le site de la course.` : (r.source === 'curated' ? `Course relevée par Allure+ ${r.unconfirmed ? 'sur une fiche d’inscription (date et distances à confirmer sur le site de l’organisateur)' : 'sur le site de l’organisateur'}${r.verifiedAt ? ', vérifiée le ' + new Date(r.verifiedAt + 'T00:00:00').toLocaleDateString('fr-FR') : ''}. Dates, distances et tarifs sont à confirmer sur le site de la course.` : 'Course listée par Localrun.fr : dénivelé, tarifs et inscriptions sont à consulter sur le site de la course.')}</p>
  </div>`;
  document.body.appendChild(bd);
  let map = null;
  const close = () => { if (map) { map.remove(); map = null; } bd.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = ev => { if (ev.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  attachBackdropClose(bd, close);
  document.getElementById('rcal-close').addEventListener('click', close);
  if (hasMap) {
    map = L.map('rcal-map', { scrollWheelZoom: false }).setView([r.lat, r.lon], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://openstreetmap.org">OSM</a>' }).addTo(map);
    L.circleMarker([r.lat, r.lon], { radius: 9, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }).addTo(map);
    setTimeout(() => { if (map) map.invalidateSize(); }, 50);
  }
}
