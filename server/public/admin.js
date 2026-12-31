'use strict';
(() => {
  const { $, h, api, toast, clock } = MH;
  const KEY = 'manhunt:admin';
  const DARK_MODE_KEY = 'manhunt:dark-mode';
  let token = localStorage.getItem(KEY);
  let CAT = null; // Katalog: abilities, quests, defaults, superAdmin, storage
  function setDarkMode(enabled) {
    MH.setThemeDark(enabled);
    const button = $('#themeToggle');
    button.textContent = enabled ? '☀️' : '🌙';
    button.title = enabled ? 'Helles Design einschalten' : 'Darkmode einschalten';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(enabled));
  }
  setDarkMode(localStorage.getItem(DARK_MODE_KEY) !== '0');
  $('#themeToggle').addEventListener('click', () => {
    setDarkMode(!document.documentElement.classList.contains('theme-dark'));
  });
  const isSuper = () => !!(CAT && CAT.superAdmin);
  let checkingApprovals = false;
  const postponedApprovals = new Map();
  const fmtBytes = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : b >= 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);
  /** Speicherkontingent anzeigen (normale Accounts) */
  function renderQuota(st, games) {
    const box = $('#quota');
    if (!st || st.unlimited) { box.hidden = true; return; }
    const pct = Math.min(100, Math.round((st.used / st.quota) * 100));
    const open = (games || []).filter((g) => g.status !== 'ended').length;
    box.hidden = false;
    box.className = `card stack${pct >= 95 ? ' danger' : ''}`;
    box.replaceChildren(
      h('div', { class: 'row between' }, h('b', {}, '💾 Dein Speicher'), h('span', {}, `${fmtBytes(st.used)} von ${fmtBytes(st.quota)} (${pct} %)`)),
      h('div', { class: 'bar-progress' }, h('i', { style: `width:${pct}%` })),
      h('p', { class: 'small muted' }, `Fotos und Sprachnachrichten deiner Runden zählen dazu. Platz schaffst du mit „Fotos löschen“ (Ergebnis bleibt) oder „Löschen“. Offene Runden: ${open} von ${CAT.maxOpenGames}.`),
    );
  }

  /* Alle Einstellungen. Jedes Feature lässt sich hier an- oder ausschalten. */
  const FIELDS = [
    { group: 'Sichtbarkeit', items: [
      { k: 'publicListed', t: 'bool', label: '🌍 Unter „Offene Runden“ anzeigen', hint: 'Jeder mit Account kann die Runde dann finden und beitreten – nach Entfernung sortiert. Sonst nur mit Link oder Code.' },
      { k: '_place', t: 'place' },
    ] },
    { group: 'Standort', items: [
      { k: 'locationIntervalSec', t: 'num', label: 'Standort-Intervall (Sekunden)', hint: 'So oft wird der Standort normal geteilt. 60 = jede Minute.' },
      { k: 'headquartersHunterId', t: 'headquarters', label: 'Headquarter-Hunter', hint: 'Der gewählte Hunter muss keinen Standort freigeben. Nur in der Lobby änderbar.' },
      { k: 'recordTrail', t: 'bool', label: 'Wegerfassung aktivieren', hint: 'GPS-Positionen werden gesammelt und beim nächsten Standort-Ping gebündelt als Wegverlauf übertragen.' },
      { k: 'headStartMin', t: 'num', label: 'Vorsprung für Runner (Minuten)', hint: 'Hunter sehen die Runner erst nach dieser Zeit. 0 = aus.' },
      { k: 'fuzzMeters', t: 'num', label: 'Standort verwischen (Meter)', hint: 'Hunter sehen die Runner nur ungefähr, um bis zu X Meter versetzt. 0 = aus.' },
      { k: 'showTrail', t: 'bool', label: 'Spur der bisherigen Route anzeigen' },
      { k: 'showDistance', t: 'bool', label: 'Hunter sehen Entfernung und Richtung zum nächsten Runner' },
      { k: 'runnersVisibleToRunners', t: 'bool', label: 'Runner sehen sich gegenseitig auf der Karte' },
      { k: 'huntersVisibleToHunters', t: 'bool', label: 'Hunter sehen sich gegenseitig auf der Karte' },
      { k: 'huntersVisibleToRunners', t: 'bool', label: 'Runner sehen die Hunter auf der Karte' },
    ] },
    { group: 'Fotos und Live-Strafe', items: [
      { k: 'photosEnabled', t: 'bool', label: 'Regelmäßige Foto-Aufforderung für Runner' },
      { k: 'photoIntervalMin', t: 'num', label: 'Foto-Intervall (Minuten)' },
      { k: 'livePenaltyEnabled', t: 'bool', label: 'Live-Standort als Strafe, wenn das Foto zu spät kommt' },
      { k: 'photoGraceSec', t: 'num', label: 'Schonfrist nach Fälligkeit (Sekunden)', hint: 'Danach wird der Standort des Runners live (exakt, alle paar Sekunden) geteilt.' },
      { k: 'livePenaltyUntil', t: 'select', label: 'Live bis …', options: [['nextRound', 'zum Foto der nächsten Runde'], ['upload', 'zum nächsten hochgeladenen Foto']] },
      { k: 'liveIntervalSec', t: 'num', label: 'Intervall im Live-Modus (Sekunden)', hint: 'Gilt auch für Radar und Peilung.' },
    ] },
    { group: 'Quests', items: [
      { k: 'questsEnabled', t: 'bool', label: 'Quests (Challenges) an' },
      { k: 'questIntervalMin', t: 'num', label: 'Neue Quest alle (Minuten)' },
      { k: 'questMaxActive', t: 'num', label: 'Höchstens gleichzeitig aktive Quests pro Spieler' },
      { k: 'quests', t: 'quests' },
      { k: 'customQuests', t: 'custom' },
    ] },
    { group: 'Fähigkeiten', items: [
      { k: 'abilitiesEnabled', t: 'bool', label: 'Fähigkeiten an' },
      { k: 'adminGiftsEnabled', t: 'bool', label: 'Spielleitung darf Fähigkeiten verschenken', hint: 'Standardmäßig aus. Spielt die Spielleitung selbst mit, ist es immer gesperrt.' },
      { k: 'freezeImmunitySec', t: 'num', label: 'Nach einem Freeze sind Hunter so lange immun (Sekunden)', hint: 'Verhindert Dauer-Freeze durch mehrere Runner hintereinander.' },
      { k: 'abilities', t: 'abilities' },
    ] },
    { group: 'Fähigkeiten auf der Karte (Pickups)', items: [
      { k: 'pickupsEnabled', t: 'bool', label: 'An großen Orten (Supermärkte, Märkte, Bahnhöfe …) tauchen Fähigkeiten zum Einsammeln auf' },
      { k: 'pickupIntervalMin', t: 'num', label: 'Neue alle (Minuten)' },
      { k: 'pickupMax', t: 'num', label: 'Höchstens gleichzeitig' },
      { k: 'pickupSpacingM', t: 'num', label: 'Mindestabstand (Meter)', hint: 'Höchstens eine pro Umkreis. Mindestens 1000 m.' },
      { k: 'pickupCollectM', t: 'num', label: 'Einsammel-Radius (Meter)' },
      { k: 'pickupLifetimeMin', t: 'num', label: 'Liegt so lange (Minuten)' },
      { k: 'pickupSearchM', t: 'num', label: 'Suchradius um die Spielmitte (Meter)' },
      { k: 'pickupRandomFallback', t: 'bool', label: 'Gibt es keine großen Orte, zufällige Punkte verwenden' },
      { k: 'supplyDropsEnabled', t: 'bool', label: '📦 Versorgungsabwürfe: angekündigt, mit mehreren Fähigkeiten – lockt beide Teams an einen Ort' },
      { k: 'supplyDropIntervalMin', t: 'num', label: 'Abwurf alle (Minuten)' },
      { k: 'supplyDropWarnMin', t: 'num', label: 'Ankündigung vorher (Minuten)' },
      { k: 'supplyDropAbilities', t: 'num', label: 'Fähigkeiten pro Abwurf' },
    ] },
    { group: 'Spielende', items: [
      { k: 'gameMode', t: 'select', label: 'Spielmodus', options: [
        ['classic', 'Klassisch – gefangen bedeutet ausgeschieden'],
        ['convert', 'Überläufer – gefangen wird man Hunter'],
        ['prison', 'Gefängnis – Runner können Gefangene befreien'],
        ['mission', 'Mission – Runner erfüllen ein geheimes Ziel'],
      ] },
      { k: 'caughtEnabled', t: 'bool', label: '„Gefangen“-Funktion (Hunter markieren Runner als gefangen)' },
      { k: 'autoEndWhenAllCaught', t: 'bool', label: 'Spiel endet, sobald alle Runner gefangen sind' },
      { k: 'autoEndAfterMin', t: 'num', label: 'Spiel endet automatisch nach (Minuten)', hint: '0 = kein Zeitlimit. Bei Zeitablauf gewinnen die Runner.' },
    ] },
    { group: 'Gefängnis-Modus', items: [
      { k: 'prisonRescueSeconds', t: 'num', label: 'Befreiungszeit (Sekunden)', hint: 'So lange muss ein Runner im Gefängnisbereich bleiben.' },
      { k: 'prisonRescueLiveEnabled', t: 'bool', label: 'Befreienden Runner live für Hunter sichtbar machen' },
      { k: 'prisonRescueLiveDelaySec', t: 'num', label: 'Live-Standort nach (Sekunden)', hint: 'Zeit ab Beginn des Befreiungsversuchs; 0 = sofort.' },
      { k: '_prisonMap', t: 'prisonMap' },
    ] },
    { group: 'Missions-Modus', items: [
      { k: '_missions', t: 'missions' },
    ] },
    { group: 'Spielzone', items: [
      { k: 'zoneEnabled', t: 'bool', label: 'Spielzone aktivieren, Warnung beim Verlassen' },
      { k: 'zoneLat', t: 'num', step: 'any', label: 'Mittelpunkt: Breitengrad' },
      { k: 'zoneLng', t: 'num', step: 'any', label: 'Mittelpunkt: Längengrad' },
      { k: 'zoneRadiusM', t: 'num', label: 'Kreisradius (Meter; falls kein Polygon eingezeichnet ist)' },
      { k: '_here', t: 'button', label: 'Meinen aktuellen Standort als Mittelpunkt übernehmen' },
      { k: '_zoneMap', t: 'zoneMap' },
    ] },
    { group: 'Chat und Zuschauer', items: [
      { k: 'chatEnabled', t: 'bool', label: 'Team-Chat (jedes Team sieht nur seinen eigenen Chat)' },
      { k: 'allChatEnabled', t: 'bool', label: 'Zusätzlich ein Chat für alle (Zuschauer lesen nur mit)' },
      { k: 'voiceEnabled', t: 'bool', label: 'Sprachnachrichten im Team-Chat (wie ein Walkie-Talkie)' },
      { k: 'hunterCallEnabled', t: 'bool', label: 'Hunter-Gruppenanruf (Hunter sprechen, Spielleitung hört nur zu)' },
      { k: 'spectatorsEnabled', t: 'bool', label: 'Zuschauer dürfen beitreten' },
      { k: 'spectatorDelaySec', t: 'num', label: 'Zuschauer sehen alles verzögert um (Sekunden)', hint: 'Damit Zuschauer den Spielern nichts Aktuelles verraten können.' },
    ] },
    { group: 'Anti-Cheat', items: [
      { k: 'antiVpn', t: 'select', label: 'VPN/Proxy', options: [['off', 'nicht prüfen'], ['warn', 'erkennen und Spielleitung warnen'], ['block', 'blockieren']], hint: 'Die App meldet aktive VPNs. Zusätzlich kann der Server IP-Adressen prüfen (VPN_CHECK=ipapi).' },
      { k: 'antiSpoof', t: 'select', label: 'GPS-Fälschung', options: [['off', 'nicht prüfen'], ['warn', 'erkennen und Spielleitung warnen'], ['block', 'verdächtige Positionen ablehnen']], hint: 'Erkennt Fake-GPS-Apps, Teleports und unnatürlich exakte Positionen.' },
      { k: 'maxSpeedKmh', t: 'num', label: 'Verdächtig ab (km/h)' },
    ] },
  ];

  const TEAM = { runner: 'Runner', hunter: 'Hunter', any: 'Beide' };
  let uid = 0;
  function settingsForm(values, place = null, hunterPlayers = [], gameStatus = 'lobby') {
    const inputs = {}; const nested = {};
    let placeVal = place ? { ...place } : null;
    const root = h('div', { class: 'stack' });
    const tileSwitcher = (map) => {
      let tileLayer;
      const style = h('select', { 'aria-label': 'Kartenhintergrund' },
        h('option', { value: 'dark' }, 'Taktisch dunkel'),
        h('option', { value: 'standard' }, 'Normale Karte'),
        h('option', { value: 'topo' }, 'Topografische Karte'),
        h('option', { value: 'satellite' }, 'Satellitenkarte'));
      const setStyle = () => {
        if (tileLayer) map.removeLayer(tileLayer);
        const config = MH.mapTileConfig(style.value);
        map.getContainer().classList.toggle('map-theme-dark', style.value === 'dark');
        tileLayer = L.tileLayer(config.url, config.options).addTo(map);
      };
      style.addEventListener('change', setStyle);
      setStyle();
      return h('label', { class: 'settings-map-style' }, 'Kartenansicht', style);
    };
    for (const g of FIELDS) {
      const box = h('details', { class: 'fields card' }, h('summary', {}, g.group));
      const inner = h('div', { class: 'fields', style: 'margin-top:.8rem' });
      box.append(inner);
      for (const f of g.items) {
        const id = `f${++uid}`;
        if (f.t === 'bool') {
          const i = h('input', { type: 'checkbox', id, checked: !!values[f.k] });
          inputs[f.k] = i;
          inner.append(h('div', { class: 'field-bool' }, i, h('div', {}, h('label', { for: id }, f.label), f.hint && h('div', { class: 'hint' }, f.hint))));
        } else if (f.t === 'num') {
          const i = h('input', { type: 'number', id, value: values[f.k], step: f.step || '1', inputmode: 'decimal' });
          inputs[f.k] = i;
          inner.append(h('div', { class: 'field-num' }, h('label', { for: id }, f.label), i, f.hint && h('div', { class: 'hint' }, f.hint)));
        } else if (f.t === 'headquarters') {
          const i = h('select', { id, disabled: gameStatus === 'running' || hunterPlayers.length === 0 },
            h('option', { value: '', selected: !values[f.k] }, 'Kein Headquarter ausgewählt'),
            hunterPlayers.map((player) => h('option', {
              value: player.id, selected: values[f.k] === player.id,
            }, player.name)));
          inputs[f.k] = i;
          const hint = gameStatus === 'running'
            ? 'Während einer laufenden Runde ist die Auswahl gesperrt.'
            : hunterPlayers.length
              ? f.hint
              : 'Sobald ein Hunter der Runde beigetreten ist, kannst du ihn hier auswählen.';
          inner.append(h('div', { class: 'field-num wide' }, h('label', { for: id }, f.label), i, h('div', { class: 'hint' }, hint)));
        } else if (f.t === 'select') {
          const i = h('select', { id }, f.options.map(([v, l]) => h('option', { value: v, selected: values[f.k] === v }, l)));
          inputs[f.k] = i;
          inner.append(h('div', { class: 'field-num wide' }, h('label', { for: id }, f.label), i, f.hint && h('div', { class: 'hint' }, f.hint)));
        } else if (f.t === 'abilities') {
          nested.abilities = {};
          const rows = Object.values(CAT.abilities).map((a) => {
            const v = (values.abilities || {})[a.key] || CAT.defaults.abilities[a.key];
            const en = h('input', { type: 'checkbox', checked: v.enabled, title: 'erlaubt' });
            const st = h('input', { type: 'number', min: '0', max: '20', value: v.start, title: 'zum Start' });
            const ob = h('input', { type: 'checkbox', checked: v.obtainable, title: 'im Spiel erhältlich' });
            const du = a.durationSec ? h('input', { type: 'number', min: '10', max: '3600', value: v.durationSec, title: 'Dauer in Sekunden' }) : null;
            const cd = h('input', { type: 'number', min: '0', max: '3600', value: v.cooldownSec ?? a.cooldownSec ?? 0, title: 'Abklingzeit in Sekunden' });
            nested.abilities[a.key] = { en, st, ob, du, cd };
            return h('tr', {},
              h('td', {}, h('b', {}, `${a.icon} ${a.name}`), h('div', { class: 'hint' }, `${TEAM[a.team]} · ${a.desc}`)),
              h('td', {}, en), h('td', {}, st), h('td', {}, ob), h('td', {}, du || '–'), h('td', {}, cd));
          });
          inner.append(h('div', { class: 'tablewrap' }, h('table', { class: 'cfg' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Fähigkeit'), h('th', {}, 'Erlaubt'), h('th', {}, 'Zum Start'), h('th', {}, 'Im Spiel erhältlich'), h('th', {}, 'Dauer (s)'), h('th', {}, 'Abklingzeit (s)'))),
            h('tbody', {}, rows))));
        } else if (f.t === 'custom') {
          // Eigene Quests: Foto-Quest oder fester Ort
          const list = h('div', { class: 'stack' });
          nested.custom = [];
          const addRow = (q = {}) => {
            const row = { id: q.id };
            const inp = (attrs) => h('input', attrs);
            row.title = inp({ type: 'text', maxlength: '40', value: q.title || '', placeholder: 'Titel, z. B. „Zum Rathaus“' });
            row.desc = inp({ type: 'text', maxlength: '200', value: q.desc || '', placeholder: 'Beschreibung / Aufgabe' });
            row.icon = inp({ type: 'text', maxlength: '4', value: q.icon || '⭐', style: 'width:4rem' });
            row.team = h('select', {}, [['any', 'Alle'], ['runner', 'Runner'], ['hunter', 'Hunter']].map(([v, l]) => h('option', { value: v, selected: (q.team || 'any') === v }, l)));
            row.kind = h('select', {}, [['photo', '📷 Foto-Quest'], ['place', '📍 Ort erreichen']].map(([v, l]) => h('option', { value: v, selected: (q.kind || 'photo') === v }, l)));
            row.minutes = inp({ type: 'number', min: '1', max: '120', value: q.minutes ?? 10, title: 'Minuten' });
            row.points = inp({ type: 'number', min: '0', max: '1000', value: q.points ?? 50, title: 'Punkte' });
            row.reward = h('select', {}, [h('option', { value: 'random' }, 'Zufällige Fähigkeit'), h('option', { value: 'none' }, 'Nur Punkte'),
              ...Object.values(CAT.abilities).map((a) => h('option', { value: a.key }, `${a.icon} ${a.name}`))]);
            row.reward.value = q.reward || 'random';
            row.enabled = inp({ type: 'checkbox', checked: q.enabled !== false });
            row.lat = inp({ type: 'number', step: 'any', value: q.lat ?? '', placeholder: 'Breitengrad' });
            row.lng = inp({ type: 'number', step: 'any', value: q.lng ?? '', placeholder: 'Längengrad' });
            row.radiusM = inp({ type: 'number', min: '15', max: '500', value: q.radiusM ?? 40, title: 'Radius (m)' });
            row.placeName = inp({ type: 'text', maxlength: '60', value: q.placeName || '', placeholder: 'Ortsname (optional)' });
            const place = h('div', { class: 'row' }, row.lat, row.lng, row.radiusM, row.placeName,
              h('button', { class: 'btn small light', type: 'button', onclick: () => navigator.geolocation.getCurrentPosition((p) => {
                row.lat.value = p.coords.latitude.toFixed(6); row.lng.value = p.coords.longitude.toFixed(6);
              }, () => toast('Standort nicht verfügbar'), { enableHighAccuracy: true, timeout: 15000 }) }, '📍 Mein Standort'));
            const syncKind = () => { place.hidden = row.kind.value !== 'place'; };
            row.kind.addEventListener('change', syncKind); syncKind();
            const box = h('div', { class: 'card stack' },
              h('div', { class: 'row' }, row.enabled, row.icon, row.title, h('button', { class: 'btn small light', type: 'button', onclick: () => { box.remove(); nested.custom = nested.custom.filter((x) => x !== row); } }, 'Entfernen')),
              row.desc,
              h('div', { class: 'row' }, row.kind, row.team, h('label', {}, 'Min.', row.minutes), h('label', {}, 'Punkte', row.points), row.reward),
              place);
            nested.custom.push(row);
            list.append(box);
          };
          for (const q of values.customQuests || []) addRow(q);
          inner.append(h('h4', {}, 'Eigene Quests'), h('p', { class: 'hint' }, 'Foto-Quests werden per Foto erfüllt (du kannst sie unter „Fotos“ ablehnen). Ort-Quests sind erfüllt, wenn man den Punkt erreicht.'),
            list, h('button', { class: 'btn small', type: 'button', onclick: () => addRow() }, '➕ Eigene Quest'));
        } else if (f.t === 'quests') {
          nested.quests = {};
          const rewardOpts = (cur, team) => [
            h('option', { value: 'random', selected: cur === 'random' }, 'Zufällige Fähigkeit'),
            h('option', { value: 'none', selected: cur === 'none' }, 'Nur Punkte'),
            ...Object.values(CAT.abilities).filter((a) => a.team === team || a.team === 'any').map((a) => h('option', { value: a.key, selected: cur === a.key }, `${a.icon} ${a.name}`)),
          ];
          const rows = Object.values(CAT.quests).map((q) => {
            const v = (values.quests || {})[q.key] || CAT.defaults.quests[q.key];
            const en = h('input', { type: 'checkbox', checked: v.enabled });
            const mi = h('input', { type: 'number', min: '1', max: '120', value: v.minutes });
            const po = h('input', { type: 'number', min: '0', max: '1000', value: v.points });
            const re = h('select', {}, rewardOpts(v.reward, q.team));
            nested.quests[q.key] = { en, mi, po, re };
            return h('tr', {},
              h('td', {}, h('b', {}, `${q.icon} ${q.title}`), h('div', { class: 'hint' }, `${TEAM[q.team]} · ${q.desc}`)),
              h('td', {}, en), h('td', {}, mi), h('td', {}, po), h('td', {}, re));
          });
          inner.append(h('div', { class: 'tablewrap' }, h('table', { class: 'cfg' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Quest'), h('th', {}, 'Erlaubt'), h('th', {}, 'Zeit (min)'), h('th', {}, 'Punkte'), h('th', {}, 'Belohnung'))),
            h('tbody', {}, rows))));
        } else if (f.t === 'place') {
          // Ungefährer Ort der Runde (für „Offene Runden“, wird auf ~1 km gerundet). Mit Spielzone gilt deren Mittelpunkt.
          const name = h('input', { type: 'text', maxlength: '60', placeholder: 'Ortsname, z. B. Stadtpark', value: placeVal?.name || '' });
          const info = h('span', { class: 'small muted' });
          const show = () => { info.textContent = placeVal ? `📍 ${placeVal.lat.toFixed(2)}, ${placeVal.lng.toFixed(2)}` : 'Kein Ort gesetzt'; };
          show();
          nested.place = () => (placeVal ? { ...placeVal, name: name.value } : null);
          inner.append(h('div', { class: 'stack' }, h('label', {}, 'Ort der Runde (ungefähr)'), name, h('div', { class: 'row' }, info,
            h('button', { class: 'btn small light', type: 'button', onclick: () => navigator.geolocation.getCurrentPosition((p) => {
              placeVal = { lat: p.coords.latitude, lng: p.coords.longitude }; show();
            }, () => toast('Standort nicht verfügbar'), { timeout: 15000 }) }, '📍 Mein Standort'),
            h('button', { class: 'btn small light', type: 'button', onclick: () => { placeVal = null; show(); } }, 'Entfernen'))));
        } else if (f.t === 'button') {
          inner.append(h('button', {
            class: 'btn small light', type: 'button', onclick: () => {
              navigator.geolocation.getCurrentPosition((p) => {
                inputs.zoneLat.value = p.coords.latitude.toFixed(6); inputs.zoneLng.value = p.coords.longitude.toFixed(6);
                inputs.zoneEnabled.checked = true;
              }, () => toast('Standort nicht verfügbar. Bitte Koordinaten von Hand eintragen.'), { enableHighAccuracy: true, timeout: 15000 });
            },
          }, f.label));
        } else if (f.t === 'zoneMap') {
          nested.zonePolygon = Array.isArray(values.zonePolygon) ? values.zonePolygon.map((p) => ({ lat: p.lat, lng: p.lng })) : [];
          let zoneMap = null, zoneShape = null, zoneVertices = [];
          const mapEl = h('div', { class: 'zone-map', role: 'application', 'aria-label': 'Spielbereich einzeichnen' });
          const summary = h('p', { class: 'hint' });
          const draw = () => {
            summary.textContent = nested.zonePolygon.length >= 3
              ? `${nested.zonePolygon.length} Eckpunkte. Das Polygon ersetzt den Kreis als Spielbereich.`
              : `${nested.zonePolygon.length} Eckpunkte. Mindestens 3 Punkte für einen gezeichneten Spielbereich; sonst gilt der Kreis.`;
            if (!zoneMap) return;
            if (zoneShape) { zoneShape.remove(); zoneShape = null; }
            for (const marker of zoneVertices) marker.remove();
            zoneVertices = nested.zonePolygon.map((p) => L.circleMarker([p.lat, p.lng], { radius: 5, color: '#14201a', fillColor: '#f2bc0f', fillOpacity: 1 }).addTo(zoneMap));
            if (nested.zonePolygon.length > 1) {
              const points = nested.zonePolygon.map((p) => [p.lat, p.lng]);
              zoneShape = nested.zonePolygon.length >= 3
                ? L.polygon(points, { color: '#f2bc0f', weight: 4, fillOpacity: 0.12 }).addTo(zoneMap)
                : L.polyline(points, { color: '#f2bc0f', weight: 4, dashArray: '6 6' }).addTo(zoneMap);
            }
          };
          const initZoneMap = () => {
            if (zoneMap) { zoneMap.invalidateSize(); return; }
            const center = nested.zonePolygon[0] || {
              lat: Number(values.zoneLat) || 51.16,
              lng: Number(values.zoneLng) || 10.45,
            };
            zoneMap = L.map(mapEl).setView([center.lat, center.lng], nested.zonePolygon.length ? 14 : 6);
            mapEl.before(tileSwitcher(zoneMap));
            zoneMap.on('click', (event) => {
              if (nested.zonePolygon.length >= 100) { toast('Ein Spielbereich kann höchstens 100 Eckpunkte haben.'); return; }
              nested.zonePolygon.push({ lat: event.latlng.lat, lng: event.latlng.lng });
              inputs.zoneEnabled.checked = true;
              draw();
            });
            draw();
            if (nested.zonePolygon.length >= 3) zoneMap.fitBounds(zoneShape.getBounds(), { padding: [12, 12] });
          };
          box.addEventListener('toggle', () => { if (box.open) requestAnimationFrame(initZoneMap); });
          inner.append(h('div', { class: 'stack' },
            h('b', {}, 'Spielbereich auf der Karte einzeichnen'),
            h('p', { class: 'hint' }, 'Klicke mindestens drei Punkte auf der Karte. Die Punkte bilden ein Polygon; ohne Polygon wird der oben eingestellte Kreis verwendet.'),
            mapEl, summary,
            h('div', { class: 'row' },
              h('button', { class: 'btn small light', type: 'button', onclick: () => { nested.zonePolygon.pop(); draw(); } }, 'Letzten Punkt entfernen'),
              h('button', { class: 'btn small light', type: 'button', onclick: () => { nested.zonePolygon = []; draw(); } }, 'Polygon löschen'))));
        } else if (f.t === 'prisonMap') {
          nested.prisonPolygon = Array.isArray(values.prisonPolygon) ? values.prisonPolygon.map((p) => ({ lat: p.lat, lng: p.lng })) : [];
          let prisonMap = null, prisonShape = null, prisonVertices = [];
          const mapEl = h('div', { class: 'zone-map', role: 'application', 'aria-label': 'Gefängnisbereich einzeichnen' });
          const summary = h('p', { class: 'hint' });
          const draw = () => {
            summary.textContent = `${nested.prisonPolygon.length} Eckpunkte. Mindestens drei Punkte sind für den Gefängnisbereich erforderlich.`;
            if (!prisonMap) return;
            if (prisonShape) { prisonShape.remove(); prisonShape = null; }
            for (const marker of prisonVertices) marker.remove();
            prisonVertices = nested.prisonPolygon.map((p) => L.circleMarker([p.lat, p.lng], { radius: 5, color: '#14201a', fillColor: '#c7301f', fillOpacity: 1 }).addTo(prisonMap));
            if (nested.prisonPolygon.length > 1) {
              const points = nested.prisonPolygon.map((p) => [p.lat, p.lng]);
              prisonShape = nested.prisonPolygon.length >= 3
                ? L.polygon(points, { color: '#c7301f', weight: 4, fillOpacity: 0.16 }).addTo(prisonMap)
                : L.polyline(points, { color: '#c7301f', weight: 4, dashArray: '6 6' }).addTo(prisonMap);
            }
          };
          const initPrisonMap = () => {
            if (prisonMap) { prisonMap.invalidateSize(); return; }
            const center = nested.prisonPolygon[0] || { lat: Number(values.zoneLat) || 51.16, lng: Number(values.zoneLng) || 10.45 };
            prisonMap = L.map(mapEl).setView([center.lat, center.lng], nested.prisonPolygon.length ? 15 : 6);
            mapEl.before(tileSwitcher(prisonMap));
            prisonMap.on('click', (event) => {
              if (nested.prisonPolygon.length >= 100) { toast('Der Gefängnisbereich kann höchstens 100 Eckpunkte haben.'); return; }
              nested.prisonPolygon.push({ lat: event.latlng.lat, lng: event.latlng.lng }); draw();
            });
            draw();
            if (nested.prisonPolygon.length >= 3) prisonMap.fitBounds(prisonShape.getBounds(), { padding: [12, 12] });
          };
          box.addEventListener('toggle', () => { if (box.open) requestAnimationFrame(initPrisonMap); });
          inner.append(h('div', { class: 'stack' },
            h('b', {}, 'Gefängnisbereich einzeichnen'),
            h('p', { class: 'hint' }, 'Klicke mindestens drei Punkte. Hunter-Standorte innerhalb dieses Bereichs werden vom Server abgelehnt.'),
            mapEl, summary,
            h('div', { class: 'row' },
              h('button', { class: 'btn small light', type: 'button', onclick: () => { nested.prisonPolygon.pop(); draw(); } }, 'Letzten Punkt entfernen'),
              h('button', { class: 'btn small light', type: 'button', onclick: () => { nested.prisonPolygon = []; draw(); } }, 'Bereich löschen'))));
        } else if (f.t === 'missions') {
          const list = h('div', { class: 'stack' });
          nested.missions = [];
          nested.missionLocations = (Array.isArray(values.missionLocations) ? values.missionLocations : [])
            .map((site) => ({ ...site }));
          const sitesList = h('div', { class: 'stack' });
          const sitesSummary = h('p', { class: 'hint' });
          const siteMapEl = h('div', { class: 'zone-map', role: 'application', 'aria-label': 'Gemeinsame Missionsstandorte einzeichnen' });
          let siteMap = null, siteLayers = [];
          const renderMissionSites = () => {
            sitesSummary.textContent = `${nested.missionLocations.length} gemeinsame Missionsstandorte. Diese stehen bei jeder Mission zur Auslosung bereit.`;
            sitesList.replaceChildren();
            for (const site of nested.missionLocations) {
              const name = h('input', { type: 'text', maxlength: '80', value: site.name || '', placeholder: 'Standortname' });
              const radius = h('input', { type: 'number', min: '15', max: '1000', value: site.radiusM || 75, title: 'Radius (m)' });
              name.addEventListener('input', () => { site.name = name.value; drawMissionSites(); });
              radius.addEventListener('input', () => { site.radiusM = Number(radius.value) || 75; drawMissionSites(); });
              sitesList.append(h('div', { class: 'row mission-site-row' },
                h('span', { class: 'chip gold' }, `${nested.missionLocations.indexOf(site) + 1}`),
                name,
                h('span', {}, `${site.lat.toFixed(5)}, ${site.lng.toFixed(5)}`),
                radius,
                h('button', { class: 'btn small light', type: 'button', onclick: () => {
                  nested.missionLocations = nested.missionLocations.filter((item) => item !== site);
                  renderMissionSites();
                } }, 'Entfernen')));
            }
            drawMissionSites();
          };
          const drawMissionSites = () => {
            if (!siteMap) return;
            for (const layer of siteLayers) layer.remove();
            siteLayers = [];
            nested.missionLocations.forEach((site, index) => {
              const marker = L.circleMarker([site.lat, site.lng], {
                radius: 8, color: '#14201a', weight: 2, fillColor: '#f2bc0f', fillOpacity: 1,
              }).bindTooltip(`${index + 1}. ${site.name || 'Missionsstandort'}`).addTo(siteMap);
              const radius = L.circle([site.lat, site.lng], {
                radius: site.radiusM || 75, color: '#6a55bc', weight: 2, dashArray: '5 5', fillOpacity: 0.06,
              }).addTo(siteMap);
              siteLayers.push(marker, radius);
            });
          };
          const initMissionSitesMap = () => {
            if (siteMap) { siteMap.invalidateSize(); drawMissionSites(); return; }
            const first = nested.missionLocations[0];
            const center = first || { lat: Number(values.zoneLat) || 51.16, lng: Number(values.zoneLng) || 10.45 };
            siteMap = L.map(siteMapEl).setView([center.lat, center.lng], first ? 13 : 6);
            siteMapEl.before(tileSwitcher(siteMap));
            siteMap.on('click', (event) => {
              if (nested.missionLocations.length >= 100) { toast('Es können höchstens 100 gemeinsame Missionsstandorte angelegt werden.'); return; }
              nested.missionLocations.push({
                name: `Standort ${nested.missionLocations.length + 1}`,
                lat: event.latlng.lat, lng: event.latlng.lng, radiusM: 75,
              });
              renderMissionSites();
            });
            renderMissionSites();
            if (nested.missionLocations.length > 1) {
              siteMap.fitBounds(L.latLngBounds(nested.missionLocations.map((site) => [site.lat, site.lng])), { padding: [12, 12] });
            }
          };
          box.addEventListener('toggle', () => { if (box.open) requestAnimationFrame(initMissionSitesMap); });
          const addMission = (mission = {}) => {
            const row = { id: mission.id };
            row.enabled = h('input', { type: 'checkbox', checked: mission.enabled !== false });
            row.title = h('input', { type: 'text', maxlength: '80', value: mission.title || '', placeholder: 'Missionsname' });
            row.description = h('textarea', { maxlength: '500', rows: '2', placeholder: 'Aufgabe für die Runner' }, mission.description || '');
            row.alarm = h('input', { type: 'number', min: '0', max: '1440', value: mission.alarmAfterMin ?? 0 });
            const card = h('div', { class: 'card stack' },
              h('div', { class: 'row' }, row.enabled, row.title,
                h('button', { class: 'btn small light', type: 'button', onclick: () => { card.remove(); nested.missions = nested.missions.filter((x) => x !== row); } }, 'Mission entfernen')),
              row.description,
              h('label', {}, 'Alarm, wenn Runner so lange am Missionspunkt bleiben (Minuten; 0 = aus)', row.alarm),
              h('p', { class: 'hint' }, 'Verwendet alle oben eingetragenen gemeinsamen Missionsstandorte.'));
            nested.missions.push(row); list.append(card);
          };
          for (const mission of values.missions || []) addMission(mission);
          inner.append(h('p', { class: 'hint' }, 'Beim Start werden eine aktive Mission und ein Standort aus der gemeinsamen Standortliste zufällig ausgewählt. Hunter sehen alle möglichen Standorte, aber weder die Mission noch den ausgelosten Standort.'),
            h('h4', {}, 'Gemeinsame Missionsstandorte'),
            h('p', { class: 'hint' }, 'Klicke auf die Karte, um einen Missionsstandort hinzuzufügen. Jeder Standort kann bei jeder Mission ausgelost werden.'),
            siteMapEl, sitesSummary, sitesList,
            list, h('button', { class: 'btn small', type: 'button', onclick: () => addMission() }, '➕ Mission hinzufügen'));
        }
      }
      root.append(box);
    }
    const read = () => {
      const out = {};
      for (const [k, i] of Object.entries(inputs)) out[k] = i.type === 'checkbox' ? i.checked : i.tagName === 'SELECT' ? i.value : Number(i.value);
      if (nested.zonePolygon) out.zonePolygon = nested.zonePolygon.map((p) => ({ ...p }));
      if (nested.prisonPolygon) out.prisonPolygon = nested.prisonPolygon.map((p) => ({ ...p }));
      if (nested.missionLocations) out.missionLocations = nested.missionLocations.map((site) => ({ ...site }));
      if (nested.missions) out.missions = nested.missions.filter((mission) => mission.title.value.trim()).map((mission) => ({
        id: mission.id, enabled: mission.enabled.checked, title: mission.title.value, description: mission.description.value,
        alarmAfterMin: Number(mission.alarm.value),
      }));
      if (nested.abilities) {
        out.abilities = {};
        for (const [k, x] of Object.entries(nested.abilities)) out.abilities[k] = { enabled: x.en.checked, start: Number(x.st.value), obtainable: x.ob.checked, cooldownSec: Number(x.cd.value), ...(x.du ? { durationSec: Number(x.du.value) } : {}) };
      }
      if (nested.custom) {
        out.customQuests = nested.custom.filter((r) => r.title.value.trim()).map((r) => ({
          id: r.id, enabled: r.enabled.checked, title: r.title.value, desc: r.desc.value, icon: r.icon.value || '⭐', team: r.team.value, kind: r.kind.value,
          minutes: Number(r.minutes.value), points: Number(r.points.value), reward: r.reward.value,
          ...(r.kind.value === 'place' ? { lat: Number(r.lat.value), lng: Number(r.lng.value), radiusM: Number(r.radiusM.value), placeName: r.placeName.value } : {}),
        }));
      }
      if (nested.quests) {
        out.quests = {};
        for (const [k, x] of Object.entries(nested.quests)) out.quests[k] = { enabled: x.en.checked, minutes: Number(x.mi.value), points: Number(x.po.value), reward: x.re.value };
      }
      return out;
    };
    const readPlace = () => (nested.place ? nested.place() : null);
    return { el: root, read, readPlace };
  }

  /* --- Anmeldung --- */
  function showLogin() { $('#login').hidden = false; $('#dash').hidden = true; $('#logout').hidden = true; }
  async function login() {
    $('#loginErr').textContent = '';
    try {
      const user = $('#user').value.trim();
      const r = await api('/api/admin/login', { method: 'POST', body: user ? { username: user, password: $('#pw').value } : { password: $('#pw').value } });
      token = r.token; localStorage.setItem(KEY, token); localStorage.setItem(KEY + ':user', r.username || ''); $('#pw').value = ''; start();
    } catch (e) { $('#loginErr').textContent = e.message; }
  }
  $('#loginBtn').addEventListener('click', login);
  $('#pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
  $('#logout').addEventListener('click', () => { localStorage.removeItem(KEY); token = null; showLogin(); });
  $('#lbClose').addEventListener('click', () => $('#lightbox').close());

  for (const b of document.querySelectorAll('#dash .tabs button')) {
    b.addEventListener('click', () => {
      for (const x of document.querySelectorAll('#dash .tabs button')) {
        x.setAttribute('aria-selected', String(x === b)); $(`#tab-${x.dataset.tab}`).hidden = x !== b;
      }
      if (b.dataset.tab === 'accounts') loadAccounts();
      if (b.dataset.tab === 'gallery') loadGallery();
      if (b.dataset.tab === 'storage') loadStorage();
      if (b.dataset.tab === 'reports') loadReports();
      if (b.dataset.tab === 'extensions') loadExtensions();
      if (b.dataset.tab === 'settings') loadSettings();
    });
  }

  /* --- Spieleliste --- */
  const STATUS = { lobby: 'Wartet auf Start', running: 'Läuft', ended: 'Beendet' };
  const openEdit = new Set(), openPhotos = new Set(), openPlayers = new Set(), openTeam = new Set();

  /** Mit-Spielleitung (nur Besitzer/Admins ändern) und gesperrte Spieler */
  function teamBox(g) {
    const canEdit = g.mine || isSuper();
    const user = h('input', { type: 'text', placeholder: 'Benutzername', maxlength: '20' });
    return h('div', { class: 'stack' },
      h('h3', {}, 'Mit-Spielleitung'),
      h('p', { class: 'small muted' }, 'Darf die Runde starten, beenden, Einstellungen ändern, Spieler verwalten und Durchsagen machen – aber sie nicht löschen.'),
      g.cohosts.length ? h('ul', { class: 'plist' }, g.cohosts.map((u) => h('li', {}, h('span', { class: 'grow' }, u),
        canEdit && h('button', { class: 'btn small light', onclick: () => act(g.code, 'cohost', { username: u, remove: true }) }, 'Entfernen')))) : h('p', { class: 'small muted' }, 'Niemand.'),
      canEdit ? h('div', { class: 'row' }, user, h('button', { class: 'btn small', onclick: async () => { if (user.value.trim() && await act(g.code, 'cohost', { username: user.value.trim() })) toast('Hinzugefügt'); } }, 'Hinzufügen')) : null,
      h('h3', {}, 'Gesperrte Spieler'),
      g.banned.length ? h('ul', { class: 'plist' }, g.banned.map((b) => h('li', {}, h('span', { class: 'grow' }, b.username),
        h('button', { class: 'btn small light', onclick: () => act(g.code, 'unban', { accountId: b.id }) }, 'Sperre aufheben')))) : h('p', { class: 'small muted' }, 'Niemand. Sperren geht unter „Spieler“.'));
  }

  async function act(code, action, body = {}) {
    try { await api(`/api/admin/games/${code}/${action}`, { method: 'POST', token, body }); load(); return true; }
    catch (e) { toast(e.message); return false; }
  }

  function toggle(set, code) { set.has(code) ? set.delete(code) : set.add(code); load(); }

  async function photosBox(g) {
    const box = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Lade Fotos …'));
    try {
      const st = await api(`/api/g/${g.code}/state`, { token });
      const names = Object.fromEntries(st.players.map((p) => [p.id, p.name]));
      const list = [...st.photos].sort((a, b) => b.ts - a.ts);
      box.replaceChildren(
        h('div', { class: 'row between' }, h('h3', {}, isSuper() ? `Fotos (${list.length}) – mit ⭐ in die Galerie übernehmen` : `Fotos (${list.length})`),
          list.length ? h('a', { class: 'btn small light', href: `/api/g/${g.code}/photos.zip?t=${encodeURIComponent(token)}` }, '⬇️ Alle als ZIP') : null),
        list.length ? h('div', { class: 'photos' }, list.map((ph) => {
          const src = `/api/g/${g.code}/photo/${ph.id}?t=${encodeURIComponent(token)}`;
          const quest = ph.quest ? ` · 📜 ${ph.questTitle || (CAT.quests[ph.quest] || {}).title || 'Quest'}` : '';
          const cap = `${names[ph.pid] || '?'}, ${clock(ph.ts)}${quest}`;
          return h('figure', {},
            h('button', { onclick: () => { $('#lbImg').src = src; $('#lbCap').textContent = cap; $('#lightbox').showModal(); } }, h('img', { src, alt: '', loading: 'lazy' })),
            h('figcaption', {}, cap),
            h('button', { class: 'btn small light', title: ph.quest ? 'Quest-Foto ablehnen: Punkte und Belohnung werden zurückgenommen' : 'Foto entfernen', onclick: async () => {
              if (!confirm(ph.quest ? 'Quest-Foto ablehnen? Punkte und Belohnung werden zurückgenommen.' : 'Foto entfernen?')) return;
              if (await act(g.code, 'rejectphoto', { photoId: ph.id })) { toast('Foto abgelehnt'); }
            } }, ph.quest ? '❌ Ablehnen' : '🗑️'),
            ph.featured ? h('span', { class: 'chip gold' }, '⭐ in Galerie')
              : !isSuper() ? null : h('button', { class: 'btn small gold', onclick: async () => {
                const caption = prompt('Bildunterschrift (optional):', '') ?? null;
                if (caption === null) return;
                if (await act(g.code, 'feature', { photoId: ph.id, caption })) toast('In die Galerie übernommen');
              } }, '⭐ Galerie'));
        })) : h('p', { class: 'muted' }, 'Noch keine Fotos.'));
    } catch (e) { box.replaceChildren(h('p', { class: 'err' }, e.message)); }
    return box;
  }

  async function playersBox(g) {
    const box = h('div', {}, h('p', { class: 'muted' }, 'Lade Spieler …'));
    try {
      const st = await api(`/api/g/${g.code}/state`, { token });
      const abilitySel = (role) => h('select', {}, Object.values(CAT.abilities).filter((a) => a.team === role || a.team === 'any').map((a) => h('option', { value: a.key }, `${a.icon} ${a.name}`)));
      box.replaceChildren(h('h3', {}, 'Spieler'), h('ul', { class: 'plist' }, st.players.map((p) => {
        const sel = abilitySel(p.role);
        const inv = Object.entries(p.abilities || {}).filter(([, n]) => n > 0).map(([k, n]) => `${CAT.abilities[k]?.icon || ''}${n}`).join(' ');
        const flags = [];
        if (p.flags?.vpn) flags.push(h('span', { class: 'chip hunter', title: p.flags.vpnReason }, 'VPN'));
        if (p.flags?.spoof) flags.push(h('span', { class: 'chip hunter', title: p.flags.spoofReason }, `GPS ⚠ ${p.flags.spoofCount || 1}×`));
        if (p.penalty) flags.push(h('span', { class: 'chip gold' }, 'live (Foto)'));
        return h('li', {},
          h('span', { class: `chip ${p.role}` }, p.role === 'runner' ? 'Runner' : 'Hunter'),
          h('div', { class: 'grow' }, h('div', { class: 'name' }, p.name, p.caught ? ' (gefangen)' : ''),
            h('div', { class: 'small muted' }, `${p.points} Punkte · Fähigkeiten: ${inv || '–'}`, p.flags?.spoofReason ? ` · ${p.flags.spoofReason}` : '')),
          ...flags,
          sel,
          h('button', { class: 'btn small light', onclick: () => act(g.code, 'give', { playerId: p.id, ability: sel.value }) }, 'Schenken'),
          (p.flags?.vpn || p.flags?.spoof) && h('button', { class: 'btn small light', onclick: () => act(g.code, 'clearflags', { playerId: p.id }) }, 'Verdacht löschen'),
          h('button', { class: 'btn small light', title: 'Entfernen und für diese Runde sperren', onclick: () => confirm(`${p.name} entfernen und sperren? Er/sie kann dann nicht wieder beitreten.`) && act(g.code, 'ban', { playerId: p.id }) }, '🚫 Sperren'),
          h('button', { class: 'btn small light', onclick: () => confirm(`${p.name} aus dem Spiel entfernen?`) && act(g.code, 'kick', { playerId: p.id }) }, 'Entfernen'));
      })));
    } catch (e) { box.replaceChildren(h('p', { class: 'err' }, e.message)); }
    return box;
  }

  function gameCard(g) {
    const link = `${location.origin}/g/${g.code}`;
    const card = h('article', { class: 'card gamecard stack' });
    // DOM-append würde null/false als Text einfügen
    const add = (el, ...kids) => el.append(...kids.filter((k) => k != null && k !== false));
    add(card,
      h('div', { class: 'row between' },
        h('h3', {}, `${g.name} `, h('span', { class: 'code' }, g.code)),
        h('span', { class: `chip ${g.status === 'running' ? 'runner' : g.status === 'ended' ? 'plain' : 'gold'}` }, STATUS[g.status])),
      g.youPlay ? h('p', { class: 'small' }, h('span', { class: 'chip gold' }, '🎮 Du spielst mit'), ' – Live-Karte, Spieler- und Foto-Verwaltung sind gesperrt, damit es fair bleibt.') : null,
      g.cohost ? h('p', { class: 'small' }, h('span', { class: 'chip runner' }, 'Mit-Spielleitung'), ` – Runde von ${g.owner || '?'}`) : null,
      g.settings.publicListed ? h('p', { class: 'small' }, h('span', { class: 'chip gold' }, '🌍 öffentlich'), g.place?.name ? ` · ${g.place.name}` : '') : null,
      isSuper() && g.openReports ? h('p', { class: 'err small' }, `🚩 ${g.openReports} offene Meldung(en) – siehe Tab „Meldungen“`) : null,
      h('p', { class: 'small muted' }, `${g.runners} Runner, ${g.hunters} Hunter, ${g.caught} gefangen, ${g.spectators || 0} Zuschauer, ${g.photos} Fotos (${fmtBytes(g.bytes || 0)})`
        + (isSuper() && !g.mine ? ` · Spielleitung: ${g.owner || 'Admin'}` : '')),
      g.flagged.length ? h('p', { class: 'err small' }, `⚠️ Verdacht: ${g.flagged.map((f) => `${f.name} (${[f.flags.vpn && 'VPN', f.flags.spoof && 'GPS'].filter(Boolean).join(', ')})`).join(', ')}`) : null,
      h('div', { class: 'row' },
        h('input', { type: 'text', readonly: true, value: link, 'aria-label': 'Einladungslink', class: 'grow' }),
        h('button', { class: 'btn small light', onclick: async () => { try { await navigator.clipboard.writeText(link); toast('Link kopiert'); } catch { toast('Bitte den Link von Hand kopieren'); } } }, 'Link kopieren')),
    );
    const actions = h('div', { class: 'row' }, h('a', { class: 'btn small', href: `/g/${g.code}?admin=1` }, 'Live-Karte'));
    if (g.status === 'lobby') actions.append(h('button', { class: 'btn small runner', onclick: () => act(g.code, 'start') }, 'Spiel starten'));
    if (g.status === 'running') actions.append(h('button', { class: 'btn small hunter', onclick: () => confirm('Spiel jetzt beenden?') && act(g.code, 'end') }, 'Spiel beenden'));
    add(actions,
      h('button', { class: 'btn small light', onclick: () => { const t = prompt('Nachricht an alle Spieler:'); if (t) act(g.code, 'announce', { text: t }); } }, 'Nachricht senden'),
      h('button', { class: 'btn small light', onclick: () => toggle(openPlayers, g.code) }, 'Spieler'),
      h('button', { class: 'btn small light', onclick: () => toggle(openPhotos, g.code) }, 'Fotos'),
      h('button', { class: 'btn small light', onclick: () => toggle(openEdit, g.code) }, 'Einstellungen'),
      h('button', { class: 'btn small light', onclick: () => confirm('Alle Positionen, Fotos, Fähigkeiten und Nachrichten löschen und zurück in die Lobby?') && act(g.code, 'reset') }, 'Zurücksetzen'),
      g.status === 'ended' && g.photos > 0 && h('button', { class: 'btn small light', title: 'Gibt Speicher frei. Ergebnis, Karte und Verlauf bleiben erhalten.', onclick: async () => {
        if (confirm(`Alle ${g.photos} Fotos und Sprachnachrichten von „${g.name}“ löschen? Das Ergebnis bleibt erhalten.`) && await act(g.code, 'purgephotos')) toast('Fotos gelöscht');
      } }, '🗑️ Fotos löschen'),
      h('button', { class: 'btn small light', onclick: () => toggle(openTeam, g.code) }, `👥 Mit-Spielleitung & Sperren${g.banned.length ? ` (${g.banned.length})` : ''}`),
      (g.mine || isSuper()) && h('button', {
        class: 'btn small light', onclick: async () => {
          if (!confirm(`Spiel „${g.name}“ samt Fotos endgültig löschen?`)) return;
          try { await api(`/api/admin/games/${g.code}`, { method: 'DELETE', token }); openEdit.delete(g.code); load(); } catch (e) { toast(e.message); }
        },
      }, 'Löschen'),
    );
    card.append(actions);
    if (openTeam.has(g.code)) card.append(h('hr'), teamBox(g));
    if (openPlayers.has(g.code)) { const slot = h('div'); card.append(h('hr'), slot); playersBox(g).then((b) => slot.replaceWith(b)); }
    if (openPhotos.has(g.code)) { const slot = h('div'); card.append(h('hr'), slot); photosBox(g).then((b) => slot.replaceWith(b)); }
    if (openEdit.has(g.code)) {
      const form = settingsForm(g.settings, g.place, g.hunterPlayers, g.status);
      const name = h('input', { type: 'text', value: g.name, maxlength: '40' });
      card.append(
        h('hr'), h('div', {}, h('label', {}, 'Name'), name), form.el,
        h('button', {
          class: 'btn', onclick: async () => {
            try { await api(`/api/admin/games/${g.code}`, { method: 'PATCH', token, body: { name: name.value, settings: form.read(), place: form.readPlace() } }); openEdit.delete(g.code); toast('Gespeichert'); load(); } catch (e) { toast(e.message); }
          },
        }, 'Einstellungen speichern'),
        h('button', { class: 'btn small light', onclick: async () => {
          const n = prompt('Name der Vorlage:', g.name); if (!n) return;
          try { await api('/api/me/templates', { method: 'POST', token, body: { name: n, settings: form.read() } }); toast('Als Vorlage gespeichert'); } catch (e) { toast(e.message); }
        } }, '💾 Als Vorlage speichern'),
      );
    }
    return card;
  }

  let loading = false;
  async function load() {
    if (loading || !token) return;
    loading = true;
    try {
      const { games, storage } = await api('/api/admin/games', { token });
      renderQuota(storage, games);
      const box = $('#games'); box.replaceChildren();
      if (!games.length) box.append(h('div', { class: 'card' }, h('p', {}, 'Noch keine Runde angelegt. Lege oben deine erste Runde an und schick den Link an deine Freunde.')));
      else box.append(...games.map(gameCard));
    } catch (e) {
      if (e.status === 401) { localStorage.removeItem(KEY); token = null; showLogin(); }
      else toast(e.message);
    } finally { loading = false; }
  }

  /* --- Accounts --- */
  async function loadAccounts() {
    const box = $('#tab-accounts');
    try {
      const { accounts } = await api('/api/admin/accounts', { token });
      box.replaceChildren(h('div', { class: 'card' },
        h('h2', {}, `Accounts (${accounts.length})`),
        CAT.mailDisabled
          ? h('p', { class: 'err small' }, 'SMTP ist deaktiviert: Neue manuelle Registrierungen warten hier auf deine Freigabe.')
          : !CAT.mailConfigured && h('p', { class: 'err small' }, 'Kein SMTP-Server eingerichtet: Bestätigungscodes stehen nur im Server-Log. Du kannst Accounts hier auch von Hand bestätigen.'),
        h('ul', { class: 'plist' }, accounts.map((a) => h('li', {},
          h('div', { class: 'grow' }, h('div', { class: 'name' }, a.username, a.isAdmin ? ' 👑' : ''),
            h('div', { class: 'small muted' }, `${a.email || 'keine E-Mail'} · ${a.stats.points} Punkte · ${a.stats.games} Spiele`
              + (a.storage && !a.storage.unlimited ? ` · Speicher ${fmtBytes(a.storage.used)} / ${fmtBytes(a.storage.quota)}${a.quotaMb ? ' (eigenes Kontingent)' : ''}` : ''))),
          !a.isAdmin && h('button', { class: 'btn small light', onclick: async () => {
            const v = prompt(`Speicherkontingent für ${a.username} in MB (leer = Standard):`, a.quotaMb || '');
            if (v === null) return;
            try { await api(`/api/admin/accounts/${a.id}/quota`, { method: 'POST', token, body: { mb: Number(v) || 0 } }); loadAccounts(); } catch (e) { toast(e.message); }
          } }, 'Kontingent'),
          a.verified ? h('span', { class: 'chip runner' }, 'bestätigt') : h('button', { class: 'btn small light', onclick: async () => { await api(`/api/admin/accounts/${a.id}/verify`, { method: 'POST', token, body: {} }); loadAccounts(); } }, 'Bestätigen'),
          h('button', { class: 'btn small light', onclick: async () => { if (confirm(`Statistik von ${a.username} zurücksetzen?`)) { await api(`/api/admin/accounts/${a.id}/resetstats`, { method: 'POST', token, body: {} }); loadAccounts(); } } }, 'Statistik zurücksetzen'),
          !a.isAdmin && h('button', { class: 'btn small light', onclick: async () => { if (confirm(`Account ${a.username} löschen?`)) { try { await api(`/api/admin/accounts/${a.id}`, { method: 'DELETE', token }); loadAccounts(); } catch (e) { toast(e.message); } } } }, 'Löschen'),
        )))));
    } catch (e) { box.replaceChildren(h('p', { class: 'err' }, e.message)); }
  }

  /* --- Vorlagen: eigene Regelwerke speichern und laden --- */
  function templateBar(getForm, apply) {
    const sel = h('select', {}, h('option', { value: '' }, 'Vorlage laden …'));
    const refill = async () => {
      try {
        const { templates } = await api('/api/me/templates', { token });
        sel.replaceChildren(h('option', { value: '' }, templates.length ? 'Vorlage laden …' : 'Noch keine Vorlagen'), ...templates.map((t) => h('option', { value: t.id }, t.name)));
      } catch { /* z. B. Server-Passwort ohne Account */ }
    };
    sel.addEventListener('change', async () => {
      if (!sel.value) return;
      try { const t = await api(`/api/me/templates/${sel.value}`, { token }); await apply(t.settings); toast(`Vorlage „${t.name}“ geladen`); } catch (e) { toast(e.message); }
    });
    const del = h('button', { class: 'btn small light', type: 'button', onclick: async () => {
      if (!sel.value || !confirm('Diese Vorlage löschen?')) return;
      try { await api(`/api/me/templates/${sel.value}`, { method: 'DELETE', token }); refill(); } catch (e) { toast(e.message); }
    } }, 'Löschen');
    const saveBtn = h('button', { class: 'btn small light', type: 'button', onclick: async () => {
      const name = prompt('Name der Vorlage:', ''); if (!name) return;
      try { await api('/api/me/templates', { method: 'POST', token, body: { name, settings: getForm().read() } }); toast('Vorlage gespeichert'); refill(); } catch (e) { toast(e.message); }
    } }, '💾 Als Vorlage speichern');
    refill();
    return h('div', { class: 'row' }, sel, del, saveBtn);
  }

  function adminPresetBar(getForm, apply) {
    const sel = h('select', {}, h('option', { value: '' }, 'Admin-Vorlage laden …'));
    const refill = async () => {
      try {
        const { presets } = await api('/api/admin/presets', { token });
        sel.replaceChildren(h('option', { value: '' }, presets.length ? 'Admin-Vorlage laden …' : 'Noch keine Admin-Vorlagen'), ...presets.map((preset) => h('option', { value: preset.id }, preset.name)));
      } catch (error) { toast(error.message); }
    };
    sel.addEventListener('change', async () => {
      if (!sel.value) return;
      try {
        const preset = await api(`/api/admin/presets/${sel.value}`, { token });
        await apply(preset.settings);
        toast(`Admin-Vorlage „${preset.name}“ geladen`);
      } catch (error) { toast(error.message); }
    });
    const del = h('button', { class: 'btn small light', type: 'button', onclick: async () => {
      if (!sel.value || !confirm('Diese Admin-Vorlage wirklich löschen?')) return;
      try { await api(`/api/admin/presets/${sel.value}`, { method: 'DELETE', token }); await refill(); } catch (error) { toast(error.message); }
    } }, 'Löschen');
    const saveBtn = h('button', { class: 'btn small light', type: 'button', onclick: async () => {
      const name = prompt('Name der globalen Admin-Vorlage:', '');
      if (!name) return;
      try {
        await api('/api/admin/presets', { method: 'POST', token, body: { name, settings: getForm().read() } });
        toast('Admin-Vorlage gespeichert');
        await refill();
      } catch (error) { toast(error.message); }
    } }, '💾 Runde als Admin-Vorlage speichern');
    refill();
    return h('div', { class: 'row' }, sel, del, saveBtn);
  }

  async function loadSettings() {
    const box = $('#tab-settings');
    try {
      const [{ smtp }, { invites }] = await Promise.all([
        api('/api/admin/settings', { token }),
        api('/api/admin/signup-invites', { token }),
      ]);
      const enabled = h('input', { type: 'checkbox', checked: smtp.enabled });
      const host = h('input', { type: 'text', value: smtp.host, autocomplete: 'off', maxlength: 253 });
      const port = h('input', { type: 'number', min: '1', max: '65535', value: smtp.port });
      const secure = h('input', { type: 'checkbox', checked: smtp.secure });
      const user = h('input', { type: 'text', value: smtp.user, autocomplete: 'username', maxlength: 320 });
      const password = h('input', { type: 'password', autocomplete: 'new-password', placeholder: smtp.passwordConfigured ? 'Leer lassen, um das gespeicherte Passwort beizubehalten' : 'Optional' });
      const clearPassword = h('input', { type: 'checkbox' });
      const from = h('input', { type: 'email', value: smtp.from, autocomplete: 'email' });
      const status = h('p', { class: 'small muted' }, `Aktuelle Quelle: ${smtp.source === 'admin' ? 'Admin-Einstellung' : 'Umgebungsvariablen'} · ${smtp.enabled ? 'Mailversand aktiv' : 'Mailversand deaktiviert'}${smtp.passwordConfigured ? ' · Passwort gespeichert' : ''}`);
      const saveBtn = h('button', { class: 'btn', type: 'button' }, 'SMTP-Einstellungen speichern');
      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true;
        try {
          await api('/api/admin/settings', { method: 'POST', token, body: { smtp: {
            enabled: enabled.checked, host: host.value, port: Number(port.value), secure: secure.checked,
            user: user.value, password: password.value, clearPassword: clearPassword.checked, from: from.value,
          } } });
          CAT = await api('/api/admin/catalog', { token });
          toast('Einstellungen gespeichert und sofort aktiviert.');
          await loadSettings();
        } catch (error) { toast(error.message); saveBtn.disabled = false; }
      });
      const inviteLabel = h('input', { type: 'text', maxlength: '60', placeholder: 'z. B. Vereinsrunde 2027' });
      const createInvite = h('button', { class: 'btn small', type: 'button' }, 'QR-Code erstellen');
      createInvite.addEventListener('click', async () => {
        createInvite.disabled = true;
        try {
          await api('/api/admin/signup-invites', { method: 'POST', token, body: { label: inviteLabel.value, origin: window.location.origin } });
          toast('QR-Einladung erstellt. Sie bleibt bis zum Löschen aktiv.');
          await loadSettings();
        } catch (error) { toast(error.message); createInvite.disabled = false; }
      });
      const inviteRows = await Promise.all(invites.map(async (invite) => {
        try {
          const { svg } = await api(`/api/admin/signup-invites/${invite.id}/qr`, { token });
          const qrUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
          return h('li', { class: 'qr-invite' },
            h('img', { src: qrUrl, alt: `QR-Code ${invite.label}`, width: '160', height: '160' }),
            h('div', { class: 'grow' },
              h('div', { class: 'name' }, invite.label),
              h('div', { class: 'small muted' }, `Erstellt am ${new Date(invite.createdAt).toLocaleString('de-DE')} · wiederverwendbar bis zum Löschen`),
              h('a', { href: invite.url, target: '_blank', rel: 'noopener' }, 'Registrierungslink öffnen')),
            h('a', { class: 'btn small light', href: qrUrl, download: `manhunt-signup-${invite.id}.svg` }, 'QR herunterladen'),
            h('button', { class: 'btn small light', type: 'button', onclick: async () => {
              try { await navigator.clipboard.writeText(invite.url); toast('Registrierungslink kopiert.'); }
              catch { prompt('Registrierungslink kopieren:', invite.url); }
            } }, 'Link kopieren'),
            h('button', { class: 'btn small light', type: 'button', onclick: async () => {
              if (!confirm(`QR-Einladung „${invite.label}“ widerrufen?`)) return;
              try { await api(`/api/admin/signup-invites/${invite.id}`, { method: 'DELETE', token }); await loadSettings(); }
              catch (error) { toast(error.message); }
            } }, 'Widerrufen'));
        } catch (error) { return h('li', { class: 'err' }, `${invite.label}: ${error.message}`); }
      }));
      box.replaceChildren(h('div', { class: 'card stack' },
        h('h2', {}, 'Allgemeine Einstellungen'),
        h('h3', {}, 'Schnelle Registrierung per QR-Code'),
        h('p', { class: 'small muted' }, 'Erstelle eine Einladung zum Ausdrucken oder Teilen. Der QR-Code öffnet eine Kurzregistrierung mit Benutzername und Passwort, ohne E-Mail-Adresse. Einladungen sind wiederverwendbar und können hier widerrufen werden.'),
        h('div', { class: 'row' }, inviteLabel, createInvite),
        invites.length ? h('ul', { class: 'plist' }, inviteRows) : h('p', { class: 'small muted' }, 'Noch keine aktiven QR-Einladungen.'),
        h('h3', {}, 'E-Mail / SMTP'),
        h('p', { class: 'small muted' }, 'Die Konfiguration wird serverseitig in einer Datei mit eingeschränkten Dateirechten gespeichert. Das Passwort wird nie an den Browser zurückgegeben. Ohne eigenen Admin-Eintrag gelten die Umgebungsvariablen.'),
        h('label', { class: 'field-bool' }, enabled, h('span', {}, 'E-Mail-Versand aktivieren')),
        h('div', { class: 'field-num wide' }, h('label', {}, 'SMTP-Server'), host),
        h('div', { class: 'field-num' }, h('label', {}, 'Port'), port),
        h('label', { class: 'field-bool' }, secure, h('span', {}, 'Direkte TLS-Verbindung (z. B. Port 465)')),
        h('div', { class: 'field-num wide' }, h('label', {}, 'SMTP-Benutzername'), user),
        h('div', { class: 'field-num wide' }, h('label', {}, 'SMTP-Passwort'), password),
        h('label', { class: 'field-bool' }, clearPassword, h('span', {}, 'Gespeichertes Passwort löschen')),
        h('div', { class: 'field-num wide' }, h('label', {}, 'Absenderadresse'), from),
        status, saveBtn));
    } catch (error) { box.replaceChildren(h('p', { class: 'err' }, error.message)); }
  }

  async function pollPendingApprovals() {
    if (!isSuper() || checkingApprovals || document.hidden) return;
    const dialog = $('#approvalDialog');
    if (dialog.open) return;
    checkingApprovals = true;
    try {
      const { accounts } = await api('/api/admin/pending-accounts', { token });
      const account = accounts.find((item) => (postponedApprovals.get(item.id) || 0) <= Date.now());
      if (!account) return;
      const approve = h('button', { class: 'btn', type: 'button' }, 'Konto bestätigen');
      const later = h('button', { class: 'btn small light', type: 'button' }, 'Später');
      approve.addEventListener('click', async () => {
        approve.disabled = true;
        try {
          await api(`/api/admin/accounts/${account.id}/verify`, { method: 'POST', token, body: {} });
          dialog.close();
          toast(`Konto „${account.username}“ bestätigt.`);
          if (!$('#tab-accounts').hidden) loadAccounts();
          pollPendingApprovals();
        } catch (error) { toast(error.message); approve.disabled = false; }
      });
      later.addEventListener('click', () => {
        postponedApprovals.set(account.id, Date.now() + 60000);
        dialog.close();
      });
      dialog.replaceChildren(
        h('h2', { id: 'approvalTitle' }, 'Konto wartet auf Freigabe'),
        h('p', {}, h('b', {}, account.username), account.email ? ` · ${account.email}` : ''),
        h('p', { class: 'small muted' }, 'Die Registrierung wurde ohne E-Mail-Bestätigung eingereicht. Bestätige das Konto, damit die Person sich anmelden kann.'),
        h('div', { class: 'row' }, approve, later),
      );
      dialog.showModal();
    } catch (error) {
      if (error.status === 401) { localStorage.removeItem(KEY); token = null; showLogin(); }
    } finally { checkingApprovals = false; }
  }

  /* --- Meldungen (Admins) --- */
  async function loadReports() {
    const box = $('#tab-reports');
    try {
      const { reports } = await api('/api/admin/reports', { token });
      const resolve = async (r, action) => { try { await api(`/api/admin/reports/${r.id}`, { method: 'POST', token, body: { action } }); loadReports(); } catch (e) { toast(e.message); } };
      box.replaceChildren(h('div', { class: 'card stack' },
        h('h2', {}, `Offene Meldungen (${reports.length})`),
        reports.length ? h('ul', { class: 'plist' }, reports.map((r) => h('li', {},
          r.kind === 'photo' && r.photoAvailable ? h('button', { class: 'thumb', onclick: () => { $('#lbImg').src = `/api/g/${r.code}/photo/${r.photoId}?t=${encodeURIComponent(token)}`; $('#lbCap').textContent = `${r.target || '?'} · ${r.gameName}`; $('#lightbox').showModal(); } },
            h('img', { src: `/api/g/${r.code}/photo/${r.photoId}?t=${encodeURIComponent(token)}`, alt: '', style: 'width:64px;height:64px;object-fit:cover' })) : null,
          h('div', { class: 'grow' },
            h('div', { class: 'name' }, r.kind === 'photo' ? `📷 Foto von ${r.target || '?'}` : `👤 Spieler ${r.target}`, ` – ${r.reason}`),
            h('div', { class: 'small muted' }, `${r.gameName} (${r.code}) · gemeldet von ${r.by} · ${clock(r.ts)}`, r.note ? ` · „${r.note}“` : '', r.kind === 'photo' && !r.photoAvailable ? ' · Foto schon weg' : '')),
          r.kind === 'photo' && r.photoAvailable ? h('button', { class: 'btn small hunter', onclick: () => confirm('Foto löschen?') && resolve(r, 'deletephoto') }, 'Foto löschen') : null,
          r.kind === 'player' ? h('button', { class: 'btn small hunter', onclick: () => confirm(`${r.target} aus der Runde entfernen und sperren?`) && resolve(r, 'ban') }, 'Sperren') : null,
          h('button', { class: 'btn small light', onclick: () => resolve(r, 'dismiss') }, 'Erledigt'))))
          : h('p', { class: 'muted' }, 'Keine offenen Meldungen. 🎉')));
    } catch (e) { box.replaceChildren(h('p', { class: 'err' }, e.message)); }
  }

  /* --- Speicherübersicht (Admins) --- */
  async function loadStorage() {
    const box = $('#tab-storage');
    try {
      const { total, rows, defaultQuotaMb } = await api('/api/admin/storage', { token });
      box.replaceChildren(h('div', { class: 'card stack' },
        h('h2', {}, `Speicher: ${fmtBytes(total)} in allen Runden`),
        h('p', { class: 'small muted' }, `Standard-Kontingent pro Account: ${defaultQuotaMb} MB (USER_QUOTA_MB). Admins haben kein Limit. Ein eigenes Kontingent setzt du unter „Accounts“.`),
        rows.length ? h('ul', { class: 'plist' }, rows.map((r) => {
          const pct = r.unlimited ? 0 : Math.min(100, Math.round((r.used / r.quota) * 100));
          return h('li', {},
            h('div', { class: 'grow' }, h('div', { class: 'name' }, r.username),
              h('div', { class: 'small muted' }, `${r.games} Runden · ${fmtBytes(r.used)}${r.unlimited ? ' (unbegrenzt)' : ` von ${fmtBytes(r.quota)} (${pct} %)`}`)),
            pct >= 95 ? h('span', { class: 'chip hunter' }, 'voll') : pct >= 80 ? h('span', { class: 'chip gold' }, 'fast voll') : null);
        })) : h('p', { class: 'muted' }, 'Noch keine Runden von Spielern.')));
    } catch (e) { box.replaceChildren(h('p', { class: 'err' }, e.message)); }
  }

  /* --- Galerie und Fotos löschen --- */
  async function loadGallery() {
    const box = $('#tab-gallery');
    try {
      const { items } = await api('/api/gallery');
      const inclGallery = h('input', { type: 'checkbox', id: 'purgeGal' });
      box.replaceChildren(
        h('div', { class: 'card stack' },
          h('h2', {}, `Galerie der besten Fotos (${items.length})`),
          h('p', { class: 'small muted' }, 'Fotos übernimmst du unter „Spiele“ → „Fotos“ mit ⭐. Öffentlich zu sehen unter ', h('a', { href: '/gallery' }, '/gallery'), '.'),
          items.length ? h('div', { class: 'photos' }, items.map((it) => {
            const src = `/api/gallery/${it.id}.jpg`;
            const cap = `${it.username} · ${it.gameName}${it.caption ? ` · „${it.caption}“` : ''}`;
            return h('figure', {},
              h('button', { onclick: () => { $('#lbImg').src = src; $('#lbCap').textContent = cap; $('#lightbox').showModal(); } }, h('img', { src, alt: '', loading: 'lazy' })),
              h('figcaption', {}, cap),
              h('button', { class: 'btn small light', onclick: async () => { if (confirm('Aus der Galerie entfernen?')) { await api(`/api/admin/gallery/${it.id}`, { method: 'DELETE', token }); loadGallery(); } } }, 'Entfernen'));
          })) : h('p', { class: 'muted' }, 'Noch keine Fotos in der Galerie.')),
        h('div', { class: 'card danger stack' },
          h('h2', {}, 'Alle Fotos löschen'),
          h('p', {}, 'Löscht sämtliche Fotos aller Spiele vom Server. Das kann nicht rückgängig gemacht werden.'),
          h('div', { class: 'field-bool' }, inclGallery, h('label', { for: 'purgeGal' }, 'Auch die Galerie der besten Fotos leeren')),
          h('button', { class: 'btn hunter', onclick: async () => {
            if (!confirm('Wirklich ALLE Fotos vom Server löschen?')) return;
            try { const r = await api('/api/admin/photos/purge', { method: 'POST', token, body: { includeGallery: inclGallery.checked } }); toast(`${r.deleted} Dateien gelöscht`); loadGallery(); load(); } catch (e) { toast(e.message); }
          } }, 'Alle Fotos löschen')),
      );
    } catch (e) { box.replaceChildren(h('p', { class: 'err' }, e.message)); }
  }

  async function loadExtensions() {
    const box = $('#tab-extensions');
    try {
      const { extensions } = await api('/api/admin/extensions', { token });
      const files = h('input', { type: 'file', accept: '.js,.css,.json,.png,.webp', multiple: true });
      const folder = h('input', { type: 'file', accept: '.js,.css,.json,.png,.webp', multiple: true });
      folder.setAttribute('webkitdirectory', '');
      folder.setAttribute('directory', '');
      const status = h('span', { class: 'small muted' }, 'Keine Dateien ausgewählt.');
      const upload = h('button', { class: 'btn', type: 'button' }, 'Erweiterung installieren');
      const updateCount = () => {
        const selected = [...files.files, ...folder.files];
        status.textContent = selected.length ? `${selected.length} Datei(en) ausgewählt.` : 'Keine Dateien ausgewählt.';
      };
      files.addEventListener('change', updateCount);
      folder.addEventListener('change', updateCount);
      upload.addEventListener('click', async () => {
        const selected = [...files.files, ...folder.files];
        if (!selected.length) { toast('Wähle eine JavaScript-Datei oder einen Plugin-Ordner aus.'); return; }
        if (!confirm('Achtung: JavaScript-Erweiterungen werden in den Browsern aller Spielteilnehmer ausgeführt und können auf deren Spielansicht und Browserdaten zugreifen. Installiere nur eigenen, geprüften Code. Fortfahren?')) return;
        const body = new FormData();
        for (const file of selected) {
          body.append('path', file.webkitRelativePath || file.name);
          body.append('file', file, file.name);
        }
        upload.disabled = true;
        try {
          const response = await fetch('/api/admin/extensions', { method: 'POST', headers: { 'x-token': token }, body });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(result.error || `Fehler ${response.status}`);
          toast(`„${result.extension.name}“ installiert. Aktive Spiele laden das Plugin automatisch.`);
          loadExtensions();
        } catch (error) { toast(error.message); }
        finally { upload.disabled = false; }
      });
      box.replaceChildren(
        h('div', { class: 'card stack' },
          h('h2', {}, 'Erweiterungen'),
          h('p', { class: 'err' }, 'Sicherheitswarnung: Plugins sind beliebiger JavaScript-Code und werden ohne Sandbox in den Browsern aller Spielteilnehmer ausgeführt. Sie können Spielinhalte und Browserdaten lesen oder verändern. Nur selbst geprüfte, vertrauenswürdige Erweiterungen installieren.'),
          h('p', { class: 'small muted' }, 'Eine einzelne .js-Datei (optional gleichnamige .css-Datei) ist sofort installierbar; die Plugin-ID ist der Dateiname ohne Endung, kleingeschrieben und mit Bindestrichen statt Sonderzeichen. Für einen Ordner wähle den Ordner mit manifest.json, Einstiegsskript und optionalem Stylesheet. Änderungen und Löschungen werden in laufenden Spielen automatisch übernommen; ein Serverneustart ist nicht nötig.'),
          h('div', {}, h('label', {}, 'Datei(en)'), files),
          h('div', {}, h('label', {}, 'Oder Plugin-Ordner'), folder),
          h('div', { class: 'row' }, upload, status)),
        h('div', { class: 'card stack' },
          h('h2', {}, `Installiert (${extensions.length})`),
          extensions.length ? h('ul', { class: 'plist' }, extensions.map((extension) => h('li', {},
            h('div', { class: 'grow' },
              h('div', { class: 'name' }, extension.name),
              h('div', { class: 'small muted' }, `ID: ${extension.id} · Version ${extension.version} · ${extension.style ? 'JavaScript + CSS' : 'JavaScript'}`)),
            h('button', { class: 'btn small hunter', onclick: async () => {
              if (!confirm(`Erweiterung „${extension.name}“ wirklich entfernen? Aktive Spiele übernehmen das beim nächsten Abgleich.`)) return;
              try { await api(`/api/admin/extensions/${encodeURIComponent(extension.id)}`, { method: 'DELETE', token }); toast('Erweiterung entfernt.'); loadExtensions(); }
              catch (error) { toast(error.message); }
            } }, 'Entfernen')))) : h('p', { class: 'muted' }, 'Noch keine Erweiterungen installiert.')),
      );
    } catch (error) { box.replaceChildren(h('p', { class: 'err' }, error.message)); }
  }

  async function start() {
    try { CAT = await api('/api/admin/catalog', { token }); }
    catch (e) { if (e.status === 401) { localStorage.removeItem(KEY); token = null; showLogin(); return; } toast(e.message); return; }
    $('#who').textContent = (CAT.username || localStorage.getItem(KEY + ':user')) ? `· ${CAT.username || localStorage.getItem(KEY + ':user')}${isSuper() ? ' 👑' : ''}` : '';
    for (const b of document.querySelectorAll('#dash .tabs [data-super]')) b.hidden = !isSuper();
    document.querySelector('#dash .tabs').hidden = !isSuper();
    $('#login').hidden = true; $('#dash').hidden = false; $('#logout').hidden = false;
    pollPendingApprovals();
    let newForm = settingsForm(CAT.defaults);
    let templateBarEl;
    const applyNewSettings = async (settings) => {
      newForm = settingsForm(settings);
      $('#newForm').replaceChildren(templateBarEl, newForm.el);
    };
    templateBarEl = isSuper()
      ? adminPresetBar(() => newForm, applyNewSettings)
      : templateBar(() => newForm, applyNewSettings);
    $('#newForm').replaceChildren(templateBarEl, newForm.el);
    $('#createBtn').onclick = async () => {
      $('#newErr').textContent = '';
      try {
        await api('/api/admin/games', { method: 'POST', token, body: { name: $('#newName').value, settings: newForm.read(), place: newForm.readPlace() } });
        $('#newWrap').open = false; toast('Runde angelegt – schick jetzt den Link herum'); load();
      } catch (e) { $('#newErr').textContent = e.message; }
    };
    load();
  }
  if (token) start(); else showLogin();
  setInterval(() => {
    pollPendingApprovals();
    if (!document.hidden && $('#tab-games') && !$('#tab-games').hidden && !document.querySelector('#games input:focus, #games select:focus, #games details[open]') && !openEdit.size && !openPhotos.size && !openPlayers.size && !openTeam.size) load();
  }, 5000);
})();
