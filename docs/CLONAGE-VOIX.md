# Étude : gestion et clonage de voix (partie 4 — NON implémentée)

## Ce qui est vrai
- **Piper ne clone pas de voix.** Il lit avec des modèles ONNX pré-entraînés. Créer une nouvelle voix Piper = entraîner/affiner un modèle à partir d'un point de départ (checkpoint) avec des enregistrements propres (de l'ordre de plusieurs dizaines de minutes à des heures) et un GPU ; ce n'est pas un « import d'un fichier puis clic ». À confirmer dans la documentation Piper avant tout engagement.
- Pistes « vrai clonage » à évaluer (licences et prix À VÉRIFIER avant choix, rien n'est intégré) :
  - modèles ouverts auto-hébergés (ex. XTTS-v2, OpenVoice, F5-TTS) : GPU nécessaire ; **plusieurs ont des licences non commerciales** → incompatibles avec une application payante sans accord ;
  - services payants (ex. ElevenLabs, Azure Custom Neural Voice) : coût à l'usage, vérification de consentement exigée par certains (Azure : accès restreint).
  Le coût dépend du volume ; à présenter au propriétaire avant toute intégration.

## Conception proposée (sécurité d'abord)
- Tables (migration additive, RLS activé, accès **admin uniquement**) : `voices(id, name, engine, status[draft|testing|published|disabled], is_default_for jsonb, created_by)`, `voice_consents(voice_id, speaker_name, consent_file_path, verified_by, verified_at)`, `voice_sources(voice_id, storage_path, delete_after)`.
- Stockage : bucket **privé** `voice-sources` (aucune URL publique, URLs signées courtes, lecture admin seule). Suppression de la voix = suppression des sources + modèle + consentement.
- Clonage uniquement si : (1) preuve de consentement enregistrée pour une personne réelle, (2) validation par un administrateur différent de l'importateur si possible, (3) journal d'audit (`audit_log` existe déjà).
- Clés API du fournisseur : **uniquement côté serveur** (Edge Function Supabase ou service Render), jamais dans `public/`.
- Écran admin « Gestion des voix » : liste, écoute d'un extrait, voix principale, activer/désactiver, voix par défaut par fonction, flux Importer → Nommer → Test → Valider/Rejeter → Publier → Supprimer.
- Côté application : `speak.js` lirait la liste des voix publiées (lecture seule pour les utilisateurs) et choisirait `settings.voice` en conséquence.
