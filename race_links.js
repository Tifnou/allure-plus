// Liens OFFICIELS des courses du calendrier. Le jeu ouvert Localrun ne donne que l'adresse de SA fiche ; chaque fiche
// renvoie pourtant vers l'inscription de l'organisateur (« S'inscrire ») et parfois vers son site (« Site officiel… »).
// On lit ces fiches une seule fois (cache disque, relu si la course a été modifiée) pour envoyer l'utilisateur chez
// l'organisateur plutôt que chez Localrun. Fonctions pures : testées dans tests/race_links.test.js.

const BAD_HOST = /(^|\.)(localrun\.fr|facebook\.com|instagram\.com|cimly\.fr|calendar\.google\.com|outlook\.live\.com)$/i;

const decode = s => String(s || '').replace(/&#0?38;|&#038;|&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"');

function safeUrl(u) {
  try {
    const x = new URL(decode(u).trim());
    if (x.protocol !== 'https:' && x.protocol !== 'http:') return null;
    if (BAD_HOST.test(x.hostname)) return null;
    return x.toString();
  } catch (_) { return null; }
}

// Renvoie { registrationUrl, siteUrl } (null si absent) d'après le HTML d'une fiche d'événement Localrun.
function extractOfficialLinks(html) {
  const out = { registrationUrl: null, siteUrl: null };
  const re = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    const url = safeUrl(m[1]);
    if (!url) continue;
    if (!out.registrationUrl && /^s['’]inscrire/.test(label)) out.registrationUrl = url;
    else if (!out.siteUrl && /^site officiel/.test(label)) out.siteUrl = url;
  }
  return out;
}

module.exports = { extractOfficialLinks, safeUrl };
