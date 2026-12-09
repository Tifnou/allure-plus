// ═══════════════════════════════════════════════════════
// ANALYSE SEANCE PREVUE vs REALISEE
// Lie une seance du plan d'entrainement (campus.js) a une activite Garmin
// reelle (app.js) et compare les deux : volume, structure, allures,
// repetitions, regularite, pacing, recuperation, FC, derive cardiaque,
// coherence allure/FC, denivele (trail). Resultat stocke cote serveur
// (data/session_analyses.json) et rejoue depuis Entrainement ou Activites.
//
// Depend de campus.js (campusState, ALLURE_PLUS_ZONES, calcAllureRef(Trail),
// annotatePaceZones, isTrailSession, resolveZoneFromExercise, matchZoneFromPace,
// startOfDay, isNowInWeek, fmtWeekRange, fmtDuration, fmtPace, fmtDate,
// getVmaFromState, attachBackdropClose, fetchJSON) et de app.js (_allActivities,
// _fullyLoadedYears, isKmCircuits, classifyLaps, groupEffortsByDuration,
// describeDuration, calcHRMax, calcHRZones, loadProfileData, formatDateShort,
// formatDuration, formatPace, showToast, navigateTo, matchZoneFromPaceTrailAware,
// _avgRestingHR). Charge apres campus.js dans index.html.
// ═══════════════════════════════════════════════════════

// ─── Index des analyses deja liees (precharge une fois, reconstruit apres
//     chaque liaison/deliaison) — evite un aller-retour reseau par seance/activite ───
let _analysisIndex = { byActivity: {}, bySession: {}, list: [] };

// Une course n'a pas de score de conformite : badge 🏁 a la place du pourcentage.
function analysisScoreText(rec) { return rec && rec.race ? '🏁' : (rec ? rec.score + '%' : ''); }

function _analysisSessionKey(weekId, trainingIndex) {
  return weekId + '_' + (trainingIndex ?? 0);
}

function _rebuildAnalysisIndex(list) {
  const byActivity = {}, bySession = {};
  (list || []).forEach(a => {
    byActivity[String(a.activityId)] = a;
    if (a.planKey?.weekId) bySession[_analysisSessionKey(a.planKey.weekId, a.planKey.trainingIndex)] = a;
  });
  _analysisIndex = { byActivity, bySession, list: list || [] };
}

async function loadAnalysisIndex() {
  try {
    const res = await fetch('/api/session-analyses');
    if (res.ok) _rebuildAnalysisIndex(await res.json());
  } catch (e) { console.error('loadAnalysisIndex:', e); }
}

// ═══════════════════════════════════════════════════════
// CLASSIFICATION DU TYPE DE SEANCE + PONDERATION (cahier des charges §14-19/26)
// Meme ecart numerique != meme gravite selon le type de seance : les tables
// ci-dessous encodent cette regle comme donnee de config plutot que des
// branches de code eparpillees.
// ═══════════════════════════════════════════════════════
function classifySessionType(session, goalType, isTrail) {
  if (isTrail) return 'TRAIL';
  const cat = (session.trainingCategory || '').toLowerCase();
  if (cat.includes('competition')) return 'COURSE';
  if (cat.includes('long_run')) return 'SORTIE_LONGUE';
  if (cat.includes('basic_endurance')) return 'EF';
  if (cat.includes('threshold')) return 'SEUIL';
  if (cat.includes('vma')) return 'VMA';
  if (cat.includes('race_pace') || cat.includes('race_simulation')) {
    return goalType === 'marathon' ? 'MARATHON_AS42' : 'TEMPO';
  }
  if (cat.includes('intensity')) return 'SEUIL';
  return 'EF';
}

const SESSION_TYPE_PROFILES = {
  EF:            { priorityOrder: ['hr', 'duration', 'pace', 'drift'],             weights: { duration: .15, distance: .10, pace: .15, hr: .30, drift: .15, regularity: .15 } },
  TEMPO:         { priorityOrder: ['pace', 'hr', 'regularity', 'drift'],           weights: { pace: .25, hr: .25, regularity: .25, drift: .15, duration: .10 } },
  SEUIL:         { priorityOrder: ['pace', 'regularity', 'hr', 'structure'],       weights: { pace: .35, regularity: .25, hr: .20, structure: .20 } },
  VMA:           { priorityOrder: ['regularity', 'structure', 'pace', 'hr'],       weights: { regularity: .30, structure: .30, pace: .25, hr: .15 } },
  SORTIE_LONGUE: { priorityOrder: ['duration', 'hr', 'drift', 'pace'],             weights: { duration: .35, hr: .25, drift: .20, pace: .20 } },
  MARATHON_AS42: { priorityOrder: ['pace', 'regularity', 'hr', 'drift'],           weights: { pace: .35, regularity: .25, hr: .20, drift: .20 } },
  TRAIL:         { priorityOrder: ['duration', 'dplus', 'hr', 'pace'],             weights: { duration: .25, dplus: .30, hr: .20, structure: .15, pace: .10 } },
  // Jour de course : aucune allure cible ni comparaison distance/D+ (les chiffres de l'organisateur sont
  // approximatifs) — seuls comptent le temps par rapport a l'objectif saisi (page Objectifs) et la derive cardiaque.
  COURSE:        { priorityOrder: ['objective', 'drift'],                          weights: { objective: .60, drift: .40 } },
};

// Seuils de gravite (INFO/ATTENTION/IMPORTANT) sur l'ecart d'allure moyenne
// du bloc principal, en sec/km — plus stricts sur EF/Seuil/Marathon (la
// precision d'allure y est l'objectif meme), plus tolerants sur VMA/Trail.
const PACE_SEVERITY_THRESHOLDS = {
  EF:            { info: 8,  attention: 15, important: 25 },
  TEMPO:         { info: 10, attention: 18, important: 30 },
  SEUIL:         { info: 8,  attention: 15, important: 25 },
  VMA:           { info: 12, attention: 22, important: 35 },
  SORTIE_LONGUE: { info: 10, attention: 18, important: 30 },
  MARATHON_AS42: { info: 8,  attention: 15, important: 25 },
  TRAIL:         { info: 15, attention: 25, important: 40 },
  COURSE:        { info: 15, attention: 25, important: 40 },
};
const HR_SEVERITY_THRESHOLDS = {
  EF:            { info: 3, attention: 6,  important: 10 },
  TEMPO:         { info: 4, attention: 8,  important: 14 },
  SEUIL:         { info: 4, attention: 8,  important: 14 },
  VMA:           { info: 6, attention: 12, important: 20 },
  SORTIE_LONGUE: { info: 4, attention: 8,  important: 14 },
  MARATHON_AS42: { info: 4, attention: 8,  important: 14 },
  TRAIL:         { info: 5, attention: 10, important: 16 },
  COURSE:        { info: 5, attention: 10, important: 16 },
};
const VOLUME_SEVERITY_THRESHOLDS = { info: 8, attention: 18, important: 35 }; // % ecart
const DRIFT_SEVERITY_THRESHOLDS  = { info: 5, attention: 10, important: 18 }; // % derive

function severityFor(absValue, t) {
  if (absValue == null || t == null) return null;
  if (absValue >= t.important) return 'IMPORTANT';
  if (absValue >= t.attention) return 'ATTENTION';
  if (absValue >= t.info) return 'INFO';
  return null;
}
function downgradeSeverity(sev) {
  if (sev === 'IMPORTANT') return 'ATTENTION';
  if (sev === 'ATTENTION') return 'INFO';
  return null; // INFO -> plus d'anomalie du tout
}

// Types de seance ou la FC prime sur l'allure brute (§14-19) : courir plus
// vite que prevu SANS cout cardiaque excessif n'y est pas le signal
// d'alerte que representerait le meme ecart avec une FC elevee — c'est au
// contraire plutot bon signe (forme, capacite aerobie). Attenuer l'ecart
// d'allure dans ce cas precis, plutot que de le traiter comme n'importe
// quel autre depassement.
const HR_PRIORITY_SESSION_TYPES = ['EF', 'SORTIE_LONGUE', 'MARATHON_AS42'];
function isFasterButHrControlled(sessionTypeKey, deviationSecKm, hrVerdict) {
  return HR_PRIORITY_SESSION_TYPES.includes(sessionTypeKey)
    && deviationSecKm != null && deviationSecKm < 0
    && hrVerdict && hrVerdict !== 'elevee';
}

// Correspondance APPROXIMATIVE zone d'allure -> zone FC Karvonen (1=Z1..5=Z5),
// derivee des memes plages qualitatives que ALLURE_PLUS_ZONES[x].fcZone
// (campus.js) — jamais une egalite stricte, uniquement une bande indicative
// pour estimer un "temps en zone FC approximative".
const PACE_ZONE_TO_HR_ZONE_RANGE = {
  RECOVER: [1, 1], EF: [1, 2], TEMPO: [2, 3], AS42: [3, 3], SWEET_SPOT: [3, 3],
  AS21: [3, 4], S60: [4, 4], AS10: [4, 4], S30: [4, 5], VMA: [5, 5],
};

// ═══════════════════════════════════════════════════════
// EXTRACTION DE LA STRUCTURE PREVUE (exercisesBlocks)
// ═══════════════════════════════════════════════════════
function durationsToSeconds(durations) {
  return (durations || []).reduce((sum, d) => sum + (d.timeUnit === 'minutes' ? d.value * 60 : (d.value || 0)), 0);
}

// Identité d'un effort : même durée, même allure, même sous-zone, même terrain.
function plannedEffortKey(ex) {
  return JSON.stringify([ex.exerciseType, durationsToSeconds(ex.durations), ex.pace || null, ex.sub || null, ex.terrainIncline || null]);
}
const _isRestEx = ex => ex.exerciseType === 'recuperation' || (ex.exerciseType === 'running' && ['easy', 'comfortable'].includes(ex.pace?.perception));
// « 3 × 8' r 2' » est souvent écrit « 2 × (8' + récup 2') » puis un dernier 8' SANS récup (pas de pause avant le
// retour au calme). Pour l'analyse c'est UNE série de 3 répétitions : on rattache ce dernier effort, identique à
// celui du bloc répété et placé juste après lui, au bloc (une répétition de plus, sans récup).
function trailingRepIndex(blocks) {
  const joins = new Map(); // indice du bloc suivant -> indice du bloc répété
  blocks.forEach((a, i) => {
    const b = blocks[i + 1];
    if (!b || (a.repeat || 1) < 2 || (b.repeat || 1) !== 1) return;
    if ([a, b].some(x => x.blockType === 'warm-up' || x.blockType === 'cool-down')) return;
    const aWork = (a.exercises || []).filter(e => !_isRestEx(e) && e.exerciseType === 'running');
    const bEx = b.exercises || [];
    if (aWork.length !== 1 || bEx.length !== 1) return;
    if (plannedEffortKey(aWork[0]) === plannedEffortKey(bEx[0])) joins.set(i + 1, i);
  });
  return joins;
}

function flattenPlannedExercises(session) {
  const out = [];
  const blocks = session.exercisesBlocks || [];
  const joins = trailingRepIndex(blocks);
  const joined = new Set(joins.values());
  blocks.forEach((block, blockIdx) => {
    if (joins.has(blockIdx)) return;   // rattaché au bloc répété qui le précède (voir ci-dessous)
    const repeat = (block.repeat || 1) + (joined.has(blockIdx) ? 1 : 0);
    for (let r = 0; r < (block.repeat || 1); r++) {
      (block.exercises || []).forEach(ex => out.push({ ...ex, blockType: block.blockType || null, blockIdx, repIdx: r, blockRepeat: repeat, explicitRoles: !!block.explicitRoles }));
    }
    if (joined.has(blockIdx)) {
      const tail = blocks[blockIdx + 1];
      (tail.exercises || []).forEach(ex => out.push({ ...ex, blockType: tail.blockType || null, blockIdx, repIdx: block.repeat || 1, blockRepeat: repeat, explicitRoles: !!tail.explicitRoles }));
    }
  });
  return groupLooseSeries(out);
}

// Série écrite « à plat » : une séquence d'étapes répétée à l'identique, posée hors bloc répété — un effort + sa
// récup (3 × 8' r 2' saisi en trois efforts) ou plusieurs efforts (1' AS21 + 2' AS42 + 3' Tempo + 2' récup, deux fois
// à la suite). C'est la même chose qu'un bloc répété : on leur donne un bloc commun pour que le détail par étape et
// les moyennes (étape par étape) les traitent comme une série. La dernière répétition peut ne pas avoir sa récup.
// Conditions strictes (jamais de regroupement hasardeux) : étapes strictement identiques ; la séquence contient une
// récup OU au moins deux efforts différents (deux efforts identiques collés, 8' + 8', restent un 16' voulu).
const LOOSE_UNIT_MAX = 8;
function groupLooseSeries(entries) {
  const free = e => !!e && (e.blockRepeat || 1) === 1 && e.blockType !== 'warm-up' && e.blockType !== 'cool-down';
  const isRest = e => free(e) && _isRestEx(e);
  const isWork = e => free(e) && e.exerciseType === 'running' && !_isRestEx(e);
  const keys = entries.map(e => plannedEffortKey(e));
  let nextId = 1000;
  for (let i = 0; i < entries.length; i++) {
    if (!isWork(entries[i])) continue;
    let best = null;
    for (let L = 1; L <= LOOSE_UNIT_MAX && i + L <= entries.length; L++) {
      const unit = entries.slice(i, i + L);
      if (!unit.every(free)) break;
      const hasRest = unit.some(isRest), distinct = new Set(unit.filter(isWork).map(e => plannedEffortKey(e))).size;
      if (L === 1 || !(hasRest || distinct >= 2)) continue;
      const same = (start, len) => { for (let t = 0; t < len; t++) { if (!free(entries[start + t]) || keys[start + t] !== keys[i + t]) return false; } return true; };
      let n = 1;
      while (i + (n + 1) * L <= entries.length && same(i + n * L, L)) n++;
      let covered = n * L, partial = 0;
      // dernière répétition sans sa récup finale (3 × 8' r 2' = T r T r T)
      if (isRest(unit[L - 1]) && L > 1 && i + n * L + (L - 1) <= entries.length && same(i + n * L, L - 1)) { partial = L - 1; covered += partial; }
      if (n + (partial ? 1 : 0) < 2) continue;
      if (!best || covered > best.covered) best = { L, n, partial, covered };
    }
    if (!best) continue;
    const id = nextId++, total = best.n + (best.partial ? 1 : 0);
    for (let t = 0; t < total; t++) {
      const len = t < best.n ? best.L : best.partial;
      for (let u = 0; u < len; u++) Object.assign(entries[i + t * best.L + u], { blockIdx: id, repIdx: t, blockRepeat: total });
    }
    i += best.covered - 1;
  }
  return entries;
}

function resolvePlannedExerciseZone(ex, goalType) {
  return resolveZoneFromExercise(ex.pace, ex.pace?.zoneKind, goalType);
}

// Zone dominante ponderee par la DUREE planifiee (pas par un simple compte
// d'occurrences) : une seance "EF + lignes droites" a 1 bloc EF de 25 min
// (repeat 1) et 5 lignes droites de 15s (repeat 5) — en occurrences, VMA
// gagnerait (5 contre 1) alors que l'objectif reel de la seance reste
// l'endurance fondamentale (25 min contre 75s de lignes droites). Ponderer
// par la duree cumulee reflete correctement quel segment est l'objectif
// principal, sans avoir a lister les categories de seance au cas par cas.
function pickDominantZone(exercises, goalType) {
  const durations = {};
  exercises.forEach(ex => {
    const z = resolvePlannedExerciseZone(ex, goalType);
    if (z) durations[z] = (durations[z] || 0) + durationsToSeconds(ex.durations);
  });
  let best = null, bestDur = 0;
  Object.entries(durations).forEach(([z, d]) => { if (d > bestDur) { best = z; bestDur = d; } });
  return best;
}

// Duree d'effort planifiee cumulee (hors echauffement/recuperation/retour au
// calme) — cle de rapprochement pour la comparaison entre seances similaires
// a plusieurs semaines d'ecart (§27), arrondie a 30s pres.
function computePairingKey(session) {
  const flat = flattenPlannedExercises(session);
  const effortSec = flat
    .filter(ex => !ex.blockType && ex.exerciseType === 'running')
    .reduce((s, ex) => s + durationsToSeconds(ex.durations), 0);
  if (!effortSec) return null;
  return 'eff_' + (Math.round(effortSec / 30) * 30);
}

// VO2max GARMIN tel qu'il etait AVANT une date donnee (jamais le VO2max
// actuel, ni celui du jour meme — voir getCorrectVma pour le pourquoi).
// _vo2maxSeries vient de l'historique quotidien officiel Garmin (un point
// par JOUR calendaire, deja trie croissant par date — cf. loadDashboard/
// server.js /api/dashboard), donc l'entree du jour J peut deja integrer le
// recalcul declenche PAR une activite de ce meme jour J. On exclut donc
// deliberement le jour de l'activite elle-meme et on ne garde que la
// derniere valeur connue d'un jour STRICTEMENT anterieur.
function getHistoricalVo2Max(dateStr) {
  if (typeof _vo2maxSeries === 'undefined' || !_vo2maxSeries.length) return null;
  const activityDay = String(dateStr).slice(0, 10); // 'YYYY-MM-DD' depuis 'YYYY-MM-DDTHH:mm:ss...'
  let best = null;
  for (const entry of _vo2maxSeries) {
    if (entry.date < activityDay) best = entry;
    else break; // serie triee croissant par date
  }
  return best ? best.value : null;
}

// VMA calibree utilisateur AU DEBUT DE L'ACTIVITE analysee (pas apres, pas
// la VMA actuelle). Essentiel pour l'analyse seance prevue/realisee : la
// seance doit etre jugee avec la forme du coureur AU MOMENT ou elle a
// commence, jamais avec sa forme actuelle — sinon rouvrir ou recalculer une
// vieille analyse des mois plus tard changerait silencieusement les allures
// cibles en fonction des progres (ou regressions) faits entre-temps.
//
// Priorite : 1) l'historique VO2max officiel Garmin (getHistoricalVo2Max) A
// LA VEILLE de l'activite (jour STRICTEMENT anterieur, jamais le jour meme —
// voir sa doc) ; 2) a defaut (aucun historique ne couvre encore cette
// periode — activite trop ancienne, ou tout premier jour suivi), repli sur
// activity.vO2MaxValue ; 3) a defaut, VO2max actuel.
//
// NE PAS remonter la priorite de activity.vO2MaxValue au-dessus de
// l'historique : ce champ est l'estimation Garmin issue du RECALCUL fait a
// partir de cette activite meme (le \"jour ou l'activite a declenche une
// mise a jour\"), donc il reflete l'etat APRES la seance, pas celui prevu au
// depart — bug reel constate (compte de l'epouse, seance cote S04-03 Free
// Solo) : VO2max 45.9 avant la seance -> allures cibles S60 annoncees pour
// 45.9 (5'30-5'42/km), puis 45.8 juste apres synchro (le S60 recalcule sur
// 45.8 aurait alors ete compare a tort, 5'33-5'45/km ajuste trail). Le
// meme biais explique pourquoi /api/dashboard (server.js) a deja bascule sa
// propre courbe VO2max sur cet historique officiel plutot que sur le champ
// par-activite (\"une sortie donnee n'est pas forcement celle qui declenche
// le recalcul Garmin d'un jour donne\") — ici on applique la meme logique,
// en plus du decalage temporel (veille, pas jour meme).
// NE PAS reutiliser getVmaFromState() (campus.js) ici : cette fonction
// partagee inverse la priorite (Campus d'abord) pour ses propres besoins
// (estimation fin de plan), ce qui donnerait ici une allure cible
// incoherente avec celle deja affichee sur la fiche de seance — exactement
// l'erreur que CLAUDE.md interdit ("ne jamais utiliser les allures
// historiques de Campus").
// VO2max Garmin tel qu'il etait juste APRES la DERNIERE seance CAP/Trail qui
// precede celle analysee (peu importe le jour) — vO2MaxValue sur une
// activite reflete l'etat APRES le recalcul qu'ELLE a declenche (voir
// getCorrectVma), donc celui de la derniere sortie course/trail precedente
// est la meilleure estimation disponible de "la valeur juste avant" la
// seance analysee : plus precis qu'une simple veille calendaire
// (getHistoricalVo2Max) quand le VO2max change LE JOUR MEME de la seance,
// entre son debut et sa fin (bug reel constate : seance seuil dont le VO2max
// Garmin passe de 47.5 a 47.8 entre le debut et la fin de CETTE MEME seance
// — la veille calendaire ne suffit pas a isoler ce cas). Restreint aux
// activites CAP/Trail (activityType contenant "run", couvre aussi
// trail_running/track_running/treadmill_running) : Garmin calcule un VO2max
// DIFFERENT par sport (course vs velo...), donc une activite non-course
// juste avant (marche, velo, PPG...) ne porte pas la bonne valeur meme si
// son champ vO2MaxValue est renseigne (retour utilisateur : le 1er essai qui
// prenait n'importe quelle activite precedente donnait encore un resultat
// different de l'attendu). _allActivities (app.js) est deja triee par Garmin
// la plus recente en premier, donc on cherche la plus RECENTE activite
// CAP/Trail strictement anterieure, pas juste la premiere du tableau.
function getPrevActivityVo2Max(activity) {
  if (typeof _allActivities === 'undefined' || !_allActivities.length || !activity?.date) return null;
  const t = new Date(activity.date).getTime();
  const activityId = activity.id != null ? String(activity.id) : null;
  let best = null, bestT = -Infinity;
  for (const a of _allActivities) {
    if (a.vO2MaxValue == null || !a.date) continue;
    if (activityId != null && String(a.id) === activityId) continue;
    if (!(a.activityType || '').toLowerCase().includes('run')) continue;
    const at = new Date(a.date).getTime();
    if (at < t && at > bestT) { bestT = at; best = a.vO2MaxValue; }
  }
  return best;
}

// Instantane quotidien du VO2max capture par Allure+ lui-meme
// (captureHealthSnapshot('vo2max', ...), server.js, appele a CHAQUE
// chargement du dashboard) — un seul instantane GARDE par jour calendaire, le
// PREMIER vu ce jour-la (ecriture ignoree si une entree existe deja pour
// cette date, cf server.js captureHealthSnapshot). On prend la valeur de la
// VEILLE de l'activite (jour STRICTEMENT anterieur), jamais celle du jour
// meme : le "premier instantane du jour" peut tres bien avoir ete capture
// APRES la seance elle-meme (ex : premiere ouverture de l'app ce jour-la
// faite pour consulter l'analyse juste apres avoir couru), auquel cas il
// porterait deja la valeur post-seance — retour utilisateur (03/09) confirme
// par les donnees reelles (data/health_snapshots.json) : l'instantane du jour
// de la seance valait deja 47.8 (post-seance), celui de la VEILLE valait
// 47.5, exactement la valeur qui redonne la cible 5'00-5'11 realement
// affichee ce matin-la sur la page Entrainement (verifie : S60 84-87% VMA,
// VMA(47.5)=13.77km/h -> 5'00-5'11/km au sec pres). Priorite la plus haute
// dans getCorrectVma : plus fiable que l'historique Garmin officiel
// (_vo2maxSeries/getHistoricalVo2Max), qui s'est avere donner une valeur
// encore trop proche du post-seance sur ce meme cas reel (4'58-5'08) — et que
// la derniere sortie CAP/Trail precedente (getPrevActivityVo2Max), trop
// ancienne pour refleter la progression recente (5'04-5'15 sur ce meme cas).
let _vo2maxDailySnapshotsPromise = null;
function fetchVo2maxDailySnapshots() {
  if (!_vo2maxDailySnapshotsPromise) {
    _vo2maxDailySnapshotsPromise = fetch('/api/health-history/vo2max')
      .then(res => res.ok ? res.json() : [])
      .catch(() => []);
  }
  return _vo2maxDailySnapshotsPromise;
}
async function getAppSnapshotVo2MaxBeforeDay(dateStr) {
  if (!dateStr) return null;
  const activityDay = String(dateStr).slice(0, 10);
  const snapshots = await fetchVo2maxDailySnapshots();
  if (!snapshots || !snapshots.length) return null;
  let best = null;
  for (const entry of snapshots) { // deja trie croissant par date (cf server.js)
    if (entry.date < activityDay) best = entry; else break;
  }
  if (!best) return null;
  const v = best.value;
  return (v && typeof v === 'object') ? (v.precise ?? v.vo2max ?? null) : (v ?? null);
}

async function getCorrectVma(activity) {
  const vo2 = await getAppSnapshotVo2MaxBeforeDay(activity?.date)
    || getPrevActivityVo2Max(activity)
    || (activity?.date ? getHistoricalVo2Max(activity.date) : null)
    || activity?.vO2MaxValue
    || (typeof _latestVO2Max !== 'undefined' ? _latestVO2Max : null);
  if (vo2 && vo2 > 3.5) {
    const profile = loadProfileData();
    return calcVMA(vo2, profile.sex || 'M');
  }
  return campusState.fitness?.vma || null;
}

// ═══════════════════════════════════════════════════════
// FC — zones utilisateur (Karvonen) + bande approximative par zone d'allure
// ═══════════════════════════════════════════════════════
function getUserAgeFromProfile(p) {
  if (!p.birthDate) return p.age || null;
  const b = new Date(p.birthDate), now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) a--;
  return a;
}

function getUserHRZones() {
  const p = loadProfileData();
  const age = getUserAgeFromProfile(p);
  const hrMax = calcHRMax(age, p.hrmax || null);
  if (!hrMax) return null;
  const hrRest = (typeof _avgRestingHR !== 'undefined' && _avgRestingHR) ? Math.round(_avgRestingHR) : null;
  return calcHRZones(hrMax, hrRest);
}

function approxHRBandForPaceZone(zoneKey, hrZones) {
  const range = PACE_ZONE_TO_HR_ZONE_RANGE[zoneKey];
  if (!range || !hrZones) return null;
  const [lowIdx, highIdx] = range;
  return { low: hrZones[lowIdx - 1].low, high: hrZones[highIdx - 1].high, approx: true };
}

// ═══════════════════════════════════════════════════════
// SCORING — fonctions de conversion ecart -> score 0-100
// ═══════════════════════════════════════════════════════
// Depassement de la borne haute de FC visee : tolere puis penalise progressivement.
const HR_OVER_TOL_BPM = 2, HR_OVER_ZERO_BPM = 10;
function scoreFromDeltaPct(deltaPct, tolerance, hardLimit) {
  if (deltaPct == null) return null;
  const abs = Math.abs(deltaPct);
  if (abs <= tolerance) return 100;
  return Math.max(0, Math.round(100 - ((abs - tolerance) / (hardLimit - tolerance)) * 100));
}
function scoreFromBand(absValue, goodBand, badBand) {
  if (absValue == null) return null;
  const abs = Math.abs(absValue);
  if (abs <= goodBand) return 100;
  return Math.max(0, Math.round(100 - ((abs - goodBand) / (badBand - goodBand)) * 100));
}
function scoreFromStructureReps(plannedReps, actualReps) {
  if (!plannedReps) return null;
  if (actualReps == null) return null;
  const ratio = Math.min(actualReps, plannedReps) / plannedReps;
  const extraPenalty = Math.max(0, actualReps - plannedReps) * 5;
  return Math.max(0, Math.min(100, Math.round(ratio * 100 - extraPenalty)));
}
function verdictForScore(score) {
  if (score >= 95) return { emoji: '🏆', label: 'Séance parfaitement réalisée' };
  if (score >= 85) return { emoji: '✅', label: 'Très bonne séance' };
  if (score >= 70) return { emoji: '👍', label: 'Séance globalement conforme' };
  if (score >= 50) return { emoji: '⚠️', label: 'Séance partiellement réalisée' };
  return { emoji: '❗', label: 'Séance très différente de celle prévue' };
}

