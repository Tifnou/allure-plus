// ============================================================================
// stats_compare.js — modale « Comparer » de la page Statistiques (v2)
// ----------------------------------------------------------------------------
// Remplace l'ancienne comparaison (5 chiffres + 1 graphique). Calculs dans stats_compare_calc.js
// (purs, testés) ; ici uniquement l'interface :
//   1. barre de réglages : périodes (années, « même période », période libre, référence) et sports ;
//   2. chiffres clés avec écart par rapport à la période de référence ;
//   3. un graphique (cumul / mois / semaine × km, D+, temps, activités) ;
//   4. sections repliables : rythme et allure, effort et forme, régularité, records et courses.
// Les années viennent de la sélection de la page (_statsCompareYears) ; on peut en ajouter ici.
// Dépend de stats.js (ensureYearLoaded, getStatsYearRange, isRunOrTrail…) et d'app.js (formatPace…).
// ============================================================================
const SCMP_COLORS = ['#2563EB', '#7C3AED', '#16A34A', '#D97706', '#DC2626', '#0891B2'];
const SCMP_MAX_PERIODS = 6;
const SCMP_SPORTS = [
  { key: 'running', label: 'Course' }, { key: 'trail', label: 'Trail' }, { key: 'cycling', label: 'Vélo' },
  { key: 'walking', label: 'Marche' }, { key: 'cardio', label: 'Cardio' }, { key: 'swimming', label: 'Natation' },
];
const SCMP_METRICS = [
  { key: 'km', label: 'Km', unit: 'km' }, { key: 'elevation', label: 'D+', unit: 'm' },
  { key: 'hours', label: 'Temps', unit: 'h' }, { key: 'count', label: 'Activités', unit: '' },
];
const SCMP_MODES = [{ key: 'cumul', label: 'Cumul' }, { key: 'month', label: 'Mois' }, { key: 'week', label: 'Semaine' }];

const _scmp = {
  sports: ['all'], custom: null, samePeriod: null, refId: null,
  metric: 'km', mode: 'cumul', open: new Set(['pace']), charts: [], races: null, busy: false,
};

const scmpEsc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const scmpInt = v => Math.round(v).toLocaleString('fr-FR');
const scmpDec = (v, n = 1) => v.toLocaleString('fr-FR', { minimumFractionDigits: n, maximumFractionDigits: n });
const scmpHours = h => { const t = Math.round(h * 60); return `${Math.floor(t / 60)} h ${String(t % 60).padStart(2, '0')}`; };
// Les écarts se calculent sur les valeurs AFFICHÉES (arrondies) : 140 → 141 doit donner +1, pas +2
const scmpR0 = v => (v == null || isNaN(v) ? v : Math.round(v));
const scmpR1 = v => (v == null || isNaN(v) ? v : Math.round(v * 10) / 10);
const scmpSign = v => (v > 0 ? '+' : v < 0 ? '−' : '');

function isStatsModalOpen() { return !!document.getElementById('stats-compare-modal'); }

function openStatsCompareModal() {
  if (_statsCompareYears.size < 2 || isStatsModalOpen()) return;
  _scmp.sports = Array.isArray(_statsSportFilter) ? [..._statsSportFilter] : ['all'];
  _scmp.custom = null; _scmp.refId = null; _scmp.races = null;
  _scmp.samePeriod = null; // décidé au premier rendu : activé si l'année en cours fait partie des périodes
  const backdrop = document.createElement('div');
  backdrop.className = 'stats-modal-backdrop';
  backdrop.id = 'stats-compare-modal';
  backdrop.innerHTML = `
    <div class="stats-modal scmp-modal" onclick="event.stopPropagation()">
      <div class="stats-modal-header">
        <h2>Comparaison</h2>
        <button class="stats-modal-close" id="stats-modal-close-btn" aria-label="Fermer">&times;</button>
      </div>
      <div id="scmp-root"></div>
    </div>`;
  document.body.appendChild(backdrop);
  attachBackdropClose(backdrop, closeStatsCompareModal);
  document.getElementById('stats-modal-close-btn').addEventListener('click', closeStatsCompareModal);
  // Sur la boîte elle-même (son onclick arrête la propagation vers le fond, qui ferme la modale)
  const box = backdrop.querySelector('.scmp-modal');
  box.addEventListener('click', scmpOnClick);
  box.addEventListener('change', scmpOnChange);
  box.addEventListener('toggle', e => {
    const d = e.target.closest && e.target.closest('details[data-sec]');
    if (!d) return;
    if (d.open) _scmp.open.add(d.dataset.sec); else _scmp.open.delete(d.dataset.sec);
  }, true);
  renderStatsCompareModalContent();
}

