-- BUTTERFLY FAMILY — schéma initial (Phase 1 + noyau Phase 2)
-- Toutes les valeurs monétaires sont des entiers (BC, points, Stars) : jamais de flottants.

-- ───────────────────────── Paramètres ─────────────────────────
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────────────────── Monde ─────────────────────────
CREATE TABLE continents (
  id    SERIAL PRIMARY KEY,
  code  TEXT UNIQUE NOT NULL,
  name  TEXT NOT NULL
);

CREATE TABLE countries (
  id            SERIAL PRIMARY KEY,
  code          TEXT UNIQUE NOT NULL,
  continent_id  INT NOT NULL REFERENCES continents(id),
  name          TEXT NOT NULL,
  flag          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT ''
);

CREATE TABLE regions (
  id          SERIAL PRIMARY KEY,
  country_id  INT NOT NULL REFERENCES countries(id),
  name        TEXT NOT NULL,
  UNIQUE (country_id, name)
);

CREATE TABLE cities (
  id               SERIAL PRIMARY KEY,
  code             TEXT UNIQUE NOT NULL,
  country_id       INT NOT NULL REFERENCES countries(id),
  region_id        INT NOT NULL REFERENCES regions(id),
  name             TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  map_x            INT NOT NULL DEFAULT 0,   -- position sur la carte (0-1000)
  map_y            INT NOT NULL DEFAULT 0,   -- position sur la carte (0-600)
  income_tax_bps   INT NOT NULL DEFAULT 1000 CHECK (income_tax_bps BETWEEN 0 AND 4000), -- 1000 = 10 %
  move_in_fee      BIGINT NOT NULL DEFAULT 500 CHECK (move_in_fee >= 0),
  is_open          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE districts (
  id       SERIAL PRIMARY KEY,
  city_id  INT NOT NULL REFERENCES cities(id),
  name     TEXT NOT NULL,
  UNIQUE (city_id, name)
);

-- ───────────────────────── Utilisateurs & citoyens ─────────────────────────
CREATE TABLE users (
  id                BIGSERIAL PRIMARY KEY,
  telegram_id       BIGINT UNIQUE NOT NULL,
  tg_username       TEXT,
  tg_first_name     TEXT,
  language_code     TEXT,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  suspended_reason  TEXT,
  notify_enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Brouillon d'inscription conversationnelle dans le bot (survit aux redémarrages)
CREATE TABLE registration_drafts (
  telegram_id  BIGINT PRIMARY KEY,
  step         TEXT NOT NULL,
  data         JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE citizens (
  id                 BIGSERIAL PRIMARY KEY,
  user_id            BIGINT UNIQUE NOT NULL REFERENCES users(id),
  citizen_number     TEXT UNIQUE NOT NULL,
  first_name         TEXT NOT NULL,
  last_name          TEXT NOT NULL,
  pseudonym          TEXT NOT NULL,
  avatar             TEXT NOT NULL DEFAULT '🦋',
  origin_city_id     INT NOT NULL REFERENCES cities(id),
  residence_city_id  INT NOT NULL REFERENCES cities(id),
  district_id        INT REFERENCES districts(id),
  address            TEXT NOT NULL,
  virtual_birth_date DATE NOT NULL,
  level              INT NOT NULL DEFAULT 1,
  xp                 BIGINT NOT NULL DEFAULT 0,
  reputation         INT NOT NULL DEFAULT 0,
  -- Besoins (0-100). Calculés paresseusement depuis needs_updated_at.
  health             INT NOT NULL DEFAULT 100,
  energy             INT NOT NULL DEFAULT 100,
  satiety            INT NOT NULL DEFAULT 100,
  mood               INT NOT NULL DEFAULT 80,
  needs_updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  privacy            JSONB NOT NULL DEFAULT '{"show_real_name":false,"show_city":true,"show_job":true,"show_level":true}'::jsonb,
  terms_accepted_at  TIMESTAMPTZ NOT NULL,
  last_moved_at      TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX citizens_pseudonym_ci ON citizens (lower(pseudonym));

CREATE TABLE residences (
  id          BIGSERIAL PRIMARY KEY,
  citizen_id  BIGINT NOT NULL REFERENCES citizens(id),
  city_id     INT NOT NULL REFERENCES cities(id),
  district_id INT REFERENCES districts(id),
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at    TIMESTAMPTZ
);
CREATE UNIQUE INDEX residences_one_current ON residences (citizen_id) WHERE ended_at IS NULL;

CREATE TABLE passports (
  id           BIGSERIAL PRIMARY KEY,
  citizen_id   BIGINT NOT NULL REFERENCES citizens(id),
  number       TEXT UNIQUE NOT NULL,
  issued_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  status       TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid','expired','revoked'))
);

-- ───────────────────────── Registre comptable (double entrée) ─────────────────────────
-- Devises : BC (Billion Coins, virtuel), RP (points de récompense), XTR (Telegram Stars encaissées).
-- Chaque transaction a des écritures dont la somme par devise vaut 0.
CREATE TABLE accounts (
  id              BIGSERIAL PRIMARY KEY,
  code            TEXT UNIQUE NOT NULL,          -- ex: citizen:12:wallet, city:3:treasury, sys:bc:mint
  currency        TEXT NOT NULL CHECK (currency IN ('BC','RP','XTR')),
  kind            TEXT NOT NULL,                 -- wallet, savings, treasury, mint, burn, ...
  owner_type      TEXT NOT NULL CHECK (owner_type IN ('citizen','city','system')),
  owner_id        BIGINT,
  balance         BIGINT NOT NULL DEFAULT 0,
  allow_negative  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT balance_non_negative CHECK (allow_negative OR balance >= 0)
);
CREATE INDEX accounts_owner ON accounts (owner_type, owner_id);

CREATE TABLE ledger_transactions (
  id               BIGSERIAL PRIMARY KEY,
  kind             TEXT NOT NULL,
  idempotency_key  TEXT UNIQUE NOT NULL,
  memo             TEXT NOT NULL DEFAULT '',
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ledger_entries (
  id             BIGSERIAL PRIMARY KEY,
  tx_id          BIGINT NOT NULL REFERENCES ledger_transactions(id),
  account_id     BIGINT NOT NULL REFERENCES accounts(id),
  amount         BIGINT NOT NULL CHECK (amount <> 0),
  balance_after  BIGINT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_account ON ledger_entries (account_id, id DESC);
CREATE INDEX ledger_entries_tx ON ledger_entries (tx_id);

-- ───────────────────────── Emploi ─────────────────────────
CREATE TABLE professions (
  code          TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  emoji         TEXT NOT NULL,
  min_level     INT NOT NULL DEFAULT 1,
  daily_salary  BIGINT NOT NULL CHECK (daily_salary > 0),
  energy_cost   INT NOT NULL DEFAULT 25,
  xp_per_shift  INT NOT NULL DEFAULT 20,
  description   TEXT NOT NULL DEFAULT ''
);

CREATE TABLE employments (
  id               BIGSERIAL PRIMARY KEY,
  citizen_id       BIGINT NOT NULL REFERENCES citizens(id),
  profession_code  TEXT NOT NULL REFERENCES professions(code),
  city_id          INT NOT NULL REFERENCES cities(id),
  employer         TEXT NOT NULL DEFAULT 'public', -- 'public' = administration de la ville
  daily_salary     BIGINT NOT NULL,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at         TIMESTAMPTZ,
  end_reason       TEXT
);
CREATE UNIQUE INDEX employments_one_active ON employments (citizen_id) WHERE ended_at IS NULL;

-- Un seul service par citoyen et par jour virtuel (clé de période)
CREATE TABLE work_shifts (
  id              BIGSERIAL PRIMARY KEY,
  citizen_id      BIGINT NOT NULL REFERENCES citizens(id),
  employment_id   BIGINT NOT NULL REFERENCES employments(id),
  period_key      TEXT NOT NULL,
  gross           BIGINT NOT NULL,
  tax             BIGINT NOT NULL,
  net             BIGINT NOT NULL,
  ledger_tx_id    BIGINT REFERENCES ledger_transactions(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (citizen_id, period_key)
);

-- ───────────────────────── Missions ─────────────────────────
CREATE TABLE missions (
  code          TEXT PRIMARY KEY,
  cadence       TEXT NOT NULL CHECK (cadence IN ('daily','weekly')),
  title         TEXT NOT NULL,
  description   TEXT NOT NULL,
  event_type    TEXT NOT NULL,
  target        INT NOT NULL CHECK (target > 0),
  reward_bc     BIGINT NOT NULL DEFAULT 0,
  reward_points BIGINT NOT NULL DEFAULT 0,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  sort          INT NOT NULL DEFAULT 0
);

CREATE TABLE mission_progress (
  citizen_id    BIGINT NOT NULL REFERENCES citizens(id),
  mission_code  TEXT NOT NULL REFERENCES missions(code),
  period_key    TEXT NOT NULL,
  progress      INT NOT NULL DEFAULT 0,
  claimed_at    TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (citizen_id, mission_code, period_key)
);

-- Événements d'activité déjà comptés (empêche de compter deux fois la même action)
CREATE TABLE activity_events (
  id          BIGSERIAL PRIMARY KEY,
  citizen_id  BIGINT NOT NULL REFERENCES citizens(id),
  event_type  TEXT NOT NULL,
  dedupe_key  TEXT UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX activity_events_citizen ON activity_events (citizen_id, created_at DESC);

-- ───────────────────────── Récompenses ─────────────────────────
CREATE TABLE reward_requests (
  id              BIGSERIAL PRIMARY KEY,
  citizen_id      BIGINT NOT NULL REFERENCES citizens(id),
  points          BIGINT NOT NULL CHECK (points > 0),
  stars_amount    BIGINT,                          -- fixé à l'approbation selon le taux en vigueur
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN
                    ('pending','reviewing','approved','distributing','distributed','rejected','cancelled')),
  decision_reason TEXT,
  proof_reference TEXT,                            -- preuve de distribution par un mécanisme officiel
  decided_by      BIGINT,                          -- telegram_id de l'administrateur
  lock_tx_id      BIGINT REFERENCES ledger_transactions(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX reward_requests_one_open ON reward_requests (citizen_id)
  WHERE status IN ('pending','reviewing','approved','distributing');

-- ───────────────────────── Paiements Telegram Stars ─────────────────────────
CREATE TABLE products (
  code                 TEXT PRIMARY KEY,
  category             TEXT NOT NULL,            -- premium, cosmetic, boost...
  title                TEXT NOT NULL,
  description          TEXT NOT NULL,
  price_stars          INT NOT NULL CHECK (price_stars >= 1),
  duration_days        INT,                      -- pour les abonnements
  grants               JSONB NOT NULL DEFAULT '{}'::jsonb,
  commission_eligible  BOOLEAN NOT NULL DEFAULT TRUE,
  active               BOOLEAN NOT NULL DEFAULT TRUE,
  sort                 INT NOT NULL DEFAULT 0
);

CREATE TABLE payment_transactions (
  id                           BIGSERIAL PRIMARY KEY,
  user_id                      BIGINT NOT NULL REFERENCES users(id),
  product_code                 TEXT NOT NULL REFERENCES products(code),
  amount_stars                 INT NOT NULL CHECK (amount_stars >= 1),
  commission_rate_bps          INT NOT NULL,
  commission_stars             INT NOT NULL,
  invoice_payload              TEXT UNIQUE NOT NULL,
  status                       TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created','paid','refunded')),
  telegram_payment_charge_id   TEXT UNIQUE,
  ledger_tx_id                 BIGINT REFERENCES ledger_transactions(id),
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at                      TIMESTAMPTZ,
  refunded_at                  TIMESTAMPTZ
);

CREATE TABLE commission_records (
  id                BIGSERIAL PRIMARY KEY,
  payment_id        BIGINT UNIQUE NOT NULL REFERENCES payment_transactions(id),
  category          TEXT NOT NULL,
  gross_stars       INT NOT NULL,
  rate_bps          INT NOT NULL,
  commission_stars  INT NOT NULL,
  net_stars         INT NOT NULL,
  reversed_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE subscriptions (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  tier        TEXT NOT NULL CHECK (tier IN ('premium','business','elite')),
  starts_at   TIMESTAMPTZ NOT NULL,
  ends_at     TIMESTAMPTZ NOT NULL,
  payment_id  BIGINT UNIQUE REFERENCES payment_transactions(id),
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX subscriptions_user ON subscriptions (user_id, ends_at DESC);

CREATE TABLE cosmetics_owned (
  user_id     BIGINT NOT NULL REFERENCES users(id),
  item_code   TEXT NOT NULL,
  payment_id  BIGINT REFERENCES payment_transactions(id),
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_code)
);

-- ───────────────────────── Notifications ─────────────────────────
CREATE TABLE notifications (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  read_at     TIMESTAMPTZ,
  sent_at     TIMESTAMPTZ,      -- envoyée via le bot
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications (user_id, id DESC);
CREATE INDEX notifications_unsent ON notifications (id) WHERE sent_at IS NULL;

-- ───────────────────────── Statistiques des villes (instantanés réels) ─────────────────────────
CREATE TABLE city_metrics (
  city_id        INT NOT NULL REFERENCES cities(id),
  period_key     TEXT NOT NULL,
  population     INT NOT NULL,
  employed       INT NOT NULL,
  treasury       BIGINT NOT NULL,
  taxes_collected BIGINT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (city_id, period_key)
);

-- ───────────────────────── Tâches planifiées (idempotence) ─────────────────────────
CREATE TABLE job_runs (
  job          TEXT NOT NULL,
  period_key   TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','failed')),
  attempts     INT NOT NULL DEFAULT 1,
  error        TEXT,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ,
  PRIMARY KEY (job, period_key)
);

-- ───────────────────────── Journal d'audit (append-only) ─────────────────────────
CREATE TABLE audit_logs (
  id              BIGSERIAL PRIMARY KEY,
  actor_type      TEXT NOT NULL CHECK (actor_type IN ('user','admin','system')),
  actor_id        BIGINT,               -- telegram_id pour user/admin
  action          TEXT NOT NULL,
  target_type     TEXT,
  target_id       TEXT,
  before_value    JSONB,
  after_value     JSONB,
  reason          TEXT,
  ledger_tx_id    BIGINT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created ON audit_logs (id DESC);

CREATE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% est en ajout seul : % interdit', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- Les écritures comptables sont aussi immuables
CREATE TRIGGER ledger_entries_no_update BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER ledger_transactions_no_update BEFORE UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