// ═══════════════════════════════════════════════════════
// MODELE COMMUN D'ETAPES PREVUES + RAPPROCHEMENT AVEC LES TOURS GARMIN
// ═══════════════════════════════════════════════════════
// Une seance = liste ORDONNEE d'etapes avec un role : warmup / work / recovery
// (entre series) / cooldown (retour au calme ou recup de fin de sortie, "au lap"
// cote Garmin). Les roles viennent du plan lui-meme (blockType, type d'exercice,
// position) — memes regles que l'export Garmin (buildStructuredSteps, server.js),
// pour que ce qui est ENVOYE et ce qui est ANALYSE soient la meme chose.
function buildPlannedSteps(plannedFlat, goalType) {
  const steps = plannedFlat.map(e => ({
    ex: e, blockIdx: e.blockIdx, repIdx: e.repIdx, blockRepeat: e.blockRepeat || 1,
    durSec: durationsToSeconds(e.durations),
    zoneKey: resolvePlannedExerciseZone(e, goalType),
    zoneKind: (e.pace?.zoneKind || '').toUpperCase(),
    role: 'other',
  }));
  steps.forEach(s => {
    const e = s.ex;
    if (e.blockType === 'warm-up') s.role = 'warmup';
    else if (e.blockType === 'cool-down') s.role = 'cooldown';
    else if (e.exerciseType === 'recuperation') s.role = 'recovery';
    else if (e.exerciseType === 'running' && s.blockRepeat > 1 && ['easy', 'comfortable'].includes(e.pace?.perception)) s.role = 'recovery';
    else if (e.exerciseType === 'running') s.role = 'work';
  });
  const active = steps.filter(s => s.role !== 'other');
  // Sans aucun blockType (anciens plans, seances libres) : memes heuristiques
  // premiere/derniere zone que l'export Garmin.
  // explicitRoles : séances libres (routines) — les rôles sont DONNÉS, une EF seule n'a ni échauffement ni retour au calme à deviner
  const explicit = plannedFlat.some(e => e.blockType === 'warm-up' || e.blockType === 'cool-down' || e.explicitRoles);
  if (!explicit && active.length > 1) {
    const first = active[0], last = active[active.length - 1];
    let wu = false;
    if (['Z1', 'Z2', 'WARMUP'].includes(first.zoneKind) && first.durSec >= 180) { first.role = 'warmup'; wu = true; }
    if (['Z1', 'Z2', 'COOLDOWN', 'RECOVER', 'RECOVERY'].includes(last.zoneKind) && last.durSec >= 120 && active.length > (wu ? 2 : 1)) last.role = 'cooldown';
  }
  // Derniere etape = recuperation hors bloc retour au calme (ex: sortie longue
  // active dont la recup finale est un exercice du bloc principal) : c'est la
  // recup de fin de sortie, pas une recup entre series.
  const lastActive = active[active.length - 1];
  if (lastActive && lastActive.role === 'recovery' && lastActive.blockRepeat === 1) lastActive.role = 'cooldown';
  return active;
}

function lapTimerSec(l) { return l.duration || l.elapsedDuration || l.movingDuration || 0; }
function lapIntensityKey(l) {
  const raw = (typeof l.intensityType === 'string' ? l.intensityType : l.intensityType?.typeKey) || l.intensity || '';
  return String(raw).toLowerCase();
}
// Roles compatibles avec l'intensite que Garmin pose sur un tour d'activite.
const LAP_INTENSITY_ROLES = {
  warmup: ['warmup'], active: ['work'], interval: ['work'],
  recovery: ['recovery', 'cooldown'], rest: ['recovery', 'cooldown'], cooldown: ['cooldown', 'recovery'],
};

// Affecte chaque tour a l'etape prevue dans laquelle il tombe, par temps cumule :
// une seance suivie sur la montre enchaine ses etapes a la duree exacte du plan,
// sauf la derniere (recup "au lap", ouverte) qui absorbe tout ce qui reste —
// y compris les petits tours parasites de fin de sortie. Verifie ensuite la
// coherence avec les types de tours poses par Garmin ; sinon renonce (pas de
// conclusion hasardeuse).
function alignLapsToSteps(steps, laps) {
  const res = { ok: false, reason: null, assign: steps.map(() => []), mismatchPct: null };
  for (let i = 0; i < steps.length - 1; i++) {
    const unitsOk = (steps[i].ex.durations || []).every(d => ['minutes', 'seconds'].includes(d.timeUnit));
    if (!unitsOk || !(steps[i].durSec > 0)) { res.reason = 'duree_inconnue'; return res; }
  }
  const knownIntens = new Set(laps.map(lapIntensityKey).filter(k => ['warmup', 'active', 'recovery', 'rest', 'cooldown'].includes(k)));
  const hasStepInfo = laps.some(l => l.wktStepIndex != null) || knownIntens.size >= 2;
  if (!hasStepInfo) { res.reason = 'pas_de_seance_montre'; return res; }
  const bounds = []; let acc = 0;
  steps.forEach((s, i) => { const start = acc; acc += (i === steps.length - 1) ? Infinity : s.durSec; bounds.push([start, acc]); });
  let t = 0, p = 0, mism = 0, tot = 0;
  laps.forEach((l, idx) => {
    const d = lapTimerSec(l); const mid = t + d / 2; t += d;
    while (p < steps.length - 1 && mid >= bounds[p][1]) p++;
    res.assign[p].push(idx);
    const roles = LAP_INTENSITY_ROLES[lapIntensityKey(l)];
    if (roles && d > 0) {
      tot += d;
      const lenient = (p === 0 && roles.includes('warmup')) || (p === steps.length - 1 && ['cooldown', 'recovery'].some(r => roles.includes(r)));
      if (!lenient && !roles.includes(steps[p].role)) mism += d;
    }
  });
  res.mismatchPct = tot ? mism / tot : 0;
  res.ok = res.mismatchPct <= 0.3;
  if (!res.ok) res.reason = 'rapprochement_incoherent';
  return res;
}

// Fusionne les tours d'UNE etape en un tour synthetique (duree/distance sommees,
// FC et GAP ponderes par la duree).
function mergeLapsForStep(laps, idxs, intensity) {
  let dur = 0, dist = 0, el = 0, mv = 0, hrW = 0, hrT = 0, gapW = 0, gapT = 0;
  idxs.forEach(i => {
    const l = laps[i]; const d = lapTimerSec(l);
    dur += d; dist += l.distance || 0; el += l.elapsedDuration || d; mv += l.movingDuration || d;
    if (l.averageHR) { hrW += l.averageHR * d; hrT += d; }
    if (l.avgGradeAdjustedSpeed > 0) { gapW += l.avgGradeAdjustedSpeed * d; gapT += d; }
  });
  return {
    intensityType: intensity, duration: dur, elapsedDuration: el, movingDuration: mv, distance: dist,
    averageSpeed: dur > 0 ? dist / dur : 0,
    averageHR: hrT > 0 ? hrW / hrT : null,
    avgGradeAdjustedSpeed: gapT > 0 ? gapW / gapT : null,
  };
}

function fmtStepMin(sec) {
  if (!sec) return '—';
  if (sec < 60) return `${Math.round(sec)}"`;
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return s ? `${m}'${String(s).padStart(2, '0')}"` : `${m}'`;
}