function closeStatsCompareModal() {
  scmpDestroyCharts();
  const m = document.getElementById('stats-compare-modal');
  if (m) m.remove();
}

function scmpDestroyCharts() { _scmp.charts.forEach(c => { try { c.destroy(); } catch (e) {} }); _scmp.charts = []; }

// ── Périodes ───────────────────────────────────────────────────────────
function scmpPeriods() {
  const years = Array.from(_statsCompareYears).sort((a, b) => a - b);
  const cy = new Date().getFullYear();
  if (_scmp.samePeriod == null) _scmp.samePeriod = years.includes(cy) && years.length > 1;
  const until = _scmp.samePeriod ? new Date() : null;
  const list = years.map(y => StatsCompareCalc.makePeriod({ kind: 'year', year: y, samePeriodUntil: until }));
  if (_scmp.custom) list.push(StatsCompareCalc.makePeriod({ kind: 'custom', start: _scmp.custom.start, end: _scmp.custom.end }));
  return list.map((p, i) => ({ ...p, color: SCMP_COLORS[i % SCMP_COLORS.length] }));
}

function scmpSummaries(periods) {
  return periods.map(p => {
    const acts = StatsCompareCalc.filterActivities(_allActivities, p, _scmp.sports, activityMatchesSportFilter);
    return { acts, s: StatsCompareCalc.summarize(acts, p, isRunOrTrail) };
  });
}

// ── Écarts ─────────────────────────────────────────────────────────────
function scmpDeltaHtml(d, kind) {
  if (!d) return '';
  let txt = '';
  if (kind === 'pct') { if (d.pct == null) return ''; txt = `${scmpSign(d.pct)}${Math.abs(d.pct) < 10 ? scmpDec(Math.abs(d.pct)) : scmpInt(Math.abs(d.pct))} %`; }
  else if (kind === 'sec') txt = `${scmpSign(d.abs)}${scmpInt(Math.abs(d.abs))} s/km`;
  else if (kind === 'bpm') txt = `${scmpSign(d.abs)}${scmpDec(Math.abs(d.abs), 0)} bpm`;
  else if (kind === 'dec') txt = `${scmpSign(d.abs)}${scmpDec(Math.abs(d.abs), 1)}`;
  else txt = `${scmpSign(d.abs)}${scmpInt(Math.abs(d.abs))}`;
  if (/^[+−]?(0|0,0)(\D|$)/.test(txt) || Math.abs(d.abs) < 1e-9) return '<span class="scmp-delta scmp-delta--n">=</span>';
  return `<span class="scmp-delta scmp-delta--${d.verdict}">${txt}</span>`;
}

// Une ligne = un indicateur, une colonne = une période (+ écart par rapport à la référence)
function scmpRow(row, sums, refIdx) {
  const vals = sums.map(x => row.get(x.s));
  const cells = vals.map((v, i) => {
    const isRef = i === refIdx;
    const d = !isRef && refIdx >= 0 ? StatsCompareCalc.delta(v, vals[refIdx], row.dir || 'up') : null;
    const shown = v == null || (typeof v === 'number' && isNaN(v)) ? '<span class="scmp-na">—</span>' : row.fmt(v, sums[i].s);
    return `<div class="scmp-cell${isRef ? ' scmp-cell--ref' : ''}"><span class="scmp-val">${shown}</span>${scmpDeltaHtml(d, row.dk || 'pct')}</div>`;
  }).join('');
  return `<div class="scmp-row"><div class="scmp-rowlabel">${row.label}</div>${cells}</div>`;
}

