// ============================================================================
// tools.js — page « Outils » : 4 petits outils de coureur (calculs : tools_calc.js, purs et testés)
//   1. Allure & vitesse : allure ↔ vitesse, temps sur les distances usuelles, zone d'allure correspondante
//   2. Équivalences : un chrono connu → chronos équivalents ailleurs (loi de Riegel)
//   3. Plan de passages : répartir un temps cible (régulier, départ prudent, fin rapide…)
//   4. Indice d'âge : calcul libre sur une course sur route (tables Lytton Jones 2025)
// Aucun envoi réseau, aucune donnée enregistrée (hors lecture du profil pour préremplir sexe/âge/VMA).
// ============================================================================
const _tools = { tab: 'pace' };
const TOOL_TABS = [
  { id: 'pace', label: 'Allure & vitesse' },
  { id: 'equiv', label: 'Équivalences' },
  { id: 'splits', label: 'Plan de passages' },
  { id: 'age', label: 'Indice d’âge' },
];
const TOOL_DIST_OPTIONS = ToolsCalc.STANDARD_DISTANCES;

function toolsProfile() { try { return JSON.parse(localStorage.getItem('suivi_sport_profile') || '{}'); } catch (e) { return {}; } }
function toolsNum(id) { const v = parseFloat(String((document.getElementById(id) || {}).value || '').replace(',', '.')); return v > 0 ? v : null; }
function toolsDur(id) { return ToolsCalc.parseDuration((document.getElementById(id) || {}).value); }
function toolsFmtKm(km) { return (Math.round(km * 100) / 100).toString().replace('.', ','); }

// Sélecteur de distance : distances usuelles + « Autre » (champ libre)
function toolsDistPicker(id, selected) {
  return `<span class="tl-dist"><select id="${id}" class="form-input">
      ${TOOL_DIST_OPTIONS.map(d => `<option value="${d.km}"${d.key === selected ? ' selected' : ''}>${d.label}</option>`).join('')}
      <option value="other">Autre distance…</option></select>
    <input id="${id}-other" class="form-input tl-other" type="text" inputmode="decimal" placeholder="km" style="display:none" aria-label="Distance en km"></span>`;
}
function toolsDistValue(id) {
  const s = document.getElementById(id); if (!s) return null;
  return s.value === 'other' ? toolsNum(id + '-other') : parseFloat(s.value);
}

