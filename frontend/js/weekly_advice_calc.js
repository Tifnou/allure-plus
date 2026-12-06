// ============================================================
// weekly_advice_calc.js — « À retenir cette semaine » (Synthèse) :
// règles PURES (testées : tests/weekly_advice.test.js). Tous les seuils sont
// dans CFG : valeurs de départ, à recalibrer sur retours réels.
// ============================================================
(function (root) {
  const DAY = 86400000;
  const CFG = {
    max: 3,
    loadRatio: 1.3,      // 7 derniers jours vs moyenne des 4 semaines précédentes
    loadMinAvgKm: 10,    // sous ce volume, un écart en % ne veut rien dire
    hrDeltaBpm: 5,       // FC repos au-dessus de l'habitude
    gearRatio: 0.85,
    raceDays: 21,
    nutritionMinSec: 75 * 60,
    regularityRatio: 0.85,
    regularityMinSessions: 3,
  };

  const time = d => new Date(String(d).replace(' ', 'T')).getTime();
  const dayStart = t => new Date(t).setHours(0, 0, 0, 0);
  const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  function loadRule(activities, now) {
    const runs = (activities || []).filter(a => /run/i.test(a.activityType || ''));
    const end = dayStart(now) + DAY, start7 = end - 7 * DAY, start35 = end - 35 * DAY;
    let last = 0, before = 0;
    runs.forEach(a => {
      const t = time(a.date), km = Number(a.distanceKm) || 0;
      if (t >= start7 && t < end) last += km;
      else if (t >= start35 && t < start7) before += km;
    });
    const avg = before / 4;
    if (avg < CFG.loadMinAvgKm || last <= avg * CFG.loadRatio) return null;
    return { lastKm: Math.round(last), avgKm: Math.round(avg), pct: Math.round((last / avg - 1) * 100) };
  }

  // points : [{ date: 'AAAA-MM-JJ', bpm }]
  function restingHrRule(points, now) {
    const p = (points || []).filter(x => x.bpm > 0 && x.date).sort((a, b) => time(a.date) - time(b.date));
    if (p.length < 13) return null;
    const recent = p.slice(-3), habit = p.slice(0, -3).slice(-30);
    if (dayStart(now) - dayStart(time(recent[2].date)) > 3 * DAY) return null; // données trop anciennes
    const cur = recent.reduce((s, x) => s + x.bpm, 0) / 3, ref = median(habit.map(x => x.bpm));
    if (cur - ref < CFG.hrDeltaBpm) return null;
    return { recentBpm: Math.round(cur), habitBpm: Math.round(ref) };
  }

  function gearRule(gear) {
    const worn = (gear || [])
      .filter(g => g.maxKm > 0 && (g.currentKm || 0) >= g.maxKm * CFG.gearRatio)
      .sort((a, b) => (b.currentKm / b.maxKm) - (a.currentKm / a.maxKm))[0];
    return worn ? { name: worn.name, km: Math.round(worn.currentKm), maxKm: worn.maxKm, over: worn.currentKm >= worn.maxKm } : null;
  }

  function daysToRace(raceDate, now) {
    if (!raceDate) return null;
    const t = typeof raceDate === 'number' ? raceDate : time(raceDate);
    if (!Number.isFinite(t)) return null;
    const d = Math.round((dayStart(t) - dayStart(now)) / DAY);
    return d >= 0 && d <= CFG.raceDays ? d : null;
  }

  // sessions : [{ done: bool }] des deux dernières semaines terminées du plan
  function regularityRule(sessions) {
    const total = (sessions || []).length;
    if (total < CFG.regularityMinSessions) return null;
    const done = sessions.filter(s => s.done).length;
    return done / total >= CFG.regularityRatio ? { done, total } : null;
  }

  /** Renvoie les conseils déclenchés, par priorité, sans les masqués, au plus CFG.max. */
  function buildAdvice(input) {
    const now = input.now || Date.now();
    const out = [];
    const days = daysToRace(input.raceDate, now);
    const when = days === 0 ? "aujourd'hui" : days === 1 ? 'demain' : `dans ${days} jours`;
    if (days != null) out.push({ id: 'race', kind: 'info', tag: 'Course', title: `Course ${when} : place à l'affûtage`,
      todo: 'Réduisez le volume, gardez quelques rappels d\'allure et ne testez rien de nouveau.',
      facts: [['Course', when]].concat(input.targetTime ? [['Temps visé', input.targetTime]] : []),
      rule: `Affiché quand la course de votre objectif est à ${CFG.raceDays} jours ou moins.`, page: 'goals', go: 'Voir mon objectif' });

    const hr = restingHrRule(input.restingHr, now);
    if (hr) out.push({ id: 'hr', kind: 'warn', tag: 'Forme', title: 'Votre récupération semble en retrait',
      todo: 'Si une séance intense est prévue, faites-la en version plus douce ou décalez-la d\'un jour.',
      facts: [['FC repos (3 derniers jours)', hr.recentBpm + ' bpm'], ['Votre habitude', hr.habitBpm + ' bpm']].concat(input.sleepScore ? [['Sommeil', input.sleepScore + ' / 100']] : []),
      rule: `Affiché quand la FC de repos dépasse votre habitude d'au moins ${CFG.hrDeltaBpm} bpm.`, page: 'health', go: 'Voir mes indicateurs' });

    const load = loadRule(input.activities, now);
    if (load) out.push({ id: 'load', kind: 'warn', tag: 'Charge', title: 'Votre volume a nettement augmenté',
      todo: 'Gardez les prochaines sorties faciles et évitez d\'ajouter une séance.',
      facts: [['7 derniers jours', load.lastKm + ' km'], ['Moyenne des 4 semaines avant', load.avgKm + ' km'], ['Écart', '+' + load.pct + ' %']],
      rule: `Affiché quand les 7 derniers jours dépassent cette moyenne de plus de ${Math.round((CFG.loadRatio - 1) * 100)} %.`, page: 'stats', go: 'Voir mes statistiques' });

    if (days != null && input.raceDurationSec > CFG.nutritionMinSec) out.push({ id: 'nutrition', kind: 'info', tag: 'Nutrition',
      title: 'Préparez votre stratégie de course',
      todo: 'Vérifiez vos prises de glucides et testez votre petit-déjeuner sur la prochaine sortie longue.',
      facts: [['Durée de course prévue', Math.floor(input.raceDurationSec / 3600) + ' h ' + String(Math.floor(input.raceDurationSec % 3600 / 60)).padStart(2, '0')]],
      rule: 'Course de plus d\'1 h 15 qui approche.', page: 'nutrition', go: 'Ouvrir la stratégie' });

    const g = gearRule(input.gear);
    if (g) out.push({ id: 'gear', kind: 'info', tag: 'Équipement',
      title: g.over ? `${g.name} : limite dépassée` : `${g.name} : bientôt à la limite`,
      todo: 'Prévoyez une nouvelle paire et alternez pendant la transition.',
      facts: [['Parcourus', g.km + ' km'], ['Limite fixée', g.maxKm + ' km']],
      rule: `À partir de ${Math.round(CFG.gearRatio * 100)} % du kilométrage maximum saisi.`, page: 'profile', go: 'Voir l\'équipement' });

    const reg = regularityRule(input.planSessions);
    if (reg) out.push({ id: 'regularity', kind: 'ok', tag: 'Régularité', title: 'Préparation bien suivie',
      todo: 'Rien à rattraper : continuez comme prévu.',
      facts: [['Séances faites sur 2 semaines', reg.done + ' sur ' + reg.total]],
      rule: `Au moins ${Math.round(CFG.regularityRatio * 100)} % des séances prévues réalisées.`, page: 'training', go: 'Voir le plan' });

    const hidden = new Set(input.hidden || []);
    return out.filter(a => !hidden.has(a.id)).slice(0, CFG.max);
  }

  const api = { CFG, buildAdvice, loadRule, restingHrRule, gearRule, daysToRace, regularityRule };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WeeklyAdvice = api;
})(typeof window !== 'undefined' ? window : globalThis);
