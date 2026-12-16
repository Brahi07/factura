# FACTURA — optimisation des performances (session du 16/12/2026, suite)

ECHO PIPER est **en pause** : `TTS_URL` est vide dans `public/config.js` (le code reste, réactivable en y remettant l'URL).

## Causes de lenteur trouvées (lecture du code) et correctifs
| Constat | Correctif |
|---|---|
| Au démarrage, l'app attendait le profil sur le réseau avant d'afficher quoi que ce soit (jusqu'à ~45 s en connexion très lente : 3 essais × 15 s) | Si le profil est déjà sur l'appareil (même utilisateur), affichage immédiat puis rafraîchissement en arrière-plan ; le garde-fou rebascule si le compte a été suspendu / l'onboarding a changé. Première connexion : on attend le serveur comme avant. |
| Requêtes identiques en double (liste des conversations demandée par le sondage de fond ET par l'écran Messages, lectures simultanées) | `http.js` : lectures identiques simultanées partagent UNE requête ; chaque appelant reçoit sa copie (les écrans inversent/modifient les listes). Les écritures ne sont jamais partagées. |
| Sondage des messages non lus : toutes les 30 s + à chaque retour sur l'onglet | 45 s, jamais plus d'une fois toutes les 15 s, requête « silencieuse ». |
| Accueil : téléchargeait 40 factures pour en afficher 3 | 3 factures (cache dédié `cache:recent`). L'historique garde ses 40 + pagination. |
| Écran blanc pendant le chargement d'un écran | Cercle de chargement après 250 ms si l'écran est vide ; voyant « Connexion lente… » après 1 s d'attente réseau. |
| Ouverture des écrans suivants | Préchargement discret (inactivité, hors mode économie de données) de Nouvelle facture, Historique, Messages. |

## Cercle « connexion lente »
- Global : `Connexion lente…` + cercle qui tourne dès qu'une requête (ou un changement d'écran) dépasse 1 s ; disparaît tout seul. Les requêtes de fond (sondage, statistiques, rapport d'erreurs) ne le déclenchent pas.
- Messages vocaux du chat : cercle dans le bouton pendant le téléchargement et chaque fois que la lecture se met en mémoire tampon (`waiting`/`stalled`).
- Lecteur de facture : cercle + « Connexion lente… chargement de la voix » quand la voix en ligne (si réactivée) traîne plus de 350 ms.
- Lecture avec la voix de l'appareil : aucun réseau, donc rien à attendre.

## Mesures
Mesuré ici : 47 tests unitaires et 3 suites e2e (Chromium, faux serveur Supabase) passent ; test e2e dédié « connexion lente » (réponses retardées de 2,2 s : le cercle apparaît, tourne, disparaît) ; accueil = 1 requête de 3 lignes (avant : 40). Taille JS+CSS+HTML : 129 581 → 139 451 o gzip (+7,6 %, voyants + moteur vocal).
NON mesuré : temps de chargement réel sur téléphone, latence Supabase réelle. À faire avec un appareil Android modeste (ou Sentry / `performance.mark`).

## Pistes restantes
Audit RLS/index Supabase (lecture seule), pagination de l'historique côté serveur déjà en place (40), images d'avatar (déjà `loading=lazy`), éventuelle mise en cache lecture des factures ouvertes (attention à la fraîcheur après modification).