function initToolsPage() {
  const root = document.getElementById('tools-content');
  if (!root) return;
  if (!root.dataset.built) {
    root.dataset.built = '1';
    const p = toolsProfile();
    const age = (p.birthDate && typeof AgeGrade !== 'undefined') ? AgeGrade.ageAt(p.birthDate, new Date().toISOString().slice(0, 10)) : '';
    root.innerHTML = `
      <div class="tl-tabs" role="tablist">${TOOL_TABS.map(t => `<button type="button" role="tab" class="rcal-chip tl-tab" data-tab="${t.id}">${t.label}</button>`).join('')}</div>

      <section class="card tl-panel" data-panel="pace">
        <div class="tl-head"><h2 class="tl-h">Allure & vitesse</h2><button type="button" class="rcal-reset" data-reset>Réinitialiser</button></div>
        <p class="tl-help">Saisissez une allure <em>ou</em> une vitesse : l’autre se met à jour, avec les temps sur chaque distance.</p>
        <div class="tl-form">
          <label class="tl-f"><span>Allure (min/km)</span><input id="tl-pace" class="form-input" type="text" inputmode="numeric" placeholder="4:27" autocomplete="off"></label>
          <label class="tl-f"><span>Vitesse (km/h)</span><input id="tl-speed" class="form-input" type="text" inputmode="decimal" placeholder="13,5" autocomplete="off"></label>
          <label class="tl-f"><span>Distance libre (km)</span><input id="tl-free" class="form-input" type="text" inputmode="decimal" placeholder="ex. 12,5" autocomplete="off"></label>
        </div>
        <div class="tl-slider">
          <input id="tl-slider" type="range" min="2" max="22" step="0.1" value="12" aria-label="Vitesse">
          <div class="tl-slider-scale"><span>2 km/h · 30:00/km</span><span id="tl-slider-val"></span><span>22 km/h · 2:44/km</span></div>
        </div>
        <div id="tl-pace-zone" class="tl-zone"></div>
        <div id="tl-pace-out"></div>
      </section>

      <section class="card tl-panel" data-panel="equiv" hidden>
        <div class="tl-head"><h2 class="tl-h">Équivalences de performances</h2><button type="button" class="rcal-reset" data-reset>Réinitialiser</button></div>
        <p class="tl-help">À partir d’un chrono réalisé, estime ce que donnerait la même forme sur d’autres distances (loi de Riegel, exposant ${ToolsCalc.RIEGEL_EXPONENT}).</p>
        <div class="tl-form">
          <label class="tl-f"><span>Distance courue</span>${toolsDistPicker('tl-eq-dist', '10k')}</label>
          <label class="tl-f"><span>Temps réalisé</span><input id="tl-eq-time" class="form-input" type="text" placeholder="45:00 ou 1:35:20" autocomplete="off"></label>
          <label class="tl-f"><span>Distance libre (km)</span><input id="tl-eq-free" class="form-input" type="text" inputmode="decimal" placeholder="ex. 25" autocomplete="off"></label>
        </div>
        <div id="tl-eq-out"></div>
        <p class="tl-note">Au-delà du marathon, ou sans préparation spécifique, le temps réel est souvent plus long que l’équivalence : à lire comme un repère, pas comme une promesse. Pour une prévision personnalisée, voir le Prédicteur de la Synthèse.</p>
      </section>

      <section class="card tl-panel" data-panel="splits" hidden>
        <div class="tl-head"><h2 class="tl-h">Plan de passages</h2><button type="button" class="rcal-reset" data-reset>Réinitialiser</button></div>
        <p class="tl-help">Répartissez un temps cible sur la distance : allure et temps de passage à chaque repère.</p>
        <div class="tl-form">
          <label class="tl-f"><span>Distance</span>${toolsDistPicker('tl-sp-dist', 'semi')}</label>
          <label class="tl-f"><span>Temps visé</span><input id="tl-sp-time" class="form-input" type="text" placeholder="1:45:00" autocomplete="off"></label>
          <label class="tl-f"><span>ou allure moyenne</span><input id="tl-sp-pace" class="form-input" type="text" placeholder="4:58" autocomplete="off"></label>
          <label class="tl-f"><span>Stratégie</span><select id="tl-sp-skew" class="form-input">
            <option value="0">Allure régulière</option>
            <option value="-0.02">Négatif split léger (on finit un peu plus vite)</option>
            <option value="-0.04">Négatif split marqué</option>
            <option value="0.02">Départ rapide (on finit un peu plus lentement)</option></select></label>
          <label class="tl-f"><span>Repères</span><select id="tl-sp-step" class="form-input"><option value="1">Tous les km</option><option value="5">Tous les 5 km</option><option value="2.5">Tous les 2,5 km</option></select></label>
        </div>
        <div id="tl-sp-out"></div>
      </section>

      <section class="card tl-panel" data-panel="age" hidden>
        <div class="tl-head"><h2 class="tl-h">Indice d’âge</h2><button type="button" class="rcal-reset" data-reset>Réinitialiser</button></div>
        <p class="tl-help">Compare un chrono à la référence de votre âge et de votre sexe (courses sur route, de 1 mile à 200 km). C’est un repère de comparaison, jamais une note.</p>
        <div class="tl-form">
          <label class="tl-f"><span>Sexe</span><select id="tl-ag-sex" class="form-input"><option value="M"${p.sex !== 'F' ? ' selected' : ''}>Homme</option><option value="F"${p.sex === 'F' ? ' selected' : ''}>Femme</option></select></label>
          <label class="tl-f"><span>Âge</span><input id="tl-ag-age" class="form-input" type="text" inputmode="numeric" value="${age || ''}" placeholder="ex. 42" autocomplete="off"></label>
          <label class="tl-f"><span>Distance</span>${toolsDistPicker('tl-ag-dist', '10k')}</label>
          <label class="tl-f"><span>Temps</span><input id="tl-ag-time" class="form-input" type="text" placeholder="45:30" autocomplete="off"></label>
        </div>
        <div id="tl-ag-out"></div>
      </section>`;
    root.addEventListener('input', toolsOnInput);
    root.addEventListener('change', toolsOnInput);
    root.addEventListener('click', toolsOnClick);
  }
  toolsShowTab(_tools.tab);
  if (typeof loadAgeGradeData === 'function') loadAgeGradeData().then(() => { if (_tools.tab === 'age') toolsRenderAge(); });
}

