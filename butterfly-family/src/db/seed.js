'use strict';
// Données de départ idempotentes : monde 100 % fictif, métiers, missions, produits, comptes système.

const WORLD = [
  {
    code: 'AUR', name: 'Aurélis',
    countries: [
      {
        code: 'VAL', name: 'Valméria', flag: '🔷', description: 'Terre de ports et de lumière, berceau des grandes familles marchandes.',
        regions: [
          { name: "Côte d'Opaline", cities: [
            { code: 'LUMERIE', name: 'Lumérie', x: 180, y: 150, desc: 'Capitale scintillante aux mille ponts.' },
            { code: 'PORTCELESTE', name: 'Port-Céleste', x: 120, y: 210, desc: 'Grand port ouvert sur la mer d’Opaline.' },
          ] },
          { name: 'Hautes-Terres', cities: [
            { code: 'BRISEVENT', name: 'Brisevent', x: 240, y: 110, desc: 'Cité des moulins et des ingénieurs.' },
            { code: 'AMBRELUNE', name: 'Ambrelune', x: 260, y: 190, desc: 'Ville universitaire aux toits ambrés.' },
          ] },
        ],
      },
      {
        code: 'PAP', name: 'Papillonie', flag: '🦋', description: 'Le cœur de Butterfly Family, pays des jardins suspendus.',
        regions: [
          { name: 'Vallée des Ailes', cities: [
            { code: 'CHRYSALIS', name: 'Chrysalis', x: 360, y: 170, desc: 'Là où chaque citoyen commence sa métamorphose.' },
            { code: 'MONARQUE', name: 'Mont-Monarque', x: 410, y: 120, desc: 'Ville perchée des bâtisseurs.' },
          ] },
          { name: 'Plaine Dorée', cities: [
            { code: 'AILEDOR', name: "Aile-d'Or", x: 420, y: 220, desc: 'Marchés dorés et festivals permanents.' },
          ] },
        ],
      },
      {
        code: 'NOR', name: 'Nordhalie', flag: '❄️', description: 'Royaume des glaces, de l’industrie et des aurores.',
        regions: [
          { name: 'Fjords Blancs', cities: [
            { code: 'GIVREBOURG', name: 'Givrebourg', x: 290, y: 75, desc: 'Forteresse industrielle au bord des fjords.' },
            { code: 'FERVAL', name: 'Ferval', x: 220, y: 40, desc: 'Cité minière et métallurgique.' },
          ] },
          { name: 'Terres Boréales', cities: [
            { code: 'AURORENORD', name: 'Aurore-du-Nord', x: 390, y: 40, desc: 'Ville d’observatoires sous les aurores.' },
          ] },
        ],
      },
    ],
  },
  {
    code: 'SOL', name: 'Solvaria',
    countries: [
      {
        code: 'SOE', name: 'Soléa', flag: '☀️', description: 'Pays solaire des dunes, de l’énergie et du commerce caravanier.',
        regions: [
          { name: 'Mer de Sable', cities: [
            { code: 'SOLENZA', name: 'Solenza', x: 300, y: 430, desc: 'Capitale aux tours solaires.' },
            { code: 'DUNARIS', name: 'Dunaris', x: 230, y: 480, desc: 'Oasis marchande des caravanes.' },
          ] },
          { name: 'Côte Ambrée', cities: [
            { code: 'MIRAVAL', name: 'Miraval', x: 370, y: 470, desc: 'Station balnéaire et touristique.' },
            { code: 'ORVALIS', name: 'Orvalis', x: 330, y: 530, desc: 'Ville de l’or et des banques.' },
          ] },
        ],
      },
      {
        code: 'ESM', name: 'Esméraldie', flag: '🌿', description: 'Forêts émeraude, agriculture et sciences du vivant.',
        regions: [
          { name: 'Grande Sylve', cities: [
            { code: 'VERDALIS', name: 'Verdalis', x: 480, y: 420, desc: 'Capitale verte aux arbres géants.' },
            { code: 'SYLVANOR', name: 'Sylvanor', x: 540, y: 460, desc: 'Cité des chercheurs et des herboristes.' },
          ] },
          { name: 'Delta de Jade', cities: [
            { code: 'JADEPORT', name: 'Jadeport', x: 500, y: 520, desc: 'Port fluvial du delta de Jade.' },
          ] },
        ],
      },
    ],
  },
  {
    code: 'NIM', name: 'Nimbara',
    countries: [
      {
        code: 'KAI', name: 'Kaïrona', flag: '🌋', description: 'Empire volcanique de la technologie et de l’innovation.',
        regions: [
          { name: 'Anneau de Feu', cities: [
            { code: 'KAIROPRIME', name: 'Kaïro-Prime', x: 760, y: 160, desc: 'Mégapole technologique au pied du volcan.' },
            { code: 'HOSHIBARA', name: 'Hoshibara', x: 830, y: 120, desc: 'Ville des étoiles et des studios.' },
          ] },
          { name: 'Vallée de Brume', cities: [
            { code: 'RENNSAI', name: 'Rennsai', x: 800, y: 220, desc: 'Cité des temples et des artisans.' },
          ] },
        ],
      },
      {
        code: 'CEL', name: 'Célestie', flag: '🏔️', description: 'Hauts plateaux, diplomatie et finance.',
        regions: [
          { name: 'Plateaux Célestes', cities: [
            { code: 'ALTIVIA', name: 'Altivia', x: 650, y: 110, desc: 'Capitale diplomatique des sommets.' },
            { code: 'NUAGERIE', name: 'Nuagerie', x: 620, y: 190, desc: 'Ville suspendue au-dessus des nuages.' },
          ] },
        ],
      },
    ],
  },
  {
    code: 'LUM', name: 'Archipel de Lumen',
    countries: [
      {
        code: 'AZU', name: 'Azurine', flag: '🌊', description: 'Archipel d’îles turquoise, tourisme et pêche.',
        regions: [
          { name: 'Îles du Couchant', cities: [
            { code: 'PERLEMER', name: 'Perle-des-Mers', x: 760, y: 420, desc: 'Capitale insulaire aux lagons clairs.' },
            { code: 'CORALIS', name: 'Coralis', x: 840, y: 470, desc: 'Cité des récifs et des plongeurs.' },
          ] },
          { name: 'Îles du Levant', cities: [
            { code: 'ONDINE', name: 'Ondine-Haute', x: 900, y: 395, desc: 'Phare de l’archipel, port des voyageurs.' },
          ] },
        ],
      },
    ],
  },
];

