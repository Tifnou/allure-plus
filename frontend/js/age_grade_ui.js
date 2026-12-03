// age_grade_ui.js — indice d'âge dans le Prédicteur (Synthèse) et la courbe de la page Statistiques.
// Calcul : age_grade.js (pur) ; données : age_grade_2025.json ; chargement + raceAgeGrade : records.js.
// Un indice est un repère de comparaison (âge, sexe, distance), jamais une note.

function ageGradeProfile() {
  try {
    const p = JSON.parse(localStorage.getItem('suivi_sport_profile') || '{}');
    if (!p.birthDate || (p.sex !== 'M' && p.sex !== 'F')) return null;
    return p;
  } catch (e) { return null; }
}

/** Indice d'âge (%) d'un chrono PRÉVU à l'âge actuel, ou null. */
function predictedAgeGrade(distKm, sec) {
  if (typeof AgeGrade === 'undefined' || typeof _ageGradeData === 'undefined' || !_ageGradeData) return null;
  const p = ageGradeProfile();
  if (!p) return null;
  const age = AgeGrade.ageAt(p.birthDate, new Date().toISOString().slice(0, 10));
  return AgeGrade.ageGrade(_ageGradeData, { sex: p.sex, age, distKm, timeSec: sec });
}

const AGE_GRADE_GROUPS = [
  { key: '5k', label: '5 km', min: 4.5, max: 5.5, color: '#2563eb' },
  { key: '10k', label: '10 km', min: 9.5, max: 10.5, color: '#16a34a' },
  { key: 'semi', label: 'Semi', min: 20, max: 22, color: '#f59e0b' },
  { key: 'mar', label: 'Marathon', min: 40, max: 44, color: '#dc2626' },
  { key: 'other', label: 'Autres distances', min: 0, max: 1e9, color: '#7c3aed' },
];

let _statsAgeChart = null;

async function renderStatsAgeGrade() {
  const box = document.getElementById('stats-age-grade-body');
  if (!box || typeof loadAgeGradeData !== 'function') return;
  try {
    await Promise.all([loadAgeGradeData(), (typeof ensureRacesLoaded === 'function' ? ensureRacesLoaded() : null)]);
  } catch (e) { /* facultatif */ }
  const races = (typeof _racesData !== 'undefined' && Array.isArray(_racesData)) ? _racesData : [];
  const prof = ageGradeProfile();
  if (!prof) {
    box.innerHTML = '<p class="stats-age-note">Renseignez votre sexe et votre date de naissance dans le Profil pour voir l\u2019évolution de votre indice d\u2019âge.</p>';
    if (_statsAgeChart) { _statsAgeChart.destroy(); _statsAgeChart = null; }
    return;
  }
  const pts = [];
  for (const r of races) {
    const ag = raceAgeGrade(r);
    if (ag.pct == null) continue;
    pts.push({ x: new Date(r.date).getTime(), y: Math.round(ag.pct * 10) / 10, name: r.name, dist: r.distanceKm, sec: r.durationSec, age: ag.age });
  }
  if (pts.length < 2) {
    box.innerHTML = '<p class="stats-age-note">Il faut au moins deux courses sur route terminées pour tracer une évolution.</p>';
    if (_statsAgeChart) { _statsAgeChart.destroy(); _statsAgeChart = null; }
    return;
  }
  const groupOf = d => AGE_GRADE_GROUPS.find(g => d >= g.min && d <= g.max) || AGE_GRADE_GROUPS[4];
  const datasets = AGE_GRADE_GROUPS.map(g => ({
    label: g.label,
    data: pts.filter(p => groupOf(p.dist) === g).sort((a, b) => a.x - b.x),
    borderColor: g.color, backgroundColor: g.color, showLine: true, tension: 0.2, pointRadius: 4, pointHoverRadius: 6, borderWidth: 2,
  })).filter(d => d.data.length);
  const best = pts.reduce((a, b) => (b.y > a.y ? b : a));
  box.innerHTML = `<div class="stats-age-wrap"><canvas id="stats-age-canvas"></canvas></div>
    <p class="stats-age-note">${pts.length} courses sur route. Meilleur indice : <strong>${String(best.y).replace('.', ',')} %</strong> (${escapeHtml(best.name || 'course')}, ${new Date(best.x).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' })}). Un repère pour comparer des courses d\u2019âges et de distances différents, pas une note.</p>`;
  const canvas = document.getElementById('stats-age-canvas');
  if (!canvas || typeof Chart === 'undefined') return;
  if (_statsAgeChart) _statsAgeChart.destroy();
  const base = (typeof chartOptions === 'function') ? chartOptions() : { plugins: {}, scales: { x: {}, y: {} } };
  _statsAgeChart = new Chart(canvas.getContext('2d'), {
    type: 'scatter',
    data: { datasets },
    options: {
      ...base, responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: true },
      plugins: { ...base.plugins, legend: { display: true, position: 'bottom' },
        tooltip: { callbacks: {
          title: items => { const p = items[0].raw; return (p.name || 'Course') + ' — ' + new Date(p.x).toLocaleDateString('fr-FR'); },
          label: item => { const p = item.raw; return `${String(p.y).replace('.', ',')} % · ${p.dist.toFixed(1).replace('.', ',')} km en ${fmtRaceTime ? fmtRaceTime(p.sec) : p.sec + ' s'} (${p.age} ans)`; },
        } } },
      scales: {
        x: { ...(base.scales && base.scales.x), type: 'linear', ticks: { ...((base.scales && base.scales.x && base.scales.x.ticks) || {}), callback: v => new Date(v).getFullYear(), maxTicksLimit: 8 } },
        y: { ...(base.scales && base.scales.y), title: { display: true, text: 'Indice d\u2019âge (%)' } },
      },
    },
  });
}
