# Sécurité

## Couches de protection
| Couche | Mesure |
|---|---|
| Authentification | E-mail + mot de passe (haché par Supabase), adresse vérifiée une fois à l'inscription, aucun accès sans vérification, jetons vérifiés par le serveur et retirés de l'adresse, jeton de rafraîchissement rotatif, limites d'essais côté Supabase |
| Base de données | RLS activée partout, refus par défaut, droits par colonne, rôle admin non modifiable par le client |
| Intégrité métier | Numéro de facture, totaux et capture (snapshot) des messages calculés **côté serveur** par triggers |
| Abus | Limitation de débit serveur (erreur 429), blocage d'utilisateurs, recherche de contact par e-mail/téléphone exact uniquement, e-mail masqué |
| Navigateur | CSP stricte, Trusted Types, aucun `innerHTML`, aucun script tiers, X-Frame-Options/frame-ancestors |
| Appareil | PIN (PBKDF2-SHA256, 210 000 itérations, verrouillages progressifs, effacement après 10 échecs), effacement du cache à la déconnexion |
| Service worker | Ne met jamais en cache les appels API |
| Traçabilité | Journal d'audit non accessible aux clients |

## Limites honnêtes
- « Impossible à pirater » n'existe pas. Le but : rendre l'attaque coûteuse et limiter les dégâts.
- Un appareil déverrouillé ou compromis donne accès à la session. Le PIN est un verrou d'interface.
- La sécurité repose sur Supabase et votre fournisseur SMTP : activez la 2FA sur ces comptes, ne publiez jamais la clé `service_role`.
- Sauvegardes : activez-les (plan Pro de Supabase) avant la mise en production.
- Les fichiers de stockage restent orphelins après suppression d'un compte (purge manuelle).
- Faites relire le schéma par un professionnel avant de traiter des données sensibles à grande échelle.
