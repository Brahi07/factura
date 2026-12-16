# FACTURA — optimisation de la voix (session du 16/12/2026)

## Réalisé (code livré, testé)
- **Moteur vocal unique** `public/js/voice/speak.js` : tout ce qui parle passe par lui (confirmation de facture, assistant, lecture des factures, messages, profil).
  1. Voix naturelle ECHO PIPER (Siwis) si le service répond ; audio WAV mis en cache sur l'appareil (Cache API `tts-audio-v1`, 80 entrées, effacé à la déconnexion).
  2. Sinon voix de l'appareil (Web Speech), automatiquement, sans bloquer l'application.
- `voice/piper.js` : client (timeout 6 s puis repli, disjoncteur 3 échecs → 2 min, 30 requêtes/min max, préchargement de la phrase suivante, réveil `/health`, requête sans cookie ni identifiant de compte).
- `voice/tts-text.js` : préparation du texte (« F CFA » → « francs CFA », pas de symboles), coupe des phrases > 150 caractères à une virgule ou à « et ».
- `voice/prefs.js` + `ui/speed-control.js` : **6 vitesses** (0,75 / 0,9 / 1 / 1,1 / 1,25 / 1,5), défaut 1×, mémorisées sur l'appareil, appliquées **en direct**. Bouton « 🐢 1× » dans le lecteur de facture et l'assistant de confirmation ; liste dans Profil. Piper : `playbackRate` + `preservesPitch` (hauteur conservée). Voix de l'appareil : `rate` natif.
- Chat : bouton 🔊 sur les messages texte reçus ; messages vocaux lus à la vitesse choisie (hauteur conservée).
- CSP (`vercel.json`, `_headers`, `index.html`) : `connect-src` autorise `https://echo-piper.onrender.com`.
- Tests : `tests/tts.test.mjs` (14 tests) ; e2e mis à jour. **Résultat : 41 tests unitaires et 3 suites e2e passent.**

## NON vérifié — à faire en priorité
1. **Dépôt ECHO PIPER inaccessible** (privé, pas de connecteur GitHub dans la session). Donc NON vérifiés : présence de Siwis, nom exact (`TTS_VOICE` dans `public/config.js` = hypothèse `fr_FR-siwis-medium`), corps attendu par `POST /synthesize` (hypothèse `{text, voice}` → WAV ; à adapter dans `settings.buildBody` de `piper.js`), CORS (le service doit autoriser l'origine de FACTURA, sinon repli automatique sur la voix de l'appareil), paramètres de vitesse natifs (`length_scale`), qualité, temps de génération. Le réseau du bac à sable n'autorise pas onrender.com : **aucune mesure audio réelle**.
2. Render gratuit s'endort : première phrase possiblement lue par la voix de l'appareil (attente max 6 s).
3. Aucun essai sur téléphone réel ; Sentry et Brevo non disponibles dans la session.

## Mesures (ce qui a pu être mesuré)
| | Avant | Après |
|---|---|---|
| JS+CSS+HTML, fichiers | 64 | 68 |
| … taille brute | 362 713 o | 379 595 o (+4,7 %) |
| … taille gzip | 129 581 o | 136 555 o (+5,4 %) |
| Tests unitaires | 27 | 41 |
Le temps de chargement, les requêtes Supabase et la fluidité sur Android n'ont PAS été mesurés (pas d'appareil, pas de Sentry). L'application était déjà légère (aucune bibliothèque, écrans chargés à la demande, ~130 Ko gzip) : la lenteur ressentie vient plus probablement du réseau/Supabase/voix que du JavaScript. Piste : instrumenter avec Sentry ou `performance.mark` puis mesurer sur un téléphone modeste.

## Parties 3 (audit perf complet), 4 (gestion/clonage des voix admin), 6 (audit RLS) : non réalisées
Voir `docs/CLONAGE-VOIX.md` (étude et conception) et `docs/PASSATION-SUITE.md` (plan).
