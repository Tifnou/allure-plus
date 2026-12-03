// nutrition.js — page "Nutrition" (carrousel + bibliothèque de recettes) et
// suggestion de repas "veille de séance" (Entraînements, campus.js).
// Données statiques : frontend/data/recipes.json + frontend/images/recipes/
// (catalogue généré une fois depuis 2 fichiers Word — voir CLAUDE.md).

let _nutritionRecipes = null;
let _nutritionCarouselTimer = null;
let _nutritionCarouselIdx = -1;
let _nutritionUsingA = true;

const NUTRITION_PROTEIN_LABELS = {
  poulet: 'Poulet', dinde: 'Dinde', boeuf: 'Bœuf', veau: 'Veau', porc: 'Porc', agneau: 'Agneau',
  jambon: 'Jambon', saumon: 'Saumon', truite: 'Truite', thon: 'Thon', poisson_blanc: 'Poisson blanc',
  crevettes: 'Crevettes', coquillages: 'Coquillages', oeuf: 'Œufs', tofu: 'Tofu',
  legumineuses: 'Légumineuses', fromage: 'Fromage',
};
const NUTRITION_SIDE_LABELS = {
  brocoli: 'Brocolis', epinard: 'Épinards', poivron: 'Poivron', courgette: 'Courgette', aubergine: 'Aubergine',
  tomate: 'Tomate', oignon: 'Oignon', poireau: 'Poireau', carotte: 'Carotte', champignon: 'Champignons',
  chou: 'Chou', asperge: 'Asperges', courge: 'Courge / potiron', concombre: 'Concombre', avocat: 'Avocat',
  radis: 'Radis', betterave: 'Betterave', panais: 'Panais', salade_verte: 'Salade verte', haricots_verts: 'Haricots verts',
  riz: 'Riz', pates: 'Pâtes', quinoa: 'Quinoa', semoule: 'Semoule', patate_douce: 'Patate douce',
  pomme_terre: 'Pomme de terre', polenta: 'Polenta', orge: 'Orge perlé', sarrasin: 'Sarrasin',
  millet: 'Millet', epeautre: 'Petit épeautre', pain: 'Pain', nouilles: 'Nouilles',
  legumineuses_feculent: 'Légumineuses',
};

async function loadNutritionRecipes() {
  if (_nutritionRecipes) return _nutritionRecipes;
  try {
    const res = await fetch('recipes.json');
    _nutritionRecipes = await res.json();
  } catch (e) {
    console.error('loadNutritionRecipes:', e);
    _nutritionRecipes = [];
  }
  return _nutritionRecipes;
}

async function initNutritionPage() {
  renderNutritionStrategy();
  const recipes = await loadNutritionRecipes();
  if (!recipes.length) return;
  nutriStratRenderResult(); // le guide propose des recettes : on le complète une fois la bibliothèque chargée
  startNutritionCarousel(recipes);
  populateNutritionFilters(recipes);
  wireNutritionFilters();
  renderNutritionLibrary();
}

// ─── Carrousel (fondu, meme mecanique que initBgSlideshow, app.js) ─────
function startNutritionCarousel(recipes) {
  const layerA = el('nutri-carousel-a');
  const layerB = el('nutri-carousel-b');
  if (!layerA || !layerB) return;
  clearInterval(_nutritionCarouselTimer);

  function showRandom() {
    let idx = Math.floor(Math.random() * recipes.length);
    if (recipes.length > 1 && idx === _nutritionCarouselIdx) idx = (idx + 1) % recipes.length;
    _nutritionCarouselIdx = idx;
    const r = recipes[idx];
    const bg = r.image ? `url('${r.image}')` : nutritionPlaceholderGradient(r);
    const target = _nutritionUsingA ? layerB : layerA;
    const other = _nutritionUsingA ? layerA : layerB;
    target.style.backgroundImage = bg;
    target.classList.add('active');
    setTimeout(() => other.classList.remove('active'), 100);
    _nutritionUsingA = !_nutritionUsingA;
    renderNutritionCarouselInfo(r);
  }

  showRandom();
  layerA.style.transition = 'none';
  setTimeout(() => { layerA.style.transition = ''; layerB.style.transition = ''; }, 50);
  if (recipes.length > 1) _nutritionCarouselTimer = setInterval(showRandom, 7000);

  const carousel = el('nutri-carousel');
  if (carousel) carousel.onclick = () => {
    const r = recipes[_nutritionCarouselIdx];
    if (r) openRecipeModal(r);
  };
}

function renderNutritionCarouselInfo(recipe) {
  const info = el('nutri-carousel-info');
  if (!info) return;
  info.innerHTML = `
    <div class="nutri-carousel-emojis">${(recipe.emojis || []).join(' ')}</div>
    <div class="nutri-carousel-name">${escapeHtml(recipe.name)}</div>
    <div class="nutri-carousel-cta">Voir la recette →</div>
  `;
}

function nutritionPlaceholderGradient(recipe) {
  return `linear-gradient(135deg, var(--accent-light), var(--bg-hover))`;
}

// ─── Bibliotheque + filtres ─────────────────────────────────────────
function populateNutritionFilters(recipes) {
  const proteinSel = el('nutri-filter-protein');
  const sideSel = el('nutri-filter-side');
  if (!proteinSel || !sideSel || proteinSel.dataset.built) return;
  proteinSel.dataset.built = '1';
  refreshNutritionFilterOptions();
}