const DISTRICTS = ['Centre-Ville', 'Quartier des Affaires', 'Les Rives', 'Vieux-Quartier', 'Les Jardins'];

const PROFESSIONS = [
  ['employe', 'Employé', '🧾', 1, 300, 'Poste polyvalent dans l’administration de la ville.'],
  ['fonctionnaire', 'Fonctionnaire', '🏛️', 1, 350, 'Agent des services municipaux.'],
  ['journaliste', 'Journaliste', '📰', 2, 400, 'Couvre l’actualité de la ville.'],
  ['policier', 'Policier', '👮', 2, 420, 'Veille à la sécurité des citoyens.'],
  ['professeur', 'Professeur', '👩‍🏫', 3, 450, 'Enseigne dans les écoles publiques.'],
  ['developpeur', 'Développeur', '💻', 4, 550, 'Construit les services numériques de la ville.'],
  ['architecte', 'Architecte', '📐', 5, 600, 'Conçoit les bâtiments publics.'],
  ['ingenieur', 'Ingénieur', '⚙️', 5, 650, 'Entretient les infrastructures.'],
  ['avocat', 'Avocat', '⚖️', 6, 750, 'Conseille la ville et ses citoyens.'],
  ['medecin', 'Médecin', '🩺', 7, 800, 'Soigne au centre hospitalier municipal.'],
  ['directeur', 'Directeur', '🎩', 8, 1000, 'Dirige un service public de la ville.'],
];

const MISSIONS = [
  ['d_city_view', 'daily', 'Explorer sa ville', 'Consulter la page de ta ville.', 'city_view', 1, 100, 2, 1],
  ['d_work', 'daily', 'Journée de travail', 'Effectuer un service à ton travail.', 'work_shift', 1, 150, 3, 2],
  ['d_meal', 'daily', 'Bien manger', 'Prendre un repas.', 'meal', 1, 50, 1, 3],
  ['d_save', 'daily', 'Penser à demain', 'Déposer des BC sur ton épargne.', 'savings_deposit', 1, 50, 1, 4],
  ['w_work5', 'weekly', 'Semaine productive', 'Effectuer 5 services dans la semaine.', 'work_shift', 5, 800, 10, 10],
  ['w_leisure3', 'weekly', 'Équilibre de vie', 'Profiter de 3 moments de loisir.', 'leisure', 3, 300, 5, 11],
];

const PRODUCTS = [
  {
    code: 'premium_30d', category: 'premium', title: 'Premium — 30 jours',
    description: 'Badge 💎 sur ton profil et accès aux avatars exclusifs. Aucun avantage sur les votes ni les classements.',
    price: 250, duration: 30, grants: { tier: 'premium' }, sort: 1,
  },
  {
    code: 'frame_gold', category: 'cosmetic', title: 'Cadre de profil doré',
    description: 'Un cadre doré permanent autour de ton avatar. Purement cosmétique.',
    price: 50, duration: null, grants: { cosmetic: 'frame_gold' }, sort: 2,
  },
];