function scmpTable(rows, sums, periods, refIdx) {
  const cols = `grid-template-columns:minmax(120px,1.1fr) repeat(${periods.length},minmax(96px,1fr))`;
  const head = `<div class="scmp-row scmp-row--head" style="${cols}"><div></div>${periods.map((p, i) => `<div class="scmp-cell"><span class="scmp-dot" style="background:${p.color}"></span>${scmpEsc(p.label)}${i === refIdx ? ' <span class="scmp-reftag">réf.</span>' : ''}</div>`).join('')}</div>`;
  return `<div class="scmp-table">${head}${rows.map(r => scmpRow(r, sums, refIdx).replace('class="scmp-row"', `class="scmp-row" style="${cols}"`)).join('')}</div>`;
}

// ── Rendu principal ────────────────────────────────────────────────────
function scmpControls(periods, refIdx) {
  const chips = periods.map((p, i) => {
    const removable = periods.length > 2 || p.kind === 'custom';
    const key = p.kind === 'custom' ? 'custom' : p.year;
    return `<span class="scmp-chip" style="--c:${p.color}">
      <button type="button" class="scmp-chip-main" data-act="ref" data-id="${scmpEsc(p.id)}" title="${i === refIdx ? 'Période de référence' : 'Prendre comme référence'}"><span class="scmp-dot" style="background:${p.color}"></span>${scmpEsc(p.label)}${i === refIdx ? '<span class="scmp-reftag">réf.</span>' : ''}</button>
      ${removable ? `<button type="button" class="scmp-chip-x" data-act="remove" data-key="${key}" aria-label="Retirer ${scmpEsc(p.label)}">&times;</button>` : ''}
    </span>`;
  }).join('');
  const taken = new Set(_statsCompareYears);
  const free = getStatsYearRange().filter(y => !taken.has(y));
  const canAdd = periods.length < SCMP_MAX_PERIODS;
  const addYear = canAdd && free.length ? `<select class="scmp-select" data-act="add-year" aria-label="Ajouter une année"><option value="">+ Année</option>${free.map(y => `<option value="${y}">${y}</option>`).join('')}</select>` : '';
  const addCustom = canAdd && !_scmp.custom ? `<button type="button" class="scmp-btn" data-act="custom-open">+ Période libre</button>` : '';
  const hasCurrent = _statsCompareYears.has(new Date().getFullYear()) && _statsCompareYears.size > 1;
  const today = new Date();
  const sameLbl = `Même période (1er janv. – ${today.getDate()} ${today.toLocaleDateString('fr-FR', { month: 'short' })})`;
  const sameBtn = hasCurrent ? `<button type="button" class="scmp-toggle${_scmp.samePeriod ? ' on' : ''}" data-act="same" aria-pressed="${!!_scmp.samePeriod}">${sameLbl}</button>` : '';
  const sports = SCMP_SPORTS.map(s => `<button type="button" class="scmp-pill${!_scmp.sports.includes('all') && _scmp.sports.includes(s.key) ? ' on' : ''}" data-act="sport" data-key="${s.key}">${s.label}</button>`).join('');
  const customForm = `<div class="scmp-custom" id="scmp-custom" hidden>
      <label>Du <input type="date" id="scmp-c-start"></label><label>au <input type="date" id="scmp-c-end"></label>
      <button type="button" class="scmp-btn scmp-btn--go" data-act="custom-add">Ajouter</button>
      <button type="button" class="scmp-btn" data-act="custom-cancel">Annuler</button></div>`;
  return `<div class="scmp-controls">
    <div class="scmp-line"><span class="scmp-lbl">Périodes</span><div class="scmp-chips">${chips}${addYear}${addCustom}${sameBtn}</div></div>
    ${customForm}
    <div class="scmp-line"><span class="scmp-lbl">Activités</span><div class="scmp-chips">
      <button type="button" class="scmp-pill${_scmp.sports.includes('all') ? ' on' : ''}" data-act="sport" data-key="all">Tout</button>${sports}</div></div>
    <div class="scmp-hint">Les écarts se lisent par rapport à la période marquée « réf. » — cliquez sur une autre pour la changer.</div>
  </div>`;
}

