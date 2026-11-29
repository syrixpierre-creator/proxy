#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
#  BUTTERFLY FAMILY — installation / mise à jour en une commande sur un VPS
#  (Ubuntu 22.04+/Debian 12+ recommandés, 1 vCPU / 1 Go RAM minimum)
#
#  curl -fsSL https://raw.githubusercontent.com/syrixpierre-creator/proxy/ccr-c83417a6-9z5r92/butterfly-family/deploy/install.sh | sudo bash
#
#  Mode non interactif :  sudo BOT_TOKEN=... DOMAIN=bf.exemple.com ADMIN_TELEGRAM_IDS=123 bash install.sh
#  Relancer la même commande met à jour le code et redémarre (le .env et la base sont conservés).
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/syrixpierre-creator/proxy.git}"
BRANCH="${BRANCH:-ccr-c83417a6-9z5r92}"
INSTALL_DIR="${INSTALL_DIR:-/opt/butterfly-family}"
APP_DIR="$INSTALL_DIR/butterfly-family"

c() { printf '\033[1;35m🦋 %s\033[0m\n' "$*"; }
ok() { printf '\033[1;32m✔ %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }
ask() { # ask VAR "question" [secret]
  local var="$1" q="$2" secret="${3:-}" v=""
  if [ -n "${!var:-}" ]; then return; fi
  [ -r /dev/tty ] || die "$var manquant (mode non interactif : passez $var=...)"
  if [ -n "$secret" ]; then read -r -s -p "$q " v </dev/tty; echo; else read -r -p "$q " v </dev/tty; fi
  printf -v "$var" '%s' "$v"
}

[ "$(id -u)" -eq 0 ] || die "Lancez ce script avec sudo."

c "Installation de BUTTERFLY FAMILY"

# 1. Dépendances système
if ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1 || ! command -v openssl >/dev/null 2>&1; then
  c "Installation de git, curl, openssl…"
  apt-get update -qq && apt-get install -y -qq git curl openssl ca-certificates >/dev/null
fi
if ! command -v docker >/dev/null 2>&1; then
  c "Installation de Docker…"
  curl -fsSL https://get.docker.com | sh >/dev/null
fi
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 introuvable."
systemctl enable --now docker >/dev/null 2>&1 || true
ok "Docker prêt"

# 2. Code source
if [ -d "$INSTALL_DIR/.git" ]; then
  c "Mise à jour du code ($BRANCH)…"
  git -C "$INSTALL_DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$INSTALL_DIR" checkout -q -B "$BRANCH" FETCH_HEAD
else
  c "Téléchargement du code ($BRANCH)…"
  git clone -q --depth 1 --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR"
fi
[ -f "$APP_DIR/docker-compose.yml" ] || die "Dossier butterfly-family introuvable dans le dépôt."
cd "$APP_DIR"
ok "Code à jour"

# Toujours continuer avec la version du script qui vient d'être téléchargée
# (la copie servie par « curl | bash » peut être une ancienne version en cache).
if [ -z "${BF_REEXEC:-}" ] && [ -f "$APP_DIR/deploy/install.sh" ]; then
  export BF_REEXEC=1 BOT_TOKEN="${BOT_TOKEN:-}" DOMAIN="${DOMAIN:-}" ADMIN_TELEGRAM_IDS="${ADMIN_TELEGRAM_IDS:-}"
  exec bash "$APP_DIR/deploy/install.sh"
fi

# 3. Configuration (.env créé une seule fois, permissions 600)
if [ ! -f .env ]; then
  c "Configuration initiale"
  ask BOT_TOKEN "Jeton du bot (@BotFather) :" secret
  [[ "$BOT_TOKEN" =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]] || die "Jeton de bot invalide."
  # Sans nom de domaine : adresse gratuite <ip-avec-tirets>.sslip.io qui pointe déjà vers ce VPS
  PUBLIC_IP="$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || curl -fsS4 --max-time 5 https://ifconfig.me 2>/dev/null || true)"
  if ! [[ "$PUBLIC_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    # Repli : IP de l'interface réseau (les VPS Contabo/OVH… ont l'IP publique directement sur l'interface)
    PUBLIC_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')"
    [ -n "$PUBLIC_IP" ] || PUBLIC_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
  fi
  AUTO_DOMAIN=""
  [[ "$PUBLIC_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] && AUTO_DOMAIN="${PUBLIC_IP//./-}.sslip.io"
  if [ -n "$AUTO_DOMAIN" ]; then
    ask DOMAIN "Domaine (laisse VIDE et appuie sur Entrée pour utiliser automatiquement $AUTO_DOMAIN) :"
  else
    ask DOMAIN "Domaine pointant vers ce serveur (ex : bf.mondomaine.com) :"
  fi
  DOMAIN="$(printf '%s' "${DOMAIN:-}" | tr -d '[:space:]')"
  DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN%%/*}"
  [ -z "$DOMAIN" ] && DOMAIN="$AUTO_DOMAIN"
  [ -n "$DOMAIN" ] || die "Impossible de détecter l'IP publique : indiquez un domaine (DOMAIN=...)."
  [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die "Domaine invalide : « $DOMAIN »."
  ok "Adresse de la Mini App : https://$DOMAIN"
  ask ADMIN_TELEGRAM_IDS "ID(s) Telegram administrateur(s), séparés par des virgules :"
  [[ "$ADMIN_TELEGRAM_IDS" =~ ^[0-9]+(,[0-9]+)*$ ]] || die "ID administrateur invalide."
  umask 077
  cat > .env <<EOF
BOT_TOKEN=$BOT_TOKEN
DOMAIN=$DOMAIN
ADMIN_TELEGRAM_IDS=$ADMIN_TELEGRAM_IDS
POSTGRES_PASSWORD=$(openssl rand -hex 24)
SUPPORT_URL=${SUPPORT_URL:-https://t.me/Butterfly16TechBot}
VIRTUAL_DAY_MS=${VIRTUAL_DAY_MS:-86400000}
EOF
  chmod 600 .env
  ok ".env créé (permissions 600)"
else
  ok ".env existant conservé"
fi
DOMAIN="$(grep -E '^DOMAIN=' .env | cut -d= -f2-)"

# 4. Vérification DNS (HTTPS automatique impossible si le domaine ne pointe pas ici)
PUBLIC_IP="$(curl -fsS4 --max-time 5 https://api.ipify.org || true)"
DOMAIN_IP="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)"
if [ -n "$PUBLIC_IP" ] && [ "$PUBLIC_IP" != "$DOMAIN_IP" ]; then
  printf '\033[1;33m⚠ %s pointe vers « %s », ce serveur est %s. Créez un enregistrement DNS A, sinon le certificat HTTPS échouera.\033[0m\n' "$DOMAIN" "${DOMAIN_IP:-rien}" "$PUBLIC_IP"
fi

# 5. Pare-feu
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ok "Ports 80/443 ouverts (ufw)"
fi

# 6. Choix du serveur HTTPS : Caddy intégré si les ports 80/443 sont libres,
#    sinon intégration au Caddy déjà installé sur le VPS (les autres sites ne sont pas touchés).
APP_PORT="$(grep -E '^APP_PORT=' .env | cut -d= -f2- || true)"; APP_PORT="${APP_PORT:-3080}"
export APP_PORT
port_busy() { ss -ltnH "sport = :$1" 2>/dev/null | grep -q .; }
our_caddy_running() { [ -n "$(docker compose --profile caddy ps -q --status running caddy 2>/dev/null)" ]; }
our_app_running() { [ -n "$(docker compose ps -q --status running app 2>/dev/null)" ]; }

if our_caddy_running || { ! port_busy 80 && ! port_busy 443; }; then
  MODE=internal
elif command -v caddy >/dev/null 2>&1 && systemctl is-active --quiet caddy && [ -f /etc/caddy/Caddyfile ]; then
  MODE=system-caddy
else
  printf '\033[1;31m✖ Les ports 80/443 sont occupés par un autre programme :\033[0m\n' >&2
  ss -ltnpH 'sport = :80 or sport = :443' >&2 || true
  die "Libérez ces ports, ou ajoutez à votre serveur web un proxy de « $DOMAIN » vers http://127.0.0.1:$APP_PORT puis relancez."
fi

if port_busy "$APP_PORT" && ! our_app_running; then
  die "Le port local $APP_PORT est déjà utilisé. Ajoutez APP_PORT=<port libre> dans $APP_DIR/.env puis relancez."
fi

mkdir -p backups
c "Construction et démarrage des services…"
if [ "$MODE" = internal ]; then
  export COMPOSE_PROFILES=caddy
  docker compose up -d --build --remove-orphans
else
  ok "Caddy déjà présent sur le VPS : il sera utilisé (vos autres sites restent inchangés)"
  docker compose rm -sf caddy >/dev/null 2>&1 || true   # conteneur Caddy intégré inutile dans ce mode
  docker compose up -d --build
  CF=/etc/caddy/Caddyfile
  if ! grep -q '# BEGIN butterfly-family' "$CF"; then
    cp -a "$CF" "$CF.bak-butterfly-$(date +%Y%m%d%H%M%S)"
    cat >> "$CF" <<EOF

# BEGIN butterfly-family (ajouté par install.sh)
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:$APP_PORT
}
# END butterfly-family
EOF
    if ! caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1; then
      latest_bak="$(ls -1t "$CF".bak-butterfly-* | head -n 1)"
      cp -a "$latest_bak" "$CF"
      caddy validate --config "$CF" --adapter caddyfile 2>&1 | tail -n 5 >&2 || true
      die "Configuration Caddy invalide : fichier d'origine restauré, rien n'a été modifié."
    fi
    ok "Site $DOMAIN ajouté à $CF (sauvegarde : $CF.bak-butterfly-*)"
  else
    ok "Bloc Butterfly Family déjà présent dans $CF"
  fi
  systemctl reload caddy && ok "Caddy rechargé (HTTPS automatique pour $DOMAIN)"
fi

c "Attente du démarrage de l'application…"
for i in $(seq 1 40); do
  if docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    ok "Application en ligne"
    break
  fi
  [ "$i" -eq 40 ] && { docker compose logs --tail 40 app; die "L'application ne répond pas (voir les journaux ci-dessus)."; }
  sleep 3
done

cat <<EOF

$(ok "BUTTERFLY FAMILY est déployé !")
  Mini App   : https://$DOMAIN
  Bot        : ouvrez votre bot dans Telegram et tapez /start
  Admin      : /admin dans le bot, ou l'onglet Admin de la Mini App
  Journaux   : cd $APP_DIR && docker compose logs -f app
  Sauvegardes: $APP_DIR/backups (quotidiennes, 14 conservées)
  Mise à jour: relancez la même commande d'installation

  Pensez à déclarer la Mini App dans @BotFather (Bot Settings → Configure Mini App → https://$DOMAIN).
EOF