// ═══════════════════════════════════════════════════════
// MOTEUR DE COMPARAISON — orchestrateur principal
// ═══════════════════════════════════════════════════════
async function buildSessionAnalysis(session, week, activity) {
  const goalType = campusState.goal?.goalType || '';
  const isTrail = isTrailSession(session);
  // Jour de course : pas d'allure cible (la zone "course" du plan n'est pas une zone d'entrainement a juger).
  const isRace = (session.trainingCategory || '').toLowerCase().includes('competition');
  const sessionTypeKey = classifySessionType(session, goalType, isTrail);
  const profile = isRace ? SESSION_TYPE_PROFILES.COURSE : SESSION_TYPE_PROFILES[sessionTypeKey];
  let vma = await getCorrectVma(activity);
  // "Allure objectif" forcee pour CETTE seance (cf isGoalPaceForced/
  // computeGoalPaceInfo, campus.js) : remplace la VMA reelle par la VMA
  // implicite de l'objectif, exactement comme le fait deja l'export Garmin
  // (exportWeekToGarmin, campus.js) — sinon l'analyse compare a des allures
  // que l'athlete n'avait pas pour consigne de suivre ce jour-la.
  const sessionKey = week._id + '_' + (session.trainingIndex ?? 0);
  if (typeof isGoalPaceForced === 'function' && isGoalPaceForced(sessionKey)) {
    const forced = computeGoalPaceInfo();
    if (forced?.impliedVma) vma = forced.impliedVma;
  }

  const plannedFlat = flattenPlannedExercises(session);
  const warmupEx   = plannedFlat.filter(e => e.blockType === 'warm-up');
  const cooldownEx = plannedFlat.filter(e => e.blockType === 'cool-down');
  const mainFlat   = plannedFlat.filter(e => !e.blockType);
  const runningEx  = mainFlat.filter(e => e.exerciseType === 'running');
  const recupEx    = mainFlat.filter(e => e.exerciseType === 'recuperation');
  // Seules les repetitions d'un bloc reellement repete (repeat > 1) comptent
  // comme "repetitions" — le bloc continu (repeat 1, ex: le corps d'un
  // footing EF) n'en est pas une, meme s'il est aussi de type "running".
  // Exclusion supplementaire sur pace.perception ('easy'/'comfortable') :
  // certains gabarits Campus (constate sur une seance "Bloc Choc" trail,
  // repeat 2x[allure course 30' + recup 5']) taguent la recuperation d'un
  // bloc repete en exerciseType "running" au lieu de "recuperation" (seul
  // le cooldown final l'utilise correctement dans ce gabarit) - sans ce
  // filtre, chaque repetition compte alors pour 2 (effort + recup) au lieu
  // de 1 (4 → — affiche au lieu de 2 → 2 sur cette seance reelle). Le
  // vocabulaire perception ('easy'/'comfortable' = recuperation, 'target'/
  // 'steady'/etc = effort) est lui coherent sur tous les gabarits verifies,
  // y compris les fractionnes bien tagues (S60 8x1' notamment) - repli sur
  // ce signal plutot que sur exerciseType seul.
  const repeatingRunningEx = mainFlat.filter(e =>
    e.exerciseType === 'running' && (e.blockRepeat || 1) > 1
    && !['easy', 'comfortable'].includes(e.pace?.perception));

  const plannedWarmupSec   = warmupEx.reduce((s, e) => s + durationsToSeconds(e.durations), 0);
  const plannedCooldownSec = cooldownEx.reduce((s, e) => s + durationsToSeconds(e.durations), 0);
  // Une "repetition" = un tour du bloc repete (un repIdx donne), PAS un
  // exercice "running" individuel : un bloc repete 4x peut contenir PLUSIEURS
  // sous-efforts course a la suite avant la recuperation (ex: repeat
  // 4x[3' à S30 + 2' à S60]) - .length ci-dessus comptait alors chaque
  // sous-effort separement (8 "repetitions" prevues au lieu de 4), alors que
  // Garmin (et le coureur) ne voit reellement que 4 blocs, un par repIdx (cas
  // reel constate, retour utilisateur 15/09 : "4 blocs de 5' (3'+2')" annonce
  // a tort 8 repetitions). Regrouper par (blockIdx, repIdx) restaure le
  // vrai compte, y compris quand les sous-efforts visent des allures
  // differentes (ex: 2x[3' à S30 + 3' à S60]) plutot que d'etre de simples
  // repetitions identiques.
  const plannedMainRepGroups = new Set(repeatingRunningEx.map(e => `${e.blockIdx}_${e.repIdx}`));
  const plannedMainReps    = plannedMainRepGroups.size;
  const hasStructuredReps  = plannedMainReps > 1;

  // Zone dominante (ponderee duree) = objectif principal de la seance, sert
  // a la ligne de synthese "Allure" et au score. Zone des repetitions = zone
  // propre au bloc repete (peut differer : ex EF domine la duree mais les
  // lignes droites visent la zone VMA) — sert uniquement au tableau
  // repetition par repetition, jamais a la ligne de synthese globale.
  const mainZoneKey = isRace ? null : pickDominantZone(runningEx.length ? runningEx : mainFlat, goalType);
  // Sous-zone (séances libres : EF classique / soutenue, bas / haut de plage) : la cible est la moitié
  // basse / haute de la zone SI tous les exercices de cette zone la partagent, sinon la zone entière.
  const subOfZone = (exs, zoneKey) => {
    const subs = new Set(exs.filter(e => resolvePlannedExerciseZone(e, goalType) === zoneKey).map(e => e.sub || null));
    return subs.size === 1 ? ([...subs][0] || undefined) : undefined;
  };
  const mainSub = subOfZone(runningEx.length ? runningEx : mainFlat, mainZoneKey);
  let mainPaceRange = mainZoneKey && vma
    ? (isTrail ? calcAllureRefTrail(mainZoneKey, vma, mainSub) : calcAllureRef(mainZoneKey, vma, mainSub))
    : null;
  const repsZoneKey = hasStructuredReps ? pickDominantZone(repeatingRunningEx, goalType) : null;
  const repsSub = repsZoneKey ? subOfZone(repeatingRunningEx, repsZoneKey) : undefined;
  const repsPaceRange = repsZoneKey && vma
    ? (isTrail ? calcAllureRefTrail(repsZoneKey, vma, repsSub) : calcAllureRef(repsZoneKey, vma, repsSub))
    : null;
  // Zones FC utilisateur + bande approximative du bloc REPETE (repsZoneKey,
  // ex S60), distincte de la zone dominante globale (mainZoneKey, ex EF sur
  // une seance EF + lignes droites) - calculee ICI (avant le tableau
  // "reps" plus bas) pour juger la FC repetition par repetition contre la
  // zone qu'elles visent VRAIMENT, jamais contre celle du reste de la
  // seance. Retour utilisateur 15/09 : la seule FC moyenne globale de la
  // sortie n'indique pas si l'effort est tenu pendant les repetitions
  // elles-memes (ex: quelle FC sur les S60 par rapport aux S30).
  const hrZones = getUserHRZones();
  const repsHRBand = repsZoneKey ? approxHRBandForPaceZone(repsZoneKey, hrZones) : null;
  // Les repetitions sont-elles l'objectif principal de la seance (Seuil, VMA
  // fractionne...) ou un accessoire secondaire greffe sur un footing continu
  // (EF + lignes droites) ? Determine si la moyenne du groupe de repetitions
  // doit representer la ligne de synthese globale, ou si celle-ci doit rester
  // la moyenne de l'ensemble de l'activite.
  const repsAreMainFocus = hasStructuredReps && repsZoneKey && repsZoneKey === mainZoneKey;
  const plannedRecupSec = recupEx.length
    ? recupEx.reduce((s, e) => s + durationsToSeconds(e.durations), 0) / recupEx.length
    : null;

  // ── Cote reel : laps Garmin ──
  let laps = [];
  try {
    const res = await fetch(`/api/activity/${activity.id}/laps`);
    if (res.ok) { const d = await res.json(); laps = Array.isArray(d.laps) ? d.laps : []; }
  } catch (e) { /* pas de laps -> analyse degradee sur les totaux d'activite */ }

  // Classification effort/repos/echauffement par lap (Garmin intensityType en
  // priorite, sinon heuristiques position/vitesse) — calculee ici (avant le
  // bloc trail/GAP juste en dessous) car les deux en ont besoin : le trail
  // pour isoler les laps d'effort du GAP moyen (voir plus bas), le chemin
  // repetitions plus loin pour les tableaux effort/recup.
  // ── Etapes prevues <-> tours Garmin ──
  // Quand la seance a plusieurs etapes (echauffement, travail, recups, retour au
  // calme), on rapproche les tours Garmin des etapes PREVUES et on les fusionne
  // en un "tour" par etape : tout le reste du moteur (types, efforts, recups,
  // retour au calme, deroule) raisonne alors sur de vraies etapes, plus sur des
  // tours bruts (auto-lap au km, tour parasite de fin...). Si le rapprochement
  // est impossible ET que la seance melange plusieurs consignes, on n'invente
  // pas de verdict (stepsUnavailable). Une seance a consigne unique garde
  // l'analyse globale historique.
  const plannedSteps = buildPlannedSteps(plannedFlat, goalType);
  const rawLaps = laps;
  const workZoneSet = new Set(plannedSteps.filter(s => s.role === 'work').map(s => s.zoneKey).filter(Boolean));
  const alignment = (plannedSteps.length >= 2 && laps.length) ? alignLapsToSteps(plannedSteps, laps) : null;
  const stepsMode = !!(alignment && alignment.ok);
  const stepsUnavailable = !!(alignment && !alignment.ok && (workZoneSet.size > 1 || hasStructuredReps));
  const stepLapByStepIdx = new Map();
  if (stepsMode) {
    const INTENS = { warmup: 'WARMUP', work: 'ACTIVE', recovery: 'RECOVERY', cooldown: 'COOLDOWN' };
    const merged = [];
    plannedSteps.forEach((st, i) => {
      const idxs = alignment.assign[i];
      if (!idxs.length) return;
      const ml = mergeLapsForStep(rawLaps, idxs, INTENS[st.role]);
      ml._stepIdx = i; ml._ex = st.ex;
      merged.push(ml); stepLapByStepIdx.set(i, ml);
    });
    laps = merged;
  }
  // Cible du TRAVAIL : moyenne des fourchettes d'allure/FC de chaque etape de
  // travail prevue, ponderee par sa duree prevue (une seule zone -> exactement
  // sa fourchette). Evite de juger un enchainement Tempo + Sweet Spot sur la
  // seule zone dominante.
  let blendHRBand = null;
  let workZoneLabel = null;
  if (stepsMode && vma) {
    const ws = plannedSteps.filter(s => s.role === 'work' && s.zoneKey && s.durSec > 0);
    const totW = ws.reduce((a, s) => a + s.durSec, 0);
    if (totW > 0) {
      let pMin = 0, pMax = 0, hLow = 0, hHigh = 0, hW = 0;
      ws.forEach(s => {
        const r = isTrail ? calcAllureRefTrail(s.zoneKey, vma, s.ex && s.ex.sub || undefined) : calcAllureRef(s.zoneKey, vma, s.ex && s.ex.sub || undefined);
        if (r) { pMin += r.paceMin * s.durSec; pMax += r.paceMax * s.durSec; }
        const hb = approxHRBandForPaceZone(s.zoneKey, hrZones);
        if (hb) { hLow += hb.low * s.durSec; hHigh += hb.high * s.durSec; hW += s.durSec; }
      });
      mainPaceRange = { paceMin: Math.round(pMin / totW), paceMax: Math.round(pMax / totW) };
      if (hW > 0) blendHRBand = { low: Math.round(hLow / hW), high: Math.round(hHigh / hW), approx: true };
      const labels = [...new Set(ws.map(s => ALLURE_PLUS_ZONES[s.zoneKey]?.label || s.zoneKey))];
      workZoneLabel = labels.length === 1 ? labels[0] : (labels.length === 2 ? labels.join(' + ') : 'Allures du travail');
    }
  }
  if (stepsUnavailable) mainPaceRange = null;
  const types = laps.length ? classifyLaps(laps) : [];

  // ── Trail : pente reelle & effort (GAP) ──
  // GAP moyen : directement depuis les laps Garmin (avgGradeAdjustedSpeed) —
  // c'est exactement le meme chiffre que la colonne "GAP moyenne" affichee
  // par Garmin Connect sur les circuits, fiable a l'echelle du lap.
  // Pourquoi comparer le GAP a la cible NON ajustee (calcAllureRef, pas
  // calcAllureRefTrail) : la cible "ajustee" (trailRowHtml/ligne Allure) est
  // deja la cible plate majoree d'un forfait fixe (+7%/+8%, cf. trailCorr
  // dans campus.js) pour anticiper le terrain — un GAP (deja normalise
  // terrain par Garmin) compare a cette cible DEJA majoree compterait
  // l'ajustement deux fois et ferait paraitre l'allure "trop rapide" a tort
  // (cas verifie avec l'utilisateur sur "Sortie Longue" du 16/08 : GAP moyen
  // ~7'00/km bien dans la cible plate 6'18-7'08, alors que l'allure brute
  // 7'57/km sortait de la cible ajustee 6'44-7'37 et declenchait une fausse
  // alerte). La ligne "Allure" (brute vs ajustee) reste affichee telle
  // quelle par ailleurs, mutee, pour donner une idee du temps reel passe.
  let climbAnalysis = null;
  if (isTrail && laps.length) {
    // Sur une seance a repetitions (ex: 3x6' en cote), moyenner le GAP sur
    // TOUS les laps dilue l'effort reel avec les footings de recuperation
    // entre repetitions (souvent 2 a 3x plus lents) — constat reel : 3
    // repetitions a GAP ~5'05/km chacune, mais une moyenne globale annoncee a
    // 6'09/km a cause des laps de recup inclus dedans. Restreindre aux laps
    // classes 'effort' (types, calcule juste au-dessus) dans ce cas. Sur une
    // seance continue (sortie longue en D+, pas de repetitions), tous les
    // laps SONT l'effort (pas de recup a exclure) — garder la moyenne sur
    // l'ensemble, comportement deja valide avec l'utilisateur (cas du 16/08).
    // Pondere par le temps de DEPLACEMENT (pas elapsed) : un lap contenant un
    // arret (ex: photo, pause) a sinon un poids artificiellement gonfle dans
    // la moyenne alors que ce temps d'arret ne reflete aucun effort au GAP de
    // ce lap - retour utilisateur 29/08, constate concretement sur cette
    // meme sortie (un lap avec elapsedDuration=892s / movingDuration=698s,
    // soit 194s d'arret, etait aussi le lap au GAP le plus lent : le ponderer
    // par elapsed tirait a tort la moyenne globale vers le bas).
    const gapLaps = laps
      .map((l, idx) => ({ durSec: l.movingDuration || l.elapsedDuration || l.duration || 0, gapMps: l.avgGradeAdjustedSpeed > 0 ? l.avgGradeAdjustedSpeed : null, isEffort: types[idx] === 'effort' }))
      .filter(l => l.durSec > 0 && l.gapMps != null && (!hasStructuredReps || l.isEffort));
    const gapTotalSec = gapLaps.reduce((s, l) => s + l.durSec, 0);
    // Moyenne HARMONIQUE (temps total / distance-equivalente-GAP totale), PAS
    // une moyenne arithmetique des allures par lap ponderee par la duree :
    // moyenner des allures (secondes/km, l'inverse d'une vitesse) ecrase le
    // resultat vers les laps les plus lents au lieu de refleter la vitesse
    // moyenne reelle - piege statistique classique (les vitesses s'additionnent
    // correctement en moyenne ponderee, pas leurs inverses). Retour
    // utilisateur 29/08 : l'ecart entre "Allure moy. en deplacement" et
    // "Allure moy. ajustee a la pente" semblait bien trop faible pour une
    // sortie a +12.9% de pente moyenne en cote - verifie sur cette meme
    // sortie : la moyenne arithmetique donnait 524s/km (8'44"), la moyenne
    // harmonique 492s/km (8'12"), bien plus coherente et proche de Garmin (8:19).
    const gapTotalEquivM = gapLaps.reduce((s, l) => s + l.gapMps * l.durSec, 0);
    const gapAvgSecKm = (gapTotalSec > 0 && gapTotalEquivM > 0) ? gapTotalSec / (gapTotalEquivM / 1000) : null;
    const flatPaceRange = (mainZoneKey && vma) ? calcAllureRef(mainZoneKey, vma, mainSub) : null;

    let gapDeviationSecKm = null, gapVerdict = null;
    if (flatPaceRange && gapAvgSecKm != null) {
      if (gapAvgSecKm > flatPaceRange.paceMax) gapDeviationSecKm = Math.round(gapAvgSecKm - flatPaceRange.paceMax);
      else if (gapAvgSecKm < flatPaceRange.paceMin) gapDeviationSecKm = Math.round(gapAvgSecKm - flatPaceRange.paceMin);
      else gapDeviationSecKm = 0;
      gapVerdict = Math.abs(gapDeviationSecKm) <= 10 ? 'conforme' : gapDeviationSecKm < 0 ? 'rapide' : 'lente';
    }

    // Pente reelle / FC cote-vs-plat : PAS depuis les laps (1km, voire plus)
    // — un lap entier dilue une cote courte et repetee (ex: 320m pour 45m de
    // D+, ~14%) en une pente nette quasi nulle des que le reste du lap
    // redescend ou est plat (constat utilisateur : 3.9% affiche au lieu de
    // ~14% reel). Recalcule a partir de la trace GPS fine de l'activite
    // (points espaces de quelques metres a quelques dizaines de metres),
    // regroupee en tronçons de ~50m — cf. computeGradeSegments.
    let gradeStats = null, movementSplit = null;
    try {
      const gpsRes = await fetch(`/api/activity/${activity.id}/gps`);
      if (gpsRes.ok) {
        const { elevation } = await gpsRes.json();
        gradeStats = computeGradeSegments(elevation);
        movementSplit = computeMovementSplit(elevation);
      }
    } catch (e) { /* pas de trace GPS -> pas de detail pente/FC cote-plat ni detection course/marche, GAP reste dispo */ }

    if (gapAvgSecKm != null || gradeStats) {
      climbAnalysis = {
        avgGradePctClimb: gradeStats?.avgGradePctClimb ?? null,
        maxGradePct: gradeStats?.maxGradePct ?? null,
        pctDistanceClimbing: gradeStats?.pctDistanceClimbing ?? null,
        hrClimb: gradeStats?.hrClimb ?? null,
        hrFlat: gradeStats?.hrFlat ?? null,
        climbs: gradeStats?.climbs ?? [],
        descents: gradeStats?.descents ?? [],
        terrain: gradeStats?.terrain ?? null,
        gapAvgSecKm: gapAvgSecKm != null ? Math.round(gapAvgSecKm) : null,
        flatPaceRange, gapDeviationSecKm, gapVerdict,
        movementSplit,
      };
    }
  }

  const circuits = (!stepsMode && laps.length) ? isKmCircuits(laps) : false;
  const useRepsPath = hasStructuredReps && !circuits && laps.length > 0 && !stepsUnavailable;

  const effortEntries = laps.reduce((acc, lap, idx) => { if (types[idx] === 'effort') acc.push({ lap, idx }); return acc; }, []);
  const restLaps   = laps.filter((_, i) => types[i] === 'rest');
  const warmupLaps = laps.filter((_, i) => types[i] === 'warmup');
  // Le dernier lap classe 'rest' (position) represente le retour au calme
  // (regle de classifyLaps) ; les autres 'rest' sont des recuperations entre repetitions.
  const lastIsRest = laps.length > 0 && types[types.length - 1] === 'rest';
  const cooldownLap = lastIsRest ? laps[laps.length - 1] : null;
  const recoveryLaps = restLaps.filter(l => l !== cooldownLap);

  // Deroule visuel de la seance (echauffement/effort/recuperation), un
  // segment par lap, largeur proportionnelle a sa duree — meme principe que
  // la vue "phases" de Garmin Connect. Construit independamment du chemin
  // repetitions/continu emprunte plus haut, tant que des laps existent.
  // La classification par lap (types) ne reflete une VRAIE structure que si
  // le plan prevoit lui-meme un echauffement/retour au calme/repetitions —
  // sur une seance continue (ex: sortie longue) sans variation d'allure
  // prevue, classifyLaps colore quand meme le 1er/dernier lap par simple
  // position (regle de classifyLaps) : sans ce garde-fou, la barre affiche a
  // tort 3 couleurs alors que rien de different n'etait prevu.
  const hasPlannedStructure = plannedWarmupSec > 0 || plannedCooldownSec > 0 || hasStructuredReps;
  const timeline = laps.map((lap, idx) => {
    const durationSec = lap.elapsedDuration || lap.movingDuration || lap.duration || 0;
    const paceSecKm = lap.averageSpeed > 0 ? Math.round(1000 / lap.averageSpeed) : null;
    return { type: hasPlannedStructure ? (types[idx] || 'effort') : 'effort', durationSec, paceSecKm, hr: lap.averageHR ? Math.round(lap.averageHR) : null };
  }).filter(seg => seg.durationSec > 0);

  // ── Appariement laps Garmin <-> etapes PREVUES, dans l'ordre du plan ──
  // Le plan est explicite (ex: 3x30" r=2' puis 4x4' r=2') et Garmin recoit
  // exactement ces etapes : le Nieme lap d'effort EST la Nieme etape de travail
  // prevue. Aucune deduction par duree/similarite — chaque etape de travail
  // prevue (un exercice de course d'un tour de bloc repete) prend le lap
  // d'effort suivant, dans l'ordre. Une etape sans lap correspondant = non
  // realisee (comptee manquante), jamais "devinee" ailleurs.
  const plannedWorkSteps = [];   // { blockIdx, repIdx, stepPos, ex, zoneKey }
  const plannedUnits = [];       // un tour de bloc repete : { key, steps: [...] }
  repeatingRunningEx.forEach(e => {
    const key = `${e.blockIdx}_${e.repIdx}`;
    let u = plannedUnits.find(x => x.key === key);
    if (!u) { u = { key, blockIdx: e.blockIdx, repIdx: e.repIdx, steps: [] }; plannedUnits.push(u); }
    const step = { blockIdx: e.blockIdx, repIdx: e.repIdx, stepPos: u.steps.length, ex: e, zoneKey: resolvePlannedExerciseZone(e, goalType), lapIdx: null };
    u.steps.push(step);
    plannedWorkSteps.push(step);
  });
  if (useRepsPath) {
    if (stepsMode) {
      // Rapprochement par etape prevue (identite de l'exercice), pas par ordre des efforts.
      plannedWorkSteps.forEach(st => { const k = laps.findIndex(l => l._ex === st.ex); if (k >= 0) st.lapIdx = k; });
    } else {
      plannedWorkSteps.forEach((st, i) => { if (effortEntries[i]) st.lapIdx = effortEntries[i].idx; });
    }
  }
  // Un groupe par etape distincte (blockIdx + position dans le tour) : ses
  // repetitions partagent la meme consigne, donc regularite/derive jugees entre
  // elles uniquement (jamais des 30" comparees a des 4').
  const stepGroups = [];
  if (useRepsPath) {
    const keys = [...new Set(plannedWorkSteps.map(s => `${s.blockIdx}_${s.stepPos}`))];
    keys.forEach(k => {
      const steps = plannedWorkSteps.filter(s => `${s.blockIdx}_${s.stepPos}` === k && s.lapIdx != null);
      if (!steps.length) return;
      const g = buildEffortGroup(steps.map(s => ({ lap: laps[s.lapIdx], idx: s.lapIdx })), vma, isTrail);
      g.zoneKey = steps[0].zoneKey || g.zoneKey;
      g.workSec = steps.reduce((s, st) => s + (laps[st.lapIdx].elapsedDuration || laps[st.lapIdx].movingDuration || laps[st.lapIdx].duration || 0), 0);
      stepGroups.push(g);
    });
  }
  // Groupe principal (ligne de synthese Allure, temps en zone, tendance FC) =
  // l'etape au plus gros volume de travail, coherent avec mainZoneKey (zone
  // dominante en duree).
  const mainGroup = stepGroups.length ? stepGroups.reduce((b, g) => g.workSec > b.workSec ? g : b) : null;

  // ── Volume ──
  // Jour de course : pas de "prevu" Campus (duree brute fausse, distance/D+ annonces approximatifs par l'organisateur).
  // Reference = l'objectif saisi sur la page Objectifs (temps cible, distance, D+), purement indicatif.
  let race = null;
  if (isRace) {
    const planId = campusState.goal?._id || 'plan';
    const savedGoals = JSON.parse(localStorage.getItem('suivi_personal_goals') || '{}');
    race = {
      targetSec: (typeof parseTargetTime === 'function' ? parseTargetTime(savedGoals.targetTime) : null) || null,
      targetLabel: savedGoals.targetTime || null,
      distKm: parseFloat(localStorage.getItem('suivi_objectif_dist_' + planId)) || null,
      dplusM: parseInt(localStorage.getItem('suivi_objectif_dplus_' + planId)) || null,
    };
  }
  const plannedDurationSec = isRace ? null : (session.stats?.expectedDuration || null);
  const plannedDistanceKm  = isRace ? null : (session.stats?.expectedDistance || null);
  const actualDurationSec  = activity.durationSec || null;
  const actualDistanceKm   = activity.distanceKm || null;
  const durDeltaPct  = (plannedDurationSec && actualDurationSec) ? Math.round(((actualDurationSec - plannedDurationSec) / plannedDurationSec) * 100) : null;
  const distDeltaPct = (plannedDistanceKm && actualDistanceKm) ? Math.round(((actualDistanceKm - plannedDistanceKm) / plannedDistanceKm) * 100) : null;
  const primaryDeltaPct = durDeltaPct != null ? durDeltaPct : distDeltaPct;
  if (race) race.deltaSec = (race.targetSec && actualDurationSec) ? Math.round(actualDurationSec - race.targetSec) : null;
  const volume = {
    plannedDurationSec, actualDurationSec, plannedDistanceKm, actualDistanceKm,
    movingTimeSec: actualDurationSec, stoppedTimeSec: null,
    deltaPct: primaryDeltaPct,
    verdict: primaryDeltaPct == null ? null : (Math.abs(primaryDeltaPct) <= 10 ? 'conforme' : primaryDeltaPct > 0 ? 'plus_long' : 'plus_court'),
  };

  // ── Structure ──
  // Le comptage de repetitions n'a de sens que si le PLAN definit reellement
  // plusieurs repetitions (hasStructuredReps) — sur une seance continue (EF,
  // sortie longue...), un eventuel lap "effort" (ligne droite, sprint...)
  // detecte par classifyLaps ne doit jamais etre compare a un nombre de
  // repetitions prevues qui n'existe pas dans le plan.
  const actualWarmupSec   = warmupLaps.reduce((s, l) => s + (l.elapsedDuration || l.movingDuration || l.duration || 0), 0);
  const actualCooldownSec = cooldownLap ? (cooldownLap.elapsedDuration || cooldownLap.movingDuration || cooldownLap.duration || 0) : null;
  const actualMainReps    = hasStructuredReps ? (useRepsPath ? plannedUnits.filter(u => u.steps.every(st => st.lapIdx != null)).length : null) : null;
  const structure = {
    plannedWarmupSec, actualWarmupSec: (laps.length && !stepsUnavailable) ? actualWarmupSec : null,
    plannedMainReps: hasStructuredReps ? plannedMainReps : null, actualMainReps,
    plannedCooldownSec, actualCooldownSec: stepsUnavailable ? null : actualCooldownSec,
    anomalies: circuits && hasStructuredReps ? ['Répétitions non identifiables (laps automatiques au km, pas de laps manuels)'] : [],
  };

  // ── Allure(s) ──
  // La ligne de synthese "Allure" (et le score) refletent l'objectif
  // PRINCIPAL de la seance (mainZoneKey, dominant en duree) — l'allure
  // reelle a comparer est donc celle du groupe de repetitions UNIQUEMENT
  // quand ces repetitions SONT l'objectif principal (Seuil, VMA fractionne :
  // repsZoneKey === mainZoneKey). Sinon (EF + lignes droites : les
  // repetitions sont un accessoire greffe sur un footing continu), utiliser
  // la moyenne globale de l'activite — jamais les seuls laps "effort" de
  // classifyLaps, qui ne representeraient alors que quelques sprints
  // ponctuels et fausseraient totalement l'allure globale affichee.
  // Seance rapprochee etape par etape (stepsMode) : allure REELLE du travail =
  // temps total / distance totale des etapes de travail (jamais la moyenne de
  // toute la sortie, qui melange echauffement, recups et retour au calme).
  const stepWorkLaps = stepsMode ? laps.filter((l, i) => types[i] === 'effort' && l.averageSpeed > 0) : [];
  let stepWorkPaceSecKm = null, stepWorkHR = null;
  if (stepsMode && stepWorkLaps.length) {
    const wDur = stepWorkLaps.reduce((a, l) => a + lapTimerSec(l), 0);
    const wDist = stepWorkLaps.reduce((a, l) => a + (l.distance || 0), 0);
    if (wDur > 0 && wDist > 0) stepWorkPaceSecKm = wDur / wDist * 1000;
    const hl = stepWorkLaps.filter(l => l.averageHR);
    const hT = hl.reduce((a, l) => a + lapTimerSec(l), 0);
    if (hT > 0) stepWorkHR = hl.reduce((a, l) => a + l.averageHR * lapTimerSec(l), 0) / hT;
  }
  const actualPaceSecKm = stepsUnavailable ? null
    : stepsMode ? stepWorkPaceSecKm
    : ((repsAreMainFocus && mainGroup) ? mainGroup.avgPaceSecKm : (activity.avgPaceSecPerKm || null));
  // Ecart par rapport a la borne la plus proche de la plage cible, jamais par
  // rapport a son milieu : une allure DANS la plage n'est pas un ecart (0),
  // et une allure hors plage n'est en retard/avance que de ce qui depasse la
  // borne franchie (ex: plage 6'44-7'37/km, allure reelle 7'54/km -> ecart de
  // 17s/km sous la borne lente 7'37, pas ~35s/km sous le milieu de plage).
  let deviationSecKm = null;
  if (mainPaceRange && actualPaceSecKm) {
    if (actualPaceSecKm > mainPaceRange.paceMax) deviationSecKm = Math.round(actualPaceSecKm - mainPaceRange.paceMax);
    else if (actualPaceSecKm < mainPaceRange.paceMin) deviationSecKm = Math.round(actualPaceSecKm - mainPaceRange.paceMin);
    else deviationSecKm = 0;
  }
  const deviationPct = (mainPaceRange && actualPaceSecKm && deviationSecKm != null)
    ? Math.round((deviationSecKm / ((mainPaceRange.paceMin + mainPaceRange.paceMax) / 2)) * 100) : null;
  // Ecart "effectif" utilise pour le verdict/l'anomalie/le score allure :
  // l'ecart brut (deviationSecKm) sauf sur une seance trail avec cote/D+ reel
  // ou le GAP (climbAnalysis.gapDeviationSecKm, deja normalise terrain) prend
  // le relais — cf. note sur climbAnalysis plus haut. deviationSecKm reste
  // inchange par ailleurs (ligne "Allure" mutee, purement informative).
  if (stepsUnavailable && climbAnalysis) { climbAnalysis.gapDeviationSecKm = null; climbAnalysis.gapVerdict = null; }
  const effectiveDeviationSecKm = (isTrail && climbAnalysis?.gapDeviationSecKm != null) ? climbAnalysis.gapDeviationSecKm : deviationSecKm;
  const usingGapVerdict = isTrail && climbAnalysis?.gapDeviationSecKm != null;
  // Laps pertinents pour le temps-en-zone : meme logique — le groupe de
  // repetitions seulement si elles sont l'objectif principal, sinon TOUS les
  // laps de l'activite (une seance continue n'a pas de sous-ensemble
  // "effort" fiable — classifyLaps est concu pour les seances fractionnees).
  const zoneRelevantLaps = stepsUnavailable ? []
    : stepsMode ? stepWorkLaps
    : ((repsAreMainFocus && mainGroup) ? mainGroup.memberIdx.map(i => laps[i]) : laps.filter(l => l.averageSpeed > 0));
  let pctTimeInBand = null;
  if (mainPaceRange && zoneRelevantLaps.length) {
    let inTime = 0, totalTime = 0;
    zoneRelevantLaps.forEach(l => {
      const dur = l.elapsedDuration || l.movingDuration || l.duration || 0;
      totalTime += dur;
      const p = l.averageSpeed > 0 ? 1000 / l.averageSpeed : null;
      if (p != null && p >= mainPaceRange.paceMin && p <= mainPaceRange.paceMax) inTime += dur;
    });
    pctTimeInBand = totalTime > 0 ? Math.round((inTime / totalTime) * 100) : null;
  }
  const paceAnalysis = mainPaceRange ? [{
    segmentLabel: workZoneLabel || ALLURE_PLUS_ZONES[mainZoneKey]?.label || mainZoneKey,
    targetPaceMin: mainPaceRange.paceMin, targetPaceMax: mainPaceRange.paceMax,
    actualPaceSecKm: actualPaceSecKm ? Math.round(actualPaceSecKm) : null,
    deviationSecKm, deviationPct, pctTimeInBand,
  }] : [];

  // ── Repetitions ──
  // Chaque repetition est jugee contre la zone du BLOC REPETE (repsPaceRange),
  // jamais contre la zone dominante globale (mainPaceRange) qui peut
  // representer un tout autre segment de la seance (cf. EF + lignes droites).
  let reps = [];
  if (useRepsPath && plannedWorkSteps.length) {
    // Une ligne par etape de travail prevue, dans l'ordre du plan, jugee contre
    // la zone de CETTE etape. Une etape sans lap n'a pas de ligne : elle est
    // signalee comme manquante (structure.actualMainReps < plannedMainReps).
    const repEntries = plannedWorkSteps.filter(st => st.lapIdx != null).map(st => ({ lapIdx: st.lapIdx, zoneKey: st.zoneKey || repsZoneKey, step: st }));
    // Numerotation par tour de bloc ; "1a"/"1b" quand un tour enchaine plusieurs
    // efforts (ex: 3' puis 2'), pour ne pas gonfler le compte des repetitions.
    const unitNo = new Map(plannedUnits.map((u, n) => [u.key, n + 1]));
    reps = repEntries.map(({ lapIdx, zoneKey, step }, i) => {
      const lap = laps[lapIdx];
      const repsPaceRange = zoneKey && vma
        ? (isTrail ? calcAllureRefTrail(zoneKey, vma, step && step.ex && step.ex.sub || undefined) : calcAllureRef(zoneKey, vma, step && step.ex && step.ex.sub || undefined))
        : null;
      const repsHRBand = zoneKey ? approxHRBandForPaceZone(zoneKey, hrZones) : null;
      const p = lap.averageSpeed > 0 ? Math.round(1000 / lap.averageSpeed) : null;
      let classification = null;
      if (p != null && repsPaceRange) {
        if (p < repsPaceRange.paceMin) classification = (repsPaceRange.paceMin - p) > 15 ? 'too_fast' : 'slightly_fast';
        else if (p > repsPaceRange.paceMax) classification = (p - repsPaceRange.paceMax) > 15 ? 'too_slow' : 'slightly_slow';
        else classification = 'on_target';
      }
      const repHR = lap.averageHR ? Math.round(lap.averageHR) : null;
      // hrClassification : jugee contre repsHRBand (zone FC du bloc repete),
      // jamais contre approxBand (zone dominante globale) - meme logique que
      // la classification allure ci-dessus.
      const hrClassification = (repHR != null && repsHRBand)
        ? (repHR > repsHRBand.high ? 'elevee' : repHR < repsHRBand.low ? 'basse' : 'conforme')
        : null;
      return {
        unit: unitNo.get(step.blockIdx + "_" + step.repIdx),
        index: (() => { const u = plannedUnits.find(x => x.key === step.blockIdx + "_" + step.repIdx); const n = unitNo.get(u.key); return u.steps.length > 1 ? n + String.fromCharCode(97 + step.stepPos) : n; })(),
        targetPaceMinSecKm: repsPaceRange ? repsPaceRange.paceMin : null,
        targetPaceMaxSecKm: repsPaceRange ? repsPaceRange.paceMax : null,
        actualPaceSecKm: p, classification,
        actualDurationSec: Math.round(lap.elapsedDuration || lap.movingDuration || lap.duration || 0),
        actualHR: repHR,
        targetHRMin: repsHRBand ? repsHRBand.low : null,
        targetHRMax: repsHRBand ? repsHRBand.high : null,
        hrClassification,
      };
    });
  }

  // ── Detail par etape (modele commun : echauffement / travail / recups /
  // retour au calme), une ligne par etape PREVUE dans l'ordre du plan ──
  // Chaque etape de travail (et l'echauffement) est jugee contre SA propre zone ;
  // les recups entre series et la recup finale (au lap) ne sont pas jugees mais
  // affichees avec leur duree reelle. Une etape sans tour = non realisee.
  let stepRows = [];
  if (stepsMode) {
    // Blocs REPETES du plan (numerotes dans l'ordre) : l'affichage les encadre
    // ("Bloc 1" a gauche, puis repetition 1, 2, 3...). La recup finale (au lap)
    // sort du cadre meme si elle est la derniere iteration d'un bloc.
    const blockOrder = [];
    plannedSteps.forEach((st, i) => {
      if (st.blockRepeat > 1 && !(st.role === 'cooldown' && i === plannedSteps.length - 1) && !blockOrder.includes(st.blockIdx)) blockOrder.push(st.blockIdx);
    });
    const paceClass = (p, r) => {
      if (p == null || !r) return null;
      if (p < r.paceMin) return (r.paceMin - p) > 15 ? 'too_fast' : 'slightly_fast';
      if (p > r.paceMax) return (p - r.paceMax) > 15 ? 'too_slow' : 'slightly_slow';
      return 'on_target';
    };
    stepRows = plannedSteps.map((st, i) => {
      const lap = stepLapByStepIdx.get(i);
      const isFinalStep = st.role === 'cooldown' && i === plannedSteps.length - 1;
      const judged = st.role === 'work' || st.role === 'warmup';
      const inBlock = st.blockRepeat > 1 && !isFinalStep;
      const blockNo = inBlock ? blockOrder.indexOf(st.blockIdx) + 1 : null;
      const repNo = inBlock ? st.repIdx + 1 : null;
      let label;
      if (st.role === 'work') label = ALLURE_PLUS_ZONES[st.zoneKey]?.label || 'Course';
      else if (st.role === 'warmup') label = 'Échauffement';
      else if (st.role === 'recovery') label = 'Récup';
      else label = st.ex.exerciseType === 'recuperation' ? 'Récup finale' : 'Retour au calme';
      const range = (judged && st.zoneKey && vma) ? (isTrail ? calcAllureRefTrail(st.zoneKey, vma, st.ex && st.ex.sub || undefined) : calcAllureRef(st.zoneKey, vma, st.ex && st.ex.sub || undefined)) : null;
      const hb = (judged && st.zoneKey) ? approxHRBandForPaceZone(st.zoneKey, hrZones) : null;
      const p = (lap && lap.averageSpeed > 0) ? Math.round(1000 / lap.averageSpeed) : null;
      const hrv = lap?.averageHR ? Math.round(lap.averageHR) : null;
      return {
        role: st.role, final: st.role === 'cooldown' && i === plannedSteps.length - 1, label, blockNo, repNo, blockReps: inBlock ? st.blockRepeat : null,
        plannedSec: st.durSec || null, actualSec: lap ? Math.round(lapTimerSec(lap)) : null, missing: !lap,
        targetPaceMinSecKm: range ? range.paceMin : null, targetPaceMaxSecKm: range ? range.paceMax : null,
        actualPaceSecKm: p, classification: judged ? paceClass(p, range) : null,
        actualHR: hrv, targetHRMin: hb ? hb.low : null, targetHRMax: hb ? hb.high : null,
        hrClassification: (judged && hrv != null && hb) ? (hrv > hb.high ? 'elevee' : hrv < hb.low ? 'basse' : 'conforme') : null,
      };
    });
  }
  const stepNotice = stepsUnavailable ? ({
    pas_de_seance_montre: 'Cette sortie n\'a pas été suivie avec la séance Garmin (la montre n\'a enregistré aucune étape) : l\'analyse étape par étape n\'est pas possible, seuls le volume et la FC globale sont évalués.',
    rapprochement_incoherent: 'Les tours enregistrés ne correspondent pas aux étapes prévues (étape passée au bouton Lap, séance modifiée sur la montre…) : l\'analyse étape par étape n\'est pas possible, seuls le volume et la FC globale sont évalués.',
    duree_inconnue: 'Certaines étapes sont prévues en distance : l\'analyse étape par étape n\'est pas possible, seuls le volume et la FC globale sont évalués.',
  }[alignment.reason] || 'Analyse étape par étape indisponible pour cette sortie.') : null;

  // ── Regularite ──
  // Plusieurs blocs : regularite jugee bloc par bloc (on ne compare pas des
  // 30" a des 4'), et c'est la moins bonne qui est retenue.
  const regGroup = stepGroups.filter(g => g.regularityMaxEcart != null)
    .reduce((w, g) => (!w || g.regularityMaxEcart > w.regularityMaxEcart) ? g : w, null);
  const regularity = regGroup && regGroup.regularityMaxEcart != null ? {
    maxEcartSecKm: regGroup.regularityMaxEcart, label: regGroup.regularityLabel,
    narrative: regGroup.splitDiffSec == null ? null
      : regGroup.splitDiffSec > 8 ? 'Votre rythme devient progressivement plus lent au cours de la séance.'
      : regGroup.splitDiffSec < -8 ? 'Vous terminez plus vite que vous n\'avez commencé.'
      : 'Vos répétitions sont homogènes du début à la fin.',
  } : { maxEcartSecKm: null, label: null, narrative: null };

  // ── Strategie de pacing (negative/positive split, depart trop rapide...) ──
  const pacingStrategy = mainGroup && mainGroup.paces.length >= 2 ? detectPacingStrategy(mainGroup.paces) : 'stable';

  // ── Recuperation ──
  const recovery = {
    plannedDurationSec: plannedSteps.some(s => s.role === 'recovery') ? plannedSteps.filter(s => s.role === 'recovery').reduce((a, s) => a + s.durSec, 0) / plannedSteps.filter(s => s.role === 'recovery').length : plannedRecupSec,
    actualDurationSec: recoveryLaps.length ? Math.round(recoveryLaps.reduce((s, l) => s + (l.elapsedDuration || l.movingDuration || l.duration || 0), 0) / recoveryLaps.length) : null,
    regularityLabel: recoveryLaps.length >= 2 ? regularityLabelFromDurations(recoveryLaps.map(l => l.elapsedDuration || l.movingDuration || l.duration || 0)) : null,
    standingStillDetected: recoveryLaps.some(l => (l.averageSpeed || 0) < 0.3 && recupEx.some(e => (e.pace?.slug || '') !== 'slow')),
  };

  // ── FC ──
  // hrZones/repsHRBand deja calcules plus haut (avant le tableau "reps").
  const approxBand = stepsUnavailable ? null
    : (stepsMode && blendHRBand) ? blendHRBand
    : (mainZoneKey ? approxHRBandForPaceZone(mainZoneKey, hrZones) : null);
  let hr = null;
  if (activity.avgHR) {
    let pctTimeInTargetZone = null;
    // pctTimeNotOverBand : temps PAS AU-DESSUS de la borne haute (zone cible
    // + en dessous), utilise pour le SCORE (composant "hr" plus bas) —
    // distinct de pctTimeInTargetZone (affiche tel quel, litteral, dans la
    // modale). Une FC basse alors que l'allure est conforme est un signe de
    // bonne forme, jamais un defaut a sanctionner comme une FC trop haute
    // (coherent avec hrVerdict 'basse', deja traite en positif ailleurs).
    let pctTimeNotOverBand = null;
    // hrScore : score PROGRESSIF (0-100) du depassement de la borne haute,
    // pondere par la duree de chaque tour — 100 jusqu'a HR_OVER_TOL_BPM au-dessus
    // de la borne, 0 a HR_OVER_ZERO_BPM. Remplace le tout-ou-rien par tour
    // (4 bpm de trop sur tous les tours donnait 0 %, retour utilisateur 05/12).
    let hrScore = null, overBandBpm = null;
    if (approxBand && zoneRelevantLaps.length) {
      let inTime = 0, notOverTime = 0, totalTime = 0, scoreTime = 0, overTime = 0;
      zoneRelevantLaps.forEach(l => {
        const dur = l.elapsedDuration || l.movingDuration || l.duration || 0;
        totalTime += dur;
        if (l.averageHR && l.averageHR >= approxBand.low && l.averageHR <= approxBand.high) inTime += dur;
        if (l.averageHR && l.averageHR <= approxBand.high) notOverTime += dur;
        if (l.averageHR) {
          const over = Math.max(0, l.averageHR - approxBand.high);
          scoreTime += dur * Math.max(0, Math.min(1, 1 - (over - HR_OVER_TOL_BPM) / (HR_OVER_ZERO_BPM - HR_OVER_TOL_BPM)));
          overTime += dur * over;
        }
      });
      if (totalTime > 0) { hrScore = Math.round((scoreTime / totalTime) * 100); overBandBpm = Math.round((overTime / totalTime) * 10) / 10; }
      pctTimeInTargetZone = totalTime > 0 ? Math.round((inTime / totalTime) * 100) : null;
      pctTimeNotOverBand = totalTime > 0 ? Math.round((notOverTime / totalTime) * 100) : null;
    }
    hr = {
      avgHR: Math.round((stepsMode && stepWorkHR) ? stepWorkHR : activity.avgHR), maxHR: activity.maxHR ? Math.round(activity.maxHR) : null,
      approxTargetBand: approxBand, pctTimeInTargetZone, pctTimeNotOverBand, hrScore, overBandBpm,
      trendAcrossReps: (useRepsPath && mainGroup) ? plannedWorkSteps.filter(st => st.lapIdx != null).map(st => laps[st.lapIdx]).map(l => l.averageHR ? Math.round(l.averageHR) : null) : [],
      hrRecoveryBetweenReps: recoveryLaps.map(l => l.averageHR ? Math.round(l.averageHR) : null),
    };
  }

  // ── Derive cardiaque (1ere moitie vs 2e moitie de la seance, hors
  // 5 premieres minutes) ── Exclure le(s) lap(s) classes 'warmup' (types)
  // etait trop large : ce tag peut couvrir tout un bloc d'echauffement
  // planifie de 10-15 min, alors que le coeur atteint deja son regime de
  // croisiere bien avant la fin de ce bloc (retour utilisateur 15/09) - au-
  // dela de 5 min, ces minutes sont deja representatives de l'effort reel et
  // ne doivent plus etre ecartees. Exclut donc par TEMPS ECOULE cumule
  // (WARMUP_DRIFT_EXCLUDE_SEC), pas par tag de lap : un lap n'est ecarte que
  // s'il se termine encore AVANT cette barre des 5 minutes (un lap qui la
  // chevauche est garde en entier, la moyenne par lap ne permettant pas de
  // le tronquer en cours de route).
  const WARMUP_DRIFT_EXCLUDE_SEC = 300;
  let driftCumSec = 0;
  // Tours BRUTS (pas les etapes fusionnees) : la derive a besoin de la granularite fine.
  const driftSource = rawLaps;
  const driftLaps = driftSource.filter(l => {
    const dur = l.elapsedDuration || l.movingDuration || l.duration || 0;
    const endSec = driftCumSec + dur;
    driftCumSec = endSec;
    return endSec > WARMUP_DRIFT_EXCLUDE_SEC;
  });
  // Repli sur TOUS les laps si l'exclusion fait tomber sous le minimum
  // exploitable par computeCardiacDrift (4 laps) : sur une seance a peu
  // d'auto-laps (EF avec autolap 1-2km, souvent 4-5 laps au total), ecarter
  // ne serait-ce qu'un lap peut repasser sous ce seuil - la derive devenait
  // alors `null`, un COMPOSANT DE SCORE ENTIER disparaissant silencieusement
  // du calcul (les composants null sont ignores, pas penalises), ce qui
  // gonflait le score global a tort (retour utilisateur 15/09 : "les scores
  // sont quasiment tous a 100% maintenant"). Mieux vaut une derive
  // legerement biaisee par les 5 premieres minutes (comportement d'avant)
  // que pas de derive du tout.
  const cardiacDrift = computeCardiacDrift(driftLaps.length >= 4 ? driftLaps : driftSource);

  // ── Coherence allure / FC ──
  const paceVerdict = effectiveDeviationSecKm == null ? null : (Math.abs(effectiveDeviationSecKm) <= 10 ? 'conforme' : effectiveDeviationSecKm < 0 ? 'rapide' : 'lente');
  const hrVerdict = (hr && approxBand) ? (hr.avgHR > approxBand.high ? 'elevee' : hr.avgHR < approxBand.low ? 'basse' : 'conforme') : null;
  const coherenceNarrative = computeCoherenceNarrative(paceVerdict, hrVerdict, usingGapVerdict);

  // ── Temps passe plus vite / dans la cible / plus lent (bloc principal) ──
  let timeInZoneBreakdown = null;
  if (mainPaceRange && zoneRelevantLaps.length) {
    let fasterT = 0, inT = 0, slowerT = 0, totalT = 0;
    zoneRelevantLaps.forEach(l => {
      const dur = l.elapsedDuration || l.movingDuration || l.duration || 0;
      const p = l.averageSpeed > 0 ? 1000 / l.averageSpeed : null;
      if (p == null) return;
      totalT += dur;
      if (p < mainPaceRange.paceMin) fasterT += dur;
      else if (p > mainPaceRange.paceMax) slowerT += dur;
      else inT += dur;
    });
    if (totalT > 0) timeInZoneBreakdown = { pctFaster: Math.round((fasterT/totalT)*100), pctInTarget: Math.round((inT/totalT)*100), pctSlower: Math.round((slowerT/totalT)*100) };
  }

  // ── Trail : denivele ──
  let trail = null;
  if (isTrail) {
    const plannedDPlusM = isRace ? (race?.dplusM || null) : (session.stats?.expectedElevationGain || null);
    const actualDPlusM  = activity.elevationGain || null;
    const movingH = actualDurationSec ? actualDurationSec / 3600 : null;
    trail = {
      plannedDPlusM, actualDPlusM,
      deltaPct: (plannedDPlusM && actualDPlusM) ? Math.round(((actualDPlusM - plannedDPlusM) / plannedDPlusM) * 100) : null,
      plannedDMinusM: null, actualDMinusM: null,
      vamMPerH: (actualDPlusM && movingH) ? Math.round(actualDPlusM / movingH) : null,
      climb: climbAnalysis,
    };
  }

  // ── Anomalies (severite dependante du type de seance, §26) ──
  const anomalies = [];
  const volSeverity = severityFor(primaryDeltaPct != null ? Math.abs(primaryDeltaPct) : null, VOLUME_SEVERITY_THRESHOLDS);
  if (volSeverity) anomalies.push({ code: primaryDeltaPct > 0 ? 'VOLUME_SUP' : 'VOLUME_INF', severity: volSeverity,
    message: primaryDeltaPct > 0 ? `Séance ${Math.abs(primaryDeltaPct)}% plus longue que prévu.` : `Séance ${Math.abs(primaryDeltaPct)}% plus courte que prévu.` });

  const rawPaceSeverity = severityFor(effectiveDeviationSecKm != null ? Math.abs(effectiveDeviationSecKm) : null, PACE_SEVERITY_THRESHOLDS[sessionTypeKey]);
  const paceLenient = isFasterButHrControlled(sessionTypeKey, effectiveDeviationSecKm, hrVerdict);
  // Cas "plus vite mais FC maitrisee" : deux crans d'attenuation, pas un
  // seul — l'objectif est de ne PAS faire apparaitre ce cas dans "a
  // ameliorer" (reserve a ATTENTION/IMPORTANT), puisqu'il n'y a justement
  // rien a ameliorer physiologiquement, seulement une info a signaler
  // (deja valorisee separement dans les points positifs).
  const paceSeverity = paceLenient ? downgradeSeverity(downgradeSeverity(rawPaceSeverity)) : rawPaceSeverity;
  // usingGapVerdict (defini plus haut) : le message reference explicitement
  // le GAP (pas "l'allure") pour ne pas contredire la ligne "Allure" mutee
  // juste au-dessus dans la modale, basee elle sur l'allure brute vs cible ajustee.
  if (paceSeverity) anomalies.push({ code: effectiveDeviationSecKm < 0 ? 'PACE_TROP_RAPIDE' : 'PACE_TROP_LENTE', severity: paceSeverity,
    message: paceLenient
      ? `${usingGapVerdict ? 'Effort (GAP)' : 'Allure'} ${Math.abs(effectiveDeviationSecKm)}s/km plus rapide que la cible, mais fréquence cardiaque maîtrisée — pas d'inquiétude particulière.`
      : usingGapVerdict
        ? `Effort réel (GAP, ajusté à la pente) ${effectiveDeviationSecKm < 0 ? Math.abs(effectiveDeviationSecKm) + 's/km plus rapide' : effectiveDeviationSecKm + 's/km plus lent'} que la cible.`
        : `Allure moyenne ${effectiveDeviationSecKm < 0 ? Math.abs(effectiveDeviationSecKm) + 's/km plus rapide' : effectiveDeviationSecKm + 's/km plus lente'} que la cible.` });

  if (hr && approxBand) {
    const hrOver = hr.avgHR - approxBand.high;
    const hrSeverity = hrOver > 0 ? severityFor(hrOver, HR_SEVERITY_THRESHOLDS[sessionTypeKey]) : null;
    if (hrSeverity) anomalies.push({ code: 'FC_ELEVEE', severity: hrSeverity, message: `FC moyenne (${hr.avgHR} bpm) au-dessus de la zone attendue.` });
  }

  if (cardiacDrift && cardiacDrift.driftPct != null) {
    const driftSeverity = severityFor(Math.abs(cardiacDrift.driftPct), DRIFT_SEVERITY_THRESHOLDS);
    if (driftSeverity) anomalies.push({ code: 'DERIVE_CARDIAQUE', severity: driftSeverity, message: `Dérive cardiaque de ${cardiacDrift.driftPct > 0 ? '+' : ''}${cardiacDrift.driftPct}% entre la 1ère et la 2ème moitié.` });
  }

  if (hasStructuredReps && structure.actualMainReps != null) {
    if (structure.actualMainReps < plannedMainReps) anomalies.push({ code: 'FRACTION_MANQUANTE', severity: 'ATTENTION', message: `${plannedMainReps - structure.actualMainReps} répétition(s) manquante(s) sur ${plannedMainReps} prévues.` });
    else if (structure.actualMainReps > plannedMainReps) anomalies.push({ code: 'FRACTION_SUPPLEMENTAIRE', severity: 'INFO', message: `${structure.actualMainReps - plannedMainReps} répétition(s) de plus que prévu.` });
  }

  if (plannedWarmupSec && structure.actualWarmupSec != null && structure.actualWarmupSec < plannedWarmupSec * 0.6) {
    anomalies.push({ code: 'ECHAUFFEMENT_INSUFFISANT', severity: 'ATTENTION', message: 'Échauffement nettement plus court que prévu.' });
  }
  if (plannedCooldownSec && !stepsUnavailable && (structure.actualCooldownSec == null || structure.actualCooldownSec < plannedCooldownSec * 0.5)) {
    anomalies.push({ code: 'RETOUR_AU_CALME_INSUFFISANT', severity: 'INFO', message: 'Retour au calme raccourci ou absent.' });
  }
  if (regularity.maxEcartSecKm != null && regularity.maxEcartSecKm > 25) {
    anomalies.push({ code: 'IRREGULARITE', severity: regularity.maxEcartSecKm > 40 ? 'IMPORTANT' : 'ATTENTION', message: 'Répétitions irrégulières (écarts d\'allure marqués entre répétitions).' });
  }
  if (recovery.standingStillDetected) {
    anomalies.push({ code: 'RECUP_ARRET', severity: 'INFO', message: 'Récupération réalisée à l\'arrêt alors qu\'une récupération active était prévue.' });
  }
  if (primaryDeltaPct != null && primaryDeltaPct < -50) {
    anomalies.push({ code: 'SEANCE_INTERROMPUE', severity: 'IMPORTANT', message: 'Séance très écourtée par rapport au prévu — possiblement interrompue.' });
  }

  // ── Points positifs / a ameliorer ──
  const positives = [];
  if (volume.verdict === 'conforme') positives.push('Volume prévu respecté.');
  if (hasStructuredReps && structure.actualMainReps >= plannedMainReps) positives.push(`Toutes les répétitions ont été réalisées (${structure.actualMainReps}/${plannedMainReps}).`);
  if (regularity.label && (regularity.label.includes('excellente') || regularity.label.includes('bonne'))) positives.push(`${regularity.label.charAt(0).toUpperCase() + regularity.label.slice(1)} entre les répétitions.`);
  if (paceVerdict === 'conforme') positives.push(usingGapVerdict ? 'Effort réel (GAP, ajusté à la pente) conforme à la zone visée.' : 'Allure moyenne conforme à la zone visée.');
  else if (paceLenient) positives.push('Vous avez couru plus vite que prévu tout en gardant une fréquence cardiaque maîtrisée — bon signe de forme.');
  if (hrVerdict === 'conforme') positives.push('Fréquence cardiaque maîtrisée, cohérente avec l\'intensité visée.');
  if (cardiacDrift && cardiacDrift.driftPct != null && Math.abs(cardiacDrift.driftPct) <= 5) positives.push('Dérive cardiaque très faible, bonne gestion de l\'effort.');
  if (positives.length === 0) positives.push('Séance réalisée et liée avec succès à votre plan.');

  const improvements = anomalies
    .filter(a => a.severity === 'IMPORTANT' || a.severity === 'ATTENTION')
    .sort((a, b) => (a.severity === 'IMPORTANT' ? 0 : 1) - (b.severity === 'IMPORTANT' ? 0 : 1))
    .slice(0, 3)
    .map(a => a.message);

  // ── Score ──
  // Le composant allure n'est pas plafonne aussi bas quand l'ecart est un
  // "trop vite mais FC maitrisee" (paceLenient) : le veritable objectif
  // physiologique de ces seances est respecte, un ecart d'allure brut n'y
  // represente pas la meme gravite qu'avec une FC elevee (§26).
  const rawPaceScore = scoreFromBand(effectiveDeviationSecKm, 10, 40);
  const components = {
    duration: scoreFromDeltaPct(durDeltaPct, 10, 50),
    distance: scoreFromDeltaPct(distDeltaPct, 10, 50),
    pace: (paceLenient && rawPaceScore != null) ? Math.max(rawPaceScore, 75) : rawPaceScore,
    hr: hr && hr.hrScore != null ? hr.hrScore : (hr && hr.pctTimeNotOverBand != null ? hr.pctTimeNotOverBand : null),
    drift: cardiacDrift ? scoreFromBand(cardiacDrift.driftPct, 4, 18) : null,
    regularity: scoreFromBand(regularity.maxEcartSecKm, 8, 40),
    structure: scoreFromStructureReps(plannedMainReps, structure.actualMainReps),
    dplus: (trail && trail.deltaPct != null && !isRace) ? scoreFromDeltaPct(trail.deltaPct, 10, 50) : null,
    // Course : seul un temps PLUS LENT que l'objectif est penalise (marge de 3 %), jamais un temps meilleur.
    objective: (race && race.deltaSec != null) ? scoreFromDeltaPct(Math.max(0, race.deltaSec / race.targetSec * 100), 3, 30) : null,
  };
  let scoreSum = 0, scoreW = 0;
  Object.entries(profile.weights).forEach(([key, w]) => {
    const v = components[key];
    if (v == null) return;
    scoreSum += v * w; scoreW += w;
  });
  const score = scoreW > 0 ? Math.round(Math.max(0, Math.min(100, scoreSum / scoreW))) : (isRace ? 100 : 50);
  let verdict = verdictForScore(score);
  if (race) {
    const fmtMin = sec => { const m = Math.round(Math.abs(sec) / 60); return m >= 60 ? Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0') : m + ' min'; };
    if (race.deltaSec == null) verdict = { emoji: '🏁', label: 'Course analysée' };
    else if (race.deltaSec <= 0) verdict = { emoji: '🏆', label: `Objectif atteint (${fmtMin(race.deltaSec)} de mieux)` };
    else if (race.deltaSec <= race.targetSec * 0.03) verdict = { emoji: '🏁', label: `Objectif quasi atteint (+${fmtMin(race.deltaSec)})` };
    else verdict = { emoji: '🏁', label: `Plus lent que l'objectif de ${fmtMin(race.deltaSec)}` };
  }

  // ── Commentaire genere ──
  const commentary = generateCommentary({
    sessionName: session.displayName || session.name, sessionTypeKey, score, verdict,
    volume, structure, plannedMainReps: structure.plannedMainReps, paceVerdict, deviationSecKm: effectiveDeviationSecKm, regularity, pacingStrategy,
    hrVerdict, cardiacDrift, positives, improvements, paceLenient, usingGapVerdict, race, activity,
  });

  return {
    planKey: { weekId: week._id, trainingIndex: session.trainingIndex ?? 0 },
    activityId: String(activity.id),
    sessionSnapshot: {
      name: session.name, displayName: session.displayName || session.name,
      trainingCategory: session.trainingCategory, trainingType: session.trainingType, sport: session.sport,
      stats: session.stats || {}, paceZones: session.paceZones || [], exercisesBlocks: session.exercisesBlocks || [],
      weekDate: week.weekDate, isTrail, goalType,
    },
    activitySnapshot: {
      date: activity.date, name: activity.name, distanceKm: activity.distanceKm, durationSec: activity.durationSec,
      avgPaceSecPerKm: activity.avgPaceSecPerKm, avgHR: activity.avgHR, maxHR: activity.maxHR,
      elevationGain: activity.elevationGain, activityType: activity.activityType,
      // vO2MaxValue fige avec l'activite (voir getCorrectVma) : garantit que
      // "Recalculer" dans plusieurs mois retrouve exactement la meme VMA de
      // reference, meme si l'historique VO2max (_vo2maxSeries) n'est plus
      // charge ou ne couvre plus cette date.
      vO2MaxValue: activity.vO2MaxValue || null,
    },
    sessionTypeKey, score, verdict,
    volume, structure, paceAnalysis, reps, repsHRBand, regularity, pacingStrategy, recovery, hr, cardiacDrift,
    coherenceNarrative, timeInZoneBreakdown, trail, anomalies, positives, improvements, commentary, timeline: stepsUnavailable ? [] : timeline,
    steps: stepRows, stepNotice, race,
    variantNote: buildRoutineVariantNote(session),
    pairingKey: computePairingKey(session),
    // Detail du calcul du score, pour la modale "Comprendre votre score" —
    // composants bruts + ponderations effectivement utilisees (celles a null
    // sont exclues du calcul, cf §~752).
    scoreBreakdown: { components, weights: profile.weights },
  };
}

// Séance libre en variante (orange, vert, rouge) : l'utilisateur a CHOISI de s'écarter de la fiche de
// référence (plus de répétitions, allure plus soutenue ou plus douce). Les allures cibles du tableau
// tiennent déjà compte de ce décalage (calcAllureRef) ; cette ligne le dit pour que le verdict se lise
// avec le bon cadre — une allure "hors zone" voulue n'est pas une erreur.
function buildRoutineVariantNote(session) {
  const r = session && session.routine;
  if (!r || !r.variant || r.variant === 'yellow') return null;
  const name = { green: 'verte', orange: 'orange', red: 'rouge' }[r.variant];
  if (!name) return null;
  let off = null;
  (session.paceZones || []).forEach(z => { const m = /^p([+-]\d+)$/.exec(z.sub || ''); if (off == null && m) off = parseInt(m[1], 10); });
  const parts = [];
  if (r.lever !== 'pace') parts.push(r.variant === 'green' ? 'volume allégé' : 'volume augmenté');
  if (off != null && r.lever !== 'rep') parts.push(`allure ${off >= 0 ? '+' : '−'}${Math.abs(off)} % de vitesse`);
  return `Variante ${name} choisie${parts.length ? ' (' + parts.join(', ') + ')' : ''} : les allures cibles ci-dessous en tiennent compte.`;
}

function regularityLabelFromDurations(durations) {
  if (durations.length < 2) return null;
  const ecart = Math.round(Math.max(...durations) - Math.min(...durations));
  return ecart <= 10 ? 'très régulières' : ecart <= 25 ? 'régulières' : 'irrégulières';
}

function detectPacingStrategy(paces) {
  if (!paces || paces.length < 2) return 'stable';
  const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
  const mid = Math.floor(paces.length / 2);
  const diff = avg(paces.slice(mid)) - avg(paces.slice(0, mid)); // >0 = plus lent en 2e moitié
  const firstRepDelta = paces[0] - avg(paces.slice(1)); // <0 = 1er rep plus rapide que le reste
  if (Math.abs(diff) <= 5 && Math.abs(firstRepDelta) <= 5) return 'stable';
  if (firstRepDelta < -10) return 'went_out_fast';
  if (firstRepDelta > 10 && diff < 0) return 'cautious_start';
  return diff > 0 ? 'positive_split' : 'negative_split';
}

// Pente nette consideree "en cote" a partir de 3% (climbAnalysis, trail).
const CLIMB_GRADE_PCT = 3;

// Regroupe la trace GPS fine d'une activite (elevation: [{distKm, alt, hr}])
// en tronçons de ~binSizeM metres et en deduit pente moyenne en cote, pente
// la plus marquee, % de distance en cote et FC moyenne cote/plat. Beaucoup
// plus fidele qu'un decoupage par lap Garmin (1km, voire plus) pour une cote
// courte et repetee : sur un lap entier, une montee de quelques centaines de
// metres peut etre noyee par le reste (plat/descente) du meme lap et donner
// une pente nette quasi nulle alors que la pente reelle grimpe a 10-15%.
// Arret = temps "immobile" du compteur Garmin + temps en mouvement a moins de 0,5 m/s (≈ 33'/km :
// file d'attente sur un single, ravitaillement, photo...). Mesure sur la vitesse MOYENNE de l'intervalle
// echantillonne (pas la vitesse instantanee, trop bruitee), meme principe que computeMovementSplit.
const CRAWL_SPEED_MPS = 0.5;

// Agrege temps / arret / course / marche sur une suite de points GPS consecutifs.
function aggregateIntervals(pts) {
  const r = { time: 0, still: 0, crawl: 0, run: 0, walk: 0, hasTime: false };
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], c = pts[i];
    if (c.sec == null || p.sec == null) continue;
    r.hasTime = true;
    const dEl = Math.max(0, c.sec - p.sec);
    let dMov = dEl;
    if (c.movingSec != null && p.movingSec != null) dMov = Math.max(0, Math.min(dEl, c.movingSec - p.movingSec));
    const dDistM = Math.max(0, c.distKm - p.distKm) * 1000;
    r.time += dEl; r.still += dEl - dMov;
    if (dMov > 0) {
      const v = dDistM / dMov;
      if (v < CRAWL_SPEED_MPS) r.crawl += dMov;
      else if (v >= RUN_SPEED_THRESHOLD_MPS) r.run += dMov;
      else r.walk += dMov;
    }
  }
  return r;
}

