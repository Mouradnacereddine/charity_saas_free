# Sauvegarde, consultation et restauration de la base Neon

Cette procédure exporte **toutes les tables, toutes les données et toutes les relations** de la base Neon dans un dossier local, permet de les consulter sans connexion, puis de les réimporter dans Neon si nécessaire.

Le script utilisé est `scripts/neon-backup.mjs`. Il lit automatiquement la connexion directe dans `.env.local` ou `server/.env.local` (aucun mot de passe n’est écrit dans les fichiers de sauvegarde).

> ⚠️ **Données sensibles** : une sauvegarde contient toute la base (associations, utilisateurs, bénéficiaires, finances…). Le dossier `backups/` est ignoré par Git et les fichiers sont créés avec des permissions privées (`700` pour les dossiers, `600` pour les fichiers). Ne les envoie pas par e-mail ni sur un espace public.

## 1. Sauvegarder la base maintenant

Dans un terminal, à la racine du projet :

```bash
cd /home/m/Projects/projet/SaaS_Association_Charitable
node scripts/neon-backup.mjs backup
```

La sauvegarde est créée dans :

```text
backups/neon/neon-AAAA-MM-JJ_HH-MM-SS/
```

Chaque dossier contient :

| Fichier | Usage |
|---|---|
| `visualiser.html` | Visionneuse hors ligne : ouvrir dans le navigateur pour explorer les tables, rechercher et voir les relations |
| `sauvegarde-complete.dump` | Archive PostgreSQL restaurable (format `pg_dump` personnalisé) |
| `sauvegarde-complete.sql` | Version SQL lisible (consultation / réimport manuel) |
| `schema.sql` | Structure seule : tables, colonnes, clés, index, contraintes |
| `donnees.json` | Toutes les tables et toutes les lignes au format JSON |
| `relations.json` | Liste des relations entre tables (clés étrangères) |
| `csv/<Table>.csv` | Un fichier CSV par table (25 tables) pour Excel / LibreOffice |
| `manifest.json` | Date, nombre de tables/lignes/relations, tailles et empreintes SHA-256 |

Une sauvegarde récente est déjà disponible :

- **Avant le reset financier** (contient encore les anciennes transactions) : `backups/neon/neon-2026-12-31_08-26-04/`
- **Après le reset financier** (état actuel propre) : `backups/neon/neon-2026-12-31_10-59-21/`

## 2. Consulter les données localement

Ouvre directement la visionneuse dans le navigateur :

```bash
xdg-open backups/neon/neon-2026-12-31_10-59-21/visualiser.html
```

Tu peux aussi :

- ouvrir les fichiers `csv/*.csv` avec LibreOffice Calc ou Excel ;
- lire `sauvegarde-complete.sql`, `schema.sql` ou `donnees.json` avec un éditeur de texte ;
- vérifier `relations.json` pour connaître les liens entre les tables.

La visionneuse fonctionne entièrement hors ligne : elle affiche la liste des tables, permet de rechercher une ligne, de paginer (100 lignes par page) et de consulter l’onglet des relations.

## 3. Vérifier une sauvegarde

Pour contrôler qu’une archive est lisible et complète sans rien modifier dans Neon :

```bash
node scripts/neon-backup.mjs verify backups/neon/neon-2026-12-31_10-59-21
```

Tu peux aussi vérifier directement le fichier `.dump` :

```bash
node scripts/neon-backup.mjs verify backups/neon/neon-2026-12-31_10-59-21/sauvegarde-complete.dump
```

## 4. Restaurer une sauvegarde dans Neon

> 🛑 **Attention** : la restauration **remplace entièrement toutes les données actuelles** de la base cible par celles de la sauvegarde choisie. Tout ce qui a été créé après la sauvegarde sera perdu.

Étapes recommandées :

1. **Empêche les écritures pendant l’opération** (préviens les utilisateurs et évite d’utiliser l’application).
2. **Sauvegarde d’abord l’état actuel** de Neon :

   ```bash
   node scripts/neon-backup.mjs backup
   ```

3. **Vérifie l’archive à restaurer** :

   ```bash
   node scripts/neon-backup.mjs verify backups/neon/neon-2026-12-31_10-59-21
   ```

4. **Lance la restauration** (le `--confirm` est obligatoire) :

   ```bash
   node scripts/neon-backup.mjs restore backups/neon/neon-2026-12-31_10-59-21 --confirm
   ```

   Sans `--confirm`, la commande affiche seulement l’avertissement et la commande exacte à relancer, sans rien modifier.

5. **Contrôle ensuite l’application** : connexion, tableau de bord, caisses, transactions et bénéficiaires.

La restauration utilise `pg_restore` avec `--single-transaction` et `--exit-on-error` : en cas d’erreur, rien n’est appliqué à moitié.

### Tester une restauration sans toucher à la base principale

Le script accepte n’importe quelle base PostgreSQL cible via `.env.local`. Pour tester sur une **branche Neon de test**, tu peux temporairement mettre la connexion de cette branche dans `.env.local` (ou définir `DATABASE_URL` dans le terminal), lancer la commande `restore ... --confirm`, vérifier les données, puis remettre la connexion de production dans `.env.local`.

## 5. Bonnes pratiques

- Fais une sauvegarde **avant chaque opération sensible** (reset, migration, changement de schéma) et régulièrement en période d’activité.
- Vérifie de temps en temps avec `verify` qu’une ancienne archive est toujours lisible.
- Conserve au moins une copie sur un support différent de l’ordinateur (disque externe chiffré), jamais dans Git.
- Les commandes `pg_dump`, `pg_restore` et `psql` doivent être installées (version PostgreSQL 18.7 sur ce poste).
