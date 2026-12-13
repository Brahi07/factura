# 1000+ utilisateurs

- Index présents sur propriétaire/date des factures, conversations et messages ; requêtes paginées.
- Interrogation espacée (4 s conversation ouverte, 15–30 s ailleurs) : ~1000 utilisateurs actifs ≈ quelques dizaines de requêtes/s en pointe, bien dans les capacités du plan Pro.
- Plan Free de Supabase : pause après inactivité, pas de sauvegardes → plan Pro conseillé en production.
- SMTP personnalisé obligatoire dès les vrais utilisateurs (le service par défaut de Supabase est très limité).
- Étape suivante au-delà de quelques milliers d'utilisateurs actifs : passer la messagerie sur Supabase Realtime.
- Surveillez : taille du stockage vocal, journal d'audit, table de limitation de débit (purge planifiée).