// Cumule plusieurs aggregateIntervals.
function sumAgg(list) {
  return list.reduce((a, g) => ({ time: a.time + g.time, still: a.still + g.still, crawl: a.crawl + g.crawl, run: a.run + g.run, walk: a.walk + g.walk, hasTime: a.hasTime || g.hasTime }),
    { time: 0, still: 0, crawl: 0, run: 0, walk: 0, hasTime: false });
}

// Mesures d'un ensemble de troncons (une montee, une descente, ou toute une categorie de terrain).
function terrainStats(bins, kind) {
  const distM = bins.reduce((s, b) => s + b.distM, 0);
  const gainM = bins.reduce((s, b) => s + b.ascentM, 0);
  const lossM = bins.reduce((s, b) => s + b.descentM, 0);
  const agg = sumAgg(bins.map(b => b.agg));
  const hrBins = bins.filter(b => b.hrAvg != null);
  const hrDist = hrBins.reduce((s, b) => s + b.distM, 0);
  const hr = hrDist > 0 ? Math.round(hrBins.reduce((s, b) => s + b.hrAvg * b.distM, 0) / hrDist) : null;
  const out = { distM: Math.round(distM), hr };
  if (kind === 'up') out.gainM = Math.round(gainM);
  if (kind === 'down') out.lossM = Math.round(lossM);
  if (agg.hasTime) {
    const stopped = agg.still + agg.crawl, moving = agg.run + agg.walk;
    out.timeSec = Math.round(agg.time);
    out.stoppedSec = Math.round(stopped);
    out.movingSec = Math.round(moving);
    out.walkPct = moving > 0 ? Math.round((agg.walk / moving) * 100) : null;
    out.paceSecKm = distM > 0 ? Math.round(agg.time / (distM / 1000)) : null;
    out.paceMovingSecKm = (distM > 0 && moving > 0) ? Math.round(moving / (distM / 1000)) : null;
    const vert = kind === 'up' ? gainM : kind === 'down' ? lossM : 0;
    out.vertMh = (vert > 0 && moving > 0) ? Math.round(vert / (moving / 3600)) : null;
  }
  return out;
}

// Regroupe les troncons d'un meme type en sections continues. Un court passage neutre (≤ maxGapM, pente
// entre -3 % et +3 %) entre deux troncons du meme type NE coupe PAS la section : un single technique
// avec un replat de 50 m reste UNE montee (sinon une grosse montee apparait en 3 morceaux).
function groupTerrainSections(bins, kind, minDistM = 80, maxGapM = 100) {
  const isKind = b => kind === 'up' ? b.gradePct >= CLIMB_GRADE_PCT : b.gradePct <= -CLIMB_GRADE_PCT;
  const isNeutral = b => Math.abs(b.gradePct) < CLIMB_GRADE_PCT;
  const runs = [];
  let i = 0;
  while (i < bins.length) {
    if (!isKind(bins[i])) { i++; continue; }
    let j = i;
    while (j + 1 < bins.length && isKind(bins[j + 1])) j++;
    runs.push([i, j]);
    i = j + 1;
  }
  const merged = [];
  runs.forEach(r => {
    const last = merged[merged.length - 1];
    if (last) {
      const gap = bins.slice(last[1] + 1, r[0]);
      if (gap.every(isNeutral) && gap.reduce((s, b) => s + b.distM, 0) <= maxGapM) { last[1] = r[1]; return; }
    }
    merged.push([r[0], r[1]]);
  });
  return merged.map(([a, b]) => {
    const slice = bins.slice(a, b + 1);
    const st = terrainStats(slice, kind);
    if (st.distM < minDistM) return null;
    const ext = kind === 'up'
      ? slice.reduce((best, x) => (!best || x.gradePct > best.gradePct) ? x : best, null)
      : slice.reduce((best, x) => (!best || x.gradePct < best.gradePct) ? x : best, null);
    const vertM = kind === 'up' ? st.gainM : st.lossM;
    return {
      startDistKm: slice[0].startDistKm, endDistKm: slice[slice.length - 1].endDistKm,
      ...st,
      ascentM: kind === 'up' ? st.gainM : undefined,
      descentM: kind === 'down' ? st.lossM : undefined,
      avgGradePct: Math.round((kind === 'up' ? 1 : -1) * (vertM / st.distM) * 1000) / 10,
      maxGradePct: Math.round(ext.gradePct * 10) / 10,
    };
  }).filter(Boolean);
}