function scmpKpis(sums, periods, refIdx) {
  const defs = [
    { label: 'Distance', get: s => scmpR1(s.totals.km), fmt: v => `${scmpDec(v)} km`, dir: 'up' },
    { label: 'D+', get: s => s.totals.elevation, fmt: v => `${scmpInt(v)} m`, dir: 'up' },
    { label: 'Temps', get: s => s.totals.hours, fmt: v => scmpHours(v), dir: 'up' },
    { label: 'Activités', get: s => s.totals.count, fmt: v => scmpInt(v), dir: 'up' },
    { label: 'Allure moyenne', get: s => scmpR0(s.avgPace), fmt: v => formatPace(v), dir: 'down', dk: 'sec' },
    { label: 'FC moyenne', get: s => scmpR0(s.avgHR), fmt: v => `${scmpInt(v)} bpm`, dir: 'neutral', dk: 'bpm' },
  ];
  return `<div class="scmp-kpis">${defs.map(d => {
    const vals = sums.map(x => d.get(x.s));
    const lines = vals.map((v, i) => {
      const isRef = i === refIdx;
      const dl = !isRef && refIdx >= 0 ? StatsCompareCalc.delta(v, vals[refIdx], d.dir) : null;
      return `<div class="scmp-kline"><span class="scmp-dot" style="background:${periods[i].color}"></span><span class="scmp-kname">${scmpEsc(periods[i].label)}</span><span class="scmp-kval">${v == null || isNaN(v) ? '—' : d.fmt(v)}</span>${scmpDeltaHtml(dl, d.dk || 'pct')}</div>`;
    }).join('');
    return `<div class="scmp-kpi"><div class="scmp-klabel">${d.label}</div>${lines}</div>`;
  }).join('')}</div>`;
}

function scmpHighlights(sums, periods, refIdx) {
  if (refIdx < 0 || sums.length < 2) return '';
  const last = sums.map((x, i) => i).filter(i => i !== refIdx).pop();
  const a = sums[last].s, r = sums[refIdx].s;
  const parts = [];
  const pct = (v, w) => (w ? (v - w) / w * 100 : null);
  const dk = pct(a.totals.km, r.totals.km), dd = pct(a.totals.elevation, r.totals.elevation);
  if (dk != null) parts.push(`${Math.abs(Math.round(dk))} % de km en ${dk >= 0 ? 'plus' : 'moins'}`);
  if (dd != null) parts.push(`${Math.abs(Math.round(dd))} % de D+ en ${dd >= 0 ? 'plus' : 'moins'}`);
  if (a.avgPace && r.avgPace) { const dp = a.avgPace - r.avgPace; parts.push(Math.abs(dp) < 1 ? 'allure identique' : `allure ${dp < 0 ? 'plus rapide' : 'plus lente'} de ${Math.round(Math.abs(dp))} s/km`); }
  const dc = a.consistency.activeDays - r.consistency.activeDays;
  parts.push(`${Math.abs(dc)} jour${Math.abs(dc) > 1 ? 's' : ''} actif${Math.abs(dc) > 1 ? 's' : ''} en ${dc >= 0 ? 'plus' : 'moins'}`);
  return `<div class="scmp-summary"><strong>${scmpEsc(periods[last].label)}</strong> par rapport à <strong>${scmpEsc(periods[refIdx].label)}</strong> : ${parts.join(' · ')}.</div>`;
}

