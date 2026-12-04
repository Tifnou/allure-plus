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

// Repères usuels de lecture d'un indice d'âge (classes d'âge-grade de la littérature master/USATF-WMA) :
// ce ne sont pas des seuils officiels de la table, juste des paliers pour se situer.
const AGE_GRADE_LEVELS = [
  { min: 80, label: 'Niveau national', color: '#7c3aed', tint: 'rgba(124,58,237,0.10)' },
  { min: 70, label: 'Niveau régional', color: '#2563eb', tint: 'rgba(37,99,235,0.09)' },
  { min: 60, label: 'Bon niveau de club', color: '#16a34a', tint: 'rgba(22,163,74,0.09)' },
  { min: 50, label: 'Coureur régulier', color: '#f59e0b', tint: 'rgba(245,158,11,0.08)' },
  { min: 0, label: 'Course plaisir / reprise', color: '#64748b', tint: 'rgba(100,116,139,0.07)' },
];
function ageGradeLevelOf(pct) { return AGE_GRADE_LEVELS.find(l => pct >= l.min) || AGE_GRADE_LEVELS[AGE_GRADE_LEVELS.length - 1]; }
const ageGradeBandsPlugin = {
  id: 'ageGradeBands',
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea: a, scales: { y } } = chart; if (!a || !y) return;
    ctx.save();
    AGE_GRADE_LEVELS.forEach((l, i) => {
      const top = i === 0 ? y.max : AGE_GRADE_LEVELS[i - 1].min, bottom = Math.max(l.min, y.min);
      if (top <= y.min || bottom >= y.max) return;
      const yTop = y.getPixelForValue(Math.min(top, y.max)), yBot = y.getPixelForValue(bottom);
      ctx.fillStyle = l.tint; ctx.fillRect(a.left, yTop, a.right - a.left, yBot - yTop);
      ctx.fillStyle = 'rgba(100,116,139,0.85)'; ctx.font = '600 10.5px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
      ctx.fillText(l.label, a.right - 6, yTop + 4);
    });
    ctx.restore();
  },
};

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
  const yearAgo = Date.now() - 365 * 86400000;
  const recent = pts.filter(p => p.x >= yearAgo).map(p => p.y).sort((a, b) => a - b);
  const med = recent.length ? recent[Math.floor(recent.length / 2)] : null;
  const explain = `<div class="stats-age-explain">
      <p><strong>C'est quoi ?</strong> L'indice d'âge compare ton chrono à celui du <em>meilleur niveau mondial pour ton âge et ton sexe</em> sur la même distance. <strong>100 %</strong> = le record du monde de ta catégorie. Il permet de comparer des courses de distances et d'années différentes, même si tu as vieilli entre-temps : un chrono plus lent à 45 ans peut valoir autant qu'un plus rapide à 35 ans.</p>
      <p class="stats-age-me">Calcul pour : <strong>${prof.sex === 'F' ? 'une femme' : 'un homme'}</strong>, <strong>${AgeGrade.ageAt(prof.birthDate, new Date().toISOString().slice(0, 10))} ans</strong> aujourd'hui (l'âge pris en compte pour chaque course est celui du jour de la course).</p>
      <div class="stats-age-levels">${AGE_GRADE_LEVELS.map(l => `<span class="stats-age-level" style="background:${l.tint.replace(/0\.\d+\)/, '0.22)')}"><b>${l.min ? l.min + ' %+' : '< 50 %'}</b> ${l.label}</span>`).join('')}</div>
      ${med != null ? `<p class="stats-age-me">Sur les 12 derniers mois, ton indice médian est de <strong>${String(Math.round(med * 10) / 10).replace('.', ',')} %</strong> : <strong>${ageGradeLevelOf(med).label.toLowerCase()}</strong>. Une hausse d'un point d'un trimestre à l'autre est déjà une vraie progression.</p>` : ''}
    </div>`;
  box.innerHTML = explain + `<div class="stats-age-wrap"><canvas id="stats-age-canvas"></canvas></div>
    <p class="stats-age-note">${pts.length} courses sur route. Meilleur indice : <strong>${String(best.y).replace('.', ',')} %</strong> (${escapeHtml(best.name || 'course')}, ${new Date(best.x).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' })}). Un repère pour comparer des courses d\u2019âges et de distances différents, pas une note.</p>`;
  const canvas = document.getElementById('stats-age-canvas');
  if (!canvas || typeof Chart === 'undefined') return;
  if (_statsAgeChart) _statsAgeChart.destroy();
  const base = (typeof chartOptions === 'function') ? chartOptions() : { plugins: {}, scales: { x: {}, y: {} } };
  _statsAgeChart = new Chart(canvas.getContext('2d'), {
    type: 'scatter',
    plugins: [ageGradeBandsPlugin],
    data: { datasets },
    options: {
      ...base, responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: true },
      plugins: { ...base.plugins, legend: { display: true, position: 'bottom' },
        tooltip: { padding: 12, bodySpacing: 7, titleMarginBottom: 8, callbacks: {
          title: items => { const p = items[0].raw; return (p.name || 'Course') + ' — ' + new Date(p.x).toLocaleDateString('fr-FR'); },
          label: item => { const p = item.raw; const lv = ageGradeLevelOf(p.y);
            const T = sec => (fmtRaceTime ? fmtRaceTime(sec) : sec + ' s');
            const g = groupOf(p.dist), same = pts.filter(q => groupOf(q.dist) === g && Math.abs(q.dist - p.dist) / p.dist < 0.05);
            const pr = same.reduce((a, b) => (b.sec < a.sec ? b : a), p);
            const std = AgeGrade.ageStandard(_ageGradeData, { sex: prof.sex, age: p.age, distKm: p.dist });
            const pct = String(p.y).replace('.', ',');
            const lines = [`Indice d’âge : ${pct} %  (${lv.label})`,
              `Distance : ${p.dist.toFixed(1).replace('.', ',')} km`,
              `Chrono : ${T(p.sec)}  (à ${p.age} ans)`];
            if (std) lines.push(`Référence à ${p.age} ans : ${T(std)}  (= 100 %)`);
            if (same.length > 1) lines.push(`Meilleur chrono sur cette distance : ${T(pr.sec)}${pr === p ? '  (celui-ci)' : ''}`);
            return lines; },
          labelColor: item => { const c = ageGradeLevelOf(item.raw.y).color; return { borderColor: c, backgroundColor: c, borderWidth: 2 }; },
        } } },
      scales: {
        x: { ...(base.scales && base.scales.x), type: 'linear', ticks: { ...((base.scales && base.scales.x && base.scales.x.ticks) || {}), callback: v => new Date(v).getFullYear(), maxTicksLimit: 8 } },
        y: { ...(base.scales && base.scales.y), title: { display: true, text: 'Indice d\u2019âge (%)' } },
      },
    },
  });
}
