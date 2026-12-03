// race_conditions_ui.js — bloc « Conditions de course » de la page Objectifs (modèle pur : race_conditions.js).
// L'estimation du chrono (Estimation actuelle, courbe, allures) n'est jamais modifiée : ce bloc AFFICHE seulement
// l'effet probable de la chaleur et de l'altitude sur le jour de course. Saisies mémorisées par plan en localStorage.

let _rcState = null;
let _rcStateGoal = null;

function rcKey(goalId) { return 'allure_race_conditions_' + goalId; }

function rcLoad() {
  const g = window._goalsCond;
  if (!g) return null;
  if (_rcState && _rcStateGoal === g.goalId) return _rcState;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(rcKey(g.goalId)) || 'null'); } catch (e) { saved = null; }
  _rcState = Object.assign({ place: '', date: '', hour: 9, tempC: '', dewC: '', sun: 'partial', altitudeM: '', heatAcclimated: false, altAcclimated: false, source: null }, saved || {});
  _rcStateGoal = g.goalId;
  return _rcState;
}

function rcPushTemp() {
  const s = _rcState;
  if (s && s.tempC !== '' && typeof nutriStratSyncTemp === 'function') nutriStratSyncTemp(Number(s.tempC));
}

function rcSave() {
  const g = window._goalsCond;
  if (!g || !_rcState) return;
  try { localStorage.setItem(rcKey(g.goalId), JSON.stringify(_rcState)); } catch (e) { /* facultatif */ }
  rcPushTemp();
}

function rcSet(key, value) {
  const s = rcLoad(); if (!s) return;
  if (key === 'heatAcclimated' || key === 'altAcclimated') s[key] = !!value;
  else if (key === 'place' || key === 'sun' || key === 'date') s[key] = value;
  else s[key] = value === '' ? '' : Number(value);
  if (key === 'date') { const h = document.getElementById('rc-date-hint'); if (h) h.textContent = rcDateHint(); s.source = null; }
  else if (key !== 'place') s.source = (key === 'tempC' || key === 'dewC' || key === 'sun') ? null : s.source;
  rcSave();
  rcRenderResult();
}

function rcPlanDateStr() {
  const d = window._goalsCond && window._goalsCond.raceDate;
  if (!d) return null;
  const ts = typeof d === 'number' ? d : new Date(d).getTime();
  return isNaN(ts) ? null : new Date(ts).toISOString().slice(0, 10);
}

/** Date utilisée pour la météo : celle saisie dans le bloc, sinon la date de la course du plan. */
function rcDateStr() {
  const s = rcLoad();
  return (s && s.date) || rcPlanDateStr();
}

/** Texte d'aide sous le champ date : d'où vient la date et quel type de météo en découle. */
function rcDateHint() {
  const d = rcDateStr();
  if (!d) return 'Aucune date de course connue : saisissez-la pour obtenir la météo, ou entrez la température à la main.';
  const days = Math.round((new Date(d + 'T12:00:00').getTime() - Date.now()) / 86400000);
  const origin = (rcLoad().date ? 'Date saisie' : 'Date de votre plan');
  if (days < -1) return origin + ' : course passée, la météo sera celle des années précédentes.';
  if (days > 14) return origin + ' : dans ' + days + ' jours, trop loin pour une prévision. Le bouton utilisera les conditions de la même date l’an dernier (indicatif).';
  return origin + ' : dans ' + days + ' jour' + (days > 1 ? 's' : '') + ', vraie prévision météo.';
}

