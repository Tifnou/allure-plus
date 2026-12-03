// ═══════════════════════════════════════════════
// PROFIL DE FOULÉE — page « Foulée »
// ═══════════════════════════════════════════════
// Les calculs vivent côté serveur (gait_profile.js, testé) : cette page ne fait qu'AFFICHER ce que renvoie
// /api/gait/profile. Principes du cahier des charges (AllurePlus_Cahier_des_charges_Analyse_foulee.pdf) :
//  - on compare le coureur à lui-même, par allure ; jamais de note, de diagnostic ni de cible (pas de 180 pas/min) ;
//  - une donnée absente est affichée comme absente (« — »), jamais remplacée par une valeur ;
//  - la confiance de chaque plage est écrite en toutes lettres (pas seulement en couleur) ;
//  - un clic sur une plage ouvre les sorties qui la composent.

let _gait = { days: 90, context: null, grade: null, metric: 'cad', band: null, data: null, timer: null };

const GAIT_CONTEXT_LABELS = { route: 'Route', trail: 'Trail', tapis: 'Tapis' };
const GAIT_GRADE_LABELS = { plat: 'Plat (±2 %)', montee: 'Montée', descente: 'Descente', inconnue: 'Pente inconnue' };
const GAIT_GRADE_ORDER = ['plat', 'montee', 'descente', 'inconnue'];
const GAIT_CONF_LABELS = { insuffisant: 'Insuffisant', provisoire: 'Provisoire', exploitable: 'Exploitable' };
const GAIT_METRICS = {
  cad:    { label: 'Cadence',          unit: 'pas/min', digits: 0 },
  stride: { label: 'Longueur du pas',  unit: 'm',       digits: 2 },
  gct:    { label: 'Contact au sol',   unit: 'ms',      digits: 0 },
  vo:     { label: 'Oscillation',      unit: 'cm',      digits: 1 },
  vr:     { label: 'Rapport vertical', unit: '%',       digits: 1 },
  hr:     { label: 'FC',               unit: 'bpm',     digits: 0 },
  power:  { label: 'Puissance',        unit: 'W',       digits: 0 },
};
const GAIT_TABLE_METRICS = ['cad', 'stride', 'gct', 'vo', 'vr', 'hr', 'power'];