function medianOf(arr) {
  const a = arr.filter(v => v != null).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

// Explique, en phrases, pourquoi une montee / descente a pris ce temps : arrets, marche, rythme compare
// aux autres sections de meme type, FC. Aucune cause inventee : on constate (arret, marche, ecart) et on
// propose les raisons plausibles ("bouchon, ravitaillement...") sans les affirmer.
function explainTerrainSections(sections, kind, ctx) {
  const med = medianOf(sections.map(s => s.vertMh));
  sections.forEach(s => {
    const notes = [];
    if (s.timeSec != null) {
      const stopPct = s.timeSec > 0 ? Math.round((s.stoppedSec / s.timeSec) * 100) : 0;
      if (s.stoppedSec >= 20 && stopPct >= 8) {
        const sans = s.paceMovingSecKm ? ` Hors arrêt, ton allure aurait été de ${fmtPace(s.paceMovingSecKm)}/km.` : '';
        notes.push({ tone: 'warn', text: `${fmtStepMin(s.stoppedSec)} à l'arrêt ou presque (${stopPct}% du temps) — attente, bouchon sur un single, ravitaillement ou pause.${sans}` });
      }
      if (s.walkPct != null && s.movingSec >= 60) {
        if (kind === 'up') {
          if (s.walkPct >= 70 && s.avgGradePct >= 12) notes.push({ tone: 'info', text: `Montée marchée à ${s.walkPct}% : normal à ${s.avgGradePct}% de pente moyenne, marcher est souvent plus économique que courir.` });
          else if (s.walkPct >= 70 && s.avgGradePct < 8) notes.push({ tone: 'warn', text: `Marchée à ${s.walkPct}% malgré une pente modérée (${s.avgGradePct}%) : gestion d'effort, fatigue ou terrain technique.` });
          else if (s.walkPct <= 25 && s.avgGradePct >= 8) notes.push({ tone: 'good', text: `Courue à ${100 - s.walkPct}% sur ${s.avgGradePct}% de pente : très bon niveau en côte.` });
        } else {
          if (s.walkPct >= 50) notes.push({ tone: 'info', text: `Descente marchée à ${s.walkPct}% : prudence, terrain technique ou jambes fatiguées.` });
          else if (s.walkPct <= 10 && Math.abs(s.avgGradePct) >= 8) notes.push({ tone: 'good', text: `Descente raide (${Math.abs(s.avgGradePct)}%) courue d'un bout à l'autre.` });
        }
      }
      if (med != null && s.vertMh != null && sections.length >= 3) {
        const ratio = s.vertMh / med;
        const word = kind === 'up' ? 'montée' : 'descente';
        const unit = kind === 'up' ? 'VAM' : 'vitesse de descente';
        if (ratio <= 0.8) notes.push({ tone: 'warn', text: `${unit} de ${s.vertMh} m/h, nettement sous ta médiane de ${Math.round(med)} m/h sur cette sortie${s.stoppedSec >= 20 ? ' (l\'arrêt explique une partie de l\'écart)' : ''}.` });
        else if (ratio >= 1.2) notes.push({ tone: 'good', text: `${unit} de ${s.vertMh} m/h, nettement au-dessus de ta médiane de ${Math.round(med)} m/h — ${word} bien négociée.` });
      }
      if (s.hr != null && ctx.avgHR != null) {
        if (s.hr >= ctx.avgHR + 8) notes.push({ tone: 'warn', text: `FC élevée (${s.hr} bpm contre ${ctx.avgHR} bpm en moyenne sur la sortie).` });
        else if (s.hr <= ctx.avgHR - 10) notes.push({ tone: 'info', text: `FC basse (${s.hr} bpm contre ${ctx.avgHR} bpm en moyenne) : effort maîtrisé.` });
      }
    }
    s.notes = notes;
  });
}

// Synthese du terrain sur toute la sortie : temps passe a monter / descendre / sur le plat, arrets,
// evolution de la gestion entre 1re et 2e moitie.
function buildTerrainInsights(t, climbs, descents, totalDistKm) {
  const out = [];
  const tot = t.up.timeSec != null ? (t.up.timeSec + t.down.timeSec + t.flat.timeSec) : null;
  if (tot > 0) {
    const pc = x => Math.round((x / tot) * 100);
    out.push(`Temps passé : ${pc(t.up.timeSec)}% à monter (${fmtDuration(t.up.timeSec)}), ${pc(t.down.timeSec)}% à descendre (${fmtDuration(t.down.timeSec)}), ${pc(t.flat.timeSec)}% sur le plat ou faux plat (${fmtDuration(t.flat.timeSec)}).`);
    const stopped = t.up.stoppedSec + t.down.stoppedSec + t.flat.stoppedSec;
    if (stopped >= 120) {
      const parts = [['en montée', t.up.stoppedSec], ['en descente', t.down.stoppedSec], ['sur le plat', t.flat.stoppedSec]].filter(p => p[1] >= 30).map(p => `${fmtStepMin(p[1])} ${p[0]}`);
      out.push(`${fmtStepMin(stopped)} à l'arrêt ou presque au total (${pc(stopped)}% du temps)${parts.length ? ' : ' + parts.join(', ') : ''}. Ce temps n'est pas de la course : il gonfle ton allure moyenne sans rien dire de ta forme.`);
    }
  }
  const all = [...climbs.map((c, i) => ({ ...c, label: `la montée ${i + 1}` })), ...descents.map((d, i) => ({ ...d, label: `la descente ${i + 1}` }))];
  const worst = all.filter(s => s.stoppedSec >= 60).sort((a, b) => b.stoppedSec - a.stoppedSec)[0];
  if (worst) out.push(`Plus gros arrêt : ${worst.label} (km ${worst.startDistKm.toFixed(1)}), ${fmtStepMin(worst.stoppedSec)} à l'arrêt ou presque.`);
  // Gestion : 1re moitie vs 2e moitie de la distance (VAM en montee, vitesse de descente en descente).
  const half = totalDistKm / 2;
  const cmp = (list, name, unit) => {
    const f = list.filter(s => s.startDistKm < half && s.vertMh != null), l = list.filter(s => s.startDistKm >= half && s.vertMh != null);
    if (f.length < 2 || l.length < 2) return;
    const avg = a => Math.round(a.reduce((s, x) => s + x.vertMh, 0) / a.length);
    const a1 = avg(f), a2 = avg(l), d = Math.round(((a2 - a1) / a1) * 100);
    if (d <= -10) out.push(`${name} : ${unit} qui chute de ${Math.abs(d)}% en 2ᵉ moitié (${a1} → ${a2} m/h) — fatigue ou départ trop rapide.`);
    else if (d >= 5) out.push(`${name} : ${unit} en hausse de ${d}% en 2ᵉ moitié (${a1} → ${a2} m/h) — gestion prudente au départ, bien finie.`);
    else out.push(`${name} : ${unit} stable entre les deux moitiés (${a1} → ${a2} m/h) — gestion régulière.`);
  };
  cmp(climbs, 'Montées', 'VAM');
  cmp(descents, 'Descentes', 'vitesse de descente');
  return out;
}

function computeGradeSegments(elevation, binSizeM = 50) {
  if (!Array.isArray(elevation) || elevation.length < 2) return null;
  const bins = [];
  let start = elevation[0], bucket = [elevation[0]];
  for (let i = 1; i < elevation.length; i++) {
    const pt = elevation[i];
    bucket.push(pt);
    const distM = (pt.distKm - start.distKm) * 1000;
    if (distM >= binSizeM || i === elevation.length - 1) {
      if (distM > 5) { // ignore les tronçons quasi nuls (bruit GPS/altimetrique)
        const hrVals = bucket.map(p => p.hr).filter(h => h != null);
        bins.push({
          distM,
          startDistKm: start.distKm,
          endDistKm: pt.distKm,
          ascentM: Math.max(0, pt.alt - start.alt),
          descentM: Math.max(0, start.alt - pt.alt),
          gradePct: ((pt.alt - start.alt) / distM) * 100,
          hrAvg: hrVals.length ? hrVals.reduce((a, b) => a + b, 0) / hrVals.length : null,
          agg: aggregateIntervals(bucket),
        });
      }
      start = pt; bucket = [pt];
    }
  }
  if (!bins.length) return null;

  const climbBins = bins.filter(b => b.gradePct >= CLIMB_GRADE_PCT);
  const flatBins = bins.filter(b => b.gradePct < CLIMB_GRADE_PCT);
  const wAvg = (arr, valKey) => {
    const tot = arr.reduce((s, x) => s + x.distM, 0);
    return tot > 0 ? arr.reduce((s, x) => s + (x[valKey] || 0) * x.distM, 0) / tot : null;
  };
  const totalDist = bins.reduce((s, x) => s + x.distM, 0);
  const climbDist = climbBins.reduce((s, x) => s + x.distM, 0);
  const maxBin = bins.reduce((best, b) => (!best || b.gradePct > best.gradePct) ? b : best, null);
  const hrClimbBins = climbBins.filter(b => b.hrAvg != null);
  const hrFlatBins = flatBins.filter(b => b.hrAvg != null);

  // Montées et descentes individuelles (Focus montées / descentes, façon "Montée X of Y" de Garmin Connect),
  // chacune avec son temps, ses arrêts, son allure, sa vitesse verticale et ses explications.
  const climbs = groupTerrainSections(bins, 'up');
  const descents = groupTerrainSections(bins, 'down');
  const hrAll = bins.filter(b => b.hrAvg != null);
  const avgHR = hrAll.length ? Math.round(wAvg(hrAll, 'hrAvg')) : null;
  explainTerrainSections(climbs, 'up', { avgHR });
  explainTerrainSections(descents, 'down', { avgHR });

  // Repartition du terrain : montee (≥ +3 %), descente (≤ -3 %), plat / faux plat (entre les deux).
  const downBins = bins.filter(b => b.gradePct <= -CLIMB_GRADE_PCT);
  const neutralBins = bins.filter(b => Math.abs(b.gradePct) < CLIMB_GRADE_PCT);
  const terrain = { up: terrainStats(climbBins, 'up'), down: terrainStats(downBins, 'down'), flat: terrainStats(neutralBins, 'flat') };
  terrain.hasTime = terrain.up.timeSec != null;
  if (terrain.hasTime) terrain.insights = buildTerrainInsights(terrain, climbs, descents, totalDist / 1000);

  return {
    avgGradePctClimb: climbBins.length ? Math.round(wAvg(climbBins, 'gradePct') * 10) / 10 : null,
    maxGradePct: maxBin ? Math.round(maxBin.gradePct * 10) / 10 : null,
    pctDistanceClimbing: totalDist > 0 ? Math.round((climbDist / totalDist) * 100) : null,
    hrClimb: hrClimbBins.length ? Math.round(wAvg(hrClimbBins, 'hrAvg')) : null,
    hrFlat: hrFlatBins.length ? Math.round(wAvg(hrFlatBins, 'hrAvg')) : null,
    climbs, descents, terrain,
  };
}

// Detection course/marche/immobile (retour utilisateur 29/08 : les allures
// affichees comptaient le temps a l'arret, faussant les allures de course et
// de marche sur une sortie mixte). Garmin realise cette detection en interne
// via l'accelerometre (motif/cadence de mouvement) - inaccessible depuis
// notre API OAuth (connectapi.garmin.com), donc approximation ici a partir de
// la vitesse GPS brute (directSpeed). La cadence Garmin (directRunCadence)
// a ete testee en premier mais ecartee. [Correction 03/12/2026 : ce champ ne
// compte qu'UN pied - le bon champ, deux pieds, est directDoubleCadence
// (cf. gait_profile.js) ; la conclusion ci-dessous reste valable pour le seuil
// de vitesse, mais pas l'explication "valeurs peu fiables".] Sur une sortie trail reelle de
// l'utilisateur (avg grade climb +12.9%), les valeurs renvoyees plafonnaient
// a 113 (moyenne 56) - trop bas et trop peu variable pour une cadence de
// course exploitable (unite/fiabilite du champ cote Garmin peu claires),
// classification 0% course avec un seuil de cadence. Seuil de vitesse
// calibre a la place sur cette meme sortie (Garmin affichait 59:15 de
// course / 29:04 de marche sur ce total, soit 63% du temps en mouvement) :
// 1.5 m/s reproduit ce split a 1% pres. Coincide aussi avec la limite
// habituelle marche rapide/jogging lent citee par les methodes "run-walk"
// (~5.5 km/h) - pas juste un artefact de calibration sur un seul cas. Cette
// limite depend du terrain (plus basse qu'un seuil "plat" classique, car sur
// une pente tres raide un jogging reel est deja lent) : approximation, pas
// une reproduction exacte de la detection Garmin. L'immobile n'est PAS un
// seuil de vitesse mais derive du compteur interne Garmin sumMovingDuration
// (le plus fiable possible pour cette distinction precise, Garmin calcule
// deja mouvement/immobile cote serveur) - cf /api/activity/:id/gps. Voir
// computeMovementSplit plus bas pour pourquoi l'axe de temps utilise est
// `sec`, pas sumElapsedDuration (qui peut deborder la duree reelle).
const RUN_SPEED_THRESHOLD_MPS = 1.5;

function computeMovementSplit(elevation) {
  if (!Array.isArray(elevation) || elevation.length < 2) return null;
  let runSec = 0, walkSec = 0, stillSec = 0, runDistKm = 0, walkDistKm = 0;
  let hasStillData = false;
  for (let i = 1; i < elevation.length; i++) {
    const prev = elevation[i - 1], cur = elevation[i];
    const dDist = Math.max(0, cur.distKm - prev.distKm);
    // dElapsed vient de `sec` (horodatage reel du point GPS), PAS de la
    // difference de `elapsedSec` (compteur cumule Garmin sumElapsedDuration)
    // : retour utilisateur (sortie 2h/538m D+ avec un arret reel pour
    // discuter) confirme sur cette meme activite que sumElapsedDuration peut
    // depasser la duree reelle de l'activite (verifie : dernier point a
    // elapsedSec=7899s pour une sortie de 7200s reels, exactement l'ecart
    // "Temps ecoule" 2:11:38 vs "Duree" 2:00:01 que Garmin affiche lui-meme
    // pour cette activite) - utiliser elapsedSec comme axe de temps faisait
    // deborder le total course+marche+immobile au-dela de la duree reelle
    // ET gonflait a tort l'allure moyenne "en deplacement" (9'03/km calcule
    // sur 7899s au lieu du 8'11/km reel). `sec`, lui, correspond exactement
    // a la duree reelle de l'activite (verifie sur ce meme cas : dernier
    // point a sec=7201s). movingSec reste la source de l'ecart
    // mouvement/immobile (le plus fiable pour CETTE distinction precise),
    // simplement borne pour ne jamais depasser l'intervalle reel dElapsed.
    let dMoving, dElapsed;
    if (cur.movingSec != null && prev.movingSec != null && cur.sec != null && prev.sec != null) {
      hasStillData = true;
      dElapsed = Math.max(0, (cur.sec || 0) - (prev.sec || 0));
      dMoving = Math.max(0, Math.min(dElapsed, cur.movingSec - prev.movingSec));
    } else {
      dElapsed = Math.max(0, (cur.sec || 0) - (prev.sec || 0));
      dMoving = dElapsed; // pas d'info arret dispo pour cette activite -> tout compte en mouvement
    }
    stillSec += Math.max(0, dElapsed - dMoving);
    if (dMoving <= 0) continue;
    const speed = cur.speedMps ?? prev.speedMps;
    const isRunning = speed != null ? speed >= RUN_SPEED_THRESHOLD_MPS : true;
    if (isRunning) { runSec += dMoving; runDistKm += dDist; } else { walkSec += dMoving; walkDistKm += dDist; }
  }
  const totalDistKm = runDistKm + walkDistKm;
  const totalMovingSec = runSec + walkSec;
  if (totalDistKm <= 0 || totalMovingSec <= 0) return null;
  const totalElapsedSec = totalMovingSec + stillSec;
  return {
    runSec: Math.round(runSec), walkSec: Math.round(walkSec), stillSec: Math.round(stillSec), hasStillData,
    avgPaceElapsedSecKm: Math.round(totalElapsedSec / totalDistKm),
    avgPaceMovingSecKm: Math.round(totalMovingSec / totalDistKm),
    runPaceSecKm: (runSec > 0 && runDistKm > 0) ? Math.round(runSec / runDistKm) : null,
    walkPaceSecKm: (walkSec > 0 && walkDistKm > 0) ? Math.round(walkSec / walkDistKm) : null,
    bestPaceSecKm: computeBestPace(elevation),
  };
}

// "Meilleure allure" façon Garmin : la vitesse la plus rapide soutenue sur
// une courte fenêtre glissante (pas l'instantané brut, trop bruité GPS).
function computeBestPace(elevation, windowSec = 20) {
  let best = null;
  // `sec` prioritaire sur `elapsedSec` (voir computeMovementSplit plus haut
  // pour pourquoi : sumElapsedDuration peut deborder la duree reelle d'une
  // activite) - `elapsedSec` ne reste qu'un repli si `sec` est absent.
  for (let i = 0; i < elevation.length; i++) {
    const t0 = elevation[i].sec ?? elevation[i].elapsedSec;
    if (t0 == null) continue;
    let j = i;
    while (j + 1 < elevation.length && ((elevation[j + 1].sec ?? elevation[j + 1].elapsedSec) - t0) < windowSec) j++;
    const t1 = elevation[j].sec ?? elevation[j].elapsedSec;
    const dt = t1 - t0;
    if (dt < windowSec * 0.5) continue; // fenetre trop courte (fin de trace)
    const dDist = elevation[j].distKm - elevation[i].distKm;
    if (dDist <= 0) continue;
    const paceSecKm = dt / dDist;
    if (best == null || paceSecKm < best) best = paceSecKm;
  }
  return best != null ? Math.round(best) : null;
}

function computeCardiacDrift(laps) {
  const valid = laps.filter(l => l.averageSpeed > 0);
  if (valid.length < 4) return { firstHalfPace: null, secondHalfPace: null, firstHalfHR: null, secondHalfHR: null, driftPct: null, narrative: null };
  const mid = Math.floor(valid.length / 2);
  const first = valid.slice(0, mid), second = valid.slice(mid);
  const avgPace = arr => arr.reduce((s, l) => s + 1000 / l.averageSpeed, 0) / arr.length;
  const hrArr = arr => arr.filter(l => l.averageHR).map(l => l.averageHR);
  const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const firstHalfPace = avgPace(first), secondHalfPace = avgPace(second);
  const firstHalfHR = avg(hrArr(first)), secondHalfHR = avg(hrArr(second));
  let driftPct = null, narrative = null;
  if (firstHalfHR && secondHalfHR) {
    driftPct = Math.round(((secondHalfHR - firstHalfHR) / firstHalfHR) * 1000) / 10;
    narrative = Math.abs(driftPct) <= 4
      ? 'Votre fréquence cardiaque reste particulièrement stable pour cette durée d\'effort.'
      : driftPct > 0 ? 'Une dérive cardiaque apparaît dans la seconde partie de la séance.' : 'Votre fréquence cardiaque diminue en seconde partie de séance.';
  }
  return {
    firstHalfPace: Math.round(firstHalfPace), secondHalfPace: Math.round(secondHalfPace),
    firstHalfHR: firstHalfHR ? Math.round(firstHalfHR) : null, secondHalfHR: secondHalfHR ? Math.round(secondHalfHR) : null,
    driftPct, narrative,
  };
}

function computeCoherenceNarrative(paceVerdict, hrVerdict, usingGap) {
  if (!paceVerdict || !hrVerdict) return null;
  // Sur trail avec GAP dispo, paceVerdict reflete l'effort normalise pente
  // (climbAnalysis.gapVerdict), pas l'allure brute — le libelle doit le dire
  // explicitement pour ne pas laisser penser qu'il s'agit de la ligne
  // "Allure" (mutee) affichee juste au-dessus dans la modale.
  const term = usingGap ? 'votre effort réel (GAP, ajusté à la pente)' : 'votre allure';
  const termCap = usingGap ? 'Votre effort réel (GAP)' : 'Votre allure';
  if (paceVerdict === 'conforme' && hrVerdict === 'conforme') return `Effort parfaitement maîtrisé : ${term} et fréquence cardiaque sont cohérents avec l'objectif de la séance.`;
  if (paceVerdict === 'conforme' && hrVerdict === 'elevee') return `${termCap} est conforme, mais votre fréquence cardiaque est supérieure à celle attendue — l'effort semble avoir été plus coûteux que ce que laisse penser ${term}.`;
  if (paceVerdict === 'rapide' && hrVerdict === 'elevee') return `${usingGap ? 'Effort réel (GAP) trop rapide' : 'Allure trop rapide'} et fréquence cardiaque élevée : la séance a probablement été réalisée à une intensité excessive.`;
  if (paceVerdict === 'lente' && hrVerdict === 'elevee') return `${termCap} plus lent(e) que prévu mais fréquence cardiaque élevée — fatigue possible, chaleur, dénivelé ou conditions difficiles.`;
  if (paceVerdict === 'rapide' && hrVerdict === 'conforme') return `${termCap} est plus rapide que prévu, mais votre fréquence cardiaque reste dans la zone attendue — bon signe de forme, sans coût physiologique excessif.`;
  if (paceVerdict === 'rapide' && hrVerdict === 'basse') return `Vous avez couru plus vite que prévu (${term}) avec une fréquence cardiaque basse — très bonne gestion physiologique de l'effort.`;
  if (paceVerdict === 'lente' && hrVerdict === 'conforme') return `${termCap} plus lent(e) que prévu mais fréquence cardiaque cohérente — rien d'inquiétant, probablement une allure prudente.`;
  if (paceVerdict === 'lente' && hrVerdict === 'basse') return `${termCap} et fréquence cardiaque toutes deux en dessous de l'attendu — marge de progression disponible pour la prochaine séance.`;
  return null;
}

function generateCommentary(ctx) {
  const parts = [];
  if (ctx.race) {
    const r = ctx.race, a = ctx.activity || {};
    parts.push(`${ctx.verdict.label}.`);
    if (r.targetLabel && r.deltaSec != null) parts.push(`Objectif ${r.targetLabel}, réalisé en ${fmtDuration(a.durationSec)}.`);
    if (a.distanceKm) parts.push(`Parcours mesuré à ${a.distanceKm.toFixed(1)} km${a.elevationGain ? ' pour ' + Math.round(a.elevationGain) + ' m de D+' : ''} (les distances et dénivelés annoncés par les organisateurs sont indicatifs, ils ne sont pas jugés).`);
    if (ctx.cardiacDrift?.narrative) parts.push(ctx.cardiacDrift.narrative);
    return parts.join(' ');
  }
  if (ctx.score >= 85) parts.push(`Très bonne séance de type ${sessionTypeLabel(ctx.sessionTypeKey)}.`);
  else if (ctx.score >= 70) parts.push(`Séance globalement conforme (${sessionTypeLabel(ctx.sessionTypeKey)}).`);
  else parts.push(`Séance assez différente de ce qui était prévu (${sessionTypeLabel(ctx.sessionTypeKey)}).`);

  if (ctx.plannedMainReps > 0 && ctx.structure.actualMainReps != null) {
    parts.push(ctx.structure.actualMainReps >= ctx.plannedMainReps
      ? `Vous avez réalisé les ${ctx.plannedMainReps} répétitions prévues.`
      : `Seulement ${ctx.structure.actualMainReps} répétition(s) sur ${ctx.plannedMainReps} prévues.`);
  }
  const paceTerm = ctx.usingGapVerdict ? 'L\'effort réel (GAP, ajusté à la pente)' : 'L\'allure moyenne';
  if (ctx.paceVerdict === 'conforme') parts.push(`${paceTerm} correspond à la cible.`);
  else if (ctx.paceVerdict === 'rapide' && ctx.paceLenient) parts.push(`Vous avez couru ${Math.abs(ctx.deviationSecKm)}s/km plus vite que la cible, mais sans coût cardiaque excessif — bon signe de forme.`);
  else if (ctx.paceVerdict === 'rapide') parts.push(ctx.usingGapVerdict ? `Votre effort réel (GAP) est resté plus rapide que prévu (${Math.abs(ctx.deviationSecKm)}s/km sous la cible).` : `Vous êtes parti plus vite que prévu (${Math.abs(ctx.deviationSecKm)}s/km sous la cible).`);
  else if (ctx.paceVerdict === 'lente') parts.push(ctx.usingGapVerdict ? `Votre effort réel (GAP) est resté plus lent que prévu (+${ctx.deviationSecKm}s/km).` : `Votre allure est restée plus lente que la cible (+${ctx.deviationSecKm}s/km).`);

  if (ctx.pacingStrategy === 'went_out_fast') parts.push('Vous êtes parti nettement trop vite avant de ralentir sur la fin.');
  else if (ctx.pacingStrategy === 'positive_split') parts.push('Votre rythme a progressivement ralenti au fil de la séance.');
  else if (ctx.pacingStrategy === 'negative_split') parts.push('Vous avez accéléré en fin de séance.');
  else if (ctx.pacingStrategy === 'cautious_start') parts.push('Départ prudent suivi d\'une accélération progressive, bonne gestion de l\'effort.');

  if (ctx.hrVerdict === 'elevee') parts.push('Votre fréquence cardiaque a dépassé la zone attendue.');
  if (ctx.cardiacDrift?.narrative) parts.push(ctx.cardiacDrift.narrative);

  if (ctx.improvements.length) parts.push('À travailler la prochaine fois : ' + ctx.improvements[0].toLowerCase());

  return parts.join(' ');
}

function sessionTypeLabel(key) {
  const labels = { EF: 'endurance fondamentale', TEMPO: 'tempo', SEUIL: 'seuil', VMA: 'VMA', SORTIE_LONGUE: 'sortie longue', MARATHON_AS42: 'allure marathon', TRAIL: 'trail', COURSE: 'course' };
  return labels[key] || key;
}

// ═══════════════════════════════════════════════════════
// COMPARAISON ENTRE SEANCES SIMILAIRES (§27, fonctionnalite bonus)
// ═══════════════════════════════════════════════════════
function findSimilarPastAnalyses(pairingKey, sessionTypeKey, excludeId) {
  if (!pairingKey) return null;
  const matches = (_analysisIndex.list || [])
    .filter(a => a.id !== excludeId && a.pairingKey === pairingKey && a.sessionTypeKey === sessionTypeKey)
    .sort((a, b) => new Date(b.activitySnapshot?.date || 0) - new Date(a.activitySnapshot?.date || 0));
  return matches[0] || null;
}

// Construit la note "comparé à votre séance similaire" en ne listant QUE les
// mesures disponibles des deux côtés — jamais un "— → —" qui n'apprend rien
// à l'utilisateur quand une donnée (ex: régularité, absente hors séances
// structurées) n'existe pas pour l'une des deux séances comparées.
function buildSimilarSessionNote(record, similar) {
  if (!similar) return '';
  const parts = [];
  const prevPace = similar.paceAnalysis?.[0]?.actualPaceSecKm;
  const currPace = record.paceAnalysis?.[0]?.actualPaceSecKm;
  if (prevPace && currPace) parts.push(`allure moyenne ${fmtPace(prevPace)} → ${fmtPace(currPace)}`);
  const prevReg = similar.regularity?.label;
  const currReg = record.regularity?.label;
  if (prevReg && currReg) parts.push(`régularité ${prevReg} → ${currReg}`);
  const prevHR = similar.hr?.avgHR;
  const currHR = record.hr?.avgHR;
  if (prevHR && currHR) parts.push(`FC moyenne ${prevHR} → ${currHR} bpm`);
  if (parts.length === 0 && similar.score != null && record.score != null) {
    parts.push(`score ${similar.score}% → ${record.score}%`);
  }
  if (parts.length === 0) return '';
  return `<div class="analysis-similar-note">Comparé à votre séance similaire du <strong>${fmtDate(similar.activitySnapshot?.date)}</strong> : ${parts.join(', ')}.</div>`;
}

function findWeekForDate(dateStr) {
  const t = new Date(dateStr).getTime();
  return (campusState.weeks || []).find(w => isNowInWeek(t, w.weekDate)) || null;
}

function isSessionAnalysable(session) {
  const isPPG = session.sport === 'ppg' || session.trainingCategory === 'gpp';
  // Le jour de course se lie aussi a son activite (analyse allegee, sans allure cible : cf isRace).
  return !isPPG;
}

// Bouton a inserer dans session-detail-actions (campus.js, renderSessionDetail) —
// identique pour plans importes ET plans Campus-synces (pas de condition sur
// usingImportedPlan, contrairement aux boutons fait/passe).
function renderSessionAnalysisButton(session, weekId) {
  if (!weekId || !isSessionAnalysable(session)) return '';
  const ti = session.trainingIndex ?? 0;
  const existing = _analysisIndex.bySession[_analysisSessionKey(weekId, ti)];
  if (existing) {
    return `<button type="button" class="btn-view-analysis" onclick="event.stopPropagation(); openStoredAnalysis('${existing.id}')">📊 Voir l'analyse (${analysisScoreText(existing)})</button>`;
  }
  return `<button type="button" class="btn-link-analysis" onclick="event.stopPropagation(); openSessionLinkPicker('${weekId}', ${ti})">🔗 Analyser / Lier une activité</button>`;
}

// ═══════════════════════════════════════════════════════
// MODALE PICKER — depuis Entrainement (seance connue, choix de l'activite)
// ═══════════════════════════════════════════════════════
function _closeSessionAnalysisModals() {
  document.getElementById('session-link-picker-modal')?.remove();
  document.getElementById('session-analysis-result-modal')?.remove();
}

function openSessionLinkPicker(weekId, trainingIndex) {
  const week = (campusState.weeks || []).find(w => w._id === weekId);
  const session = week?.sessions?.find(s => (s.trainingIndex ?? 0) === Number(trainingIndex));
  if (!week || !session) { if (typeof showToast === 'function') showToast('Séance introuvable', 'error'); return; }

  _closeSessionAnalysisModals();
  const modal = document.createElement('div');
  modal.id = 'session-link-picker-modal';
  modal.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.55);backdrop-filter:blur(4px);';
  modal.innerHTML = `
    <div style="background:var(--bg-white);border:1px solid var(--border);border-radius:16px;padding:18px 20px 16px;width:100%;max-width:560px;max-height:85vh;overflow-y:auto;box-shadow:0 24px 60px rgba(0,0,0,.25);">
      <div style="font-family:var(--font);font-weight:700;font-size:15px;color:var(--text-primary);margin-bottom:4px">Lier à une activité réalisée</div>
      <div style="font-family:var(--font-body);font-size:12px;color:var(--text-secondary);margin-bottom:14px">${session.displayName || session.name} — semaine du ${fmtWeekRange(week.weekDate)}</div>
      <div id="session-link-picker-list" style="font-family:var(--font-body);font-size:12.5px;color:var(--text-muted);padding:16px 0;text-align:center">Chargement…</div>
      <button id="session-link-picker-close" style="margin-top:14px;width:100%;padding:9px;border:1px solid var(--border);border-radius:9px;background:transparent;color:var(--text-secondary);font-size:13px;font-weight:600;cursor:pointer;">Fermer</button>
    </div>`;
  document.body.appendChild(modal);
  const close = () => { modal.remove(); document.removeEventListener('keydown', escHandler); };
  function escHandler(e) { if (e.key === 'Escape') close(); }
  modal.querySelector('#session-link-picker-close').addEventListener('click', close);
  attachBackdropClose(modal, close);
  document.addEventListener('keydown', escHandler);

  populateSessionLinkPickerList(week, weekId, trainingIndex);
}

async function _ensureYearActivitiesLoaded(year) {
  if (_fullyLoadedYears.has(year)) return;
  try {
    const resp = await fetch('/api/activities/year/' + year);
    if (resp.ok) {
      const data = await resp.json();
      if (data.activities && data.activities.length) {
        _allActivities = _allActivities.filter(a => {
          const d = new Date(a.date || a.startTimeLocal || a.startTimeGMT || '');
          return isNaN(d) || d.getFullYear() !== year;
        }).concat(data.activities);
      }
      _fullyLoadedYears.add(year);
    }
  } catch (e) { /* silencieux, la liste sera juste incomplete */ }
}

// Marge de part et d'autre de la semaine calendaire du plan : une seance
// decalee (ex: sortie du dimanche faite le lundi suivant pour des raisons
// d'organisation, retour utilisateur 30/08) tombe alors dans la semaine
// SUIVANTE au sens calendaire pur - sans cette marge, l'activite reelle
// n'apparaissait jamais dans la liste de liaison de la seance concernee.
// 3 jours couvre un decalage de quelques jours dans un sens ou l'autre sans
// pour autant noyer la liste avec des activites sans rapport - le choix
// reste manuel (l'utilisateur voit la date exacte de chaque ligne), une
// marge large n'est donc pas dangereuse, juste bruyante au-dela.
const SESSION_LINK_WINDOW_PAD_DAYS = 3;

function _candidateActivitiesForWeek(week) {
  const weekStart = startOfDay(week.weekDate);
  const weekEnd = weekStart + 7 * 86400000;
  const padMs = SESSION_LINK_WINDOW_PAD_DAYS * 86400000;
  const paddedStart = weekStart - padMs;
  const paddedEnd = weekEnd + padMs;
  return (_allActivities || []).filter(a => {
    const t = (a.activityType || '').toLowerCase();
    if (!(t.includes('run') || t.includes('trail'))) return false;
    const d = startOfDay(new Date(a.date).getTime());
    if (!(d >= paddedStart && d < paddedEnd)) return false;
    if (_analysisIndex.byActivity[String(a.id)]) return false; // deja liee a une autre seance
    return true;
  }).map(a => ({ ...a, _outOfWeek: startOfDay(new Date(a.date).getTime()) < weekStart ? 'avant' : (startOfDay(new Date(a.date).getTime()) >= weekEnd ? 'apres' : null) }))
    .sort((a, b) => new Date(a.date) - new Date(b.date));
}

// a._outOfWeek ('avant'/'apres'/null, cf _candidateActivitiesForWeek) : signale
// une activite hors de la semaine calendaire stricte de la seance (repechee
// par la marge de quelques jours) - sans ce repere, rien ne distingue une
// sortie decalee d'une sortie de la bonne semaine dans cette liste.
function _renderActivityPickerRow(a, onPick) {
  const row = document.createElement('div');
  row.className = 'session-link-picker-row';
  row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 8px;border-bottom:1px solid var(--border-light);';
  const outOfWeekBadge = a._outOfWeek
    ? `<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:6px;background:var(--bg-soft, rgba(0,0,0,.06));color:var(--text-secondary);font-size:10.5px;font-weight:600;">${a._outOfWeek === 'avant' ? 'semaine précédente' : 'semaine suivante'}</span>`
    : '';
  row.innerHTML = `
    <div>
      <div style="font-family:var(--font-body);font-weight:600;font-size:13px;color:var(--text-primary)">${a.name || 'Activité'}${outOfWeekBadge}</div>
      <div style="font-family:var(--font-body);font-size:11.5px;color:var(--text-secondary)">${formatDateShort(a.date, true)} · ${a.distanceKm ? a.distanceKm.toFixed(2)+' km' : '—'} · ${fmtDuration(a.durationSec)} · ${fmtPace(a.avgPaceSecPerKm)}</div>
    </div>
    <button type="button" style="flex-shrink:0;padding:6px 12px;border-radius:8px;border:1px solid var(--brand-green);background:var(--brand-green);color:#fff;font-size:12px;font-weight:700;cursor:pointer;">Lier &amp; analyser</button>`;
  row.querySelector('button').addEventListener('click', () => onPick(a));
  return row;
}