function scmpChartBlock() {
  const metrics = SCMP_METRICS.map(m => `<button type="button" class="scmp-pill${_scmp.metric === m.key ? ' on' : ''}" data-act="metric" data-key="${m.key}">${m.label}</button>`).join('');
  const modes = SCMP_MODES.map(m => `<button type="button" class="scmp-pill${_scmp.mode === m.key ? ' on' : ''}" data-act="mode" data-key="${m.key}">${m.label}</button>`).join('');
  return `<section class="scmp-card"><div class="scmp-card-head"><h3>Évolution</h3><div class="scmp-card-tools"><div class="scmp-seg">${modes}</div><div class="scmp-seg">${metrics}</div></div></div>
    <div class="scmp-chart"><canvas id="scmp-chart"></canvas></div><div class="scmp-note" id="scmp-chart-note"></div></section>`;
}

function scmpSection(id, title, sub, body) {
  return `<details class="scmp-sec" data-sec="${id}"${_scmp.open.has(id) ? ' open' : ''}><summary><span class="scmp-sec-t">${title}</span><span class="scmp-sec-s">${sub}</span></summary><div class="scmp-sec-body">${body}</div></details>`;
}

function scmpRaceKm(r) { return r.distanceKm ? `${scmpDec(r.distanceKm, r.distanceKm % 1 ? 1 : 0)} km` : ''; }

function scmpRacesHtml(periods) {
  if (_scmp.races == null) return '<div class="scmp-note">Chargement des courses…</div>';
  const cols = periods.map(p => {
    const rs = _scmp.races.filter(r => { const d = new Date(r.date); return !isNaN(d) && d >= p.start && d <= p.end; }).sort((a, b) => new Date(a.date) - new Date(b.date));
    const lines = rs.length ? rs.map(r => {
      const g = typeof raceAgeGrade === 'function' ? raceAgeGrade(r) : {};
      return `<div class="scmp-race"><span class="scmp-race-n">${scmpEsc(r.name || 'Course')}</span><span class="scmp-race-m">${new Date(r.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} · ${scmpRaceKm(r)}${r.durationSec ? ' · ' + formatDuration(r.durationSec) : ''}${r.dnf ? ' · abandon' : ''}${g && g.pct ? ` · indice ${scmpDec(g.pct)} %` : ''}</span></div>`;
    }).join('') : '<div class="scmp-na">Aucune course enregistrée</div>';
    return `<div class="scmp-racecol"><div class="scmp-racehead"><span class="scmp-dot" style="background:${p.color}"></span>${scmpEsc(p.label)} <span class="scmp-na">(${rs.length})</span></div>${lines}</div>`;
  }).join('');
  return `<div class="scmp-races" style="grid-template-columns:repeat(${Math.min(periods.length, 3)},minmax(0,1fr))">${cols}</div>`;
}

