// ============================================================================
// nutrition_guide.js — guide CONCRET d'alimentation de course (fonctions PURES)
// ----------------------------------------------------------------------------
// Traduit le plan chiffré de nutrition_strategy.js (g/h de glucides, ml/h, mg/h de sodium…) en
// aliments, boissons et quantités du quotidien, et note les recettes de la bibliothèque pour la
// veille et la récupération. Aucun DOM, aucun réseau : testé dans tests/nutrition_guide.test.js.
// Ce sont des REPÈRES à tester à l'entraînement, jamais une prescription ni un avis médical :
// les valeurs des aliments sont des ordres de grandeur (vérifiez toujours l'étiquette).
// ============================================================================
(function (root) {
  'use strict';

  // Glucides (g) par portion usuelle. `step` = plus petite fraction qu'on sait vraiment prendre.
  const FUELS = [
    { id: 'gel',     label: 'gel énergétique',                 one: '1 gel',              carbs: 25, step: 0.5, kind: 'gel',   hint: 'à avaler avec quelques gorgées d’eau' },
    { id: 'drink',   label: 'boisson d’effort à ~6 %',         one: '500 ml',             carbs: 30, step: 0.5, kind: 'drink', hint: '≈ 30 g de poudre pour 500 ml' },
    { id: 'banana',  label: 'banane',                          one: '1 banane moyenne',   carbs: 25, step: 0.5, kind: 'solid', hint: 'facile à digérer, bien mûre' },
    { id: 'fruitpaste', label: 'pâtes de fruits',              one: '4 carrés',           carbs: 20, step: 0.5, kind: 'solid', hint: 'se glisse dans une poche' },
    { id: 'compote', label: 'compote en gourde',               one: '1 gourde (90–100 g)', carbs: 15, step: 1,  kind: 'puree', hint: 'douce pour l’estomac, peu de sodium' },
    { id: 'bar',     label: 'barre de céréales / énergétique', one: '1 barre',            carbs: 25, step: 0.5, kind: 'solid', hint: 'à mâcher, éviter celles riches en fibres ou en gras' },
    { id: 'dates',   label: 'dattes',                          one: '2 dattes',           carbs: 30, step: 1,   kind: 'solid', hint: 'sucre naturel, un peu de potassium' },
    { id: 'gingerbread', label: 'pain d’épices',               one: '2 tranches',         carbs: 34, step: 1,   kind: 'solid', hint: 'bon marché, se transporte bien' },
  ];
  const byId = id => FUELS.find(f => f.id === id);

  const SALT_G_PER_MG_SODIUM = 1 / 393; // 1 g de sel de table ≈ 393 mg de sodium

  const round1 = v => Math.round(v * 10) / 10;
  const fr = n => String(n).replace('.', ',');
  function qty(n) {
    // 0,5 → « ½ », 1,5 → « 1 ½ »
    const whole = Math.floor(n + 1e-9), frac = n - whole;
    const f = frac > 0.74 ? '¾' : frac > 0.37 ? '½' : frac > 0.12 ? '¼' : '';
    return (whole ? String(whole) : '') + (whole && f ? ' ' : '') + f || '0';
  }
  function portion(fuel, grams) {
    const raw = grams / fuel.carbs;
    const n = Math.max(fuel.step, Math.round(raw / fuel.step) * fuel.step);
    return n;
  }
  function describe(fuel, n) {
    if (fuel.id === 'drink') return `≈ ${Math.round(n * 500 / 50) * 50} ml de boisson d’effort à 6 %`;
    if (fuel.id === 'gel') return `${qty(n)} gel${n > 1 ? 's' : ''}`;
    if (fuel.id === 'banana') return `${qty(n)} banane${n > 1 ? 's' : ''}`;
    if (fuel.id === 'fruitpaste') return `${Math.round(n * 4)} carrés de pâtes de fruits`;
    if (fuel.id === 'compote') return `${qty(n)} gourde${n > 1 ? 's' : ''} de compote`;
    if (fuel.id === 'bar') return `${qty(n)} barre${n > 1 ? 's' : ''}`;
    if (fuel.id === 'dates') return `${Math.round(n * 2)} dattes`;
    if (fuel.id === 'gingerbread') return `${Math.round(n * 2)} tranches de pain d’épices`;
    return fuel.label;
  }

  /** Idées pour UNE prise de `grams` g de glucides : un exemple par grande famille. */
  function intakeIdeas(grams) {
    if (!grams || grams <= 0) return [];
    const ids = ['gel', 'drink', 'banana', 'compote', 'bar'];
    return ids.map(id => {
      const f = byId(id);
      const n = id === 'drink' ? grams / f.carbs : portion(f, grams);
      return { id, kind: f.kind, text: describe(f, n), carbs: Math.round(n * f.carbs), hint: f.hint };
    });
  }

  /** Part des glucides que peut apporter la boisson (concentration c en g/100 ml) et reste à prendre en solide / gel. */
  function drinkSplit(carbsPerH, fluidPerH, pct) {
    pct = pct || 6;
    const fromDrink = Math.round(fluidPerH * pct / 100);
    return { fromDrink: Math.min(fromDrink, carbsPerH), rest: Math.max(0, carbsPerH - fromDrink), pct };
  }

  // ─── Recettes de la bibliothèque : veille / récupération ────────────────
  const HIGH_STARCH = ['pates', 'riz', 'semoule', 'pomme_terre', 'patate_douce', 'polenta', 'nouilles', 'pain'];
  const MID_STARCH = ['quinoa', 'orge', 'sarrasin', 'millet', 'epeautre'];
  const FIBRE_VEG = ['chou', 'brocoli', 'poireau', 'panais'];
  const FAT_RE = /coco|crème|creme|fromage|feta|chèvre|chevre|burrata|ricotta|avocat|noix|noisette|amande|cajou|tahini|beurre|mayonnaise/i;
  const SPICE_RE = /curry|piment|harissa|tandoori|gingembre|épices|epices|cumin/i;
  const WHOLE_RE = /complet|complète|complete/i;
  const LEGUME_RE = /pois chiche|lentille|haricots? (rouge|noir|blanc)|flageolet|pois cassé|edamame/i;

  const SIDE_LABEL = { pates: 'pâtes', riz: 'riz', semoule: 'semoule', pomme_terre: 'pommes de terre', patate_douce: 'patate douce', polenta: 'polenta', nouilles: 'nouilles', pain: 'pain', quinoa: 'quinoa', orge: 'orge', sarrasin: 'sarrasin', millet: 'millet', epeautre: 'épeautre' };

  /**
   * Note une recette pour la veille d'une course et pour le repas de récupération.
   * ctx = { hours } (durée de la course) → plus la course est longue, plus on exige un vrai féculent facile à digérer.
   * Renvoie { veille: {level, reasons, score}, apres: {level, reasons} }, level ∈ 'ideal' | 'ok' | 'avoid'.
   */
  function rateRecipe(recipe, ctx) {
    const hours = (ctx && ctx.hours) || 2;
    const text = (recipe.ingredients || []).join(' ') + ' ' + (recipe.name || '');
    const starch = recipe.starchTags || [];
    const veg = recipe.vegetableTags || [];
    const prot = recipe.proteinTags || [];
    const high = starch.filter(t => HIGH_STARCH.includes(t));
    const mid = starch.filter(t => MID_STARCH.includes(t));
    const legume = prot.includes('legumineuses') || starch.includes('legumineuses_feculent') || LEGUME_RE.test(text);
    const whole = WHOLE_RE.test(text) || mid.length > 0;
    const fibreVeg = veg.filter(t => FIBRE_VEG.includes(t));
    const fat = FAT_RE.test(text) || /gratin|croûte|croute/i.test(recipe.name || '');
    const spicy = SPICE_RE.test(text);

    let score = 0;
    const good = [], bad = [];
    if (high.length) { score += 2; good.push('féculent facile à digérer (' + SIDE_LABEL[high[0]] + ')'); }
    else if (mid.length) { score += 1; good.push('féculent (' + SIDE_LABEL[mid[0]] + '), un peu plus riche en fibres'); }
    else { score -= 2; bad.push('peu ou pas de féculent : pas assez de glucides pour remplir les réserves'); }
    if (legume) { score -= 2; bad.push('légumineuses : beaucoup de fibres, risque de ballonnements'); }
    if (whole && !mid.length) { score -= 1; bad.push('version complète : plus de fibres, à éviter la veille'); }
    if (fibreVeg.length) { score -= 1; bad.push('légumes à fibres (' + fibreVeg.join(', ') + ')'); }
    if (fat) { score -= 1; bad.push('assez gras : digestion plus lente'); }
    if (spicy) { score -= 0.5; bad.push('épicé : à éviter avant une course'); }

    const short = hours < 1.25;
    let level;
    if (short) level = score <= -1 ? 'avoid' : score >= 1 ? 'ideal' : 'ok';
    else level = score >= 2 ? 'ideal' : score >= 0.5 ? 'ok' : 'avoid';

    // récupération : protéine + féculent
    const hasProt = prot.length > 0;
    const hasStarch = starch.length > 0;
    const aReasons = [];
    let aLevel;
    if (hasProt && hasStarch) { aLevel = 'ideal'; aReasons.push('protéines + féculent : de quoi réparer et recharger'); }
    else if (hasProt || hasStarch) { aLevel = 'ok'; aReasons.push(hasProt ? 'bonne source de protéines, ajoutez un féculent (riz, pain, pâtes)' : 'féculent seul : ajoutez une source de protéines'); }
    else { aLevel = 'avoid'; aReasons.push('ni protéine ni féculent identifiés'); }

    return { veille: { level, score, reasons: level === 'avoid' ? bad : good.concat(bad) }, apres: { level: aLevel, reasons: aReasons } };
  }

  // ─── Textes du guide (sections) ─────────────────────────────────────────
  function li(items) { return '<ul>' + items.map(x => '<li>' + x + '</li>').join('') + '</ul>'; }

  /**
   * Sections du guide pour un plan `p` (sortie de NutritionStrategy.planRace) et un contexte
   * ctx = { hours, trail, weightKg }. Renvoie [{ id, title, html }] : le même contenu sert à l'écran et à l'impression.
   */
  function buildSections(p, ctx) {
    ctx = ctx || {};
    const hours = ctx.hours || 0;
    const out = [];

    // 1) Pendant : quoi prendre
    if (p.carbsPerH) {
      const ideas = intakeIdeas(p.perIntakeCarbs);
      const perH = intakeIdeas(p.carbsPerH);
      const rows = ideas.map(i => `<li><strong>${i.text}</strong> <span class="ng-muted">(≈ ${i.carbs} g — ${i.hint})</span></li>`).join('');
      const perHtxt = perH.filter(i => ['gel', 'banana', 'drink'].includes(i.id)).map(i => i.text).join(' ou ');
      out.push({
        id: 'during', title: 'Pendant la course : quoi prendre, concrètement',
        html: `<p>Votre plan : environ <strong>${p.perIntakeCarbs} g de glucides toutes les ${p.everyMin} min</strong> (${p.carbsPerH} g/h). Une prise correspond, par exemple, à <strong>une</strong> de ces options :</p><ul>${rows}</ul>
          <p class="ng-muted">Sur une heure, ${p.carbsPerH} g de glucides, c’est à peu près ${perHtxt}. Vous pouvez mélanger : l’important est le total, pas la forme. ${p.carbsPerH > 60 ? 'Au-delà de 60 g/h, mieux vaut mélanger plusieurs sources de sucres (gels et boissons contenant glucose + fructose) et avoir déjà testé cette quantité à l’entraînement.' : ''}</p>`,
      });
    } else {
      out.push({ id: 'during', title: 'Pendant la course', html: '<p>Sur une durée aussi courte, aucun apport de glucides n’est nécessaire : l’eau à la soif suffit. Gardez vos réserves pour l’effort lui-même.</p>' });
    }

    // 2) Boissons
    const items = [];
    if (p.fluidPerH) {
      const split = p.carbsPerH ? drinkSplit(p.carbsPerH, p.fluidPerH, 6) : null;
      const saltG = p.sodiumPerH ? round1(p.sodiumPerH * SALT_G_PER_MG_SODIUM) : 0;
      items.push(`<strong>Eau seule</strong> : suffisante sous 1 h environ. Au-delà, elle ne remplace ni l’énergie ni le sel perdus.`);
      items.push(`<strong>Boisson isotonique / « d’effort »</strong> (4 à 8 % de glucides, soit 40 à 80 g par litre, avec un peu de sodium) : eau, énergie et sel en une seule bouteille, pratique de 1 h à 3 h.${split ? ` Avec une boisson à 6 %, boire ${p.fluidPerH} ml/h vous apporte déjà ≈ <strong>${split.fromDrink} g de glucides par heure</strong>${split.rest ? ` ; il reste ≈ ${split.rest} g/h à prendre en gel ou en aliment` : ' : c’est suffisant, pas besoin de gel en plus'}.` : ''}`);
      items.push(`<strong>Boisson hypotonique</strong> (moins de 4 %) : très digeste, utile quand il fait chaud et qu’on boit beaucoup, mais elle apporte peu d’énergie : à compléter par des gels ou des aliments.`);
      items.push(`<strong>Jus de fruit pur, soda, sirop non dilué</strong> (plus de 8 %) : trop concentrés pour l’estomac en course, ils ralentissent l’absorption et peuvent provoquer des maux de ventre. À diluer ou à réserver à l’après-course.`);
      if (p.sodiumPerH) {
        items.push(`<strong>Boisson salée / sel</strong> : votre plan prévoit ≈ ${p.sodiumPerH} mg de sodium par heure, soit ≈ <strong>${fr(saltG)} g de sel de table par heure</strong> (1 g de sel ≈ 400 mg de sodium ; un peu moins d’un quart de cuillère à café). Beaucoup de boissons d’effort en contiennent déjà 300 à 700 mg/L : regardez l’étiquette avant d’en ajouter. Un <strong>bouillon salé</strong> (souvent 500 à 1 000 mg de sodium par bol de 250 ml) est très apprécié sur les longues durées, surtout en trail.`);
      }
      items.push(`<strong>Boisson maison simple</strong> : 50 cl d’eau + 2 cuillères à soupe de sirop ou de miel (≈ 30 g de glucides) + une pincée de sel (≈ 0,5 g) + un trait de citron.`);
      out.push({ id: 'drinks', title: 'Boissons : eau, isotonique, salée…', html: li(items) });
    }

    // 3) Gels, purées, barres, salé
    const solids = [
      `<strong>Gels</strong> : concentrés et rapides à prendre ; avalez-les avec quelques gorgées d’eau (sauf gels « isotoniques » déjà dilués). Une dose contient ≈ 20 à 30 g de glucides. Certains contiennent de la caféine ou du sodium : lisez l’étiquette.`,
      `<strong>Purées et compotes en gourde</strong> : plus douces pour l’estomac qu’un gel, moins sucrées (≈ 15 g la gourde), appréciées en deuxième partie de course quand on a du mal à avaler quelque chose de sucré et épais.`,
      `<strong>Aliments solides</strong> (banane, pâtes de fruits, dattes, pain d’épices, barres) : intéressants au-delà de 1 h 30, à mâcher tranquillement. Évitez dans les dernières heures les produits très riches en fibres, en graisses ou en protéines, plus lents à digérer.`,
    ];
    if (hours >= 2.5 || ctx.trail) solids.push(`<strong>Du salé</strong> (en trail ou au-delà de 2 h 30) : pommes de terre à la vapeur salées, bouillon, crackers, petit sandwich de pain blanc au jambon. Alterner sucré et salé évite l’écœurement et apporte du sodium.`);
    solids.push(`<strong>À retenir</strong> : rien de nouveau le jour de la course. Essayez la quantité, la marque et le rythme de prise lors de vos sorties longues, et prévoyez un plan B si un produit ne passe plus.`);
    out.push({ id: 'solids', title: 'Gels, purées, barres, aliments salés', html: li(solids) });

    // 4) Avant
    const b = p.before || {};
    const beforeItems = [];
    if (b.carbLoad) {
      const total = b.carbLoad.totalG;
      const share = total ? [['Petit-déjeuner', 0.25], ['Déjeuner', 0.30], ['Collations', 0.15], ['Dîner', 0.30]].map(([n, f]) => `${n} ≈ ${Math.round(total * f / 10) * 10} g`).join(', ') : '';
      beforeItems.push(`<strong>${b.carbLoad.days === 2 ? 'Les 2 jours précédents' : 'La veille'}</strong> : visez ${b.carbLoad.gPerKg} g de glucides par kg${total ? ` (≈ ${total} g sur la journée : ${share})` : ''}. Concrètement : plus de pâtes, de riz, de semoule, de pain blanc et de pommes de terre qu’à l’ordinaire, moins de légumes crus, de légumineuses, d’aliments complets et de sauces grasses.`);
    } else {
      beforeItems.push('<strong>Les jours précédents</strong> : alimentation habituelle, riche en glucides, sans nouveauté.');
    }
    beforeItems.push(`<strong>Équivalences utiles</strong> (cuits) : 100 g de pâtes ou de riz ≈ 28 g de glucides ; 100 g de pommes de terre ≈ 17 g ; 100 g de pain blanc ≈ 50 g ; 1 banane ≈ 25 g ; 1 verre (250 ml) de jus d’orange ≈ 22 g ; 1 cuillère à soupe de confiture ou de miel ≈ 15 g.`);
    if (b.breakfast) {
      const target = b.breakfast.carbsG || Math.round(1.5 * (ctx.weightKg || 70));
      const base = 25 + 22; // 1 banane + 1 verre de jus
      const tartines = Math.max(1, Math.round((target - base) / 25));
      beforeItems.push(`<strong>${b.breakfast.hoursBefore} h avant le départ</strong> (≈ ${target} g de glucides) : par exemple 1 banane, 1 verre de jus d’orange et ${tartines} tartine${tartines > 1 ? 's' : ''} de pain blanc avec de la confiture ou du miel (≈ 25 g chacune), un peu de thé ou de café si vous en avez l’habitude. Peu de graisses et de fibres, rien de nouveau.`);
    }
    beforeItems.push('<strong>Dans les 15 dernières minutes</strong> : quelques gorgées d’eau, éventuellement un gel ou un morceau de sucre si le départ tarde.');
    out.push({ id: 'before', title: 'Avant : la veille et le matin de la course', html: li(beforeItems) });

    // 5) Après
    const a = p.after || {};
    const riceG = a.carbsG ? Math.round(a.carbsG / 0.28 / 10) * 10 : 300;
    const chickenG = a.proteinG ? Math.round(a.proteinG / 0.31 / 10) * 10 : 100;
    const afterItems = [
      `<strong>Dans l’heure qui suit</strong> : ${a.carbsG ? `≈ ${a.carbsG} g de glucides et ≈ ${a.proteinG} g de protéines` : '≈ 1 g de glucides et ≈ 0,3 g de protéines par kg'}. Exemple : ${riceG} g de riz cuit (≈ ${Math.round(riceG * 0.28)} g de glucides) avec ${chickenG} g de blanc de poulet (≈ ${Math.round(chickenG * 0.31)} g de protéines).`,
      `<strong>Si vous n’avez pas faim</strong> : 500 ml de lait chocolaté (≈ 50 g de glucides et 17 g de protéines), un yaourt grec ou un skyr avec une banane, ou une boisson de récupération du commerce.`,
      `<strong>Pour boire</strong> : reprenez progressivement, en visant ≈ ${a.fluidPct || 150} % du poids perdu, idéalement avec un peu de sel (bouillon, eau gazeuse riche en sodium).`,
    ];
    out.push({ id: 'after', title: 'Après : bien récupérer', html: li(afterItems) });
    return out;
  }

  const api = { FUELS, intakeIdeas, drinkSplit, rateRecipe, buildSections, qty };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NutritionGuide = api;
})(typeof window !== 'undefined' ? window : globalThis);
