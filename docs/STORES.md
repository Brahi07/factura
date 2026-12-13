# Publication sur les stores

## Google Play (le plus simple)
1. Compte développeur : 25 $ (une fois).
2. Hébergez la PWA en HTTPS, puis `npm i -g @bubblewrap/cli` et `bubblewrap init --manifest https://VOTRE-SITE/manifest.webmanifest`.
3. `bubblewrap build` produit un `.aab` (TWA).
4. Publiez `/.well-known/assetlinks.json` (empreinte SHA-256 de la clé de signature) pour retirer la barre d'adresse.
5. Fiche Play : captures, politique de confidentialité (`docs/CONFIDENTIALITE.md`), questionnaire « sécurité des données ».
Alternative sans ligne de commande : https://www.pwabuilder.com

## App Store (iOS)
1. Compte Apple Developer : 99 $/an, Mac avec Xcode requis.
2. Enveloppe avec Capacitor (`npx cap add ios`) ou PWABuilder.
3. Apple refuse les simples « sites emballés » : ajoutez au moins une fonction native (notifications, partage natif…).
4. Reconnaissance vocale : sur iOS, `SpeechRecognition` est moins fiable dans une WebView ; prévoir un plugin natif si besoin.

## Sans store
Android/Chrome : « Installer l'application ». iPhone : Safari → Partager → « Sur l'écran d'accueil » (les PWA iOS ont des limites : notifications, stockage purgeable).