function renderStatsCompareModalContent() {
  const root = document.getElementById('scmp-root');
  if (!root) return;
  if (_statsCompareYears.size < 2 && !_scmp.custom) { closeStatsCompareModal(); return; }
  scmpDestroyCharts();
  const periods = scmpPeriods();
  let refIdx = periods.findIndex(p => p.id === _scmp.refId);
  if (refIdx < 0) { refIdx = 0; _scmp.refId = periods[0] && periods[0].id; }
  const sums = scmpSummaries(periods);
  const noData = sums.every(x => x.s.totals.count === 0);

  const paceRows = [
    { label: 'Allure moyenne (course)', get: s => scmpR0(s.avgPace), fmt: v => formatPace(v), dir: 'down', dk: 'sec' },
    ...StatsCompareCalc.PACE_BANDS.map((b, k) => ({ label: `Meilleure allure · ${b.label}`, get: s => scmpR0(s.paceBands[k].best), fmt: (v, s) => `${formatPace(v)} <small class="scmp-sub">${s.paceBands[k].count} sortie${s.paceBands[k].count > 1 ? 's' : ''}</small>`, dir: 'down', dk: 'sec' })),
    ...StatsCompareCalc.PACE_BANDS.map((b, k) => ({ label: `Allure moyenne · ${b.label}`, get: s => scmpR0(s.paceBands[k].avg), fmt: v => formatPace(v), dir: 'down', dk: 'sec' })),
  ];
  const effortRows = [
    { label: 'VO₂max moyenne', get: s => scmpR1(s.vo2Avg), fmt: v => scmpDec(v), dir: 'up', dk: 'dec' },
    { label: 'VO₂max dernière valeur', get: s => scmpR1(s.vo2Last), fmt: v => scmpDec(v), dir: 'up', dk: 'dec' },
    { label: 'FC moyenne', get: s => scmpR0(s.avgHR), fmt: v => `${scmpInt(v)} bpm`, dir: 'neutral', dk: 'bpm' },
    { label: 'FC maximale', get: s => s.maxHR, fmt: v => `${scmpInt(v)} bpm`, dir: 'neutral', dk: 'bpm' },
    { label: 'Effet aérobie moyen', get: s => scmpR1(s.teAero), fmt: v => scmpDec(v), dir: 'neutral', dk: 'dec' },
    { label: 'Effet anaérobie moyen', get: s => scmpR1(s.teAna), fmt: v => scmpDec(v), dir: 'neutral', dk: 'dec' },
    { label: 'Calories', get: s => s.totals.calories, fmt: v => scmpInt(v), dir: 'neutral' },
  ];
  const regRows = [
    { label: 'Jours actifs', get: s => s.consistency.activeDays, fmt: (v, s) => `${scmpInt(v)} <small class="scmp-sub">${s.consistency.activePct} %</small>`, dir: 'up', dk: 'abs' },
    { label: 'Plus longue série de jours', get: s => s.consistency.longestStreak, fmt: v => `${scmpInt(v)} j`, dir: 'up', dk: 'abs' },
    { label: 'Km par semaine (moyenne)', get: s => scmpR1(s.consistency.avgWeeklyKm), fmt: v => scmpDec(v), dir: 'up' },
    { label: 'Meilleure semaine', get: s => scmpR1(s.consistency.bestWeekKm), fmt: v => `${scmpDec(v)} km`, dir: 'up' },
    { label: 'Semaines à 50 km et plus', get: s => s.consistency.weeksOver50, fmt: v => scmpInt(v), dir: 'up', dk: 'abs' },
    { label: 'Semaines sans activité', get: s => s.consistency.weeksEmpty, fmt: v => scmpInt(v), dir: 'down', dk: 'abs' },
  ];
  const recRows = [
    { label: 'Plus longue sortie', get: s => s.longest && s.longest.km, fmt: (v, s) => `${scmpDec(v)} km <small class="scmp-sub">${s.longest.date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</small>`, dir: 'up' },
    { label: 'Plus gros dénivelé', get: s => s.mostElev && s.mostElev.elevation, fmt: (v, s) => `${scmpInt(v)} m <small class="scmp-sub">${s.mostElev.date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</small>`, dir: 'up' },
  ];
  const sportKeys = [...new Set(sums.flatMap(x => Object.keys(x.s.sports)))];
  const sportRows = sportKeys.length > 1 ? sportKeys.sort().map(k => ({ label: SPORT_TYPE_LABELS_FR[k] || k, get: s => (s.sports[k] ? s.sports[k].km : 0), fmt: (v, s) => `${scmpDec(v)} km <small class="scmp-sub">${s.sports[k] ? s.sports[k].count : 0}×</small>`, dir: 'neutral' })) : [];

  root.innerHTML = `
    ${scmpControls(periods, refIdx)}
    ${noData ? '<div class="scmp-empty">Aucune activité pour ces périodes et ces sports.</div>' : `
    ${scmpHighlights(sums, periods, refIdx)}
    ${scmpKpis(sums, periods, refIdx)}
    ${scmpChartBlock()}
    ${scmpSection('pace', 'Rythme et allure', 'allure par distance, meilleures sorties', scmpTable(paceRows, sums, periods, refIdx) + '<div class="scmp-note">Allures calculées sur les sorties de course et de trail seulement. Une distance sans sortie reste vide.</div>')}
    ${scmpSection('effort', 'Effort et forme', 'VO₂max, fréquence cardiaque, effet d’entraînement', scmpTable(effortRows, sums, periods, refIdx))}
    ${scmpSection('regular', 'Régularité', 'jours actifs, séries, semaines, jours préférés', scmpTable(regRows, sums, periods, refIdx) + '<div class="scmp-chart scmp-chart--sm"><canvas id="scmp-weekday"></canvas></div><div class="scmp-note">Répartition des séances par jour de la semaine (en % des séances de chaque période).</div>')}
    ${scmpSection('records', 'Records et courses', 'plus longues sorties, courses courues', scmpTable(recRows, sums, periods, refIdx) + (sportRows.length ? `<div class="scmp-subtitle">Répartition par sport</div>${scmpTable(sportRows, sums, periods, refIdx)}` : '') + `<div class="scmp-subtitle">Courses de la période</div><div id="scmp-races">${scmpRacesHtml(periods)}</div>`)}
    `}`;

  if (!noData) { scmpDrawChart(periods, sums); scmpDrawWeekdays(periods, sums); scmpEnsureRaces(periods); }
}