// Chaque liste ne propose que les choix qui donnent au moins une recette avec les AUTRES filtres en cours
function refreshNutritionFilterOptions() {
  const proteinSel = el('nutri-filter-protein');
  const sideSel = el('nutri-filter-side');
  if (!proteinSel || !sideSel || !_nutritionRecipes) return;
  const meal = el('nutri-filter-meal')?.value || '';
  const mealOk = r => { if (!meal) return true; const rt = nutriRate(r); return !!rt && rt[meal === 'veille' ? 'veille' : 'apres'].level === 'ideal'; };
  const hasSide = (r, k) => r.vegetableTags.includes(k) || r.starchTags.includes(k);
  const protein = proteinSel.value, side = sideSel.value;
  const fill = (sel, keys, labels, current) => {
    keys.sort((a, b) => (labels[a] || a).localeCompare(labels[b] || b, 'fr'));
    sel.innerHTML = '<option value="">Tous</option>' + keys.map(k => `<option value="${k}">${labels[k] || k}</option>`).join('');
    sel.value = keys.includes(current) ? current : '';
  };
  const forProtein = _nutritionRecipes.filter(r => mealOk(r) && (!side || hasSide(r, side)));
  const forSide = _nutritionRecipes.filter(r => mealOk(r) && (!protein || r.proteinTags.includes(protein)));
  fill(proteinSel, [...new Set(forProtein.flatMap(r => r.proteinTags))], NUTRITION_PROTEIN_LABELS, protein);
  fill(sideSel, [...new Set(forSide.flatMap(r => [...r.vegetableTags, ...r.starchTags]))], NUTRITION_SIDE_LABELS, side);
}

function wireNutritionFilters() {
  const proteinSel = el('nutri-filter-protein');
  const sideSel = el('nutri-filter-side');
  const mealSel = el('nutri-filter-meal');
  const resetBtn = el('nutri-filter-reset');
  if (mealSel && !mealSel.dataset.wired) { mealSel.dataset.wired = '1'; mealSel.onchange = renderNutritionLibrary; }
  if (proteinSel && !proteinSel.dataset.wired) {
    proteinSel.dataset.wired = '1';
    proteinSel.onchange = renderNutritionLibrary;
  }
  if (sideSel && !sideSel.dataset.wired) {
    sideSel.dataset.wired = '1';
    sideSel.onchange = renderNutritionLibrary;
  }
  if (resetBtn && !resetBtn.dataset.wired) {
    resetBtn.dataset.wired = '1';
    resetBtn.onclick = () => {
      proteinSel.value = '';
      sideSel.value = '';
      if (mealSel) mealSel.value = '';
      renderNutritionLibrary();
    };
  }
}

function renderNutritionLibrary() {
  const grid = el('nutri-grid');
  const countEl = el('nutri-library-count');
  const resetBtn = el('nutri-filter-reset');
  if (!grid || !_nutritionRecipes) return;
  refreshNutritionFilterOptions();
  const protein = el('nutri-filter-protein')?.value || '';
  const side = el('nutri-filter-side')?.value || '';
  const meal = el('nutri-filter-meal')?.value || '';

  const filtered = _nutritionRecipes.filter(r => {
    if (meal) { const rt = nutriRate(r); if (!rt || rt[meal === 'veille' ? 'veille' : 'apres'].level !== 'ideal') return false; }
    if (protein && !r.proteinTags.includes(protein)) return false;
    if (side && !r.vegetableTags.includes(side) && !r.starchTags.includes(side)) return false;
    return true;
  });

  if (resetBtn) resetBtn.style.display = (protein || side || meal) ? '' : 'none';
  if (countEl) countEl.textContent = `${filtered.length} recette${filtered.length > 1 ? 's' : ''}`;

  if (!filtered.length) {
    grid.innerHTML = `<div class="nutri-empty">Aucune recette ne correspond à ces critères.</div>`;
    return;
  }

  grid.innerHTML = filtered.map(r => {
    const rt = nutriRate(r);
    const badge = rt ? `<span class="nutri-meal nutri-meal--${rt.veille.level}" title="${escapeHtml(rt.veille.reasons.join(' · '))}">${NUTRI_LEVEL_LABEL[rt.veille.level]}</span>` : '';
    return `
    <button type="button" class="nutri-card" data-id="${r.id}">
      ${r.image
        ? `<img class="nutri-card-thumb" src="${r.image}" alt="${escapeHtml(r.name)}" loading="lazy">`
        : `<div class="nutri-card-thumb nutri-card-thumb--placeholder">${(r.emojis && r.emojis[0]) || '🍽️'}</div>`}
      <div class="nutri-card-body">
        <div class="nutri-card-name">${escapeHtml(r.name)}</div>
        ${badge}
        <div class="nutri-card-tags">
          ${r.proteinTags.slice(0, 1).map(k => `<span class="nutri-tag nutri-tag--protein">${NUTRITION_PROTEIN_LABELS[k] || k}</span>`).join('')}
          ${r.vegetableTags.slice(0, 1).map(k => `<span class="nutri-tag nutri-tag--side">${NUTRITION_SIDE_LABELS[k] || k}</span>`).join('')}
          ${r.starchTags.slice(0, 1).map(k => `<span class="nutri-tag nutri-tag--side">${NUTRITION_SIDE_LABELS[k] || k}</span>`).join('')}
        </div>
      </div>
    </button>
  `; }).join('');

  grid.querySelectorAll('.nutri-card').forEach(btn => {
    btn.onclick = () => {
      const r = _nutritionRecipes.find(x => x.id === btn.dataset.id);
      if (r) openRecipeModal(r);
    };
  });
}