function gaitMmss(sec) {
  const s = Math.round(sec);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function gaitBandLabel(band) { return `${gaitMmss(band)}–${gaitMmss(band + 30)}`; }
function gaitNum(v, digits) {
  return v == null ? '—' : Number(v).toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
function gaitCell(m, key) {
  const def = GAIT_METRICS[key];
  if (!m) return '<span class="gait-na" title="Non fourni par la montre, ou pas assez de données sur cette plage">—</span>';
  const range = m.p10 != null && m.p90 != null
    ? `<small>${gaitNum(m.p10, def.digits)} – ${gaitNum(m.p90, def.digits)}</small>` : '';
  return `<span class="gait-val">${gaitNum(m.median, def.digits)}</span>${range}`;
}

async function initGaitPage() {
  clearTimeout(_gait.timer);
  await gaitLoad();
}

async function gaitLoad(refresh) {
  const box = el('gait-content');
  if (!box) return;
  if (!_gait.data) box.innerHTML = '<div class="table-loading">Chargement…</div>';
  try {
    const r = await fetch(`${API}/api/gait/profile?days=${_gait.days}${refresh ? '&refresh=1' : ''}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const next = await r.json();
    const prev = _gait.data;
    _gait.data = next;
    // Sondage pendant le calcul : on ne reconstruit pas toute la page toutes les 3 s (elle sautait, le défilement
    // et la sélection se perdaient). Si seul l'avancement change, on met à jour le bandeau sur place ; si le profil
    // a changé, on re-rend en conservant la position de défilement.
    if (!refresh && prev && prev.status === 'computing' && next.status === 'computing' && el('gait-busy-text')) {
      if (JSON.stringify(prev.profile) === JSON.stringify(next.profile)) {
        el('gait-busy-text').textContent = gaitBusyText(next.progress);
        gaitSchedulePoll();
        return;
      }
    }
  } catch (e) {
    box.innerHTML = '<div class="card gait-card"><p class="gait-note">Impossible de charger le profil de foulée pour le moment. Réessayez dans un instant.</p></div>';
    return;
  }
  const scroller = box.closest('.app-content') || document.scrollingElement;
  const top = scroller ? scroller.scrollTop : 0;
  gaitRender();
  if (scroller) scroller.scrollTop = top;
  gaitSchedulePoll();
}

// le calcul initial tourne en arrière-plan côté serveur : on se remet à jour tant qu'il n'est pas fini
function gaitSchedulePoll() {
  clearTimeout(_gait.timer);
  if (_gait.data && _gait.data.status === 'computing') {
    _gait.timer = setTimeout(() => {
      if (el('page-gait')?.classList.contains('active')) gaitLoad();
    }, 3000);
  }
}

function gaitBusyText(progress) {
  const { done, total } = progress;
  return `Analyse de vos sorties en cours (${done} / ${total}). Le premier calcul lit la série détaillée de chaque sortie chez Garmin : il peut prendre une minute, les résultats se complètent au fur et à mesure.`;
}

// Choisit un contexte / terrain valide parmi ce que contiennent les données.
function gaitEnsureSelection() {
  const ctxs = _gait.data.profile.contexts || {};
  const available = Object.keys(ctxs);
  if (!available.length) { _gait.context = null; _gait.grade = null; return; }
  if (!_gait.context || !ctxs[_gait.context]) {
    // route d'abord (le plus courant), sinon ce qu'on a
    _gait.context = ['route', 'trail', 'tapis'].find(c => ctxs[c]) || available[0];
  }
  const grades = GAIT_GRADE_ORDER.filter(g => ctxs[_gait.context][g]);
  if (!_gait.grade || !ctxs[_gait.context][_gait.grade]) _gait.grade = grades[0] || null;
}

function gaitSetDays(d) { _gait.days = d; _gait.band = null; _gait.data = null; gaitLoad(); }
function gaitSetContext(c) { _gait.context = c; _gait.grade = null; _gait.band = null; gaitRender(); }
function gaitSetGrade(g) { _gait.grade = g; _gait.band = null; gaitRender(); }
function gaitSetMetric(m) { _gait.metric = m; gaitRender(); }
function gaitSelectBand(b) { _gait.band = _gait.band === b ? null : b; gaitRender(); }

function gaitPills(items, active, handler) {
  return `<div class="filter-pills gait-pills">${items.map(([key, label]) =>
    `<button type="button" class="filter-pill${String(key) === String(active) ? ' active' : ''}" onclick="${handler}('${key}')">${label}</button>`
  ).join('')}</div>`;
}

function gaitRender() {
  const box = el('gait-content');
  const d = _gait.data;
  if (!box || !d) return;
  gaitEnsureSelection();
  const ctxs = d.profile.contexts || {};
  const ctxKeys = ['route', 'trail', 'tapis'].filter(c => ctxs[c]);

  // ── bandeau d'état : ce qui est analysé, ce qui manque ──
  const notes = [];
  if (d.status === 'computing') {
    notes.push(`<div class="gait-banner gait-banner--busy" role="status" id="gait-busy-text">${gaitBusyText(d.progress)}</div>`);
  }
  if (d.truncated) notes.push('<div class="gait-banner">La liste Garmin ne remonte pas jusqu’au début de la période : les sorties les plus anciennes ne sont pas prises en compte.</div>');
  if (d.failed > 0) notes.push(`<div class="gait-banner">${d.failed} sortie(s) n’ont pas pu être lues chez Garmin ; elles seront retentées au prochain lancement.</div>`);
  if (d.profile.quality.noDynamics > 0) notes.push(`<div class="gait-banner">${d.profile.quality.noDynamics} sortie(s) sans données de dynamique de course (cadence absente) : ignorées, jamais comptées comme des zéros.</div>`);
  if (d.profile.quality.flaggedActivities > 0) notes.push(`<div class="gait-banner">${d.profile.quality.flaggedActivities} sortie(s) présentent un écart persistant entre cadence × longueur du pas et la vitesse mesurée : à vérifier (capteur, GPS). Les valeurs ne sont pas corrigées.</div>`);

  const controls = `
    <div class="gait-controls">
      <div class="gait-control"><span class="gait-control-label">Période</span>${gaitPills([[90, '90 jours'], [180, '6 mois'], [365, '12 mois']], _gait.days, 'gaitSetDays')}</div>
      ${ctxKeys.length ? `<div class="gait-control"><span class="gait-control-label">Contexte</span>${gaitPills(ctxKeys.map(c => [c, GAIT_CONTEXT_LABELS[c]]), _gait.context, 'gaitSetContext')}</div>` : ''}
      ${_gait.context ? `<div class="gait-control"><span class="gait-control-label">Terrain</span>${gaitPills(GAIT_GRADE_ORDER.filter(g => ctxs[_gait.context][g]).map(g => [g, GAIT_GRADE_LABELS[g]]), _gait.grade, 'gaitSetGrade')}</div>` : ''}
    </div>`;

  // ── pas de données exploitables ──
  const sel = _gait.context && _gait.grade ? ctxs[_gait.context][_gait.grade] : null;
  if (!sel) {
    const empty = d.status === 'computing'
      ? ''
      : `<div class="card gait-card"><p class="gait-note"><strong>Pas encore de profil.</strong> Sur ${d.days} jours, ${d.analysed} sortie(s) de course ont fourni des mesures de cadence exploitables sur ${d.eligible} sortie(s) de course. Il faut une montre qui enregistre la dynamique de course (cadence, longueur de pas…) et des portions courues à allure régulière.</p></div>`;
    box.innerHTML = notes.join('') + controls + empty + gaitMethodCard();
    return;
  }

  // ── graphique + tableau ──
  const bands = sel.bands;
  const chart = gaitChartSvg(bands);
  const metricPills = gaitPills(Object.entries(GAIT_METRICS).filter(([k]) => bands.some(b => b[k])).map(([k, v]) => [k, v.label]), _gait.metric, 'gaitSetMetric');

  const rows = bands.map(b => `
    <tr class="gait-row${_gait.band === b.band ? ' is-selected' : ''}" tabindex="0" onclick="gaitSelectBand(${b.band})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();gaitSelectBand(${b.band});}" title="Voir les sorties de cette plage">
      <th scope="row">${gaitBandLabel(b.band)} <small>/km</small></th>
      <td class="gait-n">${b.sessions}</td>
      <td class="gait-n">${gaitNum(b.minutes, 0)}</td>
      <td><span class="gait-conf gait-conf--${b.confidence}">${GAIT_CONF_LABELS[b.confidence]}</span></td>
      ${GAIT_TABLE_METRICS.map(k => `<td class="gait-n">${gaitCell(b[k], k)}</td>`).join('')}
    </tr>`).join('');

  const selBand = _gait.band != null ? bands.find(b => b.band === _gait.band) : null;
  const contributors = selBand ? `
    <div class="gait-contrib">
      <h3>Sorties de la plage ${gaitBandLabel(selBand.band)} /km</h3>
      <ul>${selBand.contributors.map(c => {
        const dt = c.date ? new Date(String(c.date).replace(' ', 'T')) : null;
        const label = dt && !isNaN(dt) ? dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
        const yr = dt && !isNaN(dt) ? dt.getFullYear() : '';
        return `<li><button type="button" class="gait-link" onclick="openActivityFromId('${c.id}', ${yr || 'null'})">${label}</button> <span>${c.distanceKm != null ? gaitNum(c.distanceKm, 1) + ' km' : ''} · ${gaitNum(c.minutes, 0)} min sur cette plage</span></li>`;
      }).join('')}</ul>
    </div>` : '';

  const dec = sel.decomposition;
  const decomposition = dec ? `
    <div class="card gait-card">
      <h2 class="gait-h2">Comment vous accélérez</h2>
      <p>Entre ${gaitBandLabel(dec.slowBand)} /km et ${gaitBandLabel(dec.fastBand)} /km, votre vitesse augmente d’environ <strong>${gaitNum(dec.speedGainPct, 0)} %</strong> :
      la cadence évolue de <strong>${dec.cadenceChangePct > 0 ? '+' : ''}${gaitNum(dec.cadenceChangePct, 0)} %</strong> et la longueur du pas de <strong>${dec.strideChangePct > 0 ? '+' : ''}${gaitNum(dec.strideChangePct, 0)} %</strong>.
      ${dec.shareFrequencyPct != null ? `Cela correspond à environ <strong>${dec.shareFrequencyPct} %</strong> par la fréquence et <strong>${dec.shareAmplitudePct} %</strong> par l’amplitude.` : 'Les deux effets ne vont pas dans le même sens : aucune répartition n’est calculée.'}</p>
      <p class="gait-note">C’est une description de vos données, pas un défaut ni une cible. Elle repose sur les plages d’allure aux confiances « provisoire » ou « exploitable ».</p>
    </div>` : '';

  box.innerHTML = notes.join('') + controls + `
    <div class="card gait-card">
      <div class="gait-card-head">
        <h2 class="gait-h2">${GAIT_METRICS[_gait.metric].label} selon l’allure</h2>
        ${metricPills}
      </div>
      <p class="gait-note gait-read"><strong>Comment lire ce graphique :</strong> en bas, votre allure (les allures lentes à gauche, les rapides à droite) ; en hauteur, votre valeur habituelle de « ${GAIT_METRICS[_gait.metric].label.toLowerCase()} » à cette allure. Chaque point est la valeur typique de vos sorties à cette allure, la barre verticale et la bande bleue montrent l’écart habituel d’une sortie à l’autre. Si la courbe monte vers la droite, cette mesure augmente quand vous accélérez ; si elle reste plate, elle ne change pas avec l’allure. Un point rond plein est fiable, un point en pointillés repose sur trop peu de sorties.</p>
      ${chart}
      <div class="gait-legend" aria-label="Légende">
        <span><i class="gait-mk gait-mk--exploitable"></i>Exploitable (≥ 10 séances, ≥ 30 min)</span>
        <span><i class="gait-mk gait-mk--provisoire"></i>Provisoire (≥ 5 séances, ≥ 15 min)</span>
        <span><i class="gait-mk gait-mk--insuffisant"></i>Insuffisant : à prendre comme un simple point</span>
        <span><i class="gait-band-sw"></i>Bande P10–P90 (variabilité observée, pas une cible)</span>
      </div>
    </div>
    <div class="card gait-card">
      <h2 class="gait-h2">Détail par plage d’allure</h2>
      <p class="gait-note">Médiane des sorties de la période (chaque sortie compte une fois) et, quand il y a assez de séances, la fourchette P10 – P90. Cliquez sur une ligne pour voir les sorties concernées.</p>
      <div class="gait-table-wrap"><table class="gait-table">
        <thead><tr><th scope="col">Allure</th><th scope="col">Séances</th><th scope="col">Min</th><th scope="col">Confiance</th>
          ${GAIT_TABLE_METRICS.map(k => `<th scope="col">${GAIT_METRICS[k].label}<small>${GAIT_METRICS[k].unit}</small></th>`).join('')}</tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      ${contributors}
    </div>` + decomposition + gaitMethodCard() + `
    <div class="gait-foot"><button type="button" class="gait-link" onclick="gaitLoad(true)">Recalculer depuis Garmin</button></div>`;
}

// Info-bulle des points : un seul élément flottant, rempli depuis _gaitTips (reconstruit à chaque tracé).
let _gaitTips = {};
let _gaitTipEl = null;
function gaitTipEl() {
  if (!_gaitTipEl) { _gaitTipEl = document.createElement('div'); _gaitTipEl.className = 'gait-tip'; _gaitTipEl.setAttribute('role', 'tooltip'); document.body.appendChild(_gaitTipEl); }
  return _gaitTipEl;
}
function gaitShowTip(target) {
  const g = target.closest ? target.closest('.gait-pt') : null;
  if (!g || !_gaitTips[g.dataset.band]) return;
  const el = gaitTipEl();
  el.innerHTML = _gaitTips[g.dataset.band];
  el.classList.add('on');
  const dot = g.querySelector('.gait-svg-dot').getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight, m = 12;
  let left = dot.left + dot.width / 2 - w / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
  let top = dot.top - h - m;
  if (top < 8) top = dot.bottom + m;
  el.style.left = left + 'px'; el.style.top = top + 'px';
}
function gaitHideTip() { if (_gaitTipEl) _gaitTipEl.classList.remove('on'); }
document.addEventListener('mouseover', e => { const g = e.target.closest && e.target.closest('#page-gait .gait-pt'); if (g) gaitShowTip(g); });
document.addEventListener('mouseout', e => { const g = e.target.closest && e.target.closest('#page-gait .gait-pt'); if (g && !(e.relatedTarget && g.contains(e.relatedTarget))) gaitHideTip(); });
window.addEventListener('scroll', gaitHideTip, true);

// Courbe cadence / allure (SVG maison : pas de dépendance). Axe X = allure (lent → rapide de gauche à droite).
function gaitChartSvg(bands) {
  const key = _gait.metric;
  const def = GAIT_METRICS[key];
  _gaitTips = {};
  const pts = bands.filter(b => b[key]);
  if (!pts.length) return '<p class="gait-note">Cette mesure n’est pas fournie par votre montre sur cette période.</p>';

  const W = 760, H = 300, L = 54, R = 16, T = 16, B = 44;
  const xs = bands.map(b => b.band + 15);
  const xMax = Math.max(...xs) + 15, xMin = Math.min(...xs) - 15; // s/km, xMax = plus lent
  const xPos = sec => L + ((xMax - sec) / (xMax - xMin || 1)) * (W - L - R); // lent (grand s/km) à gauche
  const lows = pts.map(b => b[key].p10 != null ? b[key].p10 : b[key].median);
  const highs = pts.map(b => b[key].p90 != null ? b[key].p90 : b[key].median);
  let yMin = Math.min(...lows), yMax = Math.max(...highs);
  const pad = (yMax - yMin) * 0.2 || Math.max(1, yMax * 0.03);
  yMin -= pad; yMax += pad;
  const yPos = v => T + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - T - B);

  // graduations
  const xTicks = bands.map(b => b.band).filter((_, i, a) => a.length <= 8 || i % 2 === 0);
  const yTicks = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4);

  // bande P10–P90 : on relie les plages consécutives qui ont une fourchette
  const withBand = pts.filter(b => b[key].p10 != null && b[key].p90 != null);
  let bandPath = '';
  if (withBand.length >= 2) {
    const up = withBand.map(b => `${xPos(b.band + 15).toFixed(1)},${yPos(b[key].p90).toFixed(1)}`);
    const dn = withBand.slice().reverse().map(b => `${xPos(b.band + 15).toFixed(1)},${yPos(b[key].p10).toFixed(1)}`);
    bandPath = `<polygon class="gait-svg-band" points="${up.concat(dn).join(' ')}"/>`;
  }
  const solid = pts.filter(b => b.confidence !== 'insuffisant');
  const line = solid.length >= 2
    ? `<polyline class="gait-svg-line" points="${solid.map(b => `${xPos(b.band + 15).toFixed(1)},${yPos(b[key].median).toFixed(1)}`).join(' ')}"/>` : '';

  const dots = pts.map(b => {
    const x = xPos(b.band + 15), y = yPos(b[key].median);
    const m = b[key];
    const whisker = m.p10 != null && m.p90 != null
      ? `<line class="gait-svg-whisker" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${yPos(m.p10).toFixed(1)}" y2="${yPos(m.p90).toFixed(1)}"/>` : '';
    const conf = GAIT_CONF_LABELS[b.confidence];
    const plain = `${gaitBandLabel(b.band)} /km : ${def.label} ${gaitNum(m.median, def.digits)} ${def.unit}, ${b.sessions} séance(s), confiance ${conf.toLowerCase()}`;
    _gaitTips[b.band] = `
      <div class="gait-tip-head">${gaitBandLabel(b.band)} <small>/km</small></div>
      <div class="gait-tip-big">${gaitNum(m.median, def.digits)} <small>${def.unit}</small></div>
      <div class="gait-tip-sub">${def.label} typique à cette allure</div>
      <dl class="gait-tip-rows">
        ${m.p10 != null ? `<dt>Écart habituel</dt><dd>${gaitNum(m.p10, def.digits)} à ${gaitNum(m.p90, def.digits)} ${def.unit}</dd>` : ''}
        <dt>Sorties</dt><dd>${b.sessions}</dd>
        <dt>Temps couru</dt><dd>${gaitNum(b.minutes, 0)} min</dd>
        <dt>Fiabilité</dt><dd><span class="gait-conf gait-conf--${b.confidence}">${conf}</span></dd>
      </dl>
      <div class="gait-tip-foot">Cliquer pour voir les sorties</div>`;
    return `<g class="gait-pt" data-band="${b.band}">${whisker}<circle class="gait-svg-hit" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="14"/><circle class="gait-svg-dot gait-svg-dot--${b.confidence}${_gait.band === b.band ? ' is-selected' : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${b.confidence === 'exploitable' ? 6 : 5}" tabindex="0" role="button" aria-label="${plain}" onclick="gaitSelectBand(${b.band})" onfocus="gaitShowTip(this)" onblur="gaitHideTip()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();gaitSelectBand(${b.band});}"/></g>`;
  }).join('');

  return `<svg class="gait-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${def.label} selon l’allure">
    ${yTicks.map(v => `<line class="gait-svg-grid" x1="${L}" x2="${W - R}" y1="${yPos(v).toFixed(1)}" y2="${yPos(v).toFixed(1)}"/><text class="gait-svg-tick" x="${L - 8}" y="${(yPos(v) + 4).toFixed(1)}" text-anchor="end">${gaitNum(v, def.digits)}</text>`).join('')}
    ${xTicks.map(b => `<text class="gait-svg-tick" x="${xPos(b + 15).toFixed(1)}" y="${H - B + 20}" text-anchor="middle">${gaitMmss(b)}</text>`).join('')}
    <text class="gait-svg-axis" x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle">Allure (min/km) — plus lent à gauche, plus rapide à droite</text>
    <text class="gait-svg-axis" x="14" y="${(T + H - B) / 2}" text-anchor="middle" transform="rotate(-90 14 ${(T + H - B) / 2})">${def.label} (${def.unit})</text>
    ${bandPath}${line}${dots}
  </svg>`;
}

function gaitMethodCard() {
  return `
    <details class="card gait-card gait-method">
      <summary>Comment lire cette page, et ce qu’elle ne dit pas</summary>
      <ul>
        <li><strong>Vous êtes comparé à vous-même.</strong> Il n’y a pas de cadence « idéale » : une cadence basse, une foulée longue ou un contact au sol élevé ne sont pas, à eux seuls, un défaut ni un risque de blessure démontré.</li>
        <li><strong>Méthode.</strong> La sortie est découpée en fenêtres de 30 secondes ; seules les portions réellement courues, à vitesse stable et bien couvertes par la montre sont gardées (marche, pauses et fenêtres incomplètes sont écartées). Chaque sortie donne une médiane par plage d’allure de 30 s/km, puis on prend la médiane de ces médianes : une longue sortie ne domine pas.</li>
        <li><strong>Terrain.</strong> Le « plat » est limité à ±2 % de pente ; montée, descente, trail et tapis ont chacun leur référence. Une pente inconnue n’entre jamais dans le plat.</li>
        <li><strong>Longueur du pas.</strong> Elle est fournie par la montre à partir de la vitesse et de la cadence : ce n’est pas une mesure indépendante.</li>
        <li><strong>Confiance.</strong> Insuffisant : moins de 5 séances ou 15 min utiles. Provisoire : 5 à 9 séances et au moins 15 min. Exploitable : 10 séances et plus, au moins 30 min. Les bornes P10 – P90 décrivent une variabilité observée, pas une zone à viser.</li>
        <li><strong>Limites.</strong> Une valeur peut varier avec la fatigue, la chaussure, la chaleur, le revêtement ou la précision du capteur. Les seuils de cette page sont des réglages de départ à recalibrer sur de vraies données, pas des seuils médicaux. En cas de douleur nouvelle ou persistante, consultez un professionnel de santé.</li>
      </ul>
    </details>`;
}
