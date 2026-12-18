# Passation (IA ou développeur) — suite de la phase « optimisation voix »

Lire d'abord `docs/PASSATION.md` (règles : build, tests, jamais de migration ni de déploiement sans accord du propriétaire) puis `docs/OPTIMISATION-VOIX.md`.

## MISE À JOUR (session 3, 17/12/2026)
Voir `docs/ACCESSIBILITE-LECTURE.md` (lecture simplifiée, barre circulaire, dictée fiable, actions sensibles). Code poussé sur GitHub `main` (déploiement Vercel automatique).

## MISE À JOUR (fin de session 2)
ECHO PIPER en pause (`TTS_URL: ''`). Performance : voir `docs/OPTIMISATION-PERF.md`. Le code a été mis en production par déploiement direct Vercel (fichiers) — **il n'est PAS sur GitHub** : copier le contenu du zip dans le dépôt `Brahi07/factura` et pousser sur `main`, sinon le prochain push GitHub écrasera ces changements.

## État (session 1)
Code vocal central livré et testé en local (`npm test` : 41 OK ; e2e smoke/improve/admin OK ; `node tools/build.mjs` fait). **Rien n'est déployé, aucune migration appliquée, aucune donnée de production touchée.** Dernier commit déployé en production : `47b8363` (inchangé).

## À faire, par ordre
1. Donner accès au dépôt ECHO PIPER (connecteur GitHub) et vérifier : Siwis présent, nom exact → `TTS_VOICE` (`public/config.js`), contrat de `POST /synthesize` → `settings.buildBody` (`public/js/voice/piper.js`), CORS pour l'origine Vercel, paramètre de vitesse natif, temps de génération (mesurer phrases courtes/longues, démarrage à froid).
2. Test sur vrais téléphones Android modestes + connexion lente ; décider si `TTS_WAIT_MS` (6000) convient.
3. Audit performance réel : mesurer (Sentry ou `performance.mark`) chargement, ouverture des écrans, requêtes Supabase (liste des factures/conversations : pagination, `select` limité aux colonnes utiles), puis optimiser ce que les mesures désignent.
4. Audit sécurité Supabase (RLS, buckets, limites) avec `get_issues`/`get_advisors` (lecture seule).
5. Partie 4 selon `docs/CLONAGE-VOIX.md` après choix du moteur et du budget par le propriétaire.
6. Présenter les changements au propriétaire, puis seulement commit/push sur `main` (Vercel déploie alors automatiquement).

## Fichiers modifiés/ajoutés
Ajoutés : `public/js/voice/{prefs,piper,tts-text}.js`, `public/js/ui/speed-control.js`, `tests/tts.test.mjs`, `docs/{OPTIMISATION-VOIX,CLONAGE-VOIX,PASSATION-SUITE}.md`.
Modifiés : `voice/speak.js` (réécrit, même API), `ui/listen-controls.js`, `screens/{profile,new-invoice,chat}.js`, `main.js`, `config.js` (TTS_*), `css/screens.css`, CSP (`vercel.json`, `_headers`, `index.html`), `tests/e2e/improve.mjs`, `sw.js` (régénéré).
