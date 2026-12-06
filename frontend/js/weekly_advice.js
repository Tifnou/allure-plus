// ============================================================
// weekly_advice.js — Bloc « À retenir cette semaine » de la Synthèse.
// Rassemble les données déjà connues de l'appli ; les règles sont dans
// weekly_advice_calc.js. « Masquer » vaut pour la semaine en cours (local,
// non synchronisé).
// ============================================================
const ADVICE_HIDDEN_KEY = 'allure_advice_hidden';
let _adviceToken = 0;

function adviceWeekKey() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return String(d.getTime());
}

function adviceHidden() {
  try {
    const s = JSON.parse(localStorage.getItem(ADVICE_HIDDEN_KEY) || '{}');
    return s.week === adviceWeekKey() ? (s.ids || []) : [];
  } catch (e) { return []; }
}

// Séances (hors renforcement) des deux dernières semaines terminées du plan
function advicePlanSessions() {
  const weeks = (typeof campusState !== 'undefined' && campusState.weeks) || [];
  let doneMap = {};
  try { doneMap = JSON.parse(localStorage.getItem('suivi_local_done') || '{}'); } catch (e) { /* rien */ }
  const now = Date.now();
  const out = [];
  weeks.filter(w => w.weekDate + 7 * 86400000 <= now && w.weekDate >= now - 22 * 86400000).forEach(w => {
    (w.sessions || []).forEach(s => {
      if (typeof isStrengthSession === 'function' && isStrengthSession(s)) return;
      out.push({ done: (doneMap[(w._id || '') + '_' + s.trainingIndex] || s.status) === 'done' });
    });
  });
  return out;
}

// Allure d'endurance (zones Allure+, jamais un % recopié) et prochaine séance non faite de la semaine
function adviceTrainingInfo() {
  const info = {};
  try {
    const r = calcAllureRef('EF', getVmaFromState());
    const f = s => Math.floor(s / 60) + "'" + String(s % 60).padStart(2, '0') + '"';
    if (r) info.efPace = `${f(r.paceMin)}–${f(r.paceMax)}/km`;
  } catch (e) { /* VMA inconnue : pas d'allure */ }
  try {
    const now = Date.now();
    const week = (campusState.weeks || []).find(w => w.weekDate <= now && now < w.weekDate + 7 * 86400000);
    const doneMap = JSON.parse(localStorage.getItem('suivi_local_done') || '{}');
    const next = week && (week.sessions || []).find(s =>
      !(typeof isStrengthSession === 'function' && isStrengthSession(s)) && (doneMap[(week._id || '') + '_' + s.trainingIndex] || s.status) !== 'done');
    if (next) info.nextSession = next.displayName || next.name;
  } catch (e) { /* pas de plan */ }
  return info;
}

function adviceRaceInfo() {
  const goal = typeof campusState !== 'undefined' ? campusState.goal : null;
  if (!goal || !goal.competitionDate) return {};
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('suivi_personal_goals') || '{}'); } catch (e) { /* rien */ }
  let durationSec = null;
  try {
    durationSec = parseTargetTime(saved.targetTime) || null;
    if (!durationSec) {
      const id = goal._id || 'plan';
      const dist = parseFloat(localStorage.getItem('suivi_objectif_dist_' + id)) || getDistFromGoal(goal) || 0;
      const dplus = parseInt(localStorage.getItem('suivi_objectif_dplus_' + id)) || 0;
      const vma = getVmaFromState();
      if (dist && vma) durationSec = estimateGoalTimeSecs(vma, getGoalRaceParams(goal, dplus, dist));
    }
  } catch (e) { /* durée inconnue : pas de conseil nutrition */ }
  return { raceDate: goal.competitionDate, targetTime: saved.targetTime || null, raceDurationSec: durationSec };
}

