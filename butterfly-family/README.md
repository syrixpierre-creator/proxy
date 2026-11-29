# 🦋 BUTTERFLY FAMILY

Simulation de société virtuelle sur Telegram (Bot + Mini App), construite à partir du cahier des charges « Billion City ».
**Construis ta vie. Construis ta ville. Construis ton monde.**

Support : <https://t.me/Butterfly16TechBot>

---

## Déploiement VPS en une commande

Prérequis : un VPS Ubuntu 22.04+/Debian 12+ (1 vCPU, 1 Go RAM) et un jeton de bot obtenu auprès de @BotFather. Le nom de domaine est **facultatif** : laisse-le vide et le script utilise automatiquement `IP-DU-VPS.sslip.io` (gratuit, HTTPS inclus).

```bash
curl -fsSL https://raw.githubusercontent.com/syrixpierre-creator/proxy/ccr-c83417a6-9z5r92/butterfly-family/deploy/install.sh | sudo bash
```

Le script installe Docker, télécharge le code, vous demande le jeton du bot, le domaine et les ID administrateurs, génère le mot de passe de la base, puis démarre :

- **PostgreSQL 16** (données persistantes),
- **l'application** (bot + API + Mini App + planificateur),
- **Caddy** (certificat HTTPS Let's Encrypt automatique),
- **une sauvegarde quotidienne** de la base dans `backups/` (14 conservées).

Relancer la même commande **met à jour** le code ; le `.env` et la base sont conservés.
Mode non interactif : `sudo BOT_TOKEN=… DOMAIN=bf.exemple.com ADMIN_TELEGRAM_IDS=123 bash install.sh`.
Si le dépôt est privé, clonez-le vous-même puis lancez `sudo bash butterfly-family/deploy/install.sh` depuis le clone (variable `REPO_URL` / `INSTALL_DIR` au besoin).

Après l'installation, dans @BotFather : *Bot Settings → Configure Mini App → `https://votre-domaine`*.
Le bouton de menu « 🦋 Ouvrir » et la liste des commandes sont configurés automatiquement au démarrage.

Commandes utiles (dans `/opt/butterfly-family/butterfly-family`) :

```bash
docker compose logs -f app          # journaux
docker compose restart app          # redémarrer
docker compose exec db psql -U butterfly butterfly   # console SQL
gunzip -c backups/<fichier>.sql.gz | docker compose exec -T db psql -U butterfly butterfly   # restauration
```

---

## Ce qui fonctionne (Phase 1 + noyau de la Phase 2)

| Module | État |
|---|---|
| Inscription conversationnelle dans le bot (prénom → nom → pseudo → pays → ville → conditions) **et** dans la Mini App | ✅ |
| Authentification : signature `initData` Telegram vérifiée côté serveur, jamais d'ID libre venant du navigateur | ✅ |
| Monde 100 % fictif : 4 continents, 8 pays, 25 villes, 5 quartiers chacune, carte interactive | ✅ |
| Citoyen : numéro, adresse, âge virtuel, niveau/XP, besoins (santé, énergie, satiété, humeur), avatar, confidentialité du profil | ✅ |
| Passeport virtuel + historique de résidence, déménagement avec frais et délai | ✅ |
| Registre comptable en partie double (BC, points, Stars), idempotent, écritures immuables | ✅ |
| Banque : portefeuille, épargne à intérêts plafonnés, virements entre citoyens (frais détruits, plafond journalier) | ✅ |
| Emploi public : 11 métiers par niveau, un service par jour virtuel, impôt sur le revenu versé au trésor de la ville | ✅ |
| Vie quotidienne : repas, repos, loisirs ; planchers anti-punition pour les absents | ✅ |
| Missions quotidiennes et hebdomadaires vérifiées côté serveur | ✅ |
| Points de récompense, demandes (seuil 50), réserve, approbation, distribution avec preuve | ✅ |
| Boutique Telegram Stars (Premium 30 j, cadre doré), commission 20 % affichée, remboursements | ✅ |
| Notifications via le bot (boîte d'envoi transactionnelle) | ✅ |
| Classements multi-critères, statistiques économiques réelles | ✅ |
| Tableau de bord admin : vue générale, finances, citoyens, suspension, récompenses, paiements, réglages, audit | ✅ |
| Planificateur idempotent (intérêts, statistiques des villes, passeports, rappels Premium) | ✅ |
| Gouvernement, élections, entreprises, immobilier, famille, social, voyages, éducation, santé, transport, compétitions, marketplace | 🟣 « En développement » (affiché comme tel, rien n'est simulé) |

Conformément au cahier des charges, aucune statistique n'est inventée : les indices non calculables sont affichés « En développement ».

## Règles financières appliquées

- **BC** : monnaie fictive, jamais convertible. Toute variation de solde est une transaction équilibrée du registre. La masse en circulation se calcule ainsi : émis − détruits.
- **Commission 20 %** : `commission = arrondi(prix × 20 %)`, demis arrondis vers le haut (13 ⭐ → 3, 12 ⭐ → 2), calcul en entiers, affichée avant paiement, comptabilisée **uniquement** après `successful_payment`, contre-passée en cas de remboursement.
- **Six soldes séparés** : `BC_BALANCE`, `REWARD_POINTS`, `BOT_STARS_REVENUE`, `REWARD_RESERVE`, `PENDING_REWARDS`, `DISTRIBUTED_REWARDS`.
- **Récompenses** : la conversion points → Stars reste **fermée** tant que l'administrateur n'a pas défini un taux (après vérification d'un mécanisme officiel Telegram). L'approbation réserve les Stars ; le statut « Distribuée » exige une référence de preuve. Ancienneté minimale de 7 jours virtuels (anti-fraude).
- **Capital annoncé de 100 000 ⭐** : enregistré comme *annoncé, non vérifié* ; il n'est jamais compté comme trésorerie du bot. Le tableau de bord affiche à côté le solde réel renvoyé par Telegram (`getMyStarBalance`).

## Développement local

```bash
npm install
# PostgreSQL requis
DATABASE_URL=postgres://user@localhost/butterfly BOT_TOKEN=… ADMIN_TELEGRAM_IDS=… PUBLIC_URL=https://… npm start
TEST_DATABASE_URL=postgres://user@localhost/bf_test npm test     # ⚠ la base de test est effacée
```

Variables : voir `.env.example`. `BOT_ENABLED=false` lance l'API seule ; `SCHEDULER_ENABLED=false` désactive le planificateur.

## Architecture

```
src/
  index.js            démarrage : migrations, bot (long polling), HTTP, planificateur, notifications
  app.js              Express + en-têtes de sécurité (CSP)
  api/router.js       API REST de la Mini App + routes admin
  bot/index.js        bot grammY : inscription, commandes, paiements Stars
  services/           logique métier (ledger, citizens, bank, jobs, life, missions, rewards, payments, admin, world…)
  scheduler/          tâches planifiées idempotentes (verrou PostgreSQL + table job_runs)
  db/                 migrations SQL, données de départ (monde fictif)
public/               Mini App (HTML/CSS/JS sans dépendance)
deploy/               install.sh, Caddyfile, backup.sh
test/                 tests unitaires et d'intégration (API réelle + PostgreSQL)
```