async function populateSessionLinkPickerList(week, weekId, trainingIndex) {
  const listEl = document.getElementById('session-link-picker-list');
  if (!listEl) return;
  // La marge de _candidateActivitiesForWeek (SESSION_LINK_WINDOW_PAD_DAYS) peut
  // deborder sur l'annee precedente/suivante (semaine a cheval sur le 1er
  // janvier) - charger aussi ces annees-la, sinon les activites decalees
  // dans cette marge resteraient invisibles malgre le filtre elargi.
  const padMs = SESSION_LINK_WINDOW_PAD_DAYS * 86400000;
  const weekStart = startOfDay(week.weekDate);
  const years = new Set([
    new Date(weekStart).getFullYear(),
    new Date(weekStart - padMs).getFullYear(),
    new Date(weekStart + 7 * 86400000 + padMs).getFullYear(),
  ]);
  await Promise.all([...years].map(_ensureYearActivitiesLoaded));

  const candidates = _candidateActivitiesForWeek(week);
  if (!document.getElementById('session-link-picker-list')) return; // modale fermee entre-temps
  if (candidates.length === 0) {
    listEl.innerHTML = `Aucune activité de course disponible autour de cette semaine-là (± ${SESSION_LINK_WINDOW_PAD_DAYS} jours).`;
    return;
  }
  listEl.style.textAlign = '';
  listEl.innerHTML = '';
  candidates.forEach(a => listEl.appendChild(_renderActivityPickerRow(a, act => linkSessionToActivity(weekId, trainingIndex, act.id))));
}

async function linkSessionToActivity(weekId, trainingIndex, activityId) {
  const week = (campusState.weeks || []).find(w => w._id === weekId);
  const session = week?.sessions?.find(s => (s.trainingIndex ?? 0) === Number(trainingIndex));
  const activity = (_allActivities || []).find(a => String(a.id) === String(activityId));
  if (!week || !session || !activity) { if (typeof showToast === 'function') showToast('Données introuvables', 'error'); return; }

  // Séance libre : si le choix d'intensité (vert/jaune/orange/rouge) n'est pas enregistré, on demande
  // avant de lier — l'analyse utilise la variante telle qu'elle est à cet instant.
  if (typeof routineLookup === 'function' && String(weekId).startsWith('free_')) {
    const f = routineLookup(weekId, trainingIndex);
    if (f) {
      const si = routineSavedInfo(f.snap);
      if (si.dirty) {
        const ok = await showConfirmModal({
          title: 'Choix d’intensité non enregistré',
          message: `Cette séance est actuellement en « ${routineChoiceLabel(si.cur.variant, si.cur.lever)} » mais ce choix n’est pas enregistré (enregistré : « ${routineChoiceLabel(si.sv.variant, si.sv.lever)} »). L’analyse sera faite avec « ${routineChoiceLabel(si.cur.variant, si.cur.lever)} » et le choix sera figé après la liaison. Continuer ?`,
          confirmLabel: 'Enregistrer et lier', cancelLabel: 'Retour',
        });
        if (!ok) return;
      }
      f.snap.saved = { variant: si.cur.variant, lever: si.cur.lever, at: Date.now() };
      saveRoutineStore(f.store);
    }
  }

  const listEl = document.getElementById('session-link-picker-list');
  if (listEl) listEl.innerHTML = '<div style="padding:20px 0;text-align:center;font-family:var(--font-body);font-size:12.5px;color:var(--text-muted)">Analyse en cours…</div>';

  try {
    const record = await buildSessionAnalysis(session, week, activity);
    const resp = await fetch('/api/session-analyses', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record),
    });
    const body = await resp.json();
    if (!resp.ok) {
      if (typeof showToast === 'function') showToast(body.error || 'Erreur de liaison', 'error');
      if (listEl) populateSessionLinkPickerList(week, weekId, trainingIndex);
      return;
    }
    await loadAnalysisIndex();
    _closeSessionAnalysisModals();
    if (typeof renderSessionList === 'function' && campusState.selectedWeekIdx > -1) renderSessionList(campusState.selectedWeekIdx);
    openAnalysisModal(body.analysis);
  } catch (e) {
    console.error('linkSessionToActivity:', e);
    if (typeof showToast === 'function') showToast('Erreur pendant l\'analyse', 'error');
  }
}

// Semaines dont la fenetre padee (SESSION_LINK_WINDOW_PAD_DAYS, meme marge
// que _candidateActivitiesForWeek) couvre la date de l'activite - sens
// inverse de _candidateActivitiesForWeek : on part ici d'une activite pour
// retrouver les seances candidates, y compris celle de la semaine PRECEDENTE
// quand l'activite a ete faite en retard (ex: sortie du dimanche decalee au
// lundi suivant, retour utilisateur 30/08 - sans cette marge, seule la
// semaine calendaire du lundi etait proposee, jamais celle du dimanche visee).
function _weeksNearDate(dateStr) {
  const t = new Date(dateStr).getTime();
  const padMs = SESSION_LINK_WINDOW_PAD_DAYS * 86400000;
  return (campusState.weeks || []).filter(w => {
    const s = startOfDay(w.weekDate) - padMs;
    const e = startOfDay(w.weekDate) + 7 * 86400000 + padMs;
    return t >= s && t < e;
  });
}

// ═══════════════════════════════════════════════════════
// MODALE PICKER — depuis Activites (activite connue, choix de la seance)
// ═══════════════════════════════════════════════════════
function openActivityLinkPicker(activity) {
  const weeks = _weeksNearDate(activity.date);
  if (!weeks.length) { if (typeof showToast === 'function') showToast('Aucune semaine de plan ne correspond à la date de cette activité.', 'info'); return; }
  const dayAct = startOfDay(new Date(activity.date).getTime());
  // rel = position de la semaine de LA SEANCE par rapport au jour reel de
  // l'activite - null si l'activite tombe dans sa propre semaine calendaire,
  // 'precedente'/'suivante' sinon (cf badge sur chaque ligne ci-dessous).
  const eligible = [];
  weeks.forEach(week => {
    const weekStart = startOfDay(week.weekDate);
    const weekEnd = weekStart + 7 * 86400000;
    const rel = dayAct >= weekStart && dayAct < weekEnd ? null : (dayAct >= weekEnd ? 'precedente' : 'suivante');
    (week.sessions || []).forEach(s => {
      if (!isSessionAnalysable(s) || _analysisIndex.bySession[_analysisSessionKey(week._id, s.trainingIndex ?? 0)]) return;
      eligible.push({ session: s, week, rel });
    });
  });

  _closeSessionAnalysisModals();
  const modal = document.createElement('div');
  modal.id = 'session-link-picker-modal';
  modal.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.55);backdrop-filter:blur(4px);';
  modal.innerHTML = `
    <div style="background:var(--bg-white);border:1px solid var(--border);border-radius:16px;padding:18px 20px 16px;width:100%;max-width:560px;max-height:85vh;overflow-y:auto;box-shadow:0 24px 60px rgba(0,0,0,.25);">
      <div style="font-family:var(--font);font-weight:700;font-size:15px;color:var(--text-primary);margin-bottom:4px">Lier à une séance du plan</div>
      <div style="font-family:var(--font-body);font-size:12px;color:var(--text-secondary);margin-bottom:14px">${activity.name || 'Activité'} — ${formatDateShort(activity.date, true)}</div>
      <div id="session-link-picker-list"></div>
      <button id="session-link-picker-close" style="margin-top:14px;width:100%;padding:9px;border:1px solid var(--border);border-radius:9px;background:transparent;color:var(--text-secondary);font-size:13px;font-weight:600;cursor:pointer;">Fermer</button>
    </div>`;
  document.body.appendChild(modal);
  const close = () => { modal.remove(); document.removeEventListener('keydown', escHandler); };
  function escHandler(e) { if (e.key === 'Escape') close(); }
  modal.querySelector('#session-link-picker-close').addEventListener('click', close);
  attachBackdropClose(modal, close);
  document.addEventListener('keydown', escHandler);

  const listEl = modal.querySelector('#session-link-picker-list');
  if (eligible.length === 0) {
    listEl.innerHTML = `<div style="font-family:var(--font-body);font-size:12.5px;color:var(--text-muted);padding:16px 0;text-align:center">Aucune séance disponible autour de cette date (± ${SESSION_LINK_WINDOW_PAD_DAYS} jours, déjà liées ou non analysables).</div>`;
    return;
  }
  eligible.forEach(({ session: s, week, rel }) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 8px;border-bottom:1px solid var(--border-light);';
    const relBadge = rel
      ? `<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:6px;background:var(--bg-soft, rgba(0,0,0,.06));color:var(--text-secondary);font-size:10.5px;font-weight:600;">semaine ${rel}</span>`
      : '';
    row.innerHTML = `
      <div>
        <div style="font-family:var(--font-body);font-weight:600;font-size:13px;color:var(--text-primary)">${s.displayName || s.name}${relBadge}</div>
        <div style="font-family:var(--font-body);font-size:11.5px;color:var(--text-secondary)">${getCategoryStyle(s.trainingCategory).label} · semaine du ${fmtWeekRange(week.weekDate)}</div>
      </div>
      <button type="button" style="flex-shrink:0;padding:6px 12px;border-radius:8px;border:1px solid var(--brand-green);background:var(--brand-green);color:#fff;font-size:12px;font-weight:700;cursor:pointer;">Lier &amp; analyser</button>`;
    row.querySelector('button').addEventListener('click', () => linkSessionToActivity(week._id, s.trainingIndex ?? 0, activity.id));
    listEl.appendChild(row);
  });
}

// ═══════════════════════════════════════════════════════
// MODALE RESULTATS (§24) + reouverture
// ═══════════════════════════════════════════════════════
function _rowIcon(ok) { return ok ? '✅' : '⚠️'; }

