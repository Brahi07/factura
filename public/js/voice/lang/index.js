// Registre des langues de lecture vocale. Ajouter une langue = importer son module et l'inscrire ici.
import fr from './fr.js';

const LANGS = { fr };

export const DEFAULT_LANG = 'fr';

export function getLang(code = DEFAULT_LANG) {
  return LANGS[code] || LANGS[DEFAULT_LANG];
}

export function availableLangs() {
  return Object.values(LANGS).map((l) => ({ code: l.code, label: l.label }));
}