// ─── Modale recette (partagee Nutrition <-> Entrainements) ────────────
function nutritionWhySections(why) {
  const sections = [];
  let current = null;
  (why || []).forEach(item => {
    if (item.category) {
      current = { category: item.category, points: [] };
      sections.push(current);
    } else if (item.point) {
      if (!current) { current = { category: null, points: [] }; sections.push(current); }
      current.points.push(item.point);
    }
  });
  return sections;
}

/** Encadré « cette recette la veille / après une course » (d'après la durée de la course en préparation). */
function nutriVerdictHtml(recipe) {
  const rt = nutriRate(recipe);
  if (!rt) return '';
  const hrs = (_nutriLast && _nutriLast.ctx.hours) ? ' de ' + nutriStratFmtMin(Math.round(_nutriLast.ctx.hours * 60)) : '';
  const li2 = a => a.map(x => `<li>${escapeHtml(x)}</li>`).join('');
  return `<div class="nutri-verdict nutri-verdict--${rt.veille.level}">
    <div><strong>${NUTRI_LEVEL_LABEL[rt.veille.level]}</strong> <span class="ng-muted">(course${hrs})</span></div>
    <ul>${li2(rt.veille.reasons)}</ul>
    <div class="nutri-verdict-after"><strong>Après une course :</strong> ${escapeHtml(rt.apres.reasons.join(' '))}</div>
  </div>`;
}