// Deroule visuel de la seance (barre segmentee proportionnelle a la duree
// de chaque phase), meme principe que la vue "phases" de Garmin Connect :
// rouge = echauffement, bleu = effort, gris = recuperation.
const TIMELINE_COLORS = { warmup: '#ef4444', effort: '#3b82f6', rest: '#94a3b8' };
const TIMELINE_LABELS = { warmup: 'Échauffement', effort: 'Effort', rest: 'Récupération' };
function _escapeAttr(str) {
  return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
// Hauteur du segment = intensite (allure reelle), meme principe visuel que
// le graphique "Instructions" de Campus (blocs hauts = allures rapides,
// blocs bas = recuperation) — mais applique ici aux laps REELS plutot qu'aux
// blocs planifies : sur une seance sans structure prevue, la couleur reste
// uniforme (cf hasPlannedStructure plus haut) mais la hauteur montre quand
// meme les vraies variations d'allure (fatigue, cotes...).
const TIMELINE_MIN_HEIGHT_PCT = 15, TIMELINE_MAX_HEIGHT_PCT = 100;
// Interpolation sur la VITESSE (1/allure), pas sur l'allure brute : en
// sec/km, l'ecart entre un footing d'echauffement (5'46) et un sprint
// (3'51) est petit devant l'ecart entre une recup active et un arret quasi
// total (souvent >20'/km) — une interpolation lineaire en sec/km ecrase donc
// tout le monde pres du haut de l'echelle des qu'un seul lap tres lent
// (feu rouge, pause) apparait. En vitesse, cette meme lenteur extreme reste
// proche de 0 et n'ecrase pas le reste de la plage : echauffement et recup
// ressortent alors nettement plus bas que l'effort, comme sur le graphique
// "Instructions" de Campus.
function timelineHeightPct(seg, minSpeed, maxSpeed) {
  if (!seg.paceSecKm || minSpeed == null || maxSpeed == null || minSpeed === maxSpeed) return 55;
  const speed = 1 / seg.paceSecKm;
  const t = Math.max(0, Math.min(1, (speed - minSpeed) / (maxSpeed - minSpeed)));
  return Math.round(TIMELINE_MIN_HEIGHT_PCT + t * (TIMELINE_MAX_HEIGHT_PCT - TIMELINE_MIN_HEIGHT_PCT));
}
function buildTimelineHtml(timeline) {
  if (!timeline || !timeline.length) return '';
  const total = timeline.reduce((s, seg) => s + seg.durationSec, 0);
  if (!total) return '';
  const speeds = timeline.map(s => s.paceSecKm ? 1 / s.paceSecKm : null).filter(Boolean);
  const minSpeed = speeds.length ? Math.min(...speeds) : null, maxSpeed = speeds.length ? Math.max(...speeds) : null;
  const bar = timeline.map(seg => {
    const pct = (seg.durationSec / total) * 100;
    const h = timelineHeightPct(seg, minSpeed, maxSpeed);
    const title = `${TIMELINE_LABELS[seg.type] || seg.type} — ${describeDuration(seg.durationSec)}`
      + (seg.paceSecKm ? ` · ${fmtPace(seg.paceSecKm)}/km` : '')
      + (seg.hr ? ` · ${seg.hr} bpm` : '');
    return `<div class="analysis-timeline-seg" style="flex:${pct} 0 auto;height:${h}%;background:${TIMELINE_COLORS[seg.type] || TIMELINE_COLORS.effort}" title="${_escapeAttr(title)}"></div>`;
  }).join('');
  const distinctTypes = new Set(timeline.map(s => s.type));
  // Séance continue (une seule phase) : remplacée, une fois la trace GPS chargée, par un bloc par km
  // (renderKmBars) — l'ancienne barre reste en repli si la trace est indisponible.
  if (distinctTypes.size <= 1) {
    return `
    <div class="analysis-section-title">Déroulé de la séance</div>
    <div id="analysis-km-bars" class="analysis-km-bars-host"><div class="analysis-timeline-bar">${bar}</div></div>`;
  }
  const legend = distinctTypes.size <= 1 ? '' : Object.keys(TIMELINE_LABELS)
    .filter(k => distinctTypes.has(k))
    .map(k => `<span class="analysis-timeline-legend-item"><span class="analysis-timeline-dot" style="background:${TIMELINE_COLORS[k]}"></span>${TIMELINE_LABELS[k]}</span>`)
    .join('');
  return `
    <div class="analysis-section-title">Déroulé de la séance</div>
    <div class="analysis-timeline-bar">${bar}</div>
    <div class="analysis-timeline-legend">${legend}</div>`;
}

function repClassificationLabel(c) {
  const map = { too_fast: '⚠ Trop rapide', slightly_fast: '⚠ Rapide', on_target: '✅ Cible', slightly_slow: '⚠ Lent', too_slow: '⚠ Trop lent' };
  return map[c] || '—';
}

function repHRClassificationLabel(c) {
  const map = { elevee: '⚠ Élevée', basse: '↓ Basse', conforme: '✅ Cible' };
  return map[c] || '—';
}

function buildAnalysisModalHtml(record) {
  const s = record.sessionSnapshot, a = record.activitySnapshot;
  const isTrail = record.sessionTypeKey === 'TRAIL' && record.trail;
  const rows = [];

  const race = record.race || null;
  if (race) {
    // Course : reperes = objectif saisi (page Objectifs) ; distance et D+ jamais juges, seul le temps est compare a l'objectif.
    if (a.distanceKm != null) rows.push({ label: 'Distance', planned: race.distKm ? race.distKm.toFixed(2) + ' km' : '—', actual: a.distanceKm.toFixed(2) + ' km', ok: true });
    if (a.durationSec != null) rows.push({ label: 'Durée', planned: race.targetLabel ? 'Objectif ' + race.targetLabel : '—', actual: fmtDuration(a.durationSec), ok: race.deltaSec == null || race.deltaSec <= race.targetSec * 0.03 });
  } else if (a.distanceKm != null || s.stats?.expectedDistance != null) {
    rows.push({ label: 'Distance', planned: s.stats?.expectedDistance ? s.stats.expectedDistance.toFixed(2) + ' km' : '—', actual: a.distanceKm ? a.distanceKm.toFixed(2) + ' km' : '—', ok: record.volume.verdict !== 'plus_court' && record.volume.verdict !== 'plus_long' });
  }
  if (!race && (a.durationSec != null || s.stats?.expectedDuration != null)) {
    rows.push({ label: 'Durée', planned: s.stats?.expectedDuration ? fmtDuration(s.stats.expectedDuration) : '—', actual: a.durationSec ? fmtDuration(a.durationSec) : '—', ok: record.volume.verdict !== 'plus_court' && record.volume.verdict !== 'plus_long' });
  }
  if (record.structure.plannedMainReps) {
    rows.push({ label: 'Répétitions', planned: String(record.structure.plannedMainReps), actual: record.structure.actualMainReps != null ? String(record.structure.actualMainReps) : '—', ok: record.structure.actualMainReps >= record.structure.plannedMainReps });
  }
  if (record.paceAnalysis.length) {
    const p = record.paceAnalysis[0];
    rows.push({ label: 'Allure', planned: `${fmtPace(p.targetPaceMin)} – ${fmtPace(p.targetPaceMax)}/km <span class="kmh">· ${formatSpeedKmhRange(p.targetPaceMin, p.targetPaceMax)}</span>`, actual: p.actualPaceSecKm ? fmtPace(p.actualPaceSecKm) + '/km <span class="kmh">· ' + formatSpeedKmh(p.actualPaceSecKm) + '</span>' : '—', ok: p.deviationSecKm == null || Math.abs(p.deviationSecKm) <= 10, muted: isTrail });
  }
  if (record.hr) {
    const band = record.hr.approxTargetBand;
    rows.push({ label: 'FC', planned: band ? `~${band.low}-${band.high} bpm` : '—', actual: `${record.hr.avgHR} bpm`, ok: !band || record.hr.avgHR <= band.high });
  }

  const summaryRowsHtml = rows.map(r => `
    <div class="analysis-summary-row${r.muted ? ' analysis-summary-row--muted' : ''}">
      <span class="analysis-summary-label">${r.label}</span>
      <span class="analysis-summary-values"><span class="analysis-summary-planned">${r.planned}</span> → <span class="analysis-summary-actual">${r.actual}</span></span>
      <span class="analysis-summary-icon">${_rowIcon(r.ok)}</span>
    </div>`).join('');

  const trailRowHtml = isTrail ? `
    <div class="analysis-summary-row">
      <span class="analysis-summary-label">Dénivelé (D+)</span>
      <span class="analysis-summary-values"><span class="analysis-summary-planned">${record.trail.plannedDPlusM ? Math.round(record.trail.plannedDPlusM) + ' m' : '—'}</span> → <span class="analysis-summary-actual">${record.trail.actualDPlusM ? Math.round(record.trail.actualDPlusM) + ' m' : '—'}${record.trail.vamMPerH ? ' · VAM ' + record.trail.vamMPerH + ' m/h' : ''}</span></span>
      <span class="analysis-summary-icon">${_rowIcon(record.race || record.trail.deltaPct == null || Math.abs(record.trail.deltaPct) <= 15)}</span>
    </div>` : '';

  // Ligne "Effort (GAP)" : le vrai verdict conforme/pas conforme sur une
  // seance cote/D+ (cf. climbAnalysis dans buildSessionAnalysis) — le GAP
  // Garmin (deja normalise pente) compare a la cible PLATE (pas la cible
  // "Allure" ci-dessus, qui elle est deja majoree forfaitairement pour le
  // denivele : les comparer au GAP compterait le denivele deux fois).
  const climb = record.trail?.climb || null;
  const gapRowHtml = (isTrail && climb?.gapAvgSecKm != null && climb.flatPaceRange) ? `
    <div class="analysis-summary-row">
      <span class="analysis-summary-label">Effort (GAP)</span>
      <span class="analysis-summary-values"><span class="analysis-summary-planned">${fmtPace(climb.flatPaceRange.paceMin)} – ${fmtPace(climb.flatPaceRange.paceMax)}/km</span> → <span class="analysis-summary-actual">${fmtPace(climb.gapAvgSecKm)}/km <span class="kmh">· ${formatSpeedKmh(climb.gapAvgSecKm)}</span></span></span>
      <span class="analysis-summary-icon">${_rowIcon(climb.gapVerdict == null || climb.gapVerdict === 'conforme')}</span>
    </div>` : '';

  // Colonne FC : n'affichee que si au moins une repetition a une FC connue
  // (activite sans capteur FC) - evite une colonne "—" partout sans interet.
  const repsHaveHR = record.reps.some(r => r.actualHR != null);
  // Blocs repetes de zones differentes : la cible FC varie d'une ligne a l'autre
  // -> affichee par ligne plutot que dans l'en-tete.
  const repsHRTargets = new Set(record.reps.map(r => r.targetHRMin != null ? `${r.targetHRMin}-${r.targetHRMax}` : ''));
  const repsHRPerRow = repsHRTargets.size > 1;
  // Detail par etape (modele commun) : une ligne par etape prevue, dans l'ordre
  // du plan ; recups en retrait (non jugees), recup finale marquee "au lap".
  const stepsHaveHR = (record.steps || []).some(r => r.actualHR != null);
  const stepsHRTargets = new Set((record.steps || []).filter(r => r.targetHRMin != null).map(r => r.targetHRMin + '-' + r.targetHRMax));
  const stepsHRPerRow = stepsHRTargets.size > 1;
  // Blocs repetes encadres : colonne "Bloc N" (rowspan sur tout le bloc) puis
  // numero de repetition (rowspan sur les etapes de cette repetition).
  const stepList = record.steps || [];
  const hasBlocks = stepList.some(r => r.blockNo != null);
  // Moyennes par bloc : pour chaque etape distincte du bloc (ex: 6 x Tempo 3'),
  // une ligne "Moy." en fin de bloc — allure moyenne ponderee par la duree
  // (temps total / distance totale), FC moyenne ponderee, duree moyenne, jugees
  // contre la meme cible. Les recups entre series ont aussi leur moyenne (FC de
  // recuperation, duree).
  const avgPaceClass = (p, lo, hi) => {
    if (p == null || !lo || !hi) return null;
    if (p < lo) return (lo - p) > 15 ? 'too_fast' : 'slightly_fast';
    if (p > hi) return (p - hi) > 15 ? 'too_slow' : 'slightly_slow';
    return 'on_target';
  };
  const blockAverages = blockNo => {
    const rows = stepList.filter(r => r.blockNo === blockNo && !r.missing && r.actualSec);
    const order = [];
    rows.forEach(r => { const k = r.role + '|' + r.label + '|' + r.plannedSec; if (!order.includes(k)) order.push(k); });
    const out = [];
    order.forEach(k => {
      const g = rows.filter(r => r.role + '|' + r.label + '|' + r.plannedSec === k);
      if (g.length < 2) return;
      const first = g[0];
      const totT = g.reduce((a, r) => a + r.actualSec, 0);
      const paced = g.filter(r => r.actualPaceSecKm);
      // allure moyenne = temps total / distance totale (distance_i = temps_i / allure_i)
      const pT = paced.reduce((a, r) => a + r.actualSec, 0);
      const pD = paced.reduce((a, r) => a + r.actualSec / r.actualPaceSecKm, 0);
      const avgPace = (pT > 0 && pD > 0) ? Math.round(pT / pD) : null;
      const hrs = g.filter(r => r.actualHR != null);
      const hT = hrs.reduce((a, r) => a + r.actualSec, 0);
      const avgHR = hT > 0 ? Math.round(hrs.reduce((a, r) => a + r.actualHR * r.actualSec, 0) / hT) : null;
      const judged = first.role === 'work';
      out.push({
        isAvg: true, role: first.role, label: first.label, blockNo, n: g.length, plannedSec: first.plannedSec,
        actualSec: Math.round(totT / g.length), actualPaceSecKm: avgPace,
        paceMin: paced.length ? Math.min(...paced.map(r => r.actualPaceSecKm)) : null,
        paceMax: paced.length ? Math.max(...paced.map(r => r.actualPaceSecKm)) : null,
        targetPaceMinSecKm: first.targetPaceMinSecKm, targetPaceMaxSecKm: first.targetPaceMaxSecKm,
        classification: judged ? avgPaceClass(avgPace, first.targetPaceMinSecKm, first.targetPaceMaxSecKm) : null,
        actualHR: avgHR, targetHRMin: first.targetHRMin, targetHRMax: first.targetHRMax,
        hrClassification: (judged && avgHR != null && first.targetHRMin != null) ? (avgHR > first.targetHRMax ? 'elevee' : avgHR < first.targetHRMin ? 'basse' : 'conforme') : null,
      });
    });
    return out;
  };
  const displayRows = [];
  stepList.forEach((r, i) => {
    displayRows.push(r);
    const next = stepList[i + 1];
    if (r.blockNo != null && r.blockReps > 1 && (!next || next.blockNo !== r.blockNo)) {
      const avgs = blockAverages(r.blockNo);
      avgs.forEach((a, idx) => { a.firstAvg = idx === 0; a.lastAvg = idx === avgs.length - 1; displayRows.push(a); });
    }
  });
  const blockSpan = {}, repSpan = {}, avgSpan = {};
  displayRows.forEach(r => {
    if (r.blockNo == null) return;
    blockSpan[r.blockNo] = (blockSpan[r.blockNo] || 0) + 1;
    if (r.isAvg) { avgSpan[r.blockNo] = (avgSpan[r.blockNo] || 0) + 1; return; }
    const k = r.blockNo + '_' + r.repNo; repSpan[k] = (repSpan[k] || 0) + 1;
  });
  const seenBlock = new Set(), seenRep = new Set();
  const leadCells = r => {
    if (!hasBlocks) return '';
    if (r.blockNo == null) return '<td colspan="2"></td>';
    let h = '';
    if (!seenBlock.has(r.blockNo)) {
      seenBlock.add(r.blockNo);
      h += `<td class="rep-block-cell" rowspan="${blockSpan[r.blockNo]}">Bloc ${r.blockNo}<small>×${r.blockReps}</small></td>`;
    }
    if (r.isAvg) {
      if (!seenRep.has('avg_' + r.blockNo)) { seenRep.add('avg_' + r.blockNo); h += `<td class="rep-rep-cell rep-avg-cell" rowspan="${avgSpan[r.blockNo]}">Moy.</td>`; }
      return h;
    }
    const k = r.blockNo + '_' + r.repNo;
    if (!seenRep.has(k)) { seenRep.add(k); h += `<td class="rep-rep-cell" rowspan="${repSpan[k]}">${r.repNo}</td>`; }
    return h;
  };
  const stepRowHtml = r => {
    const dur = r.actualSec != null ? fmtStepMin(r.actualSec) : null;
    const band = r.blockNo != null ? ` rep-unit-${r.blockNo % 2 ? 'a' : 'b'}` : '';
    if (r.isAvg) {
      const isRec = r.role === 'recovery';
      const rangeTip = (r.paceMin && r.paceMax) ? ` title="Moyenne de ${r.n} répétitions — de ${fmtPace(r.paceMin)} à ${fmtPace(r.paceMax)} (écart ${r.paceMax - r.paceMin}s/km)"` : '';
      return `<tr class="rep-step-avg${isRec ? ' rep-step-recovery' : ''}${r.firstAvg ? ' rep-avg-first' : ''}${r.lastAvg ? ' rep-avg-last' : ''}${band}">
          ${leadCells(r)}
          <td>Moy. ${isRec ? 'Récup' : String(r.label).split(' — ')[0]} <span class="analysis-summary-planned">${fmtStepMin(r.actualSec)}</span></td>
          <td>${(!isRec && r.targetPaceMinSecKm && r.targetPaceMaxSecKm) ? (fmtPace(r.targetPaceMinSecKm) + '–' + fmtPace(r.targetPaceMaxSecKm)) : (isRec && r.plannedSec ? fmtStepMin(r.plannedSec) : '—')}</td>
          <td${rangeTip}>${(!isRec && r.actualPaceSecKm) ? fmtPace(r.actualPaceSecKm) + '<div class="kmh">' + formatSpeedKmh(r.actualPaceSecKm) + '</div>' : (isRec ? fmtStepMin(r.actualSec) : '—')}</td>
          <td>${isRec ? '—' : repClassificationLabel(r.classification)}</td>
          ${stepsHaveHR ? `<td${r.targetHRMin != null && !isRec ? ` title="Cible FC ~${r.targetHRMin}-${r.targetHRMax} bpm"` : ''}>${r.actualHR != null ? (isRec ? r.actualHR + ' bpm' : r.actualHR + ' · ' + repHRClassificationLabel(r.hrClassification)) : '—'}</td>` : ''}
        </tr>`;
    }
    if (r.role === 'recovery' || r.role === 'cooldown') {
      return `<tr class="rep-step-recovery${band}">
          ${leadCells(r)}
          <td>${r.final ? 'Récup finale <span class="analysis-summary-planned">(au lap)</span>' : r.label}</td>
          <td>${r.plannedSec ? fmtStepMin(r.plannedSec) : '—'}</td>
          <td>${r.missing ? '—' : dur}</td>
          <td>${r.missing ? 'non réalisée' : '—'}</td>
          ${stepsHaveHR ? `<td>${r.actualHR != null ? r.actualHR + ' bpm' : '—'}</td>` : ''}
        </tr>`;
    }
    return `<tr class="${band.trim()}">
          ${leadCells(r)}
          <td>${String(r.label).split(' — ')[0]}${dur ? ` <span class="analysis-summary-planned">${dur}</span>` : ''}</td>
          <td>${(r.targetPaceMinSecKm && r.targetPaceMaxSecKm) ? (fmtPace(r.targetPaceMinSecKm) + '–' + fmtPace(r.targetPaceMaxSecKm)) : '—'}</td>
          <td>${r.actualPaceSecKm ? fmtPace(r.actualPaceSecKm) + '<div class="kmh">' + formatSpeedKmh(r.actualPaceSecKm) + '</div>' : '—'}</td>
          <td>${r.missing ? 'non réalisée' : repClassificationLabel(r.classification)}</td>
          ${stepsHaveHR ? `<td${r.targetHRMin != null ? ` title="Cible FC ~${r.targetHRMin}-${r.targetHRMax} bpm"` : ''}>${r.actualHR != null ? r.actualHR + ' · ' + repHRClassificationLabel(r.hrClassification) : '—'}</td>` : ''}
        </tr>`;
  };
  const stepsTableHtml = stepList.length ? `
    <div class="analysis-section-title">Détail par étape</div>
    <table class="analysis-reps-table analysis-steps-table">
      <thead><tr>${hasBlocks ? '<th>Bloc</th><th>Rép.</th>' : ''}<th>Étape</th><th>Cible</th><th>Réalisé</th><th>Analyse</th>${stepsHaveHR ? '<th>FC</th>' : ''}</tr></thead>
      <tbody>${displayRows.map(stepRowHtml).join('')}</tbody>
    </table>` : '';
  const stepNoticeHtml = (record.variantNote ? `<div class="analysis-step-notice">${record.variantNote}</div>` : '')
    + (record.stepNotice ? `<div class="analysis-step-notice">${record.stepNotice}</div>` : '');
  const repsTableHtml = (record.steps && record.steps.length) ? stepsTableHtml : record.reps.length ? `
    <div class="analysis-section-title">Répétitions</div>
    <table class="analysis-reps-table">
      <thead><tr><th>#</th><th>Cible</th><th>Réalisé</th><th>Analyse</th>${repsHaveHR ? `<th>FC${(record.repsHRBand && !repsHRPerRow) ? ` (cible ~${record.repsHRBand.low}-${record.repsHRBand.high})` : ''}</th>` : ''}</tr></thead>
      <tbody>${record.reps.map(r => `
        <tr${r.unit != null ? ` class="rep-unit-${r.unit % 2 ? "a" : "b"}"` : ""}>
          <td>${r.index}</td>
          <td>${(r.targetPaceMinSecKm && r.targetPaceMaxSecKm) ? (fmtPace(r.targetPaceMinSecKm) + '–' + fmtPace(r.targetPaceMaxSecKm)) : '—'}</td>
          <td>${r.actualPaceSecKm ? fmtPace(r.actualPaceSecKm) + '<div class="kmh">' + formatSpeedKmh(r.actualPaceSecKm) + '</div>' : '—'}</td>
          <td>${repClassificationLabel(r.classification)}</td>
          ${repsHaveHR ? `<td>${r.actualHR != null ? r.actualHR + ' bpm — ' + repHRClassificationLabel(r.hrClassification) + (repsHRPerRow && r.targetHRMin != null ? ` <span class="analysis-summary-planned">(~${r.targetHRMin}-${r.targetHRMax})</span>` : '') : '—'}</td>` : ''}
        </tr>`).join('')}</tbody>
    </table>` : '';

  const strideHostHtml = '<div id="analysis-stride-host"></div>';
  const positivesHtml = record.positives.length ? `
    <div class="analysis-section-title">Points positifs</div>
    <ul class="analysis-list analysis-list--positive">${record.positives.map(p => `<li>✓ ${p}</li>`).join('')}</ul>` : '';

  const improvementsHtml = record.improvements.length ? `
    <div class="analysis-section-title">À améliorer</div>
    <ul class="analysis-list analysis-list--improve">${record.improvements.map(p => `<li>→ ${p}</li>`).join('')}</ul>` : '';

  const similar = findSimilarPastAnalyses(record.pairingKey, record.sessionTypeKey, record.id);
  const similarHtml = buildSimilarSessionNote(record, similar);
  const timelineHtml = buildTimelineHtml(record.timeline);
  // Profil de la course : uniquement pour les seances trail avec un D+ annonce
  // au plan — inutile (et bruite) pour une seance route ou sans D+ prevu.
  const elevationProfileHtml = (isTrail && record.trail?.plannedDPlusM) ? `
    <div class="analysis-section-title">Profil de la course</div>
    <div class="analysis-elevation-chart-wrapper">
      <canvas id="analysis-elevation-chart"></canvas>
    </div>` : '';

  // Détail pente/effort en côte : uniquement si des tronçons en côte ont pu
  // être identifiés dans les laps Garmin (climb non null → cf. climbAnalysis).
  const climbDetailHtml = (isTrail && climb && (climb.avgGradePctClimb != null || climb.pctDistanceClimbing != null)) ? `
    <div class="analysis-section-title">Pente & effort en côte</div>
    <div class="analysis-climb-grid">
      ${climb.avgGradePctClimb != null ? `<div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Pente moyenne en côte</span><span class="analysis-climb-stat-value">+${climb.avgGradePctClimb}%</span></div>` : ''}
      ${climb.maxGradePct != null ? `<div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Pente la plus marquée</span><span class="analysis-climb-stat-value">${climb.maxGradePct >= 0 ? '+' : ''}${climb.maxGradePct}%</span></div>` : ''}
      ${climb.pctDistanceClimbing != null ? `<div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Distance en côte</span><span class="analysis-climb-stat-value">${climb.pctDistanceClimbing}%</span></div>` : ''}
      ${(climb.hrClimb != null && climb.hrFlat != null) ? `<div class="analysis-climb-stat"><span class="analysis-climb-stat-label">FC côte / plat</span><span class="analysis-climb-stat-value">${climb.hrClimb} / ${climb.hrFlat} bpm</span></div>` : ''}
    </div>
    <div class="analysis-climb-note">Pente calculée sur la trace GPS fine, par tronçons d'environ 50 m — une variation plus ponctuelle peut exister à une échelle encore plus fine. Le GAP neutralise l'effet de la pente pour évaluer l'effort réel : comparez-le à la cible plate (ligne "Effort (GAP)" ci-dessus), pas à la cible "Allure" qui est déjà majorée forfaitairement pour le dénivelé.</div>` : '';

  // Détection course/marche/immobile + allures détaillées (façon Garmin
  // Connect) — retour utilisateur 29/08 : l'allure "globale" mélangeait à
  // tort temps d'arrêt et déplacement, faussant les allures course/marche
  // sur une sortie mixte. Détection approximative (cadence/vitesse GPS, cf.
  // computeMovementSplit) — Garmin utilise en interne l'accéléromètre, plus
  // fin, inaccessible depuis notre API.
  const ms = climb?.movementSplit || null;
  const movementHtml = (isTrail && ms) ? `
    <div class="analysis-section-title">Détection de course/marche</div>
    <div class="analysis-climb-grid">
      <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Temps de course</span><span class="analysis-climb-stat-value">${fmtDuration(ms.runSec)}</span></div>
      <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Temps de marche</span><span class="analysis-climb-stat-value">${fmtDuration(ms.walkSec)}</span></div>
      ${ms.hasStillData ? `<div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Temps immobile</span><span class="analysis-climb-stat-value">${fmtDuration(ms.stillSec)}</span></div>` : ''}
    </div>
    <div class="analysis-section-title">Allure/vitesse</div>
    <div class="analysis-climb-grid">
      <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Allure moyenne</span><span class="analysis-climb-stat-value">${fmtPace(ms.avgPaceElapsedSecKm)}/km <span class="kmh">· ${formatSpeedKmh(ms.avgPaceElapsedSecKm)}</span></span></div>
      <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Allure moy. en déplacement</span><span class="analysis-climb-stat-value">${fmtPace(ms.avgPaceMovingSecKm)}/km <span class="kmh">· ${formatSpeedKmh(ms.avgPaceMovingSecKm)}</span></span></div>
      ${ms.bestPaceSecKm != null ? `<div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Meilleure allure</span><span class="analysis-climb-stat-value">${fmtPace(ms.bestPaceSecKm)}/km <span class="kmh">· ${formatSpeedKmh(ms.bestPaceSecKm)}</span></span></div>` : ''}
      ${climb.gapAvgSecKm != null ? `<div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Allure moy. ajustée à la pente</span><span class="analysis-climb-stat-value">${fmtPace(climb.gapAvgSecKm)}/km <span class="kmh">· ${formatSpeedKmh(climb.gapAvgSecKm)}</span></span></div>` : ''}
    </div>
    <div class="analysis-climb-note">Allure de course${ms.runPaceSecKm != null ? ` ${fmtPace(ms.runPaceSecKm)}/km` : ' —'} · allure de marche${ms.walkPaceSecKm != null ? ` ${fmtPace(ms.walkPaceSecKm)}/km` : ' —'} — détection approximative à partir de la vitesse GPS (Garmin utilise en interne l'accéléromètre, plus précis).</div>` : '';

  // Terrain : temps / arrêts / allure / vitesse verticale en montée, en descente et sur le plat — en trail les
  // descentes demandent autant de gestion que les montées (retour utilisateur 19/10).
  const terrain = climb?.terrain || null;
  const fmtKm = m => (m >= 1000 ? (m / 1000).toFixed(1) + ' km' : m + ' m');
  const terrainRow = (label, t, kind) => {
    const tot = terrain.up.timeSec + terrain.down.timeSec + terrain.flat.timeSec;
    const vert = kind === 'up' ? (t.gainM != null ? '+' + t.gainM + ' m' : '—') : kind === 'down' ? (t.lossM != null ? '−' + t.lossM + ' m' : '—') : '—';
    return `<tr>
      <td><strong>${label}</strong></td>
      <td>${fmtKm(t.distM)}</td>
      <td>${vert}</td>
      <td>${t.timeSec != null ? fmtDuration(t.timeSec) + ` <span class="analysis-summary-planned">(${tot > 0 ? Math.round(t.timeSec / tot * 100) : 0}%)</span>` : '—'}</td>
      <td>${t.stoppedSec != null ? (t.stoppedSec >= 15 ? fmtStepMin(t.stoppedSec) : '—') : '—'}</td>
      <td>${t.paceMovingSecKm ? fmtPace(t.paceMovingSecKm) + '/km' : '—'}</td>
      <td>${t.vertMh ? t.vertMh + ' m/h' : '—'}</td>
      <td>${t.hr ? t.hr + ' bpm' : '—'}</td>
    </tr>`;
  };
  const terrainHtml = (isTrail && terrain?.hasTime) ? `
    <div class="analysis-section-title">Montées, descentes et plat</div>
    <div class="analysis-terrain-wrap"><table class="analysis-reps-table analysis-terrain-table">
      <thead><tr><th></th><th>Distance</th><th>Dénivelé</th><th>Temps</th><th>À l'arrêt</th><th>Allure*</th><th>Vitesse vert.</th><th>FC</th></tr></thead>
      <tbody>
        ${terrainRow('▲ Montées', terrain.up, 'up')}
        ${terrainRow('▼ Descentes', terrain.down, 'down')}
        ${terrainRow('▬ Plat', terrain.flat, 'flat')}
      </tbody>
    </table></div>
    ${(terrain.insights || []).length ? `<ul class="analysis-list analysis-terrain-insights">${terrain.insights.map(t => `<li>${t}</li>`).join('')}</ul>` : ''}
    <div class="analysis-climb-note">* Allure hors arrêts (temps réellement en mouvement). Montée ≥ +3 %, descente ≤ −3 %, plat entre les deux. « À l'arrêt » = immobile selon Garmin, ou moins de 0,5 m/s (file d'attente, ravitaillement, pause). Vitesse verticale = m de dénivelé gagnés (VAM) ou perdus par heure de mouvement.</div>` : '';

  // Focus montées / descentes : un panneau navigable par section (façon "Montée X of Y" de Garmin Connect),
  // avec temps, arrêts, allure, vitesse verticale et explications — cf. computeGradeSegments.
  const hasFocus = isTrail && ((climb?.climbs?.length || 0) + (climb?.descents?.length || 0)) > 0;
  const climbFocusHtml = hasFocus ? `
    <div class="analysis-section-title">Focus montées &amp; descentes</div>
    <div class="analysis-climb-focus" id="analysis-climb-focus">
      <div class="climb-focus-tabs">
        <button type="button" class="climb-focus-tab" id="climb-focus-tab-up">▲ Montées (${climb.climbs?.length || 0})</button>
        <button type="button" class="climb-focus-tab" id="climb-focus-tab-down">▼ Descentes (${climb.descents?.length || 0})</button>
      </div>
      <div class="climb-focus-header">
        <button type="button" id="climb-focus-prev" class="climb-focus-nav-btn" aria-label="Précédente">‹</button>
        <span id="climb-focus-title" class="climb-focus-title"></span>
        <button type="button" id="climb-focus-next" class="climb-focus-nav-btn" aria-label="Suivante">›</button>
      </div>
      <div class="analysis-climb-grid">
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Pente moy.</span><span class="analysis-climb-stat-value" id="climb-focus-avg">—</span></div>
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Pente max</span><span class="analysis-climb-stat-value" id="climb-focus-max">—</span></div>
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label" id="climb-focus-vert-label">Ascension</span><span class="analysis-climb-stat-value" id="climb-focus-ascent">—</span></div>
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Distance</span><span class="analysis-climb-stat-value" id="climb-focus-dist">—</span></div>
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Durée</span><span class="analysis-climb-stat-value" id="climb-focus-time">—</span></div>
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">À l'arrêt</span><span class="analysis-climb-stat-value" id="climb-focus-stop">—</span></div>
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Allure (en mouvement)</span><span class="analysis-climb-stat-value" id="climb-focus-pace">—</span></div>
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label" id="climb-focus-vam-label">VAM</span><span class="analysis-climb-stat-value" id="climb-focus-vam">—</span></div>
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">FC moyenne</span><span class="analysis-climb-stat-value" id="climb-focus-hr">—</span></div>
        <div class="analysis-climb-stat"><span class="analysis-climb-stat-label">Marche</span><span class="analysis-climb-stat-value" id="climb-focus-walk">—</span></div>
      </div>
      <ul class="analysis-list climb-focus-notes" id="climb-focus-notes"></ul>
      <div class="analysis-elevation-chart-wrapper">
        <canvas id="climb-focus-chart"></canvas>
      </div>
      <div class="analysis-climb-note">Survolez le profil pour voir la pente locale à cet endroit précis.</div>
    </div>` : '';

  return `
    <div class="analysis-modal-header">
      <div class="analysis-modal-title">${s.displayName}</div>
      <div class="analysis-modal-score-row">
        <div class="analysis-modal-score">${record.race ? `${record.verdict.emoji} <strong>${record.verdict.label}</strong>` : `${record.verdict.emoji} <strong>${record.score}%</strong> — ${record.verdict.label}`}</div>
        <button type="button" class="analysis-score-help-btn" id="analysis-score-help-btn">?</button>
      </div>
    </div>
    <div class="analysis-summary-block">${summaryRowsHtml}${trailRowHtml}${gapRowHtml}</div>
    ${movementHtml}
    ${terrainHtml}
    ${elevationProfileHtml}
    ${climbDetailHtml}
    ${climbFocusHtml}
    ${stepNoticeHtml}
    ${timelineHtml}
    ${repsTableHtml}
    ${strideHostHtml}
    ${positivesHtml}
    ${improvementsHtml}
    ${record.coherenceNarrative ? `<div class="analysis-coherence-note">${record.coherenceNarrative}</div>` : ''}
    <div class="analysis-commentary">${record.commentary}</div>
    ${similarHtml}
  `;
}

// 🎉 Pluie de confettis pendant 6s, confinée à la carte de la modale
// d'analyse (canvas enfant du conteneur passé, pas plein écran - demande
// utilisateur explicite) - purement décoratif (pointer-events:none),
// respecte prefers-reduced-motion. Le canvas est un enfant de la modale, donc
// retiré automatiquement avec elle si l'utilisateur ferme avant la fin (pas
// besoin d'observer de nettoyage séparé, contrairement à un overlay
// plein-écran attaché à <body>). Nouveaux morceaux générés en continu
// (pas un seul burst) pour que la pluie reste visible sur toute la durée
// plutôt que de se vider après 2-3s de chute. Fondu (pas de coupure nette)
// sur le dernier FADE_MS - retour utilisateur explicite.
function fireConfetti(container) {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const el = container || document.body;
  if (!el.clientWidth || !el.clientHeight) return;
  const DURATION_MS = 6000;
  const FADE_MS = 900;
  const SPAWN_UNTIL_MS = DURATION_MS - 1500; // laisse les derniers morceaux finir leur chute avant le fondu
  const COLORS = ['#f43f5e', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#14b8a6'];
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:5;border-radius:16px;overflow:hidden;';
  canvas.width = el.clientWidth;
  canvas.height = el.clientHeight;
  el.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  function spawnPiece() {
    return {
      x: Math.random() * canvas.width,
      y: -14,
      w: 6 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      vy: 2 + Math.random() * 2,
      vx: (Math.random() - 0.5) * 1.6,
      rotation: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 0.2,
    };
  }
  let pieces = [];
  let lastSpawn = 0;
  const start = performance.now();
  function tick(now) {
    const elapsed = now - start;
    if (elapsed < SPAWN_UNTIL_MS && now - lastSpawn > 45) {
      lastSpawn = now;
      pieces.push(spawnPiece(), spawnPiece());
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pieces = pieces.filter(p => p.y < canvas.height + 20);
    const fadeStart = DURATION_MS - FADE_MS;
    const globalOpacity = elapsed > fadeStart ? Math.max(0, 1 - (elapsed - fadeStart) / FADE_MS) : 1;
    pieces.forEach(p => {
      p.x += p.vx;
      p.y += p.vy;
      p.rotation += p.rotSpeed;
      ctx.save();
      ctx.globalAlpha = globalOpacity;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });
    if (elapsed < DURATION_MS && canvas.isConnected) { requestAnimationFrame(tick); return; }
    canvas.remove();
  }
  requestAnimationFrame(tick);
}

function openAnalysisModal(record) {
  _closeSessionAnalysisModals();
  const modal = document.createElement('div');
  modal.id = 'session-analysis-result-modal';
  modal.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.55);backdrop-filter:blur(4px);';
  // Wrapper non-scrollant : porte la croix de fermeture en position absolute
  // (jamais fixed, pas necessaire ici) pour qu'elle reste visible pendant le
  // scroll du contenu — celui-ci vit dans .analysis-modal-scroll, seul
  // element avec overflow-y:auto. overscroll-behavior:contain empeche le
  // scroll de "deborder" vers la page en dessous une fois arrive en bas/haut
  // du contenu de la modale (defilement du fond visible au scroll, signale
  // par l'utilisateur).
  modal.innerHTML = `
    <div id="session-analysis-modal-card" style="position:relative;width:100%;max-width:640px;max-height:88vh;">
      <button id="session-analysis-close-x" class="analysis-modal-close-x" title="Fermer" aria-label="Fermer">&times;</button>
      <div class="analysis-modal-scroll" style="background:var(--bg-white);border:1px solid var(--border);border-radius:16px;padding:20px 22px 18px;max-height:88vh;overflow-y:auto;overscroll-behavior:contain;box-shadow:0 24px 60px rgba(0,0,0,.25);">
        ${buildAnalysisModalHtml(record)}
        <div style="display:flex;gap:10px;margin-top:16px">
          <button id="session-analysis-recalc" class="btn-analysis-recalc" title="Refaire le calcul (utile si le moteur d'analyse a evolue depuis la liaison)">🔄 Recalculer</button>
          <button id="session-analysis-unlink" class="btn-analysis-unlink">Délier cette activité</button>
          <button id="session-analysis-close" class="btn-analysis-close-modal">Fermer</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
  // 🎉 Petite animation festive quand le score depasse 90% - demande
  // utilisateur explicite ("juste pour rigoler"), confinée à la carte de la
  // modale (pas plein écran) - cf fireConfetti ci-dessous. Le conteneur passé
  // est le wrapper NON scrollant (pas .analysis-modal-scroll) pour que les
  // confettis restent visuellement fixes pendant que l'utilisateur scrolle
  // le contenu de la modale, plutôt que de défiler avec lui.
  if (record.score >= 90 && !(record.race && record.race.deltaSec == null)) fireConfetti(modal.querySelector('#session-analysis-modal-card'));
  const close = () => { modal.remove(); document.removeEventListener('keydown', escHandler); };
  function escHandler(e) { if (e.key === 'Escape') close(); }
  modal.querySelector('#session-analysis-close').addEventListener('click', close);
  modal.querySelector('#session-analysis-close-x').addEventListener('click', close);
  modal.querySelector('#session-analysis-unlink').addEventListener('click', () => unlinkAnalysis(record.id, close));
  modal.querySelector('#session-analysis-recalc').addEventListener('click', () => recalculateAnalysis(record));
  attachBackdropClose(modal, close);
  document.addEventListener('keydown', escHandler);
  const climbList = record.trail?.climb?.climbs || [];
  const descentList = record.trail?.climb?.descents || [];
  const needsProfile = record.sessionTypeKey === 'TRAIL' && record.trail?.plannedDPlusM;
  const needsClimbFocus = record.sessionTypeKey === 'TRAIL' && (climbList.length + descentList.length) > 0;
  const needsKmBars = !!modal.querySelector('#analysis-km-bars');
  if (needsProfile || needsClimbFocus || needsKmBars || true) {
    loadAnalysisActivityElevation(record.activityId).then(elevation => {
      if (!elevation || !modal.isConnected) return;
      if (needsProfile) renderAnalysisElevationChart(elevation, record.activitySnapshot?.elevationGain);
      renderKmBars(elevation, record);
      renderStrideSection(elevation);
      if (needsClimbFocus) initClimbFocusPanel(elevation, climbList, descentList);
    });
  }

  const helpBtn = modal.querySelector('#analysis-score-help-btn');
  if (helpBtn) {
    let tip = null;
    helpBtn.addEventListener('mouseenter', () => {
      tip = document.createElement('div');
      tip.className = 'cal-chip-tooltip analysis-score-help-tooltip';
      tip.textContent = 'Comprendre votre score ?';
      helpBtn.appendChild(tip);
    });
    helpBtn.addEventListener('mouseleave', () => { if (tip) { tip.remove(); tip = null; } });
    helpBtn.addEventListener('click', () => openScoreBreakdownModal(record));
  }
}

// ─── Modale "Comprendre votre score" ───────────────────────────────────
// Detail componente par composante du calcul du score (§ scoreBreakdown,
// buildSessionAnalysis) — ouverte via le bouton (?) a cote du score dans la
// modale d'analyse. Les composantes a null (non applicables a ce type de
// seance, ex: structure pour un footing continu) sont exclues du calcul —
// affichees grisees plutot que masquees, pour que la formule reste lisible.
const SCORE_COMPONENT_LABELS = {
  duration:   'Durée',
  distance:   'Distance',
  pace:       'Allure',
  hr:         'Fréquence cardiaque (écart à la zone cible)',
  drift:      'Dérive cardiaque',
  regularity: 'Régularité entre répétitions',
  structure:  'Répétitions réalisées',
  dplus:      'Dénivelé (D+)',
  objective:  'Temps par rapport à l\'objectif',
};

// Phrase "coach" par composante du score (retour utilisateur 29/08 : les %
// bruts + ponderations sont trop "mathematiques", il veut la meme chose
// qu'un coach qui pointe concretement ce qui n'a pas colle - cible vs
// realise, en une phrase). Reutilise les valeurs deja calculees ailleurs
// dans le record (sessionSnapshot/activitySnapshot pour duree/distance,
// paceAnalysis, hr, cardiacDrift, regularity, structure, trail) plutot que
// de refaire un calcul parallele - aucune nouvelle donnee necessaire.
function componentNarrative(key, record) {
  const s = record.sessionSnapshot, a = record.activitySnapshot;
  switch (key) {
    case 'objective': {
      const r = record.race;
      if (!r || r.deltaSec == null) return null;
      const m = Math.round(Math.abs(r.deltaSec) / 60);
      return r.deltaSec <= 0 ? `Objectif de ${r.targetLabel} atteint, avec ${m} min d'avance. Seul un temps plus lent que l'objectif est pénalisé.` : `${m} min de plus que l'objectif de ${r.targetLabel} (marge de 3 % tolérée).`;
    }
    case 'duration': {
      const planned = s.stats?.expectedDuration, actual = a.durationSec;
      if (!planned || !actual) return null;
      const diffMin = Math.round((actual - planned) / 60);
      if (Math.abs(diffMin) < 3) return `Durée quasi identique à ce qui était prévu (${fmtDuration(planned)} visé, ${fmtDuration(actual)} réalisé).`;
      return diffMin > 0
        ? `${Math.abs(diffMin)} min de plus que prévu (${fmtDuration(planned)} visé → ${fmtDuration(actual)} réalisé).`
        : `Séance écourtée de ${Math.abs(diffMin)} min par rapport à la cible (${fmtDuration(planned)} visé → ${fmtDuration(actual)} réalisé).`;
    }
    case 'distance': {
      const planned = s.stats?.expectedDistance, actual = a.distanceKm;
      if (!planned || !actual) return null;
      const diffKm = Math.round((actual - planned) * 10) / 10;
      if (Math.abs(diffKm) < 0.3) return `Distance quasi identique à la cible (${planned.toFixed(1)} km visés, ${actual.toFixed(1)} km réalisés).`;
      return diffKm > 0
        ? `${Math.abs(diffKm).toFixed(1)} km de plus que prévu (${planned.toFixed(1)} km visés → ${actual.toFixed(1)} km réalisés).`
        : `${Math.abs(diffKm).toFixed(1)} km de moins que prévu (${planned.toFixed(1)} km visés → ${actual.toFixed(1)} km réalisés).`;
    }
    case 'pace': {
      const p = record.paceAnalysis?.[0];
      if (!p || p.deviationSecKm == null) return null;
      const usingGap = record.sessionTypeKey === 'TRAIL' && record.trail?.climb?.gapVerdict != null;
      const actualLabel = usingGap ? `${fmtPace(record.trail.climb.gapAvgSecKm)}/km (effort réel, GAP)` : `${fmtPace(p.actualPaceSecKm)}/km`;
      if (Math.abs(p.deviationSecKm) <= 10) return `Bien dans la cible (${fmtPace(p.targetPaceMin)}–${fmtPace(p.targetPaceMax)}/km visé, ${actualLabel} réalisé).`;
      return p.deviationSecKm < 0
        ? `${Math.abs(p.deviationSecKm)}s/km plus rapide que la cible (${fmtPace(p.targetPaceMin)}–${fmtPace(p.targetPaceMax)}/km visé, ${actualLabel} réalisé).`
        : `${p.deviationSecKm}s/km plus lent que la cible (${fmtPace(p.targetPaceMin)}–${fmtPace(p.targetPaceMax)}/km visé, ${actualLabel} réalisé).`;
    }
    case 'hr': {
      const hr = record.hr;
      if (!hr) return null;
      const band = hr.approxTargetBand;
      const bandTxt = band ? ` (zone visée ~${band.low}-${band.high} bpm)` : '';
      // Une FC sous la zone visee n'est jamais penalisee (voir components.hr,
      // pctTimeNotOverBand) : phrase dediee pour ne pas laisser croire que le
      // score en tient rigueur, ce qui contredirait le pourcentage affiche.
      if (band && hr.avgHR < band.low) {
        return `FC moyenne de ${hr.avgHR} bpm, en dessous de la zone visée${bandTxt} — effort bien maîtrisé, ne pénalise pas le score.`;
      }
      if (hr.overBandBpm > 0 && hr.hrScore != null) {
        return `FC moyenne ${hr.avgHR} bpm${bandTxt} : en moyenne ${hr.overBandBpm} bpm au-dessus de la borne haute (sans pénalité jusqu'à ${HR_OVER_TOL_BPM} bpm, score nul à +${HR_OVER_ZERO_BPM} bpm).`;
      }
      return hr.pctTimeInTargetZone != null
        ? `${hr.pctTimeInTargetZone}% du temps dans la zone de FC visée${bandTxt} — FC moyenne ${hr.avgHR} bpm.`
        : `FC moyenne de ${hr.avgHR} bpm${bandTxt}.`;
    }
    case 'drift': {
      const cd = record.cardiacDrift;
      if (!cd || cd.driftPct == null) return null;
      const detail = `(${cd.driftPct > 0 ? '+' : ''}${cd.driftPct}% entre les deux moitiés — ${cd.firstHalfHR} puis ${cd.secondHalfHR} bpm)`;
      return cd.narrative ? `${cd.narrative} ${detail}` : `Dérive cardiaque ${detail}.`;
    }
    case 'regularity': {
      const r = record.regularity;
      if (!r || r.maxEcartSecKm == null) return null;
      return `Écart maximal de ${r.maxEcartSecKm}s/km entre tes répétitions${r.label ? ' — ' + r.label : ''}.`;
    }
    case 'structure': {
      const st = record.structure;
      if (!st || st.plannedMainReps == null) return null;
      return (st.actualMainReps >= st.plannedMainReps)
        ? `Toutes les répétitions prévues ont été réalisées (${st.actualMainReps}/${st.plannedMainReps}).`
        : `${st.plannedMainReps - (st.actualMainReps || 0)} répétition(s) manquante(s) sur ${st.plannedMainReps} prévues.`;
    }
    case 'dplus': {
      const t = record.trail;
      if (!t || t.plannedDPlusM == null || t.actualDPlusM == null) return null;
      const diff = Math.round(t.actualDPlusM - t.plannedDPlusM);
      if (Math.abs(t.deltaPct ?? 0) <= 10) return `Dénivelé quasi conforme (${Math.round(t.plannedDPlusM)} m visés, ${Math.round(t.actualDPlusM)} m réalisés).`;
      return diff > 0
        ? `${diff} m de D+ en plus par rapport à la cible (${Math.round(t.plannedDPlusM)} m visés → ${Math.round(t.actualDPlusM)} m réalisés).`
        : `${Math.abs(diff)} m de D+ en moins par rapport à la cible (${Math.round(t.plannedDPlusM)} m visés → ${Math.round(t.actualDPlusM)} m réalisés).`;
    }
    default: return null;
  }
}

