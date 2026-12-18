# FACTURA — lecture vocale simple, barre circulaire, dictée fiable, actions sensibles (session du 17/12/2026)

## Fichiers modifiés / ajoutés
Lecture : `public/js/voice/lang/fr.js` (nouveau `invoiceScript` + accords un/une, singulier/pluriel).
Audio : `voice/speak.js` (progression, préchargement 2 segments d'avance, attente sans voix de secours), `voice/piper.js` (réessais pendant une coupure, cache par utilisateur `setCacheOwner`, `ready()`), `ui/listen-controls.js` (barre circulaire), `css/screens.css`, `main.js`.
Dictée : `voice/recognizer.js` (états `listening → finalizing → paused/error`, `ready`, `result()`), `screens/new-invoice.js` (bouton `#create-voice`).
Actions sensibles : `ui/danger.js` (nouveau), `core/icons.js` (icône `user-x`), `screens/profile.js`, `screens/messages.js`, `screens/invoice.js`, `screens/products.js`, `screens/new-invoice.js`.
Tests : `tests/reading.test.mjs`, `tests/player.test.mjs` (nouveaux), `tests/voice.test.mjs`, `tests/tts.test.mjs`, `tests/e2e/{smoke,improve,admin}.mjs`.
Base de données : **aucun changement** (aucune migration, RLS et fonctions SQL intactes).

## Problèmes corrigés
1. Lecture d'une facture : « Client : X. » puis UNE phrase par produit (quantité, unité accordée, prix unitaire, total). Plus de numéro, date, références, introduction ni conclusion ; rien d'inventé (prix/total absents = omis). Les montants sont lus en lettres ; le total général, l'avance et la réduction ne sont plus lus (non demandés).
2. Barre circulaire : progresse pendant la lecture (par mot avec la voix de l'appareil, par temps avec l'audio en ligne), tourne pendant le chargement/attente, reste visible si la connexion coupe, aucun message ni phrase parlée.
3. Préchargement : 2 segments avant de parler, puis fenêtre glissante de 2 d'avance (jamais toute la facture) ; cache audio sur l'appareil **par utilisateur** (effacé à la déconnexion et si le compte change). Connexion coupée : réessais toutes les 1,5 s jusqu'à 45 s, la barre reste visible, la lecture reprend au même segment sans répéter les précédents ; au-delà, voix de l'appareil.
4. Dictée : « Créer la facture » est désactivé pendant l'enregistrement ET pendant le traitement des dernières paroles ; il ne s'active que sur le vrai événement de fin de reconnaissance (derniers résultats définitifs inclus). Erreur ou fin jamais reçue (10 s) = jamais activé avec un résultat incomplet ; « Reprendre » permet de continuer. Pour créer : Pause, puis « Créer la facture ».
5. Actions sensibles : icônes de 34 px (déconnexion en haut du profil et de Messages ; « tout déconnecter » et « supprimer mon compte » en bas, séparées ; corbeille pour facture en attente / produit). Jamais d'effet au premier appui. Confirmations parlées ; le grand bouton est toujours « garder », le petit « supprimer ». Suppression du compte : 2 validations (confirmation + maintien du doigt 2,5 s sur le bouton rouge, sans rien taper ni lire). Retirer un produit d'un brouillon : « Annuler » pendant 6 s. Déconnexion (icône « sortie », 1 confirmation, « données conservées ») ≠ suppression du compte (icône « compte barré », 2 validations).

## Fonctionnalités conservées
Tout le reste : assistant vocal, correction intelligente, historique, conversations, administration, PIN, hors-ligne/synchronisation, politique de sécurité (CSP) et RLS inchangées.

## Tests réellement effectués
64 tests unitaires (dont : lecture 1 produit / plusieurs unités / 40 produits / exactitude des montants ; dictée : micro coupé, derniers résultats après stop, erreur, fin jamais reçue, relance après silence ; lecteur : préchargement, connexion lente, coupure puis reprise sans répétition, pause pendant l'attente, repli, cache par utilisateur) + 3 suites e2e Chromium (dont : clic immédiat impossible, aucun produit perdu, icônes ≤ 40 px, un appui ne supprime rien, appui bref ≠ maintien, compte supprimé seulement après les 2 validations, connexion lente avec cercle).

## Limites / reste à faire
- Tests faits avec un navigateur et un serveur simulés ; **pas d'essai sur un vrai téléphone Android**, ni avec une vraie reconnaissance vocale. À vérifier sur appareil.
- Le préchargement/attente concerne l'audio en ligne (ECHO PIPER) : il est **en pause** (`TTS_URL` vide) ; avec la voix de l'appareil, la barre circulaire montre la progression mais il n'y a pas de réseau à attendre. Il s'activera en remplissant `TTS_URL` (et en vérifiant Siwis / `/synthesize`, voir `docs/OPTIMISATION-VOIX.md`).
- Avec la voix de l'appareil, « Reprendre » après une pause relit la phrase interrompue depuis son début (les phrases déjà terminées ne sont jamais répétées).
- Pas de préférence « vitesse » synchronisée sur le compte (locale à l'appareil).
- Le total général n'est plus lu : à ajouter si vous le souhaitez.