function toolsShowTab(id) {
  _tools.tab = id;
  document.querySelectorAll('#tools-content .tl-tab').forEach(b => { const on = b.dataset.tab === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  document.querySelectorAll('#tools-content .tl-panel').forEach(p => { p.hidden = p.dataset.panel !== id; });
  toolsRenderTab(id);
}
function toolsRenderTab(id) { ({ pace: toolsRenderPace, equiv: toolsRenderEquiv, splits: toolsRenderSplits, age: toolsRenderAge })[id](); }

function toolsOnClick(e) {
  const tab = e.target.closest('.tl-tab'); if (tab) { toolsShowTab(tab.dataset.tab); return; }
  const copy = e.target.closest('[data-copy]'); if (copy) toolsCopySplits(copy);
  if (e.target.closest('[data-reset]')) toolsReset();
}

// Remet les champs de l'outil affiché à leur valeur de départ (celle posée à la construction : vide, ou sexe/âge du profil).
function toolsReset() {
  const panel = document.querySelector(`#tools-content .tl-panel[data-panel="${_tools.tab}"]`);
  if (!panel) return;
  panel.querySelectorAll('input').forEach(i => { i.value = i.defaultValue; });
  panel.querySelectorAll('select').forEach(sel => { const o = [...sel.options].find(x => x.defaultSelected) || sel.options[0]; sel.value = o.value; });
  panel.querySelectorAll('.tl-other').forEach(o => { o.style.display = 'none'; });
  toolsRenderTab(_tools.tab);
}

// Champs saisis en chiffres seuls : les « : » sont placés automatiquement (allure = 2 groupes, temps = 3)
const TOOLS_MASKED = { 'tl-pace': 2, 'tl-sp-pace': 2, 'tl-eq-time': 3, 'tl-sp-time': 3, 'tl-ag-time': 3 };

function toolsOnInput(e) {
  const t = e.target;
  if (TOOLS_MASKED[t.id] && e.type === 'input') {
    const masked = ToolsCalc.maskTime(t.value, TOOLS_MASKED[t.id]);
    if (masked !== t.value) t.value = masked;
  }
  if (t.tagName === 'SELECT' && t.id && /-dist$/.test(t.id)) { const o = document.getElementById(t.id + '-other'); if (o) o.style.display = t.value === 'other' ? '' : 'none'; }
  // curseur : fixe la vitesse, l'allure suit (et inversement quand on tape dans l'un des champs)
  if (t.id === 'tl-slider') {
    const k = parseFloat(t.value);
    document.getElementById('tl-speed').value = k.toFixed(1).replace('.', ',');
    document.getElementById('tl-pace').value = ToolsCalc.fmtTime(ToolsCalc.paceFromSpeed(k));
  }
  // allure ↔ vitesse (l'autre champ suit seulement quand on tape dans l'un des deux)
  if (t.id === 'tl-pace') { const s = ToolsCalc.parseDuration(t.value); document.getElementById('tl-speed').value = s ? ToolsCalc.speedFromPace(s).toFixed(2).replace('.', ',') : ''; }
  if (t.id === 'tl-speed') { const k = toolsNum('tl-speed'); document.getElementById('tl-pace').value = k ? ToolsCalc.fmtTime(ToolsCalc.paceFromSpeed(k)) : ''; }
  // plan de passages : temps ↔ allure moyenne
  if (t.id === 'tl-sp-time' || t.id === 'tl-sp-dist' || t.id === 'tl-sp-dist-other') {
    const d = toolsDistValue('tl-sp-dist'), s = toolsDur('tl-sp-time'); document.getElementById('tl-sp-pace').value = d && s ? ToolsCalc.fmtTime(s / d) : '';
  }
  if (t.id === 'tl-sp-pace') {
    const d = toolsDistValue('tl-sp-dist'), p = ToolsCalc.parseDuration(t.value); document.getElementById('tl-sp-time').value = d && p ? ToolsCalc.fmtTime(p * d) : '';
  }
  toolsRenderTab(_tools.tab);
}

const toolsHint = msg => `<div class="tl-hint">${msg}</div>`;

function toolsRenderPace() {
  const out = document.getElementById('tl-pace-out'), zoneEl = document.getElementById('tl-pace-zone');
  const pace = toolsDur('tl-pace');
  // le curseur suit l'allure saisie (borné à sa plage) ; vide : il reste où il est
  const sl = document.getElementById('tl-slider'), slVal = document.getElementById('tl-slider-val');
  if (sl && pace) sl.value = Math.min(22, Math.max(2, ToolsCalc.speedFromPace(pace)));
  if (slVal) slVal.textContent = pace ? `${ToolsCalc.fmtPace(pace)} · ${ToolsCalc.speedFromPace(pace).toFixed(1).replace('.', ',')} km/h` : 'Déplacez le curseur';
  if (!pace) { out.innerHTML = toolsHint('Saisissez une allure (ex. 4:27) ou une vitesse (ex. 13,5).'); zoneEl.innerHTML = ''; return; }
  const free = toolsNum('tl-free');
  const rows = ToolsCalc.timesAtPace(pace, free);
  out.innerHTML = `<table class="tl-table"><thead><tr><th>Distance</th><th>Temps</th></tr></thead><tbody>${rows.map(r => `<tr${r.free ? ' class="tl-free"' : ''}><td>${r.label}</td><td>${ToolsCalc.fmtTime(r.sec)}</td></tr>`).join('')}</tbody></table>`;
  let vma = null;
  try { vma = typeof getVmaFromState === 'function' ? getVmaFromState() : null; } catch (e) { vma = null; }
  const z = vma ? ToolsCalc.zoneForPace(pace, vma, typeof ALLURE_PLUS_ZONES !== 'undefined' ? ALLURE_PLUS_ZONES : null) : null;
  zoneEl.innerHTML = z
    ? `<span class="tl-zone-dot" style="background:${z.color}"></span>${ToolsCalc.fmtPace(pace)} = <strong>${Math.round(z.pct * 100)} % de votre VMA</strong> (${vma.toFixed(1).replace('.', ',')} km/h) — ${z.key ? (z.between ? 'au-dessus de la zone ' : 'zone ') + `<strong>${z.label}</strong>` : z.label}`
    : `<span class="tl-muted">Votre VMA n’est pas connue : renseignez votre profil pour voir la zone d’allure correspondante.</span>`;
}

function toolsRenderEquiv() {
  const out = document.getElementById('tl-eq-out');
  const d = toolsDistValue('tl-eq-dist'), t = toolsDur('tl-eq-time');
  if (!d || !t) { out.innerHTML = toolsHint('Choisissez la distance courue et saisissez votre temps (ex. 45:00).'); return; }
  const rows = ToolsCalc.equivalences(d, t, null, toolsNum('tl-eq-free'));
  out.innerHTML = `<table class="tl-table"><thead><tr><th>Distance</th><th>Temps équivalent</th><th>Allure</th></tr></thead><tbody>${rows.map(r => `<tr class="${r.same ? 'tl-same' : ''}${r.free ? ' tl-free' : ''}"><td>${r.label}</td><td>${r.same ? ToolsCalc.fmtTime(t) : ToolsCalc.fmtTime(r.sec)}</td><td>${ToolsCalc.fmtPace(r.same ? t / d : r.paceSec)}</td></tr>`).join('')}</tbody></table>`;
}

function toolsRenderSplits() {
  const out = document.getElementById('tl-sp-out');
  const d = toolsDistValue('tl-sp-dist'); let t = toolsDur('tl-sp-time');
  if (!t) { const p = toolsDur('tl-sp-pace'); if (p && d) t = p * d; }
  if (!d || !t) { out.innerHTML = toolsHint('Choisissez la distance et saisissez un temps visé (ex. 1:45:00) ou une allure moyenne (ex. 4:58).'); return; }
  const skew = parseFloat(document.getElementById('tl-sp-skew').value), step = parseFloat(document.getElementById('tl-sp-step').value);
  const plan = ToolsCalc.splitsPlan(d, t, skew, step);
  // Temps à la mi-course exacte (le repère le plus proche peut tomber avant ou après)
  const half = plan.reduce((a, s) => { const from = s.endKm - s.len; return a + s.paceSec * Math.max(0, Math.min(s.len, d / 2 - from)); }, 0);
  const rowsHtml = plan.map(s => `<tr><td>${toolsFmtKm(s.endKm)} km</td><td>${ToolsCalc.fmtPace(s.paceSec)}</td><td>${ToolsCalc.fmtTime(s.cumSec)}</td></tr>`).join('');
  out.innerHTML = `<div class="tl-sum">Allure moyenne <strong>${ToolsCalc.fmtPace(t / d)}</strong> · ${ToolsCalc.fmtTime(t)} sur ${toolsFmtKm(d)} km${skew ? ` · 1<sup>re</sup> moitié ${ToolsCalc.fmtTime(half)}, 2<sup>e</sup> moitié ${ToolsCalc.fmtTime(t - half)}` : ''}</div>
    <table class="tl-table" id="tl-sp-table"><thead><tr><th>Repère</th><th>Allure du tronçon</th><th>Temps de passage</th></tr></thead><tbody>${rowsHtml}</tbody></table>
    <button type="button" class="rcal-btn tl-copy" data-copy="1">Copier le tableau</button>`;
}

async function toolsCopySplits(btn) {
  const rows = [...document.querySelectorAll('#tl-sp-table tr')].map(tr => [...tr.children].map(c => c.textContent.trim()).join('\t')).join('\n');
  try { await navigator.clipboard.writeText(rows); btn.textContent = 'Copié ✓'; } catch (e) { btn.textContent = 'Copie impossible'; }
  setTimeout(() => { btn.textContent = 'Copier le tableau'; }, 1800);
}

function toolsRenderAge() {
  const out = document.getElementById('tl-ag-out');
  const d = toolsDistValue('tl-ag-dist'), t = toolsDur('tl-ag-time'), age = Math.round(toolsNum('tl-ag-age') || 0), sex = document.getElementById('tl-ag-sex').value;
  if (!d || !t || !age) { out.innerHTML = toolsHint('Renseignez l’âge, la distance et le temps.'); return; }
  if (typeof _ageGradeData === 'undefined' || !_ageGradeData) { out.innerHTML = toolsHint('Chargement des tables…'); return; }
  const std = AgeGrade.ageStandard(_ageGradeData, { sex, age, distKm: d });
  if (std == null) { out.innerHTML = toolsHint('Pas de référence pour cette combinaison (âge 5 à 100 ans, distance de 1 mile à 200 km).'); return; }
  const pct = std / t * 100;
  const level = (typeof AGE_GRADE_LEVELS !== 'undefined' ? AGE_GRADE_LEVELS.find(l => pct >= l.min) : null);
  out.innerHTML = `<div class="tl-age"><div class="tl-age-pct">${pct.toFixed(1).replace('.', ',')} %</div>
    <div class="tl-age-txt">Temps de référence à ${age} ans : <strong>${ToolsCalc.fmtTime(std)}</strong> (${ToolsCalc.fmtPace(std / d)})${level ? `<br><span class="tl-muted">Repère : ${level.label}</span>` : ''}</div></div>`;
}
