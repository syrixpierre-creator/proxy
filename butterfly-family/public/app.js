'use strict';
/* BUTTERFLY FAMILY — Mini App Telegram (vanilla JS, aucune dépendance).
   Toute donnée affichée provient de l'API ; le serveur reste la seule source de vérité. */
(function () {
  const tg = window.Telegram && window.Telegram.WebApp;
  const app = document.getElementById('app');
  const S = { me: null, world: null, adminTab: 'overview' };

  // ───────────── Utilitaires ─────────────
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString('fr-FR');
  const pct = (bps) => `${(bps / 100).toLocaleString('fr-FR')} %`;
  const date = (d) => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const day = (d) => (d ? new Date(d).toLocaleDateString('fr-FR', { dateStyle: 'medium' }) : '—');
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));
  const na = '<span class="v na">En développement</span>';

  let toastTimer;
  function toast(msg, err) {
    let t = document.querySelector('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.toggle('err', Boolean(err)); t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
    if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred(err ? 'error' : 'success');
  }

  async function api(method, path, body) {
    const res = await fetch(`/api${path}`, {
      method,
      headers: { authorization: `tma ${tg ? tg.initData : ''}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* vide */ }
    if (!res.ok) {
      const e = new Error((data && data.message) || `Erreur ${res.status}`);
      e.code = data && data.error; e.status = res.status; throw e;
    }
    return data;
  }

  function confirmBox(msg) {
    return new Promise((resolve) => {
      if (tg && tg.showConfirm && tg.isVersionAtLeast && tg.isVersionAtLeast('6.2')) tg.showConfirm(msg, resolve);
      else resolve(window.confirm(msg));
    });
  }

  const bar = (v, max = 100, cls = '') => {
    const p = Math.max(0, Math.min(100, (v / max) * 100));
    const c = cls || (p >= 60 ? 'ok' : p >= 30 ? 'warn' : 'bad');
    return `<div class="bar ${c}"><i style="width:${p}%"></i></div>`;
  };

  function header(title, sub, back = true) {
    return `<div class="top">${back ? '<button class="back" data-act="back" aria-label="Retour">‹</button>' : ''}
      <div class="grow"><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div></div>`;
  }
  const devPill = '<span class="tag dev">En développement</span>';
  const loading = () => { app.innerHTML = '<div class="wrap"><div class="skel"></div><div class="skel"></div><div class="skel" style="height:160px"></div></div>'; };
  const render = (html) => { app.innerHTML = `<div class="wrap fade">${html}</div>`; window.scrollTo(0, 0); };

  // ───────────── Navigation ─────────────
  const TOP = ['', 'city', 'bank', 'missions', 'more'];
  function route() {
    const [name = '', ...args] = location.hash.replace(/^#\/?/, '').split('/');
    return { name, args };
  }
  const go = (r) => { location.hash = `#/${r}`; };

  function nav(active) {
    const unread = S.me && S.me.unreadNotifications;
    const items = [['', '🏠', 'Accueil'], ['city', '🏙️', 'Ma ville'], ['bank', '🏦', 'Banque'], ['missions', '🎯', 'Missions'], ['more', '🦋', 'Plus']];
    let n = document.querySelector('nav.tabs');
    if (!n) { n = document.createElement('nav'); n.className = 'tabs'; document.body.appendChild(n); }
    n.innerHTML = items.map(([r, e, t]) => `<a href="#/${r}" class="${active === r ? 'on' : ''}"><span class="e">${e}</span>${t}${r === 'more' && unread ? `<span class="badge">${unread}</span>` : ''}</a>`).join('');
  }

  async function refreshMe() { S.me = await api('GET', '/me'); return S.me; }

  // ───────────── Pages ─────────────
  const pages = {};

  pages[''] = async () => {
    const me = S.me; const c = me.citizen;
    const [missions, life] = await Promise.all([api('GET', '/missions'), api('GET', '/life')]);
    const claimable = missions.filter((m) => m.claimable).length;
    const xpSpan = c.xpNextLevel - c.xpLevelStart;
    const frame = me.cosmetics.includes('frame_gold') ? 'gold' : '';
    render(`
      <div class="brand">Butterfly Family</div>
      <div class="card hero" style="margin-top:8px">
        <div class="row">
          <div class="avatar lg ${frame}">${esc(c.avatar)}</div>
          <div class="grow">
            <div style="font-size:19px;font-weight:750" class="ellipsis">${esc(c.pseudonym)} ${me.tier.tier !== 'free' ? '<span class="tag gold">💎 Premium</span>' : ''}</div>
            <div class="muted small">${esc(c.flag)} ${esc(c.city)}, ${esc(c.country)}</div>
            <div class="muted small">Niveau ${c.level} · ${c.age} ans · ${c.job ? `${esc(c.job.emoji)} ${esc(c.job.title)}` : 'Sans emploi'}</div>
          </div>
        </div>
        <div style="margin-top:12px">${bar(c.xp - c.xpLevelStart, xpSpan, ' ')}<div class="faint" style="margin-top:4px">${fmt(c.xp - c.xpLevelStart)} / ${fmt(xpSpan)} XP vers le niveau ${c.level + 1}</div></div>
      </div>
      <div class="stats three">
        <div class="stat"><div class="k">💰 Disponible</div><div class="v">${fmt(c.balances.wallet)}</div><div class="faint">BC</div></div>
        <div class="stat"><div class="k">🐖 Épargne</div><div class="v">${fmt(c.balances.savings)}</div><div class="faint">BC</div></div>
        <div class="stat"><div class="k">🎯 Points</div><div class="v">${fmt(c.balances.points)}</div><div class="faint">récompense</div></div>
      </div>
      <div style="height:12px"></div>
      <div class="card">
        <h2>💼 Travail ${c.job ? '' : '<span class="tag warn">Sans emploi</span>'}</h2>
        ${c.job
    ? `<div class="row"><div class="grow"><b>${esc(c.job.emoji)} ${esc(c.job.title)}</b><div class="faint">${fmt(c.job.daily_salary)} BC brut par jour · ⚡ ${c.job.energy_cost} énergie</div></div>
           <button class="btn sm" data-act="shift">Faire mon service</button></div>`
    : '<button class="btn" data-go="jobs">Trouver un emploi</button>'}
      </div>
      <div class="card">
        <h2>❤️ Ma vie</h2>
        ${needsHtml(life.needs)}
        <div class="btns" style="margin-top:10px">
          ${life.actions.map((a) => `<button class="btn secondary sm" data-act="life" data-arg="${a.key}">${a.emoji} ${esc(a.label)}${a.cost ? ` · ${a.cost} BC` : ''}</button>`).join('')}
        </div>
      </div>
      <div class="card">
        <h2>🎯 Missions <span class="tag ${claimable ? 'ok' : ''}">${claimable ? `${claimable} à récupérer` : `${missions.filter((m) => m.claimed).length}/${missions.length} faites`}</span></h2>
        <div class="list">${missions.slice(0, 3).map(missionHtml).join('')}</div>
        <button class="btn ghost" style="margin-top:8px" data-go="missions">Toutes les missions</button>
      </div>
      <div class="grid">
        ${tile('passport', '🛂', 'Passeport', true)}${tile('world', '🗺️', 'Carte', true)}${tile('shop', '💎', 'Premium', true)}
      </div>`);
  };

  function needsHtml(n) {
    return [['❤️', 'Santé', n.health], ['⚡', 'Énergie', n.energy], ['🍲', 'Satiété', n.satiety], ['🙂', 'Humeur', n.mood]]
      .map(([e, l, v]) => `<div class="need"><span title="${l}">${e}</span>${bar(v)}<span class="mono small">${v}</span></div>`).join('');
  }

  function missionHtml(m) {
    const state = m.claimed ? '<span class="tag ok">✓ Reçue</span>'
      : m.claimable ? `<button class="btn sm gold" data-act="claim" data-arg="${m.code}">Récupérer</button>`
        : `<span class="faint mono">${m.progress}/${m.target}</span>`;
    return `<div class="item"><div class="ico">${m.cadence === 'weekly' ? '📅' : '☀️'}</div>
      <div class="grow"><div class="ellipsis"><b>${esc(m.title)}</b></div><div class="faint">${esc(m.description)} · +${fmt(m.rewardBc)} BC · +${m.rewardPoints} pts</div>
      <div style="margin-top:5px">${bar(m.progress, m.target, ' ')}</div></div>${state}</div>`;
  }

  const LIVE = new Set(['citizen', 'passport', 'world', 'city', 'bank', 'jobs', 'missions', 'rewards', 'shop', 'notifications', 'settings', 'ranks', 'economy', 'admin']);
  function tile(r, e, t) {
    return `<div class="tile ${LIVE.has(r) ? 'live' : ''}" data-go="${r}"><span class="d"></span><span class="e">${e}</span><span class="t">${esc(t)}</span></div>`;
  }

  pages.more = async () => {
    const tiles = [
      ['citizen', '👤', 'Mon citoyen'], ['passport', '🛂', 'Passeport'], ['world', '🗺️', 'Carte du monde'],
      ['jobs', '💼', 'Emploi'], ['rewards', '🎁', 'Récompenses'], ['shop', '💎', 'Premium'],
      ['ranks', '🏆', 'Classements'], ['economy', '📊', 'Économie'], ['notifications', `🔔${S.me.unreadNotifications ? ` ${S.me.unreadNotifications}` : ''}`, 'Notifications'],
      ['government', '🏛️', 'Gouvernement'], ['elections', '🗳️', 'Élections'], ['business', '🏢', 'Entreprises'],
      ['realestate', '🏠', 'Immobilier'], ['family', '👨‍👩‍👧', 'Famille'], ['connect', '💬', 'Billion Connect'],
      ['travel', '✈️', 'Voyages'], ['education', '🎓', 'Éducation'], ['health', '🏥', 'Santé'],
      ['transport', '🚆', 'Transport'], ['competitions', '🏅', 'Compétitions'], ['marketplace', '🛍️', 'Marketplace'],
      ['settings', '⚙️', 'Paramètres'],
    ];
    if (S.me.isAdmin) tiles.push(['admin', '🛡️', 'Admin']);
    render(`${header('Tous les services', '<span class="tag ok">●</span> disponible &nbsp; <span class="tag">●</span> en développement', false)}
      <div class="grid">${tiles.map(([r, e, t]) => tile(r, e, t)).join('')}</div>
      <div class="card" style="margin-top:12px"><div class="row"><div class="grow small muted">Une question, un problème ?</div><a class="btn sm secondary" data-act="support">🛟 Support</a></div></div>`);
  };

  const DEV = {
    government: ['🏛️', 'Gouvernement', 'Président, vice-président, ministères et Sénat de chaque ville, avec permissions définies.', 3],
    elections: ['🗳️', 'Élections', 'Mandats de 5 jours virtuels, vote secret de 4 h, vérification de 30 min et résultats officiels. Les boosts de visibilité n’achèteront jamais de votes.', 3],
    business: ['🏢', 'Entreprises', 'Création d’entreprise, compte professionnel, recrutement, produits et filiales.', 2],
    realestate: ['🏠', 'Immobilier', 'Terrains, maisons, commerces : achat, vente, location et taxes selon le quartier.', 2],
    family: ['👨‍👩‍👧', 'Famille', 'Amis, mariage, enfants virtuels, adoption, arbre généalogique et héritage.', 5],
    connect: ['💬', 'Billion Connect', 'Messages, groupes, publications et communautés internationales, avec blocage et signalement.', 5],
    travel: ['✈️', 'Voyages & visas', 'Visas par motif, billets de transport en BC et durée de trajet virtuelle.', 4],
    education: ['🎓', 'Éducation', 'Écoles, universités, diplômes et certifications qui ouvrent de nouveaux métiers.', 2],
    health: ['🏥', 'Santé', 'Hôpitaux, cliniques et centres sportifs (mécanique de jeu, jamais un avis médical).', 2],
    transport: ['🚆', 'Transport', 'Bus, train, avion, gares et aéroports.', 4],
    competitions: ['🏅', 'Compétitions', 'Tournois et défis entre villes aux récompenses annoncées à l’avance.', 7],
    marketplace: ['🛍️', 'Marketplace', 'Vente d’objets et services autorisés, commission affichée avant chaque achat.', 6],
  };
  function devPage(key) {
    const [e, t, d, phase] = DEV[key];
    render(`${header(t)}<div class="card"><div class="empty"><span class="e">${e}</span><b>${esc(t)}</b><p>${esc(d)}</p>
      <span class="tag dev">En développement · Phase ${phase}</span></div></div>
      <div class="notice">Ce module n’est pas encore actif : rien n’est simulé ici. Il sera ouvert lorsqu’il sera testé et sécurisé.</div>`);
  }

  pages.citizen = async () => {
    const me = await refreshMe(); const c = me.citizen;
    const av = await api('GET', '/avatars');
    const premium = me.tier.tier !== 'free';
    render(`${header('Mon citoyen', `N° ${esc(c.number)}`)}
      <div class="card"><div class="row"><div class="avatar lg ${me.cosmetics.includes('frame_gold') ? 'gold' : ''}">${esc(c.avatar)}</div>
        <div class="grow"><div class="big">${esc(c.pseudonym)}</div><div class="muted">${esc(c.firstName)} ${esc(c.lastName)}</div></div></div>
        <div class="kv" style="margin-top:14px">
          <span class="k">Âge virtuel</span><span class="v">${c.age} ans</span>
          <span class="k">Niveau</span><span class="v">${c.level} (${fmt(c.xp)} XP)</span>
          <span class="k">Réputation</span><span class="v">${c.reputation}</span>
          <span class="k">Résidence</span><span class="v">${esc(c.flag)} ${esc(c.city)}</span>
          <span class="k">Quartier</span><span class="v">${esc(c.district)}</span>
          <span class="k">Adresse</span><span class="v small">${esc(c.address)}</span>
          <span class="k">Ville d’origine</span><span class="v">${esc(c.originCity)}</span>
          <span class="k">Citoyen depuis</span><span class="v">${day(c.createdAt)}</span>
        </div></div>
      <div class="card"><h2>❤️ Besoins</h2>${needsHtml(c.needs)}
        <div class="faint" style="margin-top:6px">Les besoins évoluent doucement. Une absence ne fait jamais descendre sous un seuil récupérable.</div></div>
      <div class="card"><h2>🎨 Avatar</h2>
        <div class="avatars">${av.free.map((a) => `<button class="${a === c.avatar ? 'on' : ''}" data-act="avatar" data-arg="${a}">${a}</button>`).join('')}</div>
        <div class="row" style="margin:12px 0 8px"><b class="small">Exclusifs Premium</b>${premium ? '' : '<span class="tag gold">💎</span>'}</div>
        <div class="avatars">${av.premium.map((a) => `<button class="${a === c.avatar ? 'on' : ''}" ${premium ? '' : 'disabled'} data-act="avatar" data-arg="${a}">${a}</button>`).join('')}</div>
      </div>
      <div class="btns"><button class="btn secondary" data-go="passport">🛂 Passeport</button><button class="btn secondary" data-go="settings">🔒 Confidentialité</button></div>`);
  };

  pages.passport = async () => {
    const p = await api('GET', '/passport');
    render(`${header('Passeport', 'Document virtuel de Butterfly Family')}
      <div class="passport"><div class="row between"><b>🦋 PASSEPORT</b><span class="tag ${p.passport.status === 'valid' ? 'ok' : 'bad'}">${p.passport.status === 'valid' ? 'Valide' : 'Expiré'}</span></div>
        <div style="height:12px"></div>
        <div class="lbl">Titulaire</div><div class="val">${esc(p.holder)}</div>
        <div class="row"><div class="grow"><div class="lbl">Nationalité</div><div class="val">${esc(p.nationality)}</div></div>
          <div class="grow"><div class="lbl">Ville d’origine</div><div class="val">${esc(p.originCity)}</div></div></div>
        <div class="row"><div class="grow"><div class="lbl">N° passeport</div><div class="val mono">${esc(p.passport.number)}</div></div>
          <div class="grow"><div class="lbl">N° citoyen</div><div class="val mono">${esc(p.citizenNumber)}</div></div></div>
        <div class="row"><div class="grow"><div class="lbl">Émis le</div><div class="val">${day(p.passport.issued_at)}</div></div>
          <div class="grow"><div class="lbl">Expire le</div><div class="val">${day(p.passport.expires_at)}</div></div></div>
      </div>
      <div style="height:12px"></div>
      <div class="card"><h2>🏠 Historique de résidence</h2><div class="list">
        ${p.residences.map((r) => `<div class="item"><div class="ico">${esc(r.flag)}</div><div class="grow"><b>${esc(r.city)}</b><div class="faint">${day(r.started_at)} → ${r.ended_at ? day(r.ended_at) : 'aujourd’hui'}</div></div>${r.ended_at ? '' : '<span class="tag ok">Actuelle</span>'}</div>`).join('')}
      </div></div>
      <div class="card"><h2>🛂 Visas ${devPill}</h2><div class="muted small">Les demandes de visa (tourisme, travail, études…) arrivent avec la Phase 4.</div></div>`);
  };

  async function loadWorld() { S.world = await api('GET', '/world'); return S.world; }

  pages.world = async () => {
    const w = await loadWorld();
    const mine = S.me.citizen.cityId;
    const cities = w.countries.flatMap((co) => co.cities);
    const pins = cities.map((ci) => `<g class="pin ${ci.id === mine ? 'mine' : ''}" data-go="cityview/${ci.id}">
        <circle class="dot" cx="${ci.map_x}" cy="${ci.map_y}" r="${9 + Math.min(12, Math.sqrt(ci.population) * 3)}"></circle>
        <text x="${ci.map_x > 820 ? ci.map_x - 14 : ci.map_x + 14}" y="${ci.map_y + 6}" text-anchor="${ci.map_x > 820 ? 'end' : 'start'}">${esc(ci.name)}</text></g>`).join('');
    const continents = [
      ['Aurélis', 70, 20, 380, 240], ['Solvaria', 190, 390, 410, 190], ['Nimbara', 590, 70, 290, 190], ['Lumen', 700, 360, 280, 160],
    ].map(([n, x, y, wd, ht]) => `<rect x="${x}" y="${y}" width="${wd}" height="${ht}" rx="70" fill="rgba(167,123,255,.07)" stroke="rgba(167,123,255,.25)" stroke-dasharray="6 6"></rect>
      <text x="${x + 18}" y="${y + 32}" style="fill:#8f86c4;font-size:22px;font-weight:700;letter-spacing:2px">${esc(n.toUpperCase())}</text>`).join('');
    render(`${header('Carte du monde', `${w.countries.length} pays · ${cities.length} villes`)}
      <div class="map"><svg viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid meet">${continents}${pins}</svg></div>
      <div class="faint" style="margin:6px 2px 12px">Touchez une ville. La taille des points reflète la population réelle.</div>
      ${w.countries.map((co) => `<div class="card"><h2>${esc(co.flag)} ${esc(co.name)} <span class="tag">${esc(co.continent)}</span></h2>
        <div class="faint" style="margin:-4px 0 6px">${esc(co.description)}</div><div class="list">
        ${co.cities.map((ci) => `<div class="item link" data-go="cityview/${ci.id}"><div class="ico">🏙️</div><div class="grow"><b>${esc(ci.name)}</b>${ci.id === mine ? ' <span class="tag gold">Chez moi</span>' : ''}
          <div class="faint">${fmt(ci.population)} hab. · ${fmt(ci.employed)} emplois · impôt ${pct(ci.income_tax_bps)}</div></div><span class="muted">›</span></div>`).join('')}
        </div></div>`).join('')}`);
  };

  async function cityPage(id, own) {
    const c = await api('GET', `/cities/${id}`);
    const mine = S.me.citizen.cityId === c.id;
    const ix = c.indices;
    render(`${header(c.name, `${esc(c.flag)} ${esc(c.country)} · ${esc(c.region)}`, !own)}
      <div class="card hero"><div class="muted">${esc(c.description)}</div>
        <div class="stats" style="margin-top:12px">
          <div class="stat"><div class="k">👥 Population</div><div class="v">${fmt(c.population)}</div></div>
          <div class="stat"><div class="k">💼 Emplois occupés</div><div class="v">${fmt(c.employed)}</div></div>
          <div class="stat"><div class="k">📉 Chômage</div><div class="v">${c.unemploymentRate === null ? '—' : `${c.unemploymentRate} %`}</div></div>
          <div class="stat"><div class="k">🏦 Trésor municipal</div><div class="v">${fmt(c.treasury)} BC</div></div>
          <div class="stat"><div class="k">🧾 Impôt sur le revenu</div><div class="v">${pct(c.income_tax_bps)}</div></div>
          <div class="stat"><div class="k">💰 Impôts collectés</div><div class="v">${fmt(c.taxesCollected)} BC</div></div>
        </div></div>
      <div class="card"><h2>🏛️ Gouvernement ${devPill}</h2><div class="muted small">Les premières élections présidentielles ouvriront avec la Phase 3.</div></div>
      <div class="card"><h2>📊 Indices de développement ${devPill}</h2>
        <div class="stats">${[['🎓 Éducation', ix.education], ['🏥 Santé', ix.health], ['🛡️ Sécurité', ix.security], ['🛣️ Infrastructures', ix.infrastructure], ['🌳 Environnement', ix.environment], ['🧳 Tourisme', ix.tourism]]
    .map(([k, v]) => `<div class="stat"><div class="k">${k}</div>${v === null ? na : `<div class="v">${v}</div>`}</div>`).join('')}</div>
        <div class="faint" style="margin-top:8px">Ces indices seront calculés à partir des projets réellement construits. Aucune valeur n’est inventée.</div></div>
      <div class="card"><h2>🏘️ Quartiers</h2><div class="list">${c.districts.map((d) => `<div class="item"><div class="ico">📍</div><div class="grow">${esc(d.name)}</div><span class="muted mono">${fmt(d.population)} hab.</span></div>`).join('')}</div></div>
      <div class="card"><h2>💼 Métiers exercés</h2>${c.jobs.length ? `<div class="list">${c.jobs.map((j) => `<div class="item"><div class="ico">${esc(j.emoji)}</div><div class="grow">${esc(j.title)}</div><span class="mono">${j.n}</span></div>`).join('')}</div>` : '<div class="muted small">Personne ne travaille encore ici.</div>'}</div>
      <div class="card"><h2>🆕 Nouveaux citoyens</h2>${c.newestCitizens.length ? `<div class="btns">${c.newestCitizens.map((n) => `<span class="tag">${esc(n.avatar)} ${esc(n.pseudonym)}</span>`).join('')}</div>` : '<div class="muted small">Aucun citoyen pour l’instant. Sois le premier !</div>'}</div>
      ${mine ? '<button class="btn secondary" data-go="world">🗺️ Explorer d’autres villes</button>'
    : `<button class="btn" data-act="move" data-arg="${c.id}" data-name="${esc(c.name)}" data-fee="${c.move_in_fee}">🏠 S’installer à ${esc(c.name)} · ${fmt(c.move_in_fee)} BC</button>
         <div class="faint" style="margin-top:6px">Ton emploi public actuel prendra fin. Tes biens, relations et historique sont conservés. Un déménagement tous les 7 jours virtuels.</div>`}`);
  }
  pages.city = () => cityPage(S.me.citizen.cityId, true);
  pages.cityview = (id) => cityPage(id, false);

  pages.bank = async () => {
    const b = await api('GET', '/bank');
    const r = b.rules;
    const kinds = { wallet: 'Disponible', savings: 'Épargne', points: 'Points' };
    render(`${header('Banque', 'Billion Coins — monnaie fictive du jeu', false)}
      <div class="stats three">
        <div class="stat"><div class="k">💰 Disponible</div><div class="v">${fmt(b.wallet)}</div></div>
        <div class="stat"><div class="k">🐖 Épargne</div><div class="v">${fmt(b.savings)}</div></div>
        <div class="stat"><div class="k">🎯 Points</div><div class="v">${fmt(b.points)}</div></div>
      </div><div style="height:12px"></div>
      <div class="card"><h2>🐖 Épargne</h2>
        <div class="faint">Intérêts : ${pct(r.savingsDailyInterestBps)} par jour virtuel, calculés jusqu’à ${fmt(r.savingsInterestCap)} BC d’épargne.</div>
        <input class="in" id="sv-amt" type="number" inputmode="numeric" min="1" placeholder="Montant en BC" style="margin-top:10px">
        <div class="btns" style="margin-top:8px"><button class="btn" data-act="deposit">Déposer</button><button class="btn secondary" data-act="withdraw">Retirer</button></div></div>
      <div class="card"><h2>💸 Virement à un citoyen</h2>
        <label class="f">Pseudonyme du destinataire</label><input class="in" id="tr-to" autocomplete="off" placeholder="ex. lea_m">
        <label class="f">Montant (BC)</label><input class="in" id="tr-amt" type="number" inputmode="numeric" min="1">
        <div class="faint" id="tr-fee" style="margin-top:6px">Frais : ${pct(r.transferFeeBps)} (min. ${r.transferMinFee} BC), détruits pour limiter l’inflation. Plafond : ${fmt(r.transferDailyLimit)} BC/jour (déjà ${fmt(r.transferredToday)}).</div>
        <button class="btn" style="margin-top:10px" data-act="transfer">Envoyer</button></div>
      <div class="card"><h2>📜 Historique</h2>${b.history.length ? `<div class="list">${b.history.map((e) => `<div class="item"><div class="grow"><div class="ellipsis">${esc(e.memo || e.tx_kind)}</div><div class="faint">${date(e.created_at)} · ${kinds[e.account_kind] || e.account_kind}</div></div>
        <span class="amt ${e.amount > 0 ? 'plus' : 'minus'}">${e.amount > 0 ? '+' : ''}${fmt(e.amount)} ${e.currency === 'RP' ? 'pts' : 'BC'}</span></div>`).join('')}</div>` : '<div class="muted small">Aucune opération.</div>'}</div>
      <div class="card"><h2>🏦 Prêts & assurance ${devPill}</h2><div class="muted small">Les prêts à taux affichés et l’assurance arrivent avec la Phase 2b.</div></div>`);
    const amt = document.getElementById('tr-amt');
    amt.addEventListener('input', () => {
      const v = Number.parseInt(amt.value, 10) || 0;
      const fee = v ? Math.max(r.transferMinFee, Math.floor((v * r.transferFeeBps) / 10000)) : 0;
      document.getElementById('tr-fee').textContent = v ? `Frais : ${fmt(fee)} BC · total débité : ${fmt(v + fee)} BC (frais détruits).` : '';
    });
  };

  pages.jobs = async () => {
    const j = await api('GET', '/jobs');
    const lvl = S.me.citizen.level;
    render(`${header('Emploi', `Administration de ${esc(j.city.name)} · impôt ${pct(j.city.incomeTaxBps)}`)}
      ${j.current ? `<div class="card hero"><h2>${esc(j.current.emoji)} ${esc(j.current.title)}</h2>
        <div class="muted small">Depuis le ${day(j.current.started_at)} · ${fmt(j.current.daily_salary)} BC brut par jour virtuel</div>
        <div class="btns" style="margin-top:12px"><button class="btn" data-act="shift">Faire mon service</button><button class="btn danger sm" data-act="resign">Démissionner</button></div></div>`
    : '<div class="notice">Choisis un poste dans l’administration de ta ville. Embauche immédiate si tu as le niveau requis. Les entreprises privées arriveront en Phase 2b.</div>'}
      <div class="card"><h2>📋 Offres</h2><div class="list">
        ${j.offers.map((o) => `<div class="item"><div class="ico">${esc(o.emoji)}</div><div class="grow"><b>${esc(o.title)}</b>
          <div class="faint">${esc(o.description)}</div>
          <div class="faint">Niv. ${o.minLevel} · ${fmt(o.dailySalary)} BC brut → ${fmt(o.netSalary)} net · +${o.xpPerShift} XP · ⚡${o.energyCost}</div></div>
          ${j.current && j.current.code === o.code ? '<span class="tag ok">Ton poste</span>'
    : o.eligible ? `<button class="btn sm secondary" data-act="apply" data-arg="${o.code}" ${j.current ? 'disabled' : ''}>Postuler</button>` : `<span class="tag">Niv. ${o.minLevel}</span>`}</div>`).join('')}
      </div></div>
      <div class="faint">Ton niveau : ${lvl}. Un service par jour virtuel ; l’impôt sur le revenu alimente le trésor de ta ville.</div>`);
  };

  pages.missions = async () => {
    const list = await api('GET', '/missions');
    const daily = list.filter((m) => m.cadence === 'daily');
    const weekly = list.filter((m) => m.cadence === 'weekly');
    render(`${header('Missions', 'Récompenses annoncées avant de participer', false)}
      <div class="card"><h2>☀️ Quotidiennes <span class="tag">${daily[0] ? `reset ${date(daily[0].resetsAt)}` : ''}</span></h2><div class="list">${daily.map(missionHtml).join('')}</div></div>
      <div class="card"><h2>📅 Hebdomadaires <span class="tag">${weekly[0] ? `reset ${day(weekly[0].resetsAt)}` : ''}</span></h2><div class="list">${weekly.map(missionHtml).join('')}</div></div>
      <div class="card"><h2>🌟 Saisonnières ${devPill}</h2><div class="muted small">Missions de longue durée (patrimoine, entreprise, développement de ville) avec la Phase 7.</div></div>
      <button class="btn secondary" data-go="rewards">🎁 Mes points de récompense</button>`);
  };

  const RSTATUS = { pending: ['En attente', 'warn'], reviewing: ['En vérification', 'warn'], approved: ['Approuvée — distribution à venir', 'ok'], distributing: ['Distribution en cours', 'warn'], distributed: ['Distribuée', 'ok'], rejected: ['Refusée', 'bad'], cancelled: ['Annulée', ''] };

  pages.rewards = async () => {
    const s = await api('GET', '/rewards');
    const can = s.points >= s.minPoints && s.accountOldEnough && !s.openRequest;
    render(`${header('Récompenses', 'Points gagnés par tes missions')}
      <div class="card hero"><div class="muted small">Points de récompense</div><div class="big">${fmt(s.points)} <span class="muted small">/ seuil ${s.minPoints}</span></div>
        <div style="margin-top:8px">${bar(Math.min(s.points, s.minPoints), s.minPoints, ' ')}</div></div>
      <div class="notice ${s.pointsPerStar ? '' : 'warn'}">
        ${s.pointsPerStar ? `Taux actuel : <b>${s.pointsPerStar} points = 1 ⭐</b>. Chaque demande est vérifiée puis distribuée uniquement via un mécanisme officiel Telegram.`
    : 'La conversion des points en Telegram Stars <b>n’est pas encore ouverte</b> : le mécanisme officiel de distribution est en cours de vérification. Tes points sont conservés. Tu peux déjà déposer une demande ; elle restera en attente.'}
      </div>
      ${s.openRequest ? `<div class="card"><h2>📨 Demande en cours <span class="tag ${RSTATUS[s.openRequest.status][1]}">${RSTATUS[s.openRequest.status][0]}</span></h2>
        <div class="kv"><span class="k">Points</span><span class="v">${fmt(s.openRequest.points)}</span><span class="k">Stars</span><span class="v">${s.openRequest.stars_amount ?? '—'}</span><span class="k">Déposée</span><span class="v">${date(s.openRequest.created_at)}</span></div>
        ${s.openRequest.status === 'pending' ? '<button class="btn ghost" style="margin-top:10px" data-act="rcancel">Annuler et récupérer mes points</button>' : ''}</div>`
    : `<div class="card"><h2>📨 Nouvelle demande</h2>
        ${s.accountOldEnough ? '' : `<div class="faint">Disponible à partir du ${date(s.eligibleAfter)} (ancienneté minimale, anti-fraude).</div>`}
        <label class="f">Points à utiliser (min. ${s.minPoints})</label><input class="in" id="rw-pts" type="number" min="${s.minPoints}" max="${s.points}" value="${Math.max(s.minPoints, s.points)}">
        <button class="btn" style="margin-top:10px" data-act="rrequest" ${can ? '' : 'disabled'}>Déposer la demande</button></div>`}
      <div class="card"><h2>🗂️ Historique</h2>${s.requests.length ? `<div class="list">${s.requests.map((q) => `<div class="item"><div class="grow"><b>${fmt(q.points)} pts</b>${q.stars_amount ? ` → ${q.stars_amount} ⭐` : ''}<div class="faint">${date(q.created_at)}${q.decision_reason ? ` · ${esc(q.decision_reason)}` : ''}</div></div><span class="tag ${RSTATUS[q.status][1]}">${RSTATUS[q.status][0]}</span></div>`).join('')}</div>` : '<div class="muted small">Aucune demande.</div>'}</div>
      <div class="faint">« Distribuée » n’apparaît qu’après confirmation réelle. Aucune récompense n’est promise sans réserve financée.</div>`);
  };

  pages.shop = async () => {
    const s = await api('GET', '/shop');
    const tierTxt = s.tier.tier === 'free' ? 'Gratuit' : `💎 Premium jusqu’au ${day(s.tier.endsAt)}`;
    render(`${header('Premium & boutique', `Ton statut : ${esc(tierTxt)}`)}
      <div class="notice">Paiement en Telegram Stars pour des biens numériques. Le prix et la commission sont affichés avant l’achat, sans frais cachés. Le jeu reste entièrement jouable gratuitement : aucun achat n’influence les votes ni les classements.</div>
      ${s.products.map((p) => {
    const owned = p.category === 'cosmetic' && s.cosmetics.includes(p.code);
    return `<div class="card"><h2>${p.category === 'premium' ? '💎' : '🖼️'} ${esc(p.title)}</h2>
        <div class="muted small">${esc(p.description)}</div>
        <div class="kv" style="margin-top:10px"><span class="k">Prix</span><span class="v"><b>${fmt(p.priceStars)} ⭐</b></span>
          <span class="k">dont commission Butterfly Family (${pct(p.commission.rateBps)})</span><span class="v">${fmt(p.commission.stars)} ⭐</span>
          ${p.durationDays ? `<span class="k">Durée</span><span class="v">${p.durationDays} jours</span>` : ''}</div>
        <button class="btn ${p.category === 'premium' ? 'gold' : ''}" style="margin-top:12px" data-act="buy" data-arg="${p.code}" ${owned ? 'disabled' : ''}>${owned ? 'Déjà possédé' : `Acheter · ${fmt(p.priceStars)} ⭐`}</button></div>`;
  }).join('')}
      <div class="card"><h2>🏢 Business & 👑 Elite ${devPill}</h2><div class="muted small">Abonnements avec outils de gestion d’entreprise : avec la Phase 6.</div></div>
      <div class="faint">Problème de paiement ? Utilise /paysupport dans le bot.</div>`);
  };

  pages.notifications = async () => {
    const list = await api('GET', '/notifications');
    await api('POST', '/notifications/read');
    S.me.unreadNotifications = 0;
    render(`${header('Notifications')}<div class="card">${list.length ? `<div class="list">${list.map((n) => `<div class="item"><div class="grow"><b>${esc(n.title)}</b>${n.read_at ? '' : ' <span class="tag ok">Nouveau</span>'}<div class="small muted">${esc(n.body)}</div><div class="faint">${date(n.created_at)}</div></div></div>`).join('')}</div>` : '<div class="empty"><span class="e">🔔</span>Aucune notification.</div>'}</div>`);
  };

  pages.settings = async () => {
    const me = await refreshMe(); const p = me.citizen.privacy;
    const sw = (k, label) => `<label class="switch"><span>${label}</span><input type="checkbox" data-privacy="${k}" ${p[k] ? 'checked' : ''}></label>`;
    render(`${header('Paramètres')}
      <div class="card"><h2>🔒 Profil public</h2><div class="faint" style="margin-bottom:6px">Choisis ce que les autres citoyens voient.</div>
        ${sw('show_real_name', 'Prénom et nom')}${sw('show_city', 'Ville de résidence')}${sw('show_job', 'Emploi')}${sw('show_level', 'Niveau')}</div>
      <div class="card"><h2>🔔 Notifications</h2><label class="switch"><span>Messages du bot</span><input type="checkbox" id="notif" ${me.user.notifyEnabled ? 'checked' : ''}></label></div>
      <div class="card"><h2>ℹ️ À propos</h2><div class="list">
        <a class="item link" href="/terms.html" target="_blank"><div class="ico">📜</div><div class="grow">Conditions & confidentialité</div><span class="muted">›</span></a>
        <div class="item link" data-act="support"><div class="ico">🛟</div><div class="grow">Support</div><span class="muted">›</span></div>
      </div></div>`);
    document.querySelectorAll('[data-privacy]').forEach((el) => el.addEventListener('change', async () => {
      try { await api('PATCH', '/me/privacy', { [el.dataset.privacy]: el.checked }); toast('Enregistré'); } catch (e) { toast(e.message, true); el.checked = !el.checked; }
    }));
    document.getElementById('notif').addEventListener('change', async (ev) => {
      try { await api('PATCH', '/me/notifications', { enabled: ev.target.checked }); toast('Enregistré'); } catch (e) { toast(e.message, true); }
    });
  };

  pages.ranks = async () => {
    const lb = await api('GET', '/leaderboards');
    const sect = (t, rows, val) => `<div class="card"><h2>${t}</h2>${rows.length ? `<div class="list">${rows.map((r, i) => `<div class="item"><div class="ico">${i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</div><div class="grow ellipsis">${r.avatar ? `${esc(r.avatar)} ` : r.flag ? `${esc(r.flag)} ` : ''}${esc(r.pseudonym || r.name)}</div><span class="mono">${val(r)}</span></div>`).join('')}</div>` : '<div class="muted small">Pas encore de données.</div>'}</div>`;
    render(`${header('Classements', 'Calculés uniquement à partir des données du jeu')}
      ${sect('⭐ Citoyens — expérience', lb.topLevel, (r) => `niv. ${r.level}`)}
      ${sect('💼 Travailleurs de la semaine', lb.topWorkersWeek, (r) => `${r.shifts} services`)}
      ${sect('🏙️ Villes — population', lb.topCitiesPopulation, (r) => `${fmt(r.population)} hab.`)}
      ${sect('🏦 Villes — trésor municipal', lb.topCitiesTreasury, (r) => `${fmt(r.treasury)} BC`)}
      <div class="faint">Aucune position ne peut être achetée.</div>`);
  };

  pages.economy = async () => {
    const e = await api('GET', '/economy');
    const KIND = { starter_grant: 'Allocations de bienvenue', salary: 'Salaires', mission_reward: 'Missions', savings_interest: 'Intérêts', p2p_transfer: 'Frais de virement', life_meal: 'Repas', life_leisure: 'Loisirs' };
    render(`${header('Économie mondiale', 'Masse monétaire réelle, issue du registre comptable')}
      <div class="stats"><div class="stat"><div class="k">🪙 BC en circulation</div><div class="v">${fmt(e.supply.circulating)}</div></div>
        <div class="stat"><div class="k">➕ Total émis</div><div class="v">${fmt(e.supply.issued)}</div></div>
        <div class="stat"><div class="k">🔥 Total détruit</div><div class="v">${fmt(e.supply.destroyed)}</div></div>
        <div class="stat"><div class="k">🏛️ Trésors des villes</div><div class="v">${fmt(e.holdings.treasuries)}</div></div></div>
      <div style="height:12px"></div>
      <div class="card"><h2>⏱️ Dernières 24 h</h2>${e.last24h.length ? `<table class="t"><tr><th>Flux</th><th>Créés</th><th>Détruits</th></tr>${e.last24h.map((f) => `<tr><td>${esc(KIND[f.kind] || f.kind)}</td><td class="mono">${fmt(f.minted)}</td><td class="mono">${fmt(f.burned)}</td></tr>`).join('')}</table>` : '<div class="muted small">Aucun flux.</div>'}</div>
      <div class="card"><h2>📈 Inflation & prix ${devPill}</h2><div class="muted small">Indice des prix calculé quand le marché des biens sera ouvert (Phase 2b).</div></div>`);
  };

  // ───────────── Inscription ─────────────
  async function registerPage() {
    const w = await loadWorld();
    render(`<div class="brand">Butterfly Family</div>
      <div class="card hero" style="margin-top:8px"><div class="big">Bienvenue 🦋</div>
        <div class="muted">Deviens citoyen d’une civilisation virtuelle : travaille, épargne, progresse et fais grandir ta ville.</div></div>
      <div class="card"><h2>🪪 Ton identité virtuelle</h2>
        <label class="f">Prénom</label><input class="in" id="r-first" maxlength="32" autocomplete="off">
        <label class="f">Nom</label><input class="in" id="r-last" maxlength="32" autocomplete="off">
        <label class="f">Pseudonyme public</label><input class="in" id="r-pseudo" maxlength="20" autocomplete="off" placeholder="3 à 20 caractères">
        <label class="f">Pays</label><select class="in" id="r-country">${w.countries.map((c) => `<option value="${c.id}">${esc(c.flag)} ${esc(c.name)}</option>`).join('')}</select>
        <label class="f">Ville</label><select class="in" id="r-city"></select>
        <div class="faint" id="r-city-desc" style="margin-top:6px"></div>
        <label class="check"><input type="checkbox" id="r-terms"><span>J’accepte les <a href="/terms.html" target="_blank">conditions d’utilisation et la politique de confidentialité</a>. Je comprends que les BC sont fictifs et sans valeur réelle.</span></label>
        <button class="btn" data-act="register">Créer mon citoyen</button>
        <div class="faint" style="margin-top:8px">Aucun document d’identité n’est demandé. Ton identifiant Telegram est vérifié par le serveur.</div></div>`);
    const country = document.getElementById('r-country');
    const city = document.getElementById('r-city');
    const fill = () => {
      const co = w.countries.find((c) => String(c.id) === country.value);
      city.innerHTML = co.cities.filter((c) => c.is_open).map((c) => `<option value="${c.id}">${esc(c.name)} — ${fmt(c.population)} hab.</option>`).join('');
      desc();
    };
    const desc = () => {
      const ci = w.countries.flatMap((c) => c.cities).find((c) => String(c.id) === city.value);
      document.getElementById('r-city-desc').textContent = ci ? ci.description : '';
    };
    country.addEventListener('change', fill); city.addEventListener('change', desc); fill();
  }

  // ───────────── Administration ─────────────
  pages.admin = async () => {
    if (!S.me.isAdmin) return go('');
    const tab = S.adminTab;
    const tabs = [['overview', 'Vue'], ['citizens', 'Citoyens'], ['rewards', 'Récomp.'], ['payments', 'Paiem.'], ['config', 'Réglages'], ['audit', 'Audit']];
    const seg = `<div class="seg">${tabs.map(([k, t]) => `<button class="${tab === k ? 'on' : ''}" data-act="atab" data-arg="${k}">${t}</button>`).join('')}</div>`;
    let body = '';
    if (tab === 'overview') {
      const o = await api('GET', '/admin/overview');
      const L = o.finance.ledger; const dc = o.finance.declaredCapital || {}; const bp = o.finance.budgetProposal || {};
      body = `<div class="stats">${[['Utilisateurs', o.counts.users], ['Citoyens', o.counts.citizens], ['Actifs 24 h', o.counts.active24h], ['Suspendus', o.counts.suspended], ['Pays', o.counts.countries], ['Villes', o.counts.cities], ['Emplois', o.counts.employed], ['Récomp. à examiner', o.counts.rewards_to_review]]
        .map(([k, v]) => `<div class="stat"><div class="k">${k}</div><div class="v">${fmt(v)}</div></div>`).join('')}</div><div style="height:12px"></div>
        <div class="card"><h2>⭐ Finances (Stars)</h2><div class="kv">
          <span class="k">Revenus bruts</span><span class="v">${fmt(o.finance.grossStars)}</span>
          <span class="k">Remboursés</span><span class="v">${fmt(o.finance.refundedStars)}</span>
          <span class="k">Revenus nets</span><span class="v">${fmt(o.finance.netStars)}</span>
          <span class="k">Commissions (20 %)</span><span class="v">${fmt(o.finance.commissionStars)}</span>
          <span class="k">BOT_STARS_REVENUE</span><span class="v">${fmt(L.BOT_STARS_REVENUE)}</span>
          <span class="k">REWARD_RESERVE</span><span class="v">${fmt(L.REWARD_RESERVE)}</span>
          <span class="k">PENDING_REWARDS</span><span class="v">${fmt(L.PENDING_REWARDS)}</span>
          <span class="k">DISTRIBUTED_REWARDS</span><span class="v">${fmt(L.DISTRIBUTED_REWARDS)}</span>
          <span class="k">Déficit de remboursement</span><span class="v">${fmt(L.refundDeficit)}</span>
          <span class="k">Solde réel du bot (Telegram)</span><span class="v">${o.finance.botStarBalance === null ? 'indisponible' : fmt(o.finance.botStarBalance)}</span></div></div>
        <div class="card"><h2>🏦 Capital annoncé <span class="tag ${dc.verified ? 'ok' : 'warn'}">${dc.verified ? 'Vérifié' : 'Non vérifié'}</span></h2>
          <div class="big">${fmt(dc.stars)} ⭐</div><div class="faint">${esc(dc.note)}</div>
          <div class="faint" style="margin-top:8px">Répartition proposée : réserve ${fmt(bp.rewards)} · événements ${fmt(bp.events)} · lancement ${fmt(bp.launch)} · sécurité ${fmt(bp.safety)}. Proposition de gestion, pas une autorisation de transfert.</div></div>
        <div class="card"><h2>🪙 Économie BC</h2><div class="kv"><span class="k">En circulation</span><span class="v">${fmt(o.economy.supply.circulating)}</span><span class="k">Émis</span><span class="v">${fmt(o.economy.supply.issued)}</span><span class="k">Détruits</span><span class="v">${fmt(o.economy.supply.destroyed)}</span></div></div>`;
    } else if (tab === 'citizens') {
      body = `<div class="card"><div class="row"><input class="in grow" id="a-q" placeholder="Pseudo, nom, n° citoyen, ID Telegram"><button class="btn sm" data-act="asearch">Chercher</button></div></div><div id="a-res"></div>`;
    } else if (tab === 'rewards') {
      const list = await api('GET', '/admin/rewards');
      body = list.length ? list.map((r) => `<div class="card"><div class="row between"><b>#${r.id} · ${esc(r.pseudonym)}</b><span class="tag ${RSTATUS[r.status][1]}">${RSTATUS[r.status][0]}</span></div>
        <div class="faint">${fmt(r.points)} pts${r.stars_amount ? ` → ${r.stars_amount} ⭐` : ''} · ${date(r.created_at)} · citoyen depuis ${day(r.citizen_since)}</div>
        ${['pending', 'reviewing', 'approved'].includes(r.status) ? `<input class="in" style="margin-top:8px" id="rr-${r.id}" placeholder="Motif de refus / preuve de distribution">
        <div class="btns" style="margin-top:8px">
          ${r.status === 'pending' ? `<button class="btn sm secondary" data-act="arew" data-arg="review" data-id="${r.id}">Examiner</button>` : ''}
          ${r.status !== 'approved' ? `<button class="btn sm" data-act="arew" data-arg="approve" data-id="${r.id}">Approuver</button>` : `<button class="btn sm gold" data-act="arew" data-arg="distributed" data-id="${r.id}">Marquer distribuée (preuve)</button>`}
          <button class="btn sm danger" data-act="arew" data-arg="reject" data-id="${r.id}">Refuser</button></div>` : ''}
        ${r.proof_reference ? `<div class="faint">Preuve : ${esc(r.proof_reference)}</div>` : ''}</div>`).join('') : '<div class="card empty">Aucune demande.</div>';
    } else if (tab === 'payments') {
      const list = await api('GET', '/admin/payments');
      body = `<div class="card scroll-x">${list.length ? `<table class="t"><tr><th>#</th><th>Citoyen</th><th>Produit</th><th>⭐</th><th>Statut</th><th></th></tr>${list.map((p) => `<tr><td>${p.id}</td><td>${esc(p.pseudonym || p.telegram_id)}</td><td>${esc(p.product_code)}</td><td>${p.amount_stars}</td><td><span class="tag ${p.status === 'paid' ? 'ok' : 'bad'}">${p.status === 'paid' ? 'payé' : 'remboursé'}</span><div class="faint">${date(p.paid_at)}</div></td><td>${p.status === 'paid' ? `<button class="btn sm danger" data-act="arefund" data-id="${p.id}">Rembourser</button>` : ''}</td></tr>`).join('')}</table>` : '<div class="empty">Aucun paiement.</div>'}</div>`;
    } else if (tab === 'config') {
      const [o, products] = await Promise.all([api('GET', '/admin/overview'), api('GET', '/admin/products')]);
      body = `<div class="card"><h2>🎁 Récompenses</h2>
          <label class="f">Points pour 1 ⭐ (vide = conversion fermée)</label><input class="in" id="c-rate" type="number" min="1" value="${o.settings.rewardPointsPerStar ?? ''}">
          <label class="switch"><span>Distribution ouverte</span><input type="checkbox" id="c-dist" ${o.settings.rewardsDistributionEnabled ? 'checked' : ''}></label>
          <label class="switch"><span>Mode maintenance</span><input type="checkbox" id="c-maint" ${o.settings.maintenance ? 'checked' : ''}></label>
          <label class="f">Motif (obligatoire, journalisé)</label><input class="in" id="c-reason">
          <button class="btn" style="margin-top:10px" data-act="asettings">Enregistrer</button></div>
        <div class="card"><h2>🏦 Affecter à la réserve</h2><div class="faint">Depuis le revenu net réellement encaissé (${fmt(o.finance.ledger.revenueNet)} ⭐ disponibles).</div>
          <div class="row" style="margin-top:8px"><input class="in" id="c-alloc" type="number" min="1" placeholder="Stars"><button class="btn sm" data-act="aalloc">Affecter</button></div></div>
        <div class="card"><h2>🛒 Produits</h2>${products.map((p) => `<div class="item"><div class="grow"><b>${esc(p.title)}</b><div class="faint">${esc(p.code)}</div></div>
          <input class="in" style="width:90px" type="number" min="1" id="p-${p.code}" value="${p.price_stars}">
          <label class="small"><input type="checkbox" id="pa-${p.code}" ${p.active ? 'checked' : ''}> actif</label>
          <button class="btn sm secondary" data-act="aprod" data-arg="${p.code}">OK</button></div>`).join('')}</div>`;
    } else if (tab === 'audit') {
      const list = await api('GET', '/admin/audit?limit=150');
      body = `<div class="card scroll-x"><table class="t"><tr><th>Date</th><th>Acteur</th><th>Action</th><th>Cible</th><th>Motif</th></tr>${list.map((a) => `<tr><td class="faint">${date(a.created_at)}</td><td>${esc(a.actor_type)}${a.actor_id ? ` ${esc(a.actor_id)}` : ''}</td><td>${esc(a.action)}</td><td>${esc(a.target_type || '')} ${esc(a.target_id || '')}</td><td>${esc(a.reason || '')}</td></tr>`).join('')}</table></div><div class="faint">Journal en ajout seul : aucune modification ni suppression n’est possible.</div>`;
    }
    render(`${header('Administration', 'Accès vérifié côté serveur')}${seg}${body}`);
  };

  async function adminCitizen(id) {
    const d = await api('GET', `/admin/citizens/${id}`);
    const c = d.citizen;
    document.getElementById('a-res').innerHTML = `<div class="card"><h2>${esc(c.avatar)} ${esc(c.pseudonym)} <span class="tag ${c.status === 'active' ? 'ok' : 'bad'}">${esc(c.status)}</span></h2>
      <div class="kv"><span class="k">Nom</span><span class="v">${esc(c.first_name)} ${esc(c.last_name)}</span><span class="k">N°</span><span class="v">${esc(c.citizen_number)}</span>
      <span class="k">Telegram</span><span class="v">${esc(c.telegram_id)} ${c.tg_username ? `@${esc(c.tg_username)}` : ''}</span><span class="k">Inscrit</span><span class="v">${date(c.created_at)}</span>
      <span class="k">Vu</span><span class="v">${date(c.last_seen_at)}</span>${d.accounts.map((a) => `<span class="k">${esc(a.kind)}</span><span class="v">${fmt(a.balance)} ${esc(a.currency)}</span>`).join('')}</div>
      ${c.suspended_reason ? `<div class="notice warn" style="margin-top:8px">Suspendu : ${esc(c.suspended_reason)}</div>` : ''}
      <input class="in" id="a-reason" placeholder="Motif (obligatoire)" style="margin-top:10px">
      <button class="btn ${c.status === 'active' ? 'danger' : ''}" style="margin-top:8px" data-act="asusp" data-id="${c.id}" data-arg="${c.status === 'active' ? 'suspend' : 'unsuspend'}">${c.status === 'active' ? 'Suspendre' : 'Rétablir'}</button></div>
      <div class="card"><h2>Transactions</h2><div class="list">${d.history.slice(0, 20).map((e) => `<div class="item"><div class="grow"><div class="ellipsis small">${esc(e.memo)}</div><div class="faint">${date(e.created_at)}</div></div><span class="amt ${e.amount > 0 ? 'plus' : 'minus'}">${fmt(e.amount)} ${esc(e.currency)}</span></div>`).join('') || '<div class="muted small">—</div>'}</div></div>
      <div class="card"><h2>Paiements</h2>${d.payments.map((p) => `<div class="small">#${p.id} ${esc(p.product_code)} · ${p.amount_stars} ⭐ · ${esc(p.status)}</div>`).join('') || '<div class="muted small">—</div>'}</div>`;
  }

  // ───────────── Actions ─────────────
  const val = (id) => (document.getElementById(id) || {}).value;
  const ACT = {
    back: () => history.back(),
    support: () => { if (tg && tg.openTelegramLink) tg.openTelegramLink(S.cfg.supportUrl); else window.open(S.cfg.supportUrl); },
    async register() {
      if (!document.getElementById('r-terms').checked) return toast('Accepte les conditions pour continuer.', true);
      S.me = await api('POST', '/register', {
        firstName: val('r-first'), lastName: val('r-last'), pseudonym: val('r-pseudo'), cityId: Number(val('r-city')), acceptTerms: true,
      });
      toast('🎉 Bienvenue, citoyen !'); boot();
    },
    async shift() {
      const r = await api('POST', '/jobs/shift');
      toast(`+${fmt(r.net)} BC net (impôt ${fmt(r.tax)} BC)${r.leveledUp ? ` · Niveau ${r.level} !` : ''}`);
      await refreshMe(); show();
    },
    async life(el) { await api('POST', `/life/${el.dataset.arg}`); toast('C’est fait !'); await refreshMe(); show(); },
    async claim(el) { const r = await api('POST', `/missions/${el.dataset.arg}/claim`); toast(`+${fmt(r.rewardBc)} BC · +${r.rewardPoints} points`); await refreshMe(); show(); },
    async apply(el) { await api('POST', '/jobs/apply', { code: el.dataset.arg }); toast('Contrat signé !'); await refreshMe(); show(); },
    async resign() { if (await confirmBox('Démissionner de ton poste ?')) { await api('POST', '/jobs/resign'); toast('Démission enregistrée'); await refreshMe(); show(); } },
    async avatar(el) { await api('PATCH', '/me/avatar', { avatar: el.dataset.arg }); toast('Avatar mis à jour'); show(); },
    async deposit() { await api('POST', '/bank/deposit', { amount: Number(val('sv-amt')) }); toast('Dépôt effectué'); await refreshMe(); show(); },
    async withdraw() { await api('POST', '/bank/withdraw', { amount: Number(val('sv-amt')) }); toast('Retrait effectué'); await refreshMe(); show(); },
    async transfer(el) {
      const to = val('tr-to'); const amount = Number(val('tr-amt'));
      if (!to || !amount) return toast('Destinataire et montant requis.', true);
      if (!(await confirmBox(`Envoyer ${fmt(amount)} BC à ${to} ?`))) return undefined;
      el.disabled = true;
      const r = await api('POST', '/bank/transfer', { to, amount, requestId: uuid() });
      toast(`Envoyé : ${fmt(r.amount)} BC (frais ${fmt(r.fee)})`); await refreshMe(); show();
    },
    async move(el) {
      if (!(await confirmBox(`S’installer à ${el.dataset.name} pour ${fmt(el.dataset.fee)} BC ? Ton emploi public actuel prendra fin.`))) return;
      await api('POST', '/residence/move', { cityId: Number(el.dataset.arg) }); toast('Bienvenue dans ta nouvelle ville !'); await refreshMe(); go('city');
    },
    async rrequest() { await api('POST', '/rewards/request', { points: Number(val('rw-pts')) }); toast('Demande déposée'); await refreshMe(); show(); },
    async rcancel() { await api('POST', '/rewards/cancel'); toast('Demande annulée, points restitués'); await refreshMe(); show(); },
    async buy(el) {
      const { link } = await api('POST', `/shop/${el.dataset.arg}/invoice`);
      if (!tg || !tg.openInvoice) { window.open(link); return; }
      tg.openInvoice(link, async (status) => {
        if (status === 'paid') {
          toast('Paiement reçu, confirmation en cours…');
          for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 1500)); await refreshMe(); if (S.me.unreadNotifications) break; }
          show();
        } else if (status === 'failed') toast('Le paiement a échoué.', true);
      });
    },
    atab(el) { S.adminTab = el.dataset.arg; show(); },
    async asearch() {
      const rows = await api('GET', `/admin/citizens?q=${encodeURIComponent(val('a-q') || '')}`);
      document.getElementById('a-res').innerHTML = `<div class="card">${rows.length ? `<div class="list">${rows.map((r) => `<div class="item link" data-act="acit" data-id="${r.id}"><div class="grow"><b>${esc(r.pseudonym)}</b> <span class="faint">${esc(r.first_name)} ${esc(r.last_name)}</span><div class="faint">${esc(r.citizen_number)} · ${esc(r.city)} · tg ${esc(r.telegram_id)}</div></div><span class="tag ${r.status === 'active' ? 'ok' : 'bad'}">${esc(r.status)}</span></div>`).join('')}</div>` : '<div class="muted">Aucun résultat.</div>'}</div>`;
    },
    acit: (el) => adminCitizen(el.dataset.id),
    async asusp(el) {
      await api('POST', `/admin/citizens/${el.dataset.id}/${el.dataset.arg}`, { reason: val('a-reason') });
      toast('Enregistré'); adminCitizen(el.dataset.id);
    },
    async arew(el) {
      const id = el.dataset.id; const action = el.dataset.arg; const text = val(`rr-${id}`);
      const body = action === 'reject' ? { reason: text } : action === 'distributed' ? { proof: text } : {};
      const r = await api('POST', `/admin/rewards/${id}/${action}`, body);
      toast(`Statut : ${r.status}`); show();
    },
    async arefund(el) {
      const reason = window.prompt('Motif du remboursement (journalisé) :');
      if (!reason) return;
      await api('POST', `/admin/payments/${el.dataset.id}/refund`, { reason }); toast('Remboursé'); show();
    },
    async asettings() {
      const reason = val('c-reason');
      const rate = val('c-rate');
      await api('PUT', '/admin/settings/reward_points_per_star', { value: rate ? Number(rate) : null, reason });
      await api('PUT', '/admin/settings/rewards_distribution_enabled', { value: document.getElementById('c-dist').checked, reason });
      await api('PUT', '/admin/settings/maintenance', { value: document.getElementById('c-maint').checked, reason });
      toast('Paramètres enregistrés'); show();
    },
    async aalloc() {
      const reason = window.prompt('Motif de l’affectation (journalisé) :');
      if (!reason) return;
      await api('POST', '/admin/reserve/allocate', { amount: Number(val('c-alloc')), reason }); toast('Réserve affectée'); show();
    },
    async aprod(el) {
      const code = el.dataset.arg;
      await api('PATCH', `/admin/products/${code}`, { priceStars: Number(val(`p-${code}`)), active: document.getElementById(`pa-${code}`).checked });
      toast('Produit mis à jour');
    },
  };

  document.addEventListener('click', async (ev) => {
    const g = ev.target.closest('[data-go]');
    if (g) { ev.preventDefault(); go(g.dataset.go); return; }
    const a = ev.target.closest('[data-act]');
    if (!a || !ACT[a.dataset.act]) return;
    ev.preventDefault();
    if (a.tagName === 'BUTTON' && a.disabled) return;
    try { await ACT[a.dataset.act](a); } catch (e) { toast(e.message, true); if (a.tagName === 'BUTTON') a.disabled = false; }
  });

  async function show() {
    const { name, args } = route();
    if (tg && tg.BackButton) { if (TOP.includes(name)) tg.BackButton.hide(); else tg.BackButton.show(); }
    nav(TOP.includes(name) ? name : (name === 'cityview' ? 'city' : 'more'));
    try {
      if (DEV[name]) return devPage(name);
      const page = pages[name] || pages[''];
      if (!app.querySelector('.wrap')) loading();
      await page(...args);
    } catch (e) {
      render(`${header('Oups')}<div class="card empty"><span class="e">⚠️</span>${esc(e.message)}<div style="height:12px"></div><button class="btn secondary" data-act="back">Retour</button></div>`);
    }
    return undefined;
  }

  async function boot() {
    loading();
    if (!tg || !tg.initData) {
      document.querySelector('nav.tabs')?.remove();
      render(`<div class="card hero empty"><span class="e">🦋</span><div class="big">Butterfly Family</div><p class="muted">Cette application s’ouvre depuis Telegram, via le bot.</p></div>`);
      return;
    }
    try {
      S.cfg = await fetch('/api/public/config').then((r) => r.json());
      await refreshMe();
    } catch (e) {
      render(`<div class="card empty"><span class="e">⚠️</span>${esc(e.message)}</div>`); return;
    }
    if (!S.me.citizen) { document.querySelector('nav.tabs')?.remove(); await registerPage(); return; }
    if (S.me.user.status !== 'active') toast('⛔ Compte suspendu : consultation seule. Contacte le support pour contester.', true);
    window.onhashchange = show;
    show();
  }

  if (tg) {
    tg.ready(); tg.expand();
    try { tg.setHeaderColor('#0b0a14'); tg.setBackgroundColor('#0b0a14'); } catch { /* anciens clients */ }
    if (tg.BackButton) tg.BackButton.onClick(() => history.back());
  }
  boot();
}());