// ── Graphiques ─────────────────────────────────────────────────────────
function scmpDrawChart(periods, sums) {
  const canvas = document.getElementById('scmp-chart');
  if (!canvas || typeof Chart === 'undefined') return;
  const metric = SCMP_METRICS.find(m => m.key === _scmp.metric);
  const mode = _scmp.mode;
  const series = periods.map((p, i) => StatsCompareCalc.buildSeries(sums[i].acts, p, metric.key, mode));
  const n = Math.max(...series.map(s => s.length));
  const refStart = periods[0].start;
  let labels;
  if (mode === 'month') labels = STATS_MONTHS_FR;
  else if (mode === 'week') labels = Array.from({ length: n }, (_, i) => `S${i + 1}`);
  else labels = Array.from({ length: n }, (_, i) => new Date(refStart.getFullYear(), refStart.getMonth(), refStart.getDate() + i).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }));
  const base = chartOptions();
  const unit = metric.unit ? ` ${metric.unit}` : '';
  const datasets = periods.map((p, i) => ({
    label: p.label, data: series[i], borderColor: p.color, backgroundColor: mode === 'month' ? p.color : p.color + '22',
    borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: mode === 'cumul' ? 0.15 : 0.25, spanGaps: false, borderRadius: 4,
  }));
  const chart = new Chart(canvas.getContext('2d'), {
    type: mode === 'month' ? 'bar' : 'line',
    data: { labels, datasets },
    options: {
      ...base, interaction: { mode: 'index', intersect: false },
      scales: { x: { ...base.scales.x, ticks: { ...base.scales.x.ticks, maxTicksLimit: mode === 'cumul' ? 12 : 14, autoSkip: true } }, y: { ...base.scales.y, beginAtZero: true } },
      plugins: { ...base.plugins, legend: { display: true, position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } },
        tooltip: { ...base.plugins.tooltip, callbacks: { label: c => c.parsed.y == null ? '' : `${c.dataset.label} : ${metric.key === 'hours' ? scmpHours(c.parsed.y) : scmpInt(c.parsed.y) + unit}` } } },
    },
  });
  _scmp.charts.push(chart);
  const note = document.getElementById('scmp-chart-note');
  if (note) note.textContent = mode === 'cumul' ? 'Cumul depuis le début de chaque période : la courbe qui est au-dessus est en avance.' : mode === 'month' ? 'Total par mois.' : 'Total par semaine depuis le début de chaque période.';
}