async function renderWeeklyAdvice() {
  const box = document.getElementById('dash-advice');
  if (!box) return;
  const token = ++_adviceToken;
  const get = url => fetch(`${API}${url}`).then(r => r.ok ? r.json() : null).catch(() => null);
  const [gear, hr, sleep] = await Promise.all([
    get('/api/gear'), get('/api/heartrate?days=35'), get('/api/sleep?days=35'),
    typeof preloadPlanState === 'function' ? preloadPlanState().catch(() => {}) : null,
  ]);
  if (token !== _adviceToken) return;
  const nights = (sleep && sleep.data) || [];
  const input = {
    activities: _allActivities,
    gear: Array.isArray(gear) ? gear : [],
    restingHr: ((hr && hr.data) || []).map(d => ({ date: d.data?.calendarDate || d.date, bpm: d.data?.restingHeartRate })),
    sleepScore: nights.length ? nights[nights.length - 1].sleepScore : null,
    nights: nights.map(n => ({ date: n.calendarDate || n.date, sec: n.sleepTimeSeconds, score: n.sleepScore, deep: n.deepSleepSeconds, rem: n.remSleepSeconds })),
    planSessions: advicePlanSessions(),
    ...adviceRaceInfo(),
    ...adviceTrainingInfo(),
  };
  drawWeeklyAdvice(box, input);
}

function drawWeeklyAdvice(box, input) {
  const hidden = adviceHidden();
  const list = WeeklyAdvice.buildAdvice({ ...input, hidden });
  const esc = s => escapeHtml(String(s));
  const body = list.length
    ? '<ul class="wa-list">' + list.map(a => `
        <li class="wa-item wa-${a.kind}">
          <span class="wa-tag">${a.tag}</span>
          <div>
            <p class="wa-title">${esc(a.title)}</p>
            ${a.summary ? `<p class="wa-todo"><b>${esc(a.summary)}.</b></p>` : ''}
            ${a.steps ? `<ul class="wa-steps">${a.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : `<p class="wa-todo">${esc(a.todo)}</p>`}
            <details class="wa-why"><summary>Pourquoi ce conseil ?</summary>
              <div class="wa-facts">${a.facts.map(f => `<span>${esc(f[0])}<b>${esc(f[1])}</b></span>`).join('')}</div>${esc(a.rule)}</details>
          </div>
          <div class="wa-actions">
            <button type="button" class="wa-go" data-page="${a.page}">${esc(a.go)}</button>
            <button type="button" class="wa-hide" data-id="${a.id}">Masquer cette semaine</button>
          </div>
        </li>`).join('') + '</ul>'
    : `<div class="wa-item wa-ok wa-calm"><span class="wa-tag">${hidden.length ? 'C\'est noté' : 'Tout va bien'}</span><span>${hidden.length ? 'Plus rien à afficher cette semaine.' : 'Rien de particulier à signaler : continuez comme prévu.'}</span></div>`;

  const weight = (typeof loadProfileData === 'function' && loadProfileData().weight) || null;
  const protein = weight ? `${Math.round(weight * 1.6)} à ${Math.round(weight * 2)} g par jour (selon votre poids)` : '1,6 à 2 g par kg et par jour';
  const basesOpen = box.querySelector('.wa-bases')?.open ? ' open' : '';
  box.innerHTML = `
    <div class="wa-head"><h2 class="card-title">À retenir cette semaine</h2><span class="wa-sub">D'après vos données récentes</span></div>
    ${body}
    <details class="wa-bases"${basesOpen}>
      <summary>Les bases <span>repères généraux</span></summary>
      <div class="wa-cols">
        <div><h3>Entraînement</h3><ul><li>Environ 80 % du temps en endurance facile</li><li>Une semaine allégée toutes les 3 à 4 semaines</li><li>Renforcement musculaire 2 fois par semaine</li></ul></div>
        <div><h3>Alimentation et eau</h3><ul><li>Protéines : ${protein}</li><li>Glucides avant les séances longues ou intenses</li><li>Boire à sa soif, davantage par forte chaleur</li></ul></div>
        <div><h3>Récupération</h3><ul><li>7 à 9 h de sommeil, à heures régulières</li><li>Au moins un jour sans course par semaine</li><li>Douleur qui persiste : consulter</li></ul></div>
      </div>
      <p class="wa-note">Repères d'entraînement, pas un avis médical.</p>
    </details>`;
  box.hidden = false;

  box.querySelectorAll('.wa-go').forEach(b => b.onclick = () => document.getElementById('nav-' + b.dataset.page)?.click());
  box.querySelectorAll('.wa-hide').forEach(b => b.onclick = () => {
    localStorage.setItem(ADVICE_HIDDEN_KEY, JSON.stringify({ week: adviceWeekKey(), ids: [...adviceHidden(), b.dataset.id] }));
    drawWeeklyAdvice(box, input);
  });
}
