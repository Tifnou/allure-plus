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
    sleepMinNights: 4,          // sur les 7 dernières
    sleepBadSec: 6 * 3600, sleepShortSec: 7 * 3600,
    sleepBadScore: 60, sleepFairScore: 70, sleepGoodScore: 75,
    sleepSpreadSec: 2 * 3600,   // écart entre la nuit la plus longue et la plus courte
    sleepPhaseDropPts: 3,       // recul d’une phase (points de %) face à l’habitude
    loadCapLow: 0.75,           // plancher conseillé : 75 % des 7 derniers jours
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

  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const hm = sec => { const m = Math.round(sec / 60); return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0'); };

  // nights : [{ date: 'AAAA-MM-JJ', sec, score }] — bilan des 7 dernières nuits, comparées aux précédentes
  function sleepRule(nights, now) {
    const all = (nights || []).filter(n => n.sec > 0 && n.date);
    const limit = dayStart(now) - 6 * DAY;
    const recent = all.filter(n => time(n.date + ' 00:00') >= limit);
    if (recent.length < CFG.sleepMinNights) return null;
    const older = all.filter(n => time(n.date + ' 00:00') < limit);
    const sec = mean(recent.map(n => n.sec));
    const scores = recent.map(n => n.score).filter(s => s > 0);
    const score = scores.length ? Math.round(mean(scores)) : null;
    const level = (sec < CFG.sleepBadSec || (score != null && score < CFG.sleepBadScore)) ? 'bad'
      : (sec < CFG.sleepShortSec || (score != null && score < CFG.sleepFairScore)) ? 'short'
      : (score == null || score >= CFG.sleepGoodScore) ? 'good' : 'fair';
    const sorted = [...recent].sort((a, b) => a.sec - b.sec);
    // part d’une phase (% du sommeil), seulement sur les nuits qui la fournissent
    const share = (list, key) => { const l = list.filter(n => n[key] > 0); return l.length >= 4 ? Math.round(mean(l.map(n => n[key] / n.sec)) * 100) : null; };
    return { level, sec, score, nights: recent.length,
      best: sorted[sorted.length - 1], worst: sorted[0], spreadSec: sorted[sorted.length - 1].sec - sorted[0].sec,
      deepPct: share(recent, 'deep'), deepHabit: older.length >= 10 ? share(older, 'deep') : null,
      remPct: share(recent, 'rem'), remHabit: older.length >= 10 ? share(older, 'rem') : null,
      shortNights: recent.filter(n => n.sec < CFG.sleepBadSec).length,
      deltaMin: older.length >= 10 ? Math.round((sec - mean(older.map(n => n.sec))) / 60) : null };
  }

  const SLEEP_TEXT = {
    bad:   { kind: 'warn', title: 'Sommeil insuffisant ces derniers jours', action: 'Pas d’intensité en plus : remplacez une séance dure par de l’endurance facile tant que cela dure.' },
    short: { kind: 'info', title: 'Sommeil un peu juste', action: 'Gardez vos séances, mais placez la plus dure après votre meilleure nuit.' },
    fair:  { kind: 'info', title: 'Sommeil correct, qualité moyenne', action: 'Vous pouvez suivre vos séances ; surveillez vos sensations sur la plus dure.' },
    good:  { kind: 'ok',   title: 'Bon sommeil cette semaine', action: 'Vous pouvez faire vos séances intenses normalement.' },
  };
  const weekday = d => new Date(d + 'T00:00:00').toLocaleDateString('fr-FR', { weekday: 'long' });

  // Un seul point à améliorer, le plus marquant
  function sleepFocus(s) {
    if (s.sec < CFG.sleepShortSec) return `À améliorer : la durée. Il manque ${Math.round((CFG.sleepShortSec - s.sec) / 60)} min pour atteindre 7 h ; avancez le coucher d’autant.`;
    if (s.spreadSec > CFG.sleepSpreadSec) return `À améliorer : la régularité. ${hm(s.spreadSec)} d’écart entre vos nuits ; gardez la même heure de réveil, week-end compris.`;
    if (s.deepPct != null && s.deepHabit != null && s.deepHabit - s.deepPct >= CFG.sleepPhaseDropPts)
      return `À surveiller : sommeil profond en recul (${s.deepPct} % contre ${s.deepHabit} %). Chambre fraîche, pas d’alcool ni de gros repas tard.`;
    if (s.remPct != null && s.remHabit != null && s.remHabit - s.remPct >= CFG.sleepPhaseDropPts)
      return `À surveiller : sommeil paradoxal en recul (${s.remPct} % contre ${s.remHabit} %). Il se concentre en fin de nuit : évitez de raccourcir le réveil.`;
    return 'Rien à corriger : durée, régularité et phases sont satisfaisantes.';
  }

  function sleepAdvice(s) {
    const t = SLEEP_TEXT[s.level];
    const facts = [['Durée moyenne', hm(s.sec)]];
    if (s.score != null) facts.push(['Score Garmin moyen', s.score + ' / 100']);
    facts.push(['Nuits de moins de 6 h', s.shortNights + ' sur ' + s.nights]);
    if (s.deltaMin != null) facts.push(['Face à vos semaines précédentes', (s.deltaMin > 0 ? '+' : s.deltaMin < 0 ? '−' : '') + Math.abs(s.deltaMin) + ' min']);
    if (s.deepPct != null) facts.push(['Sommeil profond', s.deepPct + ' %' + (s.deepHabit != null ? ` (habitude ${s.deepHabit} %)` : '')]);
    if (s.remPct != null) facts.push(['Sommeil paradoxal', s.remPct + ' %' + (s.remHabit != null ? ` (habitude ${s.remHabit} %)` : '')]);
    const steps = [t.action,
      `Meilleure nuit : réveil de ${weekday(s.best.date)}, ${hm(s.best.sec)}. La plus courte : ${weekday(s.worst.date)}, ${hm(s.worst.sec)}.`,
      sleepFocus(s)];
    return { id: 'sleep', kind: t.kind, tag: 'Sommeil', title: t.title, steps, facts,
      summary: hm(s.sec) + ' par nuit en moyenne' + (s.score != null ? ', score ' + s.score + ' / 100' : ''),
      rule: `Moyenne de vos ${s.nights} dernières nuits mesurées par la montre (repère : 7 h au moins).`, page: 'health', go: 'Voir mon sommeil' };
  }

  function loadAdvice(load, input) {
    const low = Math.round(Math.max(load.avgKm, load.lastKm * CFG.loadCapLow));
    const steps = [
      `Les 7 prochains jours : entre ${low} et ${load.lastKm} km, sans dépasser la semaine écoulée.`,
      `Sorties faciles${input.efPace ? ` à ${input.efPace}` : ''}, en pouvant parler ; au plus une séance intense, suivie d’un jour sans course.`,
    ];
    if (input.nextSession) steps.push(`Prochaine séance du plan : « ${input.nextSession} ». Si les jambes sont lourdes, raccourcissez-la.`);
    return { id: 'load', kind: 'warn', tag: 'Charge', title: 'Votre volume a nettement augmenté',
      summary: `De ${load.avgKm} km par semaine en moyenne à ${load.lastKm} km sur les 7 derniers jours`, steps,
      facts: [['7 derniers jours', load.lastKm + ' km'], ['Moyenne des 4 semaines avant', load.avgKm + ' km'], ['Écart', '+' + load.pct + ' %']],
      rule: `Affiché quand les 7 derniers jours dépassent cette moyenne de plus de ${Math.round((CFG.loadRatio - 1) * 100)} %. À surveiller : douleur aux tendons, aux tibias ou aux genoux.`,
      page: 'stats', go: 'Voir mes statistiques' };
  }

  /** Renvoie les conseils déclenchés, par priorité, sans les masqués, au plus CFG.max, plus le bilan sommeil (toujours présent s'il y a assez de nuits). */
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
    if (load) out.push(loadAdvice(load, input));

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
    const list = out.filter(a => !hidden.has(a.id)).slice(0, CFG.max);
    const sleep = sleepRule(input.nights, now);
    if (sleep && !hidden.has('sleep')) {
      // mauvais sommeil : juste après la course ; sinon en fin de liste
      const at = sleep.level === 'bad' ? (list[0] && list[0].id === 'race' ? 1 : 0) : list.length;
      list.splice(at, 0, sleepAdvice(sleep));
    }
    return list;
  }

  const api = { CFG, buildAdvice, loadRule, restingHrRule, gearRule, daysToRace, regularityRule, sleepRule };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WeeklyAdvice = api;
})(typeof window !== 'undefined' ? window : globalThis);