function scmpDrawWeekdays(periods, sums) {
  const canvas = document.getElementById('scmp-weekday');
  if (!canvas || typeof Chart === 'undefined') return;
  const base = chartOptions();
  const chart = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: { labels: STATS_WEEKDAYS_FR.map(d => d.slice(0, 3)), datasets: periods.map((p, i) => {
      const tot = sums[i].s.weekdays.reduce((a, b) => a + b, 0) || 1;
      return { label: p.label, data: sums[i].s.weekdays.map(v => Math.round(v / tot * 100)), backgroundColor: p.color, borderRadius: 4 };
    }) },
    options: { ...base, plugins: { ...base.plugins, legend: { display: false }, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.dataset.label} : ${c.parsed.y} %` } } },
      scales: { x: base.scales.x, y: { ...base.scales.y, ticks: { ...base.scales.y.ticks, callback: v => v + ' %' } } } },
  });
  _scmp.charts.push(chart);
}

async function scmpEnsureRaces(periods) {
  if (_scmp.races != null) return;
  try {
    const [races] = await Promise.all([fetch('/api/races').then(r => r.json()), typeof loadAgeGradeData === 'function' ? loadAgeGradeData() : null]);
    _scmp.races = Array.isArray(races) ? races : [];
  } catch (e) { _scmp.races = []; }
  const box = document.getElementById('scmp-races');
  if (box) box.innerHTML = scmpRacesHtml(periods);
}

// ── Actions ────────────────────────────────────────────────────────────
async function scmpOnClick(e) {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  if (act === 'sport') {
    const k = t.dataset.key;
    if (k === 'all') _scmp.sports = ['all'];
    else {
      const cur = _scmp.sports.filter(x => x !== 'all');
      const i = cur.indexOf(k);
      if (i >= 0) cur.splice(i, 1); else cur.push(k);
      _scmp.sports = cur.length ? cur : ['all'];
    }
    return renderStatsCompareModalContent();
  }
  if (act === 'metric') { _scmp.metric = t.dataset.key; return renderStatsCompareModalContent(); }
  if (act === 'mode') { _scmp.mode = t.dataset.key; return renderStatsCompareModalContent(); }
  if (act === 'same') { _scmp.samePeriod = !_scmp.samePeriod; return renderStatsCompareModalContent(); }
  if (act === 'ref') { _scmp.refId = t.dataset.id; return renderStatsCompareModalContent(); }
  if (act === 'remove') {
    if (t.dataset.key === 'custom') _scmp.custom = null; else _statsCompareYears.delete(parseInt(t.dataset.key));
    renderStatsCompareBar();
    renderStatsYearsList();
    return renderStatsCompareModalContent();
  }
  if (act === 'custom-open') { const f = document.getElementById('scmp-custom'); if (f) f.hidden = false; return; }
  if (act === 'custom-cancel') { const f = document.getElementById('scmp-custom'); if (f) f.hidden = true; return; }
  if (act === 'custom-add') {
    const s = document.getElementById('scmp-c-start').value, en = document.getElementById('scmp-c-end').value;
    if (!s || !en || s > en) { if (typeof showToast === 'function') showToast('Choisissez une date de début et une date de fin valides', 'info'); return; }
    const start = new Date(s + 'T00:00:00'), end = new Date(en + 'T23:59:59');
    try { for (let y = start.getFullYear(); y <= end.getFullYear(); y++) await ensureYearLoaded(y); }
    catch (err) { if (typeof showToast === 'function') showToast('Impossible de charger ces années', 'error'); return; }
    _scmp.custom = { start, end };
    return renderStatsCompareModalContent();
  }
}

async function scmpOnChange(e) {
  const t = e.target.closest('[data-act="add-year"]');
  if (!t || !t.value) return;
  const y = parseInt(t.value);
  t.disabled = true;
  try { await ensureYearLoaded(y); } catch (err) { t.disabled = false; if (typeof showToast === 'function') showToast('Impossible de charger ' + y, 'error'); return; }
  _statsCompareYears.add(y);
  renderStatsCompareBar();
  renderStatsYearsList();
  renderStatsCompareModalContent();
}