async function rcFetchWeather() {
  const s = rcLoad(); if (!s) return;
  const date = rcDateStr();
  const msg = document.getElementById('rc-msg');
  if (!s.place.trim()) { if (msg) msg.textContent = 'Indiquez le lieu de la course.'; return; }
  if (!date) { if (msg) msg.textContent = 'La date de la course n\u2019est pas connue pour ce plan : saisissez la température à la main.'; return; }
  if (msg) msg.textContent = 'Recherche en cours…';
  try {
    const r = await fetch(`${API}/api/weather/race?place=${encodeURIComponent(s.place.trim())}&date=${date}&hour=${s.hour || 9}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Erreur');
    if (d.tempC == null) throw new Error('Pas de données pour ce créneau');
    s.tempC = Math.round(d.tempC * 10) / 10;
    s.dewC = d.dewC != null ? Math.round(d.dewC * 10) / 10 : '';
    s.sun = RaceConditions.sunFromCloud(d.cloudPct);
    if (d.place.elevationM != null && !s.altitudeM) s.altitudeM = d.place.elevationM;
    s.source = { kind: d.source, usedDate: d.usedDate, label: [d.place.name, d.place.region, d.place.country].filter(Boolean).join(', ') };
    rcSave();
    renderRaceConditions();
  } catch (e) {
    if (msg) msg.textContent = 'Météo indisponible : ' + e.message + '. Saisissez les valeurs à la main.';
  }
}

function renderRaceConditions() {
  const body = document.getElementById('goals-conditions-body');
  if (!body || typeof RaceConditions === 'undefined') return;
  const s = rcLoad(); if (!s) return;
  const inp = (key, label, attrs, cls) => `<label class="rc-field ${cls || ''}"><span>${label}</span><input class="form-input" ${attrs || 'type="number"'} value="${s[key] === undefined ? '' : String(s[key]).replace(/"/g, '&quot;')}" oninput="rcSet('${key}', this.value)"></label>`;
  body.innerHTML = `
    <div class="rc-form">
      ${inp('place', 'Lieu de la course', 'type="text" maxlength="100" placeholder="ex. Chamonix"', 'rc-field--wide')}
      <label class="rc-field"><span>Date de la course</span><input class="form-input" type="date" value="${rcDateStr() || ''}" onchange="rcSet('date', this.value)"></label>
      ${inp('hour', 'Heure de départ', 'type="number" min="0" max="23"')}
      <button type="button" class="rc-btn" onclick="rcFetchWeather()">Prévision météo</button>
    </div>
    <div class="rc-form">
      ${inp('tempC', 'Température (°C)', 'type="number" min="-20" max="50" step="0.5"')}
      ${inp('dewC', 'Point de rosée (°C)', 'type="number" min="-30" max="35" step="0.5"')}
      <label class="rc-field"><span>Ensoleillement</span><select class="form-input" onchange="rcSet('sun', this.value)">
        <option value="none"${s.sun === 'none' ? ' selected' : ''}>Couvert</option>
        <option value="partial"${s.sun === 'partial' ? ' selected' : ''}>Voilé / éclaircies</option>
        <option value="full"${s.sun === 'full' ? ' selected' : ''}>Plein soleil</option></select></label>
      ${inp('altitudeM', 'Altitude moyenne (m)', 'type="number" min="0" max="5000" step="50"')}
    </div>
    <div class="rc-form">
      <label class="rc-check"><input type="checkbox" ${s.heatAcclimated ? 'checked' : ''} onchange="rcSet('heatAcclimated', this.checked)"> Je suis acclimaté à la chaleur</label>
      <label class="rc-check"><input type="checkbox" ${s.altAcclimated ? 'checked' : ''} onchange="rcSet('altAcclimated', this.checked)"> Je vis ou m\u2019entraîne en altitude</label>
    </div>
    <div id="rc-date-hint" class="rc-note">${rcDateHint()}</div>
    <div id="rc-msg" class="rc-note"></div>
    <div id="rc-result"></div>`;
  rcRenderResult();
}

function rcRenderResult() {
  const box = document.getElementById('rc-result');
  const sub = document.getElementById('goals-conditions-sub');
  const g = window._goalsCond, s = rcLoad();
  if (!box || !g || !s) return;
  const hasWeather = s.tempC !== '' && s.tempC != null;
  const hasAlt = Number(s.altitudeM) > 0;
  const r = (hasWeather || hasAlt) ? RaceConditions.adjust({
    movingSec: g.movingSec, tempC: hasWeather ? Number(s.tempC) : null, dewC: s.dewC === '' ? null : Number(s.dewC),
    sun: s.sun, altitudeM: Number(s.altitudeM) || 0, heatAcclimated: s.heatAcclimated, altAcclimated: s.altAcclimated,
  }) : null;
  if (!r) {
    if (sub) sub.textContent = '';
    box.innerHTML = '<p class="rc-note">Saisissez la température (et l\u2019altitude si besoin), ou cherchez la prévision du lieu, pour voir l\u2019effet sur votre chrono.</p>';
    return;
  }
  const f = v => (Math.round(v * 10) / 10).toString().replace('.', ',');
  const t = sec => fmtSecsToTime(sec + (g.pauseSec || 0));
  const parts = [];
  if (r.heatPct > 0.05) parts.push('chaleur ≈ +' + f(r.heatPct) + ' %');
  if (r.altPct > 0.05) parts.push('altitude ≈ +' + f(r.altPct) + ' %');
  const effect = r.totalPct > 0.05 ? parts.join(' · ') : 'conditions favorables : aucun ralentissement attendu';
  if (sub) sub.textContent = r.totalPct > 0.05 ? '≈ +' + f(r.totalPct) + ' % sur le chrono' : 'conditions favorables';
  const src = s.source
    ? `<p class="rc-note">${s.source.kind === 'forecast' ? 'Prévision' : 'Conditions du ' + s.source.usedDate + ' (même date, année passée : indicatif, la météo du jour J peut différer)'} pour ${s.source.label}. Données Open-Meteo.</p>` : '';
  box.innerHTML = `<div class="rc-result">
    <div>Effet estimé : <strong>${effect}</strong></div>
    ${r.totalPct > 0.05 ? `<div>Chrono ≈ <strong>${t(r.adjustedSec)}</strong> <span class="rc-note">(entre ${t(r.lowSec)} et ${t(r.highSec)} ; ${t(g.movingSec)} sans ces conditions${g.pauseSec ? ', pauses comprises' : ''} : calculé sur ${g.basis === 'cible' ? 'votre temps cible' : 'l’estimation de votre chrono'})</span></div>
    <div class="rc-note">Si vous partez à la cible d\u2019allure habituelle, attendez-vous à ${r.totalPct >= 3 ? 'ralentir plutôt que forcer : ' : ''}environ +${Math.round(r.deltaSec / 60)} min.</div>` : ''}
  </div>${src}
  <p class="rc-note">Modèle indicatif (chaleur + humidité + soleil, altitude au-dessus de 500 m) : un repère pour ajuster vos attentes, non calibré sur vos courses.</p>`;
}