function buildScoreBreakdownHtml(record) {
  const bd = record.scoreBreakdown;
  if (!bd) {
    return `<div class="analysis-modal-header"><div class="analysis-modal-title">Comprendre votre score</div></div>
      <div class="analysis-commentary">Détail indisponible pour cette analyse plus ancienne — cliquez sur « 🔄 Recalculer » dans la fiche d'analyse pour l'obtenir.</div>`;
  }
  const { components, weights } = bd;
  const rows = Object.entries(weights).map(([key, w]) => {
    const label = SCORE_COMPONENT_LABELS[key] || key;
    const v = components[key];
    const pct = Math.round(w * 100);
    if (v == null) {
      return `<div class="score-breakdown-row score-breakdown-row--excluded">
        <div class="score-breakdown-row-header">
          <div class="score-breakdown-label">${label}</div>
          <div class="score-breakdown-value">Non applicable à cette séance</div>
        </div>
      </div>`;
    }
    const narrative = componentNarrative(key, record);
    return `<div class="score-breakdown-row">
      <div class="score-breakdown-row-header">
        <div class="score-breakdown-label">${label} <span class="score-breakdown-weight">(pondération ${pct}%)</span></div>
        <div class="score-breakdown-value"><strong>${Math.round(v)}%</strong></div>
      </div>
      ${narrative ? `<div class="score-breakdown-narrative">${narrative}</div>` : ''}
    </div>`;
  }).join('');

  let scoreSum = 0, scoreW = 0;
  Object.entries(weights).forEach(([key, w]) => {
    const v = components[key];
    if (v == null) return;
    scoreSum += v * w; scoreW += w;
  });
  const usedPct = Math.round(scoreW * 100);

  return `
    <div class="analysis-modal-header">
      <div class="analysis-modal-title">Comprendre votre score</div>
      <div class="analysis-modal-score">Séance type ${sessionTypeLabel(record.sessionTypeKey)} — ${record.verdict.emoji} <strong>${analysisScoreText(record)}</strong></div>
    </div>
    <div class="analysis-commentary">Chaque composante de la séance obtient un score de 0 à 100%, selon son écart à ce qui était prévu. Le score final est leur moyenne pondérée — seules les composantes applicables à ce type de séance comptent (pondérations totales utilisées ici : ${usedPct}%).</div>
    <div class="score-breakdown-list">${rows}</div>
    <div class="analysis-climb-note">Une composante à 100% est parfaitement conforme à la cible ; le score baisse progressivement au-delà d'une tolérance propre à chaque composante (ex : ±10s/km pour l'allure), jusqu'à 0% au-delà d'un écart jugé très important.</div>`;
}

function openScoreBreakdownModal(record) {
  const existing = document.getElementById('score-breakdown-modal');
  if (existing) existing.remove();
  const modal = document.createElement('div');
  modal.id = 'score-breakdown-modal';
  modal.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.55);backdrop-filter:blur(4px);';
  modal.innerHTML = `
    <div style="position:relative;width:100%;max-width:520px;max-height:88vh;">
      <button id="score-breakdown-close-x" class="analysis-modal-close-x" title="Fermer" aria-label="Fermer">&times;</button>
      <div class="analysis-modal-scroll" style="background:var(--bg-white);border:1px solid var(--border);border-radius:16px;padding:20px 22px 18px;max-height:88vh;overflow-y:auto;overscroll-behavior:contain;box-shadow:0 24px 60px rgba(0,0,0,.25);">
        ${buildScoreBreakdownHtml(record)}
        <div style="display:flex;gap:10px;margin-top:16px">
          <button id="score-breakdown-close" class="btn-analysis-close-modal">Fermer</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);
  const close = () => { modal.remove(); document.removeEventListener('keydown', escHandler); };
  function escHandler(e) { if (e.key === 'Escape') close(); }
  modal.querySelector('#score-breakdown-close').addEventListener('click', close);
  modal.querySelector('#score-breakdown-close-x').addEventListener('click', close);
  attachBackdropClose(modal, close);
  document.addEventListener('keydown', escHandler);
}

// Profil altimetrique de la course, dans la modale d'analyse (seances trail
// avec D+ annonce uniquement — cf. gabarit dans buildAnalysisModalHtml).
// Meme source/lissage que renderElevationProfile (app.js, carte d'activite),
// dupliquee ici car cette modale n'a pas de canevas "route" partage.
let _analysisElevationChart = null;
// Recupere la trace GPS/elevation d'une activite - factorise car reutilisee a
// la fois par le profil altimetrique global (renderAnalysisElevationChart) et
// le panneau "Focus montees" (initClimbFocusPanel), pour un seul appel reseau
// meme quand les deux sont affiches dans la meme modale.
async function loadAnalysisActivityElevation(activityId) {
  try {
    const res = await fetch(`/api/activity/${activityId}/gps`);
    const { elevation } = await res.json();
    return (Array.isArray(elevation) && elevation.length >= 2) ? elevation : null;
  } catch (e) { console.error('loadAnalysisActivityElevation:', e); return null; }
}
function renderAnalysisElevationChart(elevation, refAscentM) {
  const canvas = document.getElementById('analysis-elevation-chart');
  if (!canvas) return;
  if (_analysisElevationChart) { _analysisElevationChart.destroy(); _analysisElevationChart = null; }
  try {
    if (!canvas.isConnected) return;
    const labels = elevation.map(p => p.distKm.toFixed(2));
    const rawAlt = elevation.map(p => p.alt);
    const WINDOW = 5;
    const half = Math.floor(WINDOW / 2);
    const data = rawAlt.map((_, i) => {
      const start = Math.max(0, i - half), end = Math.min(rawAlt.length, i + half + 1);
      const slice = rawAlt.slice(start, end);
      return slice.reduce((a, b) => a + b, 0) / slice.length;
    });
    const base = chartOptions();
    _analysisElevationChart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { labels, datasets: [{ data, borderColor: '#60a5fa', backgroundColor: 'rgba(96,165,250,0.18)', fill: true, pointRadius: 0, borderWidth: 2, cubicInterpolationMode: 'monotone' }] },
      options: {
        ...base,
        plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, displayColors: false,
          callbacks: elevationTooltipCallbacks(elevation.map(p => p.distKm), data, refAscentM) } },
        scales: { ...base.scales, x: { ...base.scales.x, ticks: { ...base.scales.x.ticks, maxTicksLimit: 6 } } },
      }
    });
  } catch (e) { console.error('renderAnalysisElevationChart:', e); }
}


// ─── Déroulé par km : un bloc de même largeur par km, hauteur = vitesse, détail au survol ───────────────
function computeKmSplits(elevation, refAscentM) {
  const n = elevation.length;
  if (n < 2) return [];
  const total = elevation[n - 1].distKm;
  const interp = (km, key) => {
    let i = 1;
    while (i < n - 1 && elevation[i].distKm < km) i++;
    const a = elevation[i - 1], b = elevation[i];
    if (a[key] == null || b[key] == null) return null;
    const span = b.distKm - a.distKm;
    const f = span > 0 ? Math.max(0, Math.min(1, (km - a.distKm) / span)) : 0;
    return a[key] + (b[key] - a[key]) * f;
  };
  // D+ brut de toute la trace -> facteur pour retomber sur le D+ officiel de l'activite (cf. elevationTooltipCallbacks)
  let rawUp = 0;
  for (let i = 1; i < n; i++) rawUp += Math.max(0, elevation[i].alt - elevation[i - 1].alt);
  const k = (refAscentM > 0 && rawUp > 0) ? refAscentM / rawUp : 1;
  const out = [];
  for (let km = 0; km < total; km++) {
    const from = km, to = Math.min(km + 1, total);
    if (to - from < 0.05) continue;
    const inside = elevation.filter(p => p.distKm > from && p.distKm < to);
    const seg = [{ ...elevation[0], distKm: from, sec: interp(from, 'sec'), movingSec: interp(from, 'movingSec'), alt: interp(from, 'alt') }, ...inside,
      { ...elevation[n - 1], distKm: to, sec: interp(to, 'sec'), movingSec: interp(to, 'movingSec'), alt: interp(to, 'alt') }];
    let up = 0, down = 0;
    for (let i = 1; i < seg.length; i++) { const d = seg[i].alt - seg[i - 1].alt; if (d > 0) up += d; else down -= d; }
    const sec = (seg[0].sec != null && seg[seg.length - 1].sec != null) ? seg[seg.length - 1].sec - seg[0].sec : null;
    const lenKm = to - from;
    const hrs = seg.map(p => p.hr).filter(h => h != null);
    const gaps = seg.map(p => p.gapMps).filter(g => g > 0);
    const agg = aggregateIntervals(seg);
    out.push({
      km: km + 1, lenKm, sec,
      paceSecKm: sec != null ? Math.round(sec / lenKm) : null,
      gapSecKm: gaps.length ? Math.round(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)) : null,
      up: Math.round(up * k), down: Math.round(down * k),
      gradePct: Math.round(((seg[seg.length - 1].alt - seg[0].alt) / (lenKm * 1000)) * 1000) / 10,
      hr: hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null,
      stoppedSec: agg.hasTime ? Math.round(agg.still + agg.crawl) : null,
      cumSec: seg[seg.length - 1].sec,
    });
  }
  return out;
}

let _kmTip = null;
/** Section « Foulée » de l'analyse détaillée : cadence, longueur de pas, contact au sol… d'après la trace Garmin. */
function renderStrideSection(series) {
  const host = document.getElementById('analysis-stride-host');
  if (!host || typeof FreeAnalysis === 'undefined' || !FreeAnalysis.computeTechniqueFromSeries) return;
  const t = FreeAnalysis.computeTechniqueFromSeries(series);
  if (!t) return;
  const num = v => String(v).replace('.', ',');
  const parts = [];
  if (t.cadence) parts.push(`cadence <strong>${t.cadence.avg}</strong> pas/min (${t.cadence.first} → ${t.cadence.last})`);
  if (t.stride) parts.push(`foulée <strong>${num((t.stride.avgCm / 100).toFixed(2))} m</strong>${t.stride.first != null ? ` (${num((t.stride.first / 100).toFixed(2))} → ${num((t.stride.last / 100).toFixed(2))})` : ''}`);
  if (t.gct) parts.push(`contact au sol <strong>${t.gct.avg} ms</strong>`);
  if (t.vo) parts.push(`oscillation <strong>${num(t.vo.avgCm)} cm</strong>${t.vr ? ` · ratio ${num(t.vr.avg)} %` : ''}`);
  const fat = t.fatigue && t.fatigue.length ? ` Signes de fatigue en fin de sortie : ${t.fatigue.join(' ; ')}.` : ' Foulée stable du début à la fin.';
  host.innerHTML = `<div class="analysis-climb-note analysis-stride-line"><strong>Foulée</strong> — ${parts.join(' · ')}.${fat}</div>`;
}

function renderKmBars(elevation, record) {
  const host = document.getElementById('analysis-km-bars');
  if (!host || !elevation) return;
  const splits = computeKmSplits(elevation, record.activitySnapshot?.elevationGain).filter(x => x.paceSecKm);
  if (splits.length < 2) return; // trace trop pauvre : on garde l'ancienne barre
  const speeds = splits.map(x => 1 / x.paceSecKm);
  const minS = Math.min(...speeds), maxS = Math.max(...speeds);
  const colorFor = g => g >= CLIMB_GRADE_PCT ? '#fb923c' : g <= -CLIMB_GRADE_PCT ? '#38bdf8' : '#3b82f6';
  const step = splits.length > 30 ? 5 : splits.length > 12 ? 2 : 1;
  host.innerHTML = `
    <div class="km-bars">${splits.map((x, i) => {
      const h = maxS > minS ? 22 + ((1 / x.paceSecKm - minS) / (maxS - minS)) * 78 : 60;
      return `<div class="km-col" data-i="${i}"><div class="km-bar" style="height:${h}%;background:${colorFor(x.gradePct)}"></div></div>`;
    }).join('')}</div>
    <div class="km-ticks">${splits.map(x => `<span>${(x.km === 1 || x.km % step === 0) ? x.km : ''}</span>`).join('')}</div>
    <div class="analysis-timeline-legend">
      <span class="analysis-timeline-legend-item"><span class="analysis-timeline-dot" style="background:#fb923c"></span>Km en montée</span>
      <span class="analysis-timeline-legend-item"><span class="analysis-timeline-dot" style="background:#3b82f6"></span>Plat</span>
      <span class="analysis-timeline-legend-item"><span class="analysis-timeline-dot" style="background:#38bdf8"></span>Km en descente</span>
      <span class="analysis-timeline-legend-item">· plus la barre est haute, plus le km est rapide</span>
    </div>`;
  const hide = () => { if (_kmTip) { _kmTip.remove(); _kmTip = null; } };
  const f1 = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1).replace('.', ',') + ' %';
  host.querySelectorAll('.km-col').forEach(col => {
    const x = splits[Number(col.dataset.i)];
    const show = ev => {
      if (!_kmTip) { _kmTip = document.createElement('div'); _kmTip.className = 'km-tip'; document.body.appendChild(_kmTip); }
      const row = (l, v) => v == null ? '' : `<div class="km-tip-row"><span>${l}</span><strong>${v}</strong></div>`;
      _kmTip.innerHTML = `
        <div class="km-tip-title">Km ${x.km}${x.lenKm < 0.95 ? ` <small>(dernier tronçon · ${(x.lenKm * 1000).toFixed(0)} m)</small>` : ''}</div>
        ${row('Temps', fmtDuration(Math.round(x.sec)))}
        ${row('Allure', fmtPace(x.paceSecKm) + '/km')}
        ${x.gapSecKm && Math.abs(x.gapSecKm - x.paceSecKm) >= 5 ? row('Allure ajustée (GAP)', fmtPace(x.gapSecKm) + '/km') : ''}
        ${row('Dénivelé', `<span class="km-up">▲ ${x.up} m</span> &nbsp; <span class="km-down">▼ ${x.down} m</span>`)}
        ${row('Pente moyenne', f1(x.gradePct))}
        ${row('FC moyenne', x.hr ? x.hr + ' bpm' : null)}
        ${x.stoppedSec >= 15 ? row('À l\'arrêt', fmtStepMin(x.stoppedSec)) : ''}
        ${row('Cumulé', x.cumSec != null ? fmtDuration(Math.round(x.cumSec)) : null)}`;
      const r = _kmTip.getBoundingClientRect();
      let left = ev.clientX + 16, top = ev.clientY - r.height - 12;
      if (left + r.width > window.innerWidth - 8) left = ev.clientX - r.width - 16;
      if (top < 8) top = ev.clientY + 18;
      _kmTip.style.left = left + 'px'; _kmTip.style.top = top + 'px';
    };
    col.addEventListener('mouseenter', show);
    col.addEventListener('mousemove', show);
    col.addEventListener('mouseleave', hide);
  });
}

// ─── Focus montées : panneau navigable, une carte par montée détectée ─────
// (façon "Montée X of Y" de Garmin Connect) - liste des montées dans
// climb.climbs (computeGradeSegments), profil/survol construits ici à partir
// de la trace GPS complète déjà chargée pour le profil altimétrique global.
let _analysisClimbChart = null;
let _climbFocusState = null; // { elevation, lists: { up, down }, kind, index }

function initClimbFocusPanel(elevation, climbs, descents) {
  const container = document.getElementById('analysis-climb-focus');
  const lists = { up: climbs || [], down: descents || [] };
  if (!container || (!lists.up.length && !lists.down.length)) return;
  _climbFocusState = { elevation, lists, kind: lists.up.length ? 'up' : 'down', index: 0 };
  renderClimbFocusCard();
  const prevBtn = document.getElementById('climb-focus-prev');
  const nextBtn = document.getElementById('climb-focus-next');
  if (prevBtn) prevBtn.addEventListener('click', () => stepClimbFocus(-1));
  if (nextBtn) nextBtn.addEventListener('click', () => stepClimbFocus(1));
  ['up', 'down'].forEach(k => {
    const tab = document.getElementById('climb-focus-tab-' + k);
    if (!tab) return;
    tab.disabled = !lists[k].length;
    tab.addEventListener('click', () => { if (!lists[k].length || _climbFocusState.kind === k) return; _climbFocusState.kind = k; _climbFocusState.index = 0; renderClimbFocusCard(); });
  });
}

function stepClimbFocus(delta) {
  if (!_climbFocusState) return;
  const list = _climbFocusState.lists[_climbFocusState.kind];
  const next = Math.max(0, Math.min(list.length - 1, _climbFocusState.index + delta));
  if (next === _climbFocusState.index) return;
  _climbFocusState.index = next;
  renderClimbFocusCard();
}

function renderClimbFocusCard() {
  if (!_climbFocusState) return;
  const { elevation, lists, kind, index } = _climbFocusState;
  const list = lists[kind];
  const c = list[index];
  if (!c) return;
  const isUp = kind === 'up';
  const titleEl = document.getElementById('climb-focus-title');
  const prevBtn = document.getElementById('climb-focus-prev');
  const nextBtn = document.getElementById('climb-focus-next');
  if (titleEl) titleEl.textContent = `${isUp ? 'Montée' : 'Descente'} ${index + 1} / ${list.length}`;
  if (prevBtn) prevBtn.disabled = index === 0;
  if (nextBtn) nextBtn.disabled = index === list.length - 1;
  ['up', 'down'].forEach(k => document.getElementById('climb-focus-tab-' + k)?.classList.toggle('active', k === kind));
  const setStat = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  const sign = v => (v >= 0 ? '+' : '') + v;
  setStat('climb-focus-avg', `${sign(c.avgGradePct)}%`);
  setStat('climb-focus-max', `${sign(c.maxGradePct)}%`);
  setStat('climb-focus-vert-label', isUp ? 'Ascension' : 'Descente');
  setStat('climb-focus-ascent', isUp ? `${c.ascentM} m` : `${c.descentM} m`);
  setStat('climb-focus-dist', c.distM >= 1000 ? `${(c.distM / 1000).toFixed(2)} km` : `${c.distM} m`);
  setStat('climb-focus-time', c.timeSec != null ? fmtDuration(c.timeSec) : '—');
  setStat('climb-focus-stop', c.stoppedSec != null ? (c.stoppedSec >= 15 ? fmtStepMin(c.stoppedSec) : 'aucun') : '—');
  setStat('climb-focus-pace', c.paceMovingSecKm ? `${fmtPace(c.paceMovingSecKm)}/km` : '—');
  setStat('climb-focus-vam-label', isUp ? 'VAM' : 'Vitesse de descente');
  setStat('climb-focus-vam', c.vertMh ? `${c.vertMh} m/h` : '—');
  setStat('climb-focus-hr', c.hr ? `${c.hr} bpm` : '—');
  setStat('climb-focus-walk', c.walkPct != null ? `${c.walkPct}% marché` : '—');
  const notesEl = document.getElementById('climb-focus-notes');
  if (notesEl) {
    const icon = { warn: '⚠️', good: '✅', info: 'ℹ️' };
    notesEl.innerHTML = (c.notes && c.notes.length)
      ? c.notes.map(n => `<li class="climb-note climb-note--${n.tone}">${icon[n.tone] || ''} ${n.text}</li>`).join('')
      : (c.timeSec != null ? '<li class="climb-note climb-note--info">Rien d\'anormal à signaler sur cette section.</li>' : '');
  }
  renderClimbFocusChart(elevation, c, isUp ? '#fb923c' : '#38bdf8', isUp ? 'rgba(251,146,60,0.18)' : 'rgba(56,189,248,0.18)');
}

// Pente locale par point (fenetre glissante ~30m, plus fine que les tronçons
// de 50m de computeGradeSegments) affichee au survol - meme principe que la
// vue "Montée détails" de Garmin Connect.
const CLIMB_FOCUS_GRADE_WINDOW_M = 30;
function renderClimbFocusChart(elevation, climb, color = '#fb923c', fillColor = 'rgba(251,146,60,0.18)') {
  const canvas = document.getElementById('climb-focus-chart');
  if (!canvas) return;
  if (_analysisClimbChart) { _analysisClimbChart.destroy(); _analysisClimbChart = null; }
  try {
    if (!canvas.isConnected) return;
    // Marge de contexte avant/apres la montee (pour voir son amorce et sa
    // fin), plafonnee pour ne pas noyer une montee courte dans du plat.
    const marginKm = Math.min(0.15, (climb.endDistKm - climb.startDistKm) * 0.25);
    const pts = elevation.filter(p => p.distKm >= climb.startDistKm - marginKm && p.distKm <= climb.endDistKm + marginKm);
    if (pts.length < 2) return;
    const labels = pts.map(p => p.distKm.toFixed(2));
    const alt = pts.map(p => p.alt);
    // Les points de la trace sont espaces de plusieurs dizaines de metres : on elargit la fenetre voisin par
    // voisin jusqu'a couvrir au moins CLIMB_FOCUS_GRADE_WINDOW_M, sinon la pente tombait a 0 % partout.
    const grades = pts.map((p, i) => {
      let lo = i, hi = i;
      while ((lo > 0 || hi < pts.length - 1) && (pts[hi].distKm - pts[lo].distKm) * 1000 < CLIMB_FOCUS_GRADE_WINDOW_M) {
        if (lo > 0) lo--;
        if (hi < pts.length - 1 && (pts[hi].distKm - pts[lo].distKm) * 1000 < CLIMB_FOCUS_GRADE_WINDOW_M) hi++;
      }
      const dM = (pts[hi].distKm - pts[lo].distKm) * 1000;
      return dM > 3 ? ((pts[hi].alt - pts[lo].alt) / dM) * 100 : 0;
    });
    const base = chartOptions();
    _analysisClimbChart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { labels, datasets: [{ data: alt, borderColor: color, backgroundColor: fillColor, fill: true, pointRadius: 0, borderWidth: 2, cubicInterpolationMode: 'monotone' }] },
      options: {
        ...base,
        plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, displayColors: false,
          callbacks: {
            title: (items) => `${items[0].label} km`,
            label: (item) => `${Math.round(item.raw)} m · pente ${grades[item.dataIndex] >= 0 ? '+' : ''}${grades[item.dataIndex].toFixed(1)}%`,
          } } },
        scales: { ...base.scales, x: { ...base.scales.x, ticks: { ...base.scales.x.ticks, maxTicksLimit: 6 } } },
      }
    });
  } catch (e) { console.error('renderClimbFocusChart:', e); }
}

// Recalcule une analyse existante avec le moteur actuel (utile apres une
// evolution du moteur, ou si le profil/VO2max de l'utilisateur a change
// depuis la liaison initiale) — reutilise les instantanes stockes (seance +
// activite), pas besoin de re-choisir quoi que ce soit.
async function recalculateAnalysis(record) {
  try {
    const week = { _id: record.planKey.weekId, weekDate: record.sessionSnapshot.weekDate };
    const session = { ...record.sessionSnapshot, trainingIndex: record.planKey.trainingIndex };
    const activity = { id: record.activityId, ...record.activitySnapshot };
    const fresh = await buildSessionAnalysis(session, week, activity);
    const resp = await fetch('/api/session-analyses/' + record.id, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fresh),
    });
    const body = await resp.json();
    if (!resp.ok) { if (typeof showToast === 'function') showToast(body.error || 'Erreur de recalcul', 'error'); return; }
    await loadAnalysisIndex();
    if (typeof renderSessionList === 'function' && campusState.selectedWeekIdx > -1) renderSessionList(campusState.selectedWeekIdx);
    openAnalysisModal(body.analysis);
    if (typeof showToast === 'function') showToast('Analyse recalculée', 'success');
  } catch (e) {
    console.error('recalculateAnalysis:', e);
    if (typeof showToast === 'function') showToast('Erreur pendant le recalcul', 'error');
  }
}

async function openStoredAnalysis(id) {
  let record = (_analysisIndex.list || []).find(a => a.id === id);
  if (!record) {
    try {
      const res = await fetch('/api/session-analyses');
      if (res.ok) { _rebuildAnalysisIndex(await res.json()); record = (_analysisIndex.list || []).find(a => a.id === id); }
    } catch (e) {}
  }
  if (!record) { if (typeof showToast === 'function') showToast('Analyse introuvable', 'error'); return; }
  openAnalysisModal(record);
}

async function unlinkAnalysis(id, afterClose) {
  let ok = true;
  if (typeof showConfirmModal === 'function') {
    ok = await showConfirmModal({ title: 'Délier cette activité ?', message: 'L\'analyse sera supprimée. Vous pourrez relier une autre activité à cette séance.', confirmLabel: 'Délier', danger: true });
  }
  if (!ok) return;
  try {
    await fetch('/api/session-analyses/' + id, { method: 'DELETE' });
    await loadAnalysisIndex();
    if (typeof renderSessionList === 'function' && campusState.selectedWeekIdx > -1) renderSessionList(campusState.selectedWeekIdx);
    if (typeof afterClose === 'function') afterClose();
    if (typeof showToast === 'function') showToast('Activité déliée', 'success');
  } catch (e) {
    if (typeof showToast === 'function') showToast('Erreur lors de la déliaison', 'error');
  }
}

// ═══════════════════════════════════════════════════════
// Integration page Activites (badge + bouton, app.js)
// ═══════════════════════════════════════════════════════
function activityAnalysisBadge(activityId) {
  const rec = _analysisIndex.byActivity[String(activityId)];
  return rec ? ` <span class="activity-analysis-badge" title="Séance analysée — clic pour voir">📊</span>` : '';
}

function renderActivityAnalysisButtons(activity) {
  const existing = _analysisIndex.byActivity[String(activity.id)];
  if (existing) {
    return `<button type="button" class="activity-link" id="btn-view-session-analysis" style="cursor:pointer">📊 Voir l'analyse (${analysisScoreText(existing)})</button>`;
  }
  const t = (activity.activityType || '').toLowerCase();
  if (!(t.includes('run') || t.includes('trail'))) return '';
  // _weeksNearDate (pas findWeekForDate) : une activite decalee hors de sa
  // semaine calendaire stricte (cf openActivityLinkPicker) doit quand meme
  // voir apparaitre ce bouton, sinon la marge de rattrapage est invisible.
  if (!_weeksNearDate(activity.date).length) return '';
  return `<button type="button" class="activity-link" id="btn-link-session-analysis" style="cursor:pointer">🔗 Lier à une séance</button>`;
}

function wireActivityAnalysisButtons(activity) {
  const viewBtn = document.getElementById('btn-view-session-analysis');
  if (viewBtn) {
    const existing = _analysisIndex.byActivity[String(activity.id)];
    if (existing) viewBtn.onclick = () => openStoredAnalysis(existing.id);
  }
  const linkBtn = document.getElementById('btn-link-session-analysis');
  if (linkBtn) linkBtn.onclick = () => openActivityLinkPicker(activity);
}