const SETTINGS = {
  // Taux de conversion points -> Stars : non défini tant que le mécanisme officiel n'est pas vérifié.
  reward_points_per_star: null,
  rewards_distribution_enabled: false,
  declared_capital: {
    stars: 100000,
    verified: false,
    note: 'Capital annoncé par le créateur. Non considéré comme trésorerie du bot tant que sa disponibilité réelle n’est pas confirmée.',
  },
  budget_proposal: { rewards: 50000, events: 20000, launch: 10000, safety: 20000 },
  maintenance: false,
};

// Comptes système (contreparties du registre)
const SYSTEM_ACCOUNTS = [
  ['sys:bc:mint', 'BC', 'mint', true],          // création monétaire (solde négatif = BC émis)
  ['sys:bc:burn', 'BC', 'burn', false],         // destruction (solde positif = BC détruits)
  ['sys:rp:mint', 'RP', 'mint', true],
  ['sys:rp:burn', 'RP', 'burn', false],
  ['sys:rp:locked', 'RP', 'locked', false],     // points bloqués par des demandes en cours
  ['sys:xtr:telegram', 'XTR', 'external', true],// contrepartie des Stars encaissées / remboursées
  ['sys:xtr:revenue', 'XTR', 'revenue', false], // BOT_STARS_REVENUE (part nette)
  ['sys:xtr:commission', 'XTR', 'commission', false], // commissions 20 %
  ['sys:xtr:reward_reserve', 'XTR', 'reward_reserve', false], // REWARD_RESERVE
  ['sys:xtr:pending_rewards', 'XTR', 'pending_rewards', false], // PENDING_REWARDS
  ['sys:xtr:distributed_rewards', 'XTR', 'distributed_rewards', false], // DISTRIBUTED_REWARDS
  ['sys:xtr:refund_deficit', 'XTR', 'refund_deficit', true], // remboursements non couverts (doit rester à 0)
];

async function seed(client) {
  for (const cont of WORLD) {
    const { rows: [c] } = await client.query(
      `INSERT INTO continents(code, name) VALUES ($1,$2)
       ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [cont.code, cont.name]);
    for (const country of cont.countries) {
      const { rows: [co] } = await client.query(
        `INSERT INTO countries(code, continent_id, name, flag, description) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, flag=EXCLUDED.flag, description=EXCLUDED.description
         RETURNING id`, [country.code, c.id, country.name, country.flag, country.description]);
      for (const region of country.regions) {
        const { rows: [r] } = await client.query(
          `INSERT INTO regions(country_id, name) VALUES ($1,$2)
           ON CONFLICT (country_id, name) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [co.id, region.name]);
        for (const city of region.cities) {
          const { rows: [ci] } = await client.query(
            `INSERT INTO cities(code, country_id, region_id, name, description, map_x, map_y)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description,
               map_x=EXCLUDED.map_x, map_y=EXCLUDED.map_y
             RETURNING id`, [city.code, co.id, r.id, city.name, city.desc, city.x, city.y]);
          for (const d of DISTRICTS) {
            await client.query(
              `INSERT INTO districts(city_id, name) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [ci.id, d]);
          }
          await client.query(
            `INSERT INTO accounts(code, currency, kind, owner_type, owner_id)
             VALUES ($1,'BC','treasury','city',$2) ON CONFLICT (code) DO NOTHING`, [`city:${ci.id}:treasury`, ci.id]);
        }
      }
    }
  }

  for (const [code, title, emoji, minLevel, salary, desc] of PROFESSIONS) {
    await client.query(
      `INSERT INTO professions(code, title, emoji, min_level, daily_salary, description)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (code) DO NOTHING`, [code, title, emoji, minLevel, salary, desc]);
  }

  for (const [code, cadence, title, desc, ev, target, bc, rp, sort] of MISSIONS) {
    await client.query(
      `INSERT INTO missions(code, cadence, title, description, event_type, target, reward_bc, reward_points, sort)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (code) DO NOTHING`,
      [code, cadence, title, desc, ev, target, bc, rp, sort]);
  }

  for (const p of PRODUCTS) {
    await client.query(
      `INSERT INTO products(code, category, title, description, price_stars, duration_days, grants, sort)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (code) DO NOTHING`,
      [p.code, p.category, p.title, p.description, p.price, p.duration, p.grants, p.sort]);
  }

  for (const [key, value] of Object.entries(SETTINGS)) {
    await client.query(
      `INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING`, [key, JSON.stringify(value)]);
  }

  for (const [code, currency, kind, allowNeg] of SYSTEM_ACCOUNTS) {
    await client.query(
      `INSERT INTO accounts(code, currency, kind, owner_type, allow_negative)
       VALUES ($1,$2,$3,'system',$4) ON CONFLICT (code) DO NOTHING`, [code, currency, kind, allowNeg]);
  }
}

module.exports = { seed, WORLD, PROFESSIONS, MISSIONS, PRODUCTS };