function openRecipeModal(recipe, banner) {
  const existing = document.getElementById('recipe-modal-backdrop');
  if (existing) existing.remove();
  const whySections = nutritionWhySections(recipe.why);

  const backdrop = document.createElement('div');
  backdrop.className = 'confirm-modal-backdrop';
  backdrop.id = 'recipe-modal-backdrop';
  backdrop.innerHTML = `
    <div class="recipe-modal" onclick="event.stopPropagation()">
      <button class="recipe-modal-close" id="recipe-modal-close" title="Fermer" aria-label="Fermer">&times;</button>
      ${recipe.image
        ? `<div class="recipe-modal-hero" style="background-image:url('${recipe.image}')"></div>`
        : `<div class="recipe-modal-hero recipe-modal-hero--placeholder">${(recipe.emojis && recipe.emojis[0]) || '🍽️'}</div>`}
      <div class="recipe-modal-body">
        ${banner ? `<div class="recipe-modal-banner">${escapeHtml(banner)}</div>` : ''}
        ${nutriVerdictHtml(recipe)}
        <div class="recipe-modal-emojis">${(recipe.emojis || []).join(' ')}</div>
        <h2 class="recipe-modal-name">${escapeHtml(recipe.name)}</h2>
        <div class="recipe-modal-portions">Pour ${recipe.portions || 2} personnes</div>

        <div class="recipe-modal-grid">
          <div class="recipe-modal-col">
            <div class="recipe-modal-section-title">Ingrédients</div>
            <ul class="recipe-ingredients-list">
              ${recipe.ingredients.map(i => `<li><label><input type="checkbox"> <span>${escapeHtml(i)}</span></label></li>`).join('')}
            </ul>
          </div>
          <div class="recipe-modal-col">
            <div class="recipe-modal-section-title">Préparation</div>
            <ol class="recipe-steps-list">
              ${recipe.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')}
            </ol>
          </div>
        </div>

        ${whySections.length ? `
        <div class="recipe-why-box">
          <div class="recipe-modal-section-title">🔥 Pourquoi c'est top</div>
          ${whySections.map(sec => `
            <div class="recipe-why-section">
              ${sec.category ? `<div class="recipe-why-category">${escapeHtml(sec.category)}</div>` : ''}
              <ul class="recipe-why-points">
                ${sec.points.map(p => `<li>${escapeHtml(p)}</li>`).join('')}
              </ul>
            </div>
          `).join('')}
        </div>` : ''}

        <div class="recipe-modal-actions">
          <button type="button" class="btn-recipe-print" id="recipe-modal-print">🖨️ Imprimer la recette</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(backdrop);
  const close = () => { backdrop.remove(); document.removeEventListener('keydown', escHandler); };
  function escHandler(e) { if (e.key === 'Escape') close(); }
  backdrop.querySelector('#recipe-modal-close').onclick = close;
  backdrop.querySelector('#recipe-modal-print').onclick = () => printRecipe(recipe);
  attachBackdropClose(backdrop, close);
  document.addEventListener('keydown', escHandler);
}

// ─── Impression ───────────────────────────────────────────────────────
// Feuille dediee construite a la volee (jamais affichee a l'ecran, seulement
// en @media print - voir style.css) plutot qu'une nouvelle fenetre : plus
// fiable (pas de bloqueur de pop-up), et la mise en page profite directement
// des styles deja charges par la page.
function printRecipe(recipe) {
  const existing = document.getElementById('recipe-print-sheet');
  if (existing) existing.remove();
  const whySections = nutritionWhySections(recipe.why);
  const sheet = document.createElement('div');
  sheet.id = 'recipe-print-sheet';
  sheet.innerHTML = `
    <h1>${escapeHtml(recipe.name)}</h1>
    <div class="recipe-print-meta">Pour ${recipe.portions || 2} personnes ${(recipe.emojis || []).join(' ')}</div>
    ${recipe.image ? `<img src="${recipe.image}" alt="">` : ''}
    <div class="recipe-print-cols">
      <div>
        <h2>Ingrédients</h2>
        <ul>${recipe.ingredients.map(i => `<li>${escapeHtml(i)}</li>`).join('')}</ul>
      </div>
      <div>
        <h2>Préparation</h2>
        <ol>${recipe.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ol>
      </div>
    </div>
    ${whySections.length ? `
      <h2>Pourquoi c'est top</h2>
      ${whySections.map(sec => `
        <div class="recipe-print-why">
          ${sec.category ? `<strong>${escapeHtml(sec.category)}</strong>` : ''}
          <ul>${sec.points.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
        </div>`).join('')}
    ` : ''}
    <div class="recipe-print-footer">Allure+ — Nutrition</div>
  `;
  document.body.appendChild(sheet);
  window.print();
  setTimeout(() => sheet.remove(), 1000);
}

// ─── Suggestion "repas de la veille" (Entrainements, campus.js) ───────
// Categorise chaque type de seance (memes cles que SESSION_TYPE_PROFILES,
// session-analysis.js) vers les tags recette a privilegier la veille :
// - efforts longs/copieux (sortie longue, trail, marathon) -> feculent +
//   proteine consequente, pour bien remplir les reserves de glycogene.
// - efforts intenses courts (VMA, seuil) -> repas plus digeste, feculent a
//   IG modere, pas de proteine trop lourde a digerer juste avant l'effort.
// - EF/tempo -> pas de contrainte particuliere (toutes recettes valables).
const NUTRITION_SESSION_SIDE_PREF = {
  SORTIE_LONGUE: ['riz', 'pates', 'quinoa', 'patate_douce', 'semoule', 'pomme_terre'],
  TRAIL: ['riz', 'pates', 'quinoa', 'patate_douce', 'semoule', 'pomme_terre'],
  MARATHON_AS42: ['riz', 'pates', 'quinoa', 'patate_douce', 'semoule', 'pomme_terre'],
  VMA: ['riz', 'quinoa', 'patate_douce'],
  SEUIL: ['riz', 'quinoa', 'patate_douce'],
};
const NUTRITION_SUGGESTION_HISTORY_KEY = 'nutrition_suggestion_history';
const NUTRITION_SUGGESTION_HISTORY_MAX = 15;

function loadNutritionSuggestionHistory() {
  try { return JSON.parse(localStorage.getItem(NUTRITION_SUGGESTION_HISTORY_KEY)) || []; } catch { return []; }
}
function pushNutritionSuggestionHistory(id) {
  const hist = loadNutritionSuggestionHistory();
  hist.push(id);
  while (hist.length > NUTRITION_SUGGESTION_HISTORY_MAX) hist.shift();
  localStorage.setItem(NUTRITION_SUGGESTION_HISTORY_KEY, JSON.stringify(hist));
}

// Icone ronde placee dans l'en-tete "Description" d'une seance (campus.js,
// renderSessionDetail) - SVG dessine au trait (part de gateau), jamais un
// emoji, coherent avec le reste des icones de l'app (meme stroke-width que
// .nav-icon). Cliquer dessus recherche/affiche la seance depuis campusState
// (jamais l'objet session complet embarque dans l'attribut onclick) - voir
// handleMealSuggestClick.
function mealSuggestBtnHtml(session, weekId) {
  return `<button type="button" class="session-meal-suggest-btn" title="Suggestion pour le repas de la veille" onclick="event.stopPropagation(); handleMealSuggestClick('${weekId || ''}', ${session.trainingIndex ?? 0})">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 4 L20 20 L4 20 Z"/>
      <path d="M6.5 13c1.6-1.8 3.2-1.8 4.8 0s3.2 1.8 4.8 0"/>
      <circle cx="12" cy="4" r="1" fill="currentColor" stroke="none"/>
    </svg>
  </button>`;
}

function handleMealSuggestClick(weekId, trainingIndex) {
  const week = (campusState.weeks || []).find(w => w._id === weekId);
  const session = week?.sessions?.find(s => (s.trainingIndex ?? 0) === Number(trainingIndex));
  if (!session) {
    if (typeof showToast === 'function') showToast('Séance introuvable', 'error');
    return;
  }
  const goalType = campusState.goal?.goalType || '';
  const isTrail = typeof isTrailSession === 'function' ? isTrailSession(session) : false;
  const sessionTypeKey = typeof classifySessionType === 'function' ? classifySessionType(session, goalType, isTrail) : null;
  suggestMealForSession(session, sessionTypeKey);
}

async function suggestMealForSession(session, sessionTypeKey) {
  const recipes = await loadNutritionRecipes();
  if (!recipes.length) return;
  const preferredSides = NUTRITION_SESSION_SIDE_PREF[sessionTypeKey] || null;
  let pool = preferredSides
    ? recipes.filter(r => r.starchTags.some(t => preferredSides.includes(t)))
    : recipes.slice();
  if (!pool.length) pool = recipes.slice();

  const history = loadNutritionSuggestionHistory();
  const fresh = pool.filter(r => !history.includes(r.id));
  const candidates = fresh.length ? fresh : pool;
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  pushNutritionSuggestionHistory(pick.id);

  const label = session?.displayName || session?.name || 'cette séance';
  openRecipeModal(pick, `💡 Suggestion pour le repas de la veille de « ${label} »`);
}


// ─── Guide concret + recettes conseillées (moteur pur : nutrition_guide.js) ───────────
let _nutriLast = null; // dernier plan calculé { plan, ctx, state }

const NUTRI_LEVEL_LABEL = { ideal: 'Idéal la veille', ok: 'Possible la veille', avoid: 'Peu adapté la veille' };

/** Note d'une recette pour la veille / la récupération, d'après la durée de la course en cours de préparation (2 h par défaut). */
function nutriRate(recipe) {
  if (typeof NutritionGuide === 'undefined') return null;
  const hours = (_nutriLast && _nutriLast.ctx.hours) || (function () { try { const s = nutriStratLoad(); return ((Number(s.h) || 0) * 60 + (Number(s.m) || 0)) / 60 || 2; } catch (e) { return 2; } })();
  return NutritionGuide.rateRecipe(recipe, { hours });
}

function nutriGuideHtml() {
  if (!_nutriLast || typeof NutritionGuide === 'undefined') return '';
  const { plan, ctx } = _nutriLast;
  const sections = NutritionGuide.buildSections(plan, ctx);
  const recipes = (_nutritionRecipes || []).map(r => ({ r, rt: nutriRate(r) })).filter(x => x.rt);
  const top = (key, n) => recipes.filter(x => x[key] ).filter(x => x.rt[key === 'v' ? 'veille' : 'apres'].level === 'ideal').slice(0, n);
  const chips = list => list.map(x => `<button type="button" class="nutri-guide-recipe" onclick="nutriOpenRecipe('${x.r.id}')">${escapeHtml(x.r.name)}</button>`).join('');
  const veilleTop = recipes.filter(x => x.rt.veille.level === 'ideal').sort((a, b) => b.rt.veille.score - a.rt.veille.score).slice(0, 8).map(x => ({ r: x.r }));
  const apresTop = recipes.filter(x => x.rt.apres.level === 'ideal').slice(0, 6).map(x => ({ r: x.r }));
  const recipeBlock = recipes.length ? `
    <details class="nutri-guide-sec"><summary>Recettes de la bibliothèque qui conviennent à votre course</summary>
      <div class="nutri-guide-body">
        <p><strong>Pour le dîner de la veille</strong> (féculent facile à digérer, peu de fibres et de gras) :</p>
        <div class="nutri-guide-recipes">${chips(veilleTop) || '<span class="ng-muted">Aucune recette ne correspond.</span>'}</div>
        <p><strong>Pour le repas de récupération</strong> (protéines + féculent) :</p>
        <div class="nutri-guide-recipes">${chips(apresTop)}</div>
        <p class="ng-muted">Chaque recette de la bibliothèque porte aussi une pastille « Idéal / Possible / Peu adapté la veille » et un filtre « Repas » permet de ne garder que celles qui conviennent.</p>
      </div></details>` : '';
  return `<div class="nutri-guide"><h3 class="nutri-guide-title">Concrètement : que manger et boire ?</h3>
    <p class="nutri-guide-lead">Les chiffres ci-dessus deviennent ici des aliments, des boissons et des quantités. Ce sont des ordres de grandeur à tester à l’entraînement : chacun digère et transpire différemment, adaptez-les à ce qui vous convient.</p>
    ${sections.map(sec => `<details class="nutri-guide-sec"><summary>${sec.title}</summary><div class="nutri-guide-body">${sec.html}</div></details>`).join('')}
    ${recipeBlock}</div>`;
}

function nutriOpenRecipe(id) {
  const r = (_nutritionRecipes || []).find(x => x.id === id);
  if (r) openRecipeModal(r);
}

/** Guide imprimable : même contenu que l'écran, à plat, avec le récapitulatif de la course. */
function printNutritionGuide() {
  if (!_nutriLast || typeof NutritionGuide === 'undefined') { if (typeof showToast === 'function') showToast('Renseignez d’abord la durée prévue.'); return; }
  const { plan: p, ctx, state: s } = _nutriLast;
  const existing = document.getElementById('recipe-print-sheet');
  if (existing) existing.remove();
  const fmt = n => String(n).replace('.', ',');
  const h = Math.floor(ctx.hours), m = Math.round((ctx.hours - h) * 60);
  const recap = [
    `Durée prévue : ${h} h ${String(m).padStart(2, '0')}`,
    s.distKm ? `Distance : ${fmt(s.distKm)} km` : null,
    s.dplusM ? `D+ : ${s.dplusM} m` : null,
    `Température : ${fmt(s.tempC)} °C`,
    ctx.weightKg ? `Poids : ${fmt(ctx.weightKg)} kg` : null,
    `Transpiration : ${({ low: 'faible', normal: 'normale', high: 'forte' })[s.sweat] || 'normale'}`,
  ].filter(Boolean).join(' · ');
  const key = [
    ['Glucides', p.carbsPerH ? `${p.carbsPerH} g/h (≈ ${p.carbsTotal} g sur la course)` : 'pas nécessaire'],
    ['Eau', p.fluidPerH ? `${p.fluidPerH} ml/h${p.fluidTotalMl ? ` (≈ ${fmt((p.fluidTotalMl / 1000).toFixed(1))} L)` : ''}` : 'à la soif'],
    ['Sodium', p.sodiumPerH ? `${p.sodiumPerH} mg/h` : 'pas de supplément nécessaire'],
  ].map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('');
  const sections = NutritionGuide.buildSections(p, ctx).map(sec => `<h2>${sec.title}</h2>${sec.html}`).join('');
  const sched = p.schedule && p.schedule.length ? `<h2>Programme des prises</h2><table class="ng-print-sched"><tr><th>Moment</th><th>Glucides</th><th>Boisson</th></tr>${p.schedule.map(x => `<tr><td>${nutriStratFmtMin(x.minute)}</td><td>${x.carbsG ? x.carbsG + ' g' : '—'}</td><td>${x.fluidMl ? x.fluidMl + ' ml' : '—'}</td></tr>`).join('')}</table>` : '';
  const recipes = (_nutritionRecipes || []).map(r => ({ r, rt: nutriRate(r) })).filter(x => x.rt);
  const veille = recipes.filter(x => x.rt.veille.level === 'ideal').sort((a, b) => b.rt.veille.score - a.rt.veille.score).slice(0, 8).map(x => `<li>${escapeHtml(x.r.name)}</li>`).join('');
  const apres = recipes.filter(x => x.rt.apres.level === 'ideal').slice(0, 6).map(x => `<li>${escapeHtml(x.r.name)}</li>`).join('');
  const warns = (p.warnings || []).length ? `<h2>Points de vigilance</h2><ul>${p.warnings.map(x => '<li>' + x + '</li>').join('')}</ul>` : '';
  const sheet = document.createElement('div');
  sheet.id = 'recipe-print-sheet';
  sheet.innerHTML = `
    <h1>Mon guide d’alimentation de course</h1>
    <div class="recipe-print-meta">${recap}</div>
    <h2>Mon plan en chiffres</h2><table class="ng-print-key">${key}</table>
    ${sched}${sections}
    ${veille ? `<h2>Recettes pour le dîner de la veille</h2><ul>${veille}</ul>` : ''}
    ${apres ? `<h2>Recettes pour la récupération</h2><ul>${apres}</ul>` : ''}
    ${warns}
    <div class="recipe-print-footer">Repères généraux à tester à l’entraînement, pas un avis médical : en cas de pathologie (diabète, rein, cœur) ou de traitement, demandez conseil à un professionnel de santé. — Allure+ — Nutrition</div>`;
  document.body.appendChild(sheet);
  window.print();
  setTimeout(() => sheet.remove(), 1000);
}

// ─── Stratégie en course (moteur pur : nutrition_strategy.js) ──────────────
const NUTRI_STRAT_KEY = 'allure_nutri_strategy';
let _nutriStrat = null;

function nutriStratLoad() {
  if (_nutriStrat) return _nutriStrat;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(NUTRI_STRAT_KEY) || 'null'); } catch (e) { saved = null; }
  const prof = (typeof loadProfileData === 'function') ? loadProfileData() : {};
  _nutriStrat = Object.assign({ h: 3, m: 30, tempC: 15, weightKg: parseFloat(prof.weight) || '', sweat: 'normal', gut: false, distKm: '', dplusM: '' }, saved || {});
  if (!saved) nutriStratFromGoal(true);
  // une durée reprise automatiquement (estimation) cède la place au temps cible dès qu'il existe ; une durée tapée à la main est conservée
  else if (saved.durSource === 'estimation' || saved.durSource === undefined) {
    try {
      const g = JSON.parse(localStorage.getItem('suivi_personal_goals') || '{}');
      if (typeof parseTargetTime === 'function' && parseTargetTime(g.targetTime) > 0 && nutriStratFromGoal(true)) nutriStratSave();
    } catch (e) { /* facultatif */ }
  }
  // température déjà saisie dans les Conditions de course du plan actif
  try {
    const gid = (typeof campusState !== 'undefined' && campusState.goal && (campusState.goal._id || 'plan')) || null;
    const rc = gid ? JSON.parse(localStorage.getItem('allure_race_conditions_' + gid) || 'null') : null;
    if (rc && rc.tempC !== '' && rc.tempC != null && !_nutriStrat.tempManual) { _nutriStrat.tempC = Number(rc.tempC); _nutriStrat.tempFromConditions = true; }
  } catch (e) { /* facultatif */ }
  return _nutriStrat;
}

/** La température des Conditions de course (Objectifs) pilote celle de la stratégie, sauf si elle a été tapée ici à la main. */
function nutriStratSyncTemp(tempC) {
  nutriStratLoad();
  if (_nutriStrat.tempManual || !isFinite(tempC) || _nutriStrat.tempC === tempC) return;
  _nutriStrat.tempC = tempC; _nutriStrat.tempFromConditions = true;
  try { localStorage.setItem(NUTRI_STRAT_KEY, JSON.stringify(_nutriStrat)); } catch (e) { /* facultatif */ }
  if (document.getElementById('nutri-strategy-body') && document.getElementById('nutri-strategy-body').children.length) renderNutritionStrategy();
}

function nutriStratSave() {
  try { localStorage.setItem(NUTRI_STRAT_KEY, JSON.stringify(_nutriStrat)); } catch (e) { /* facultatif */ }
}

/** Reprend la durée, la distance et le D+ de l'objectif actif. La durée est TON TEMPS CIBLE s'il est saisi (c'est lui que
 *  tu prépares), sinon l'estimation du modèle (même calcul que la page Objectifs, pauses comprises). Renvoie false si rien. */
function nutriStratFromGoal(silent) {
  try {
    const goal = (typeof campusState !== 'undefined') ? campusState.goal : null;
    if (!goal) return false;
    const planId = goal._id || 'plan';
    const dist = parseFloat(localStorage.getItem('suivi_objectif_dist_' + planId)) || (typeof getDistFromGoal === 'function' ? getDistFromGoal(goal) : 0) || 0;
    const dplus = parseInt(localStorage.getItem('suivi_objectif_dplus_' + planId)) || 0;
    let total = null, source = null;
    // 1) temps cible saisi (chrono à l'arrivée, pauses comprises)
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('suivi_personal_goals') || '{}'); } catch (e) { saved = {}; }
    const target = (typeof parseTargetTime === 'function') ? parseTargetTime(saved.targetTime) : null;
    if (target > 0) { total = target; source = 'cible'; }
    // 2) sinon estimation du modèle
    if (!total && dist) {
      const vma = (typeof getVmaFromState === 'function') ? getVmaFromState() : null;
      const secs = vma ? estimateGoalTimeSecs(vma, getGoalRaceParams(goal, dplus, dist)) : null;
      if (secs) { total = secs + (typeof getPauseSec === 'function' ? getPauseSec(goal) : 0); source = 'estimation'; }
    }
    if (!total) return false;
    _nutriStrat.h = Math.floor(total / 3600);
    _nutriStrat.m = Math.round((total % 3600) / 60);
    if (_nutriStrat.m === 60) { _nutriStrat.h += 1; _nutriStrat.m = 0; }
    _nutriStrat.distKm = dist || ''; _nutriStrat.dplusM = dplus || '';
    _nutriStrat.trail = ((goal.goalType || '').toLowerCase().includes('trail'));
    _nutriStrat.durSource = source;
    if (!silent) { nutriStratSave(); renderNutritionStrategy(); }
    return true;
  } catch (e) { return false; }
}

function nutriStratSet(key, value) {
  nutriStratLoad();
  if (key === 'gut') _nutriStrat.gut = !!value;
  else if (key === 'sweat') _nutriStrat.sweat = value;
  else _nutriStrat[key] = value === '' ? '' : Number(value);
  if (key === 'tempC') { _nutriStrat.tempManual = true; _nutriStrat.tempFromConditions = false; const t = document.getElementById('nutri-strat-source'); if (t) t.textContent = ''; }
  if (key === 'h' || key === 'm') { _nutriStrat.durSource = null; const n = document.getElementById('nutri-strat-source'); if (n) n.textContent = ''; }
  nutriStratSave();
  nutriStratRenderResult();
}

function nutriStratFmtMin(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? h + ' h' + (m ? ' ' + String(m).padStart(2, '0') : '') : m + ' min';
}

function renderNutritionStrategy() {
  const body = document.getElementById('nutri-strategy-body');
  if (!body || typeof NutritionStrategy === 'undefined') return;
  const s = nutriStratLoad();
  const num = (key, label, extra) => `<label class="nutri-strat-field"><span>${label}</span><input class="form-input" type="number" ${extra || ''} value="${s[key] === undefined ? '' : s[key]}" oninput="nutriStratSet('${key}', this.value)"></label>`;
  body.innerHTML = `
    <div class="nutri-strat-form">
      <div class="nutri-strat-field nutri-strat-duration"><span>Durée prévue</span>
        <div class="nutri-strat-duration-row">
          <input class="form-input" type="number" min="0" max="48" value="${s.h}" aria-label="Heures" oninput="nutriStratSet('h', this.value)"> h
          <input class="form-input" type="number" min="0" max="59" value="${s.m}" aria-label="Minutes" oninput="nutriStratSet('m', this.value)"> min
        </div>
      </div>
      ${num('tempC', 'Température (°C)', 'min="-10" max="45"')}
      ${num('weightKg', 'Poids (kg)', 'min="30" max="200" step="0.5"')}
      <label class="nutri-strat-field"><span>Transpiration</span>
        <select class="form-input" onchange="nutriStratSet('sweat', this.value)">
          <option value="low"${s.sweat === 'low' ? ' selected' : ''}>Faible</option>
          <option value="normal"${s.sweat === 'normal' ? ' selected' : ''}>Normale</option>
          <option value="high"${s.sweat === 'high' ? ' selected' : ''}>Forte (sel visible sur les vêtements)</option>
        </select></label>
      <label class="nutri-strat-check"><input type="checkbox" ${s.gut ? 'checked' : ''} onchange="nutriStratSet('gut', this.checked)"> J'ai déjà entraîné mon intestin à plus de 60 g/h</label>
      <button type="button" class="rc-btn nutri-strat-goal" onclick="nutriStratFromGoalClick()">Utiliser mon objectif</button>
    </div>
    <div id="nutri-strat-source" class="nutri-strat-hint">${s.tempFromConditions ? 'Température reprise de vos Conditions de course. ' : ''}${s.durSource === 'cible' ? 'Durée reprise de votre temps cible.' : s.durSource === 'estimation' ? 'Durée reprise de l’estimation de votre chrono (aucun temps cible saisi).' : ''}</div>
    <div id="nutri-strategy-result"></div>`;
  nutriStratRenderResult();
  // repli / dépli mémorisé (confort d'affichage, par navigateur)
  const det = document.getElementById('nutri-strategy-details');
  if (det && !det._wired) {
    det._wired = true;
    // replié par défaut ; le choix de l'utilisateur est mémorisé (clé v2 : l'ancienne était « ouvert par défaut »)
    try { det.open = localStorage.getItem('allure_nutri_strat_open2') === '1'; } catch (e) { /* facultatif */ }
    det.addEventListener('toggle', () => { try { localStorage.setItem('allure_nutri_strat_open2', det.open ? '1' : '0'); } catch (e) { /* facultatif */ } });
  }
}

function nutriStratFromGoalClick() {
  nutriStratLoad();
  if (!nutriStratFromGoal(false)) {
    if (typeof showToast === 'function') showToast('Aucun objectif avec distance et VMA connues : saisissez la durée à la main.');
  }
}

function nutriStratRenderResult() {
  const box = document.getElementById('nutri-strategy-result');
  if (!box) return;
  const s = nutriStratLoad();
  const sec = (Number(s.h) || 0) * 3600 + (Number(s.m) || 0) * 60;
  const p = NutritionStrategy.planRace({ durationSec: sec, distKm: Number(s.distKm) || 0, dplusM: Number(s.dplusM) || 0, tempC: Number(s.tempC), weightKg: Number(s.weightKg) || 0, sweat: s.sweat, gutTrained: s.gut, trail: s.trail });
  if (!p) { box.innerHTML = '<p class="nutri-strat-empty">Indiquez la durée prévue pour obtenir un plan.</p>'; return; }
  const tile = (label, value, sub) => `<div class="nutri-strat-tile"><div class="nutri-strat-tile-label">${label}</div><div class="nutri-strat-tile-value">${value}</div>${sub ? `<div class="nutri-strat-tile-sub">${sub}</div>` : ''}</div>`;
  const fmt = n => String(n).replace('.', ',');
  const subEl = document.getElementById('nutri-strategy-sub');
  if (subEl) subEl.textContent = [p.carbsPerH ? p.carbsPerH + ' g/h de glucides' : null, p.fluidPerH ? p.fluidPerH + ' ml/h d’eau' : null].filter(Boolean).join(' · ');
  const tiles = [
    tile('Glucides', p.carbsPerH ? p.carbsPerH + ' g/h' : '—', p.carbsPerH ? 'soit ' + p.carbsTotal + ' g sur la course' : 'pas nécessaire'),
    tile('Eau', p.fluidPerH ? p.fluidPerH + ' ml/h' : 'à la soif', p.fluidTotalMl ? 'soit ' + fmt((p.fluidTotalMl / 1000).toFixed(1)) + ' L sur la course' : ''),
    tile('Sodium', p.sodiumPerH ? p.sodiumPerH + ' mg/h' : '—', p.sodiumPerL ? p.sodiumPerL + ' mg par litre de boisson' : 'pas de supplément nécessaire'),
  ].join('');
  const w = p.needsWeight ? '<p class="nutri-strat-hint">Renseignez votre poids pour obtenir les quantités en grammes avant et après la course.</p>' : '';
  const b = p.before, a = p.after;
  const load = b.carbLoad
    ? `<li><strong>${b.carbLoad.days === 2 ? 'Les 2 jours précédents' : 'La veille'}</strong> : ${b.carbLoad.gPerKg} g de glucides par kg et par jour${b.carbLoad.totalG ? ' (≈ ' + b.carbLoad.totalG + ' g)' : ''}, peu de fibres la veille au soir, rien de nouveau.</li>`
    : '<li><strong>Les jours précédents</strong> : alimentation habituelle, riche en glucides, sans nouveauté.</li>';
  const cols = `
    <div class="nutri-strat-col"><h3>Avant</h3><ul>${load}
      <li><strong>${b.breakfast.hoursBefore} h avant le départ</strong> : repas riche en glucides, pauvre en graisses et en fibres${b.breakfast.carbsG ? ' (≈ ' + b.breakfast.carbsG + ' g de glucides)' : ' (≈ 1,5 g par kg)'}.</li>
      <li>Buvez régulièrement jusqu'au départ, une dernière gorgée dans les 15 min avant.</li></ul></div>
    <div class="nutri-strat-col"><h3>Pendant</h3><ul>
      ${p.carbsPerH ? `<li>Une prise toutes les <strong>${p.everyMin} min</strong> : environ <strong>${p.perIntakeCarbs} g</strong> de glucides${p.perIntakeFluid ? ' et ' + p.perIntakeFluid + ' ml' : ''}.</li>` : ''}
      <li>Commencez à manger dans les 20 premières minutes, avant d'avoir faim.</li>
      ${p.notes.map(n => '<li>' + n + '</li>').join('')}</ul></div>
    <div class="nutri-strat-col"><h3>Après</h3><ul>
      <li>Dans l'heure : ${a.carbsG ? '≈ <strong>' + a.carbsG + ' g</strong> de glucides' : '≈ 1 g de glucides par kg'} et ${a.proteinG ? '≈ <strong>' + a.proteinG + ' g</strong> de protéines' : '≈ 0,3 g de protéines par kg'}.</li>
      <li>Réhydratez-vous progressivement (environ ${a.fluidPct} % du poids perdu).</li>
      <li>Les recettes ci-dessous conviennent pour le repas de récupération.</li></ul></div>`;
  const sched = p.schedule.length ? `<details class="nutri-strat-sched"><summary>Programme des prises (${p.schedule.length})</summary><div class="nutri-strat-sched-grid">${p.schedule.map(x => `<div><span>${nutriStratFmtMin(x.minute)}</span>${x.carbsG ? x.carbsG + ' g' : ''}${x.fluidMl ? ' · ' + x.fluidMl + ' ml' : ''}</div>`).join('')}</div></details>` : '';
  const warn = p.warnings.length ? `<div class="nutri-strat-warn">${p.warnings.map(x => '<p>' + x + '</p>').join('')}</div>` : '';
  _nutriLast = { plan: p, ctx: { hours: sec / 3600, trail: !!s.trail, weightKg: Number(s.weightKg) || 0 }, state: s };
  const guide = nutriGuideHtml();
  box.innerHTML = `<div class="nutri-strat-actions"><button type="button" class="rc-btn nutri-print-btn" onclick="printNutritionGuide()">🖨️ Imprimer mon guide</button></div><div class="nutri-strat-tiles">${tiles}</div>${w}<div class="nutri-strat-cols">${cols}</div>${sched}${warn}${guide}
    <p class="nutri-strat-foot">Repères généraux à tester à l'entraînement, pas un avis médical : en cas de pathologie (diabète, rein, cœur) ou de traitement, demandez conseil à un professionnel de santé.</p>`;
}
