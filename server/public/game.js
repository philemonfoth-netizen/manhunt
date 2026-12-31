'use strict';
(() => {
  const { $, h, api, dur, ago, clock, toast, account, getMapStyle, setMapStyle, mapTileConfig } = MH;
  let CAT = { abilities: {}, quests: {} };
  api('/api/catalog').then((c) => { CAT = c; if (S) renderActions(); }).catch(() => {});

  const CODE = ((location.pathname.match(/^\/g\/([A-Za-z0-9]+)/) || [])[1] || '').toUpperCase();
  if (!CODE) { location.replace('/'); return; }
  const IDKEY = 'manhunt:' + CODE;
  const DARK_MODE_KEY = 'manhunt:dark-mode';
  function setDarkMode(enabled) {
    MH.setThemeDark(enabled);
  }
  function updateMapPingStatus() {
    const status = $('#mapPingStatus');
    if (!status || !S) return;
    const g = S.game, role = me().role;
    status.hidden = g.status !== 'running' || isHeadquartersHunter()
      || (isPlayer() && (!shouldShare() || !tracking));
    if (status.hidden) return;
    let text;
    if (role === 'admin' || role === 'spectator') {
      const nextPingAt = Math.min(...S.players.map((player) => player.loc?.ts)
        .filter(Number.isFinite)
        .map((timestamp) => timestamp + S.settings.locationIntervalSec * 1000));
      const fallback = (S.now || nowMs()) + S.settings.locationIntervalSec * 1000;
      text = formatPingCountdown(Math.max(0, Math.ceil(((Number.isFinite(nextPingAt) ? nextPingAt : fallback) - nowMs()) / 1000)));
    }
    else if (sending) text = 'Standort-Ping wird gesendet …';
    else {
      const remaining = Math.max(0, Math.ceil((nextSendAt - nowMs()) / 1000));
      text = formatPingCountdown(remaining);
    }
    status.textContent = text;
    status.classList.toggle('is-due', text === 'Ping: jetzt');
  }
  function formatPingCountdown(remaining) {
    const minutes = Math.floor(remaining / 60);
    const seconds = String(remaining % 60).padStart(2, '0');
    return remaining > 0 ? `Ping: ${minutes}:${seconds}min` : 'Ping: jetzt';
  }
  setDarkMode(localStorage.getItem(DARK_MODE_KEY) !== '0');
  const adminToken = localStorage.getItem('manhunt:admin');
  const adminMode = new URLSearchParams(location.search).get('admin') === '1' && !!adminToken;
  let ident = null;
  try { ident = JSON.parse(localStorage.getItem(IDKEY)); } catch { /* keine Anmeldung */ }
  let TOKEN = adminMode ? adminToken : ident && ident.token;
  const baseTitle = `Manhunt ${CODE}`;
  document.title = baseTitle;

  /* ---------------------------------------------------------------- */
  /* Hilfsfunktionen                                                  */
  /* ---------------------------------------------------------------- */
  const fmtInterval = (sec) => (sec < 120 ? `${Math.round(sec)} Sekunden` : `${String(Number((sec / 60).toFixed(1))).replace('.', ',')} Minuten`);
  const fmtDist = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
  function haversine(lat1, lng1, lat2, lng2) {
    const R = 6371000, r = Math.PI / 180;
    const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }
  function estimateSpeedKmh(previous, current) {
    if (!previous || !current) return null;
    const elapsed = current.ts - previous.ts;
    if (elapsed < 1000 || elapsed > 300000) return null;
    const uncertainty = ((previous.acc || 0) + (current.acc || 0)) / 2;
    const distance = Math.max(0, haversine(previous.lat, previous.lng, current.lat, current.lng) - uncertainty);
    const speed = distance / elapsed * 3600;
    return speed <= 40 ? Math.round(speed * 10) / 10 : null;
  }
  function isInsideZone(lat, lng) {
    const points = S.settings.zonePolygon || [];
    if (points.length < 3) return haversine(lat, lng, S.settings.zoneLat, S.settings.zoneLng) <= S.settings.zoneRadiusM;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i], b = points[j];
      if ((a.lat > lat) !== (b.lat > lat) && lng < ((b.lng - a.lng) * (lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
    }
    return inside;
  }
  function compass(lat1, lng1, lat2, lng2) {
    const r = Math.PI / 180;
    const y = Math.sin((lng2 - lng1) * r) * Math.cos(lat2 * r);
    const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lng2 - lng1) * r);
    const deg = ((Math.atan2(y, x) / r) + 360) % 360;
    return ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'][Math.round(deg / 45) % 8];
  }
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const roleName = (r) => ({ runner: 'Runner', hunter: 'Hunter', admin: 'Spielleitung' }[r] || r);
  const card = (cls, ...kids) => h('div', { class: `card ${cls || ''}` }, ...kids);
  const clk = (kind, ts) => h('span', { 'data-clock': kind, 'data-ts': String(ts) }, '…');

  /* ---------------------------------------------------------------- */
  /* Beitritt                                                         */
  /* ---------------------------------------------------------------- */
  async function showJoin() {
    const box = $('#joinView'); box.hidden = false; box.replaceChildren();
    let info;
    try { info = await api(`/api/g/${CODE}/info`); }
    catch (e) {
      box.append(card('danger', h('h2', {}, 'Spiel nicht gefunden'), h('p', {}, e.status === 404 ? `Den Code ${CODE} gibt es nicht.` : e.message), h('a', { class: 'btn', href: '/' }, 'Zur Startseite')));
      return;
    }
    $('#gameName').textContent = info.name;
    if (info.status === 'ended') { box.append(card('', h('h2', {}, info.name), h('p', {}, 'Dieses Spiel ist schon beendet.'), h('a', { class: 'btn', href: '/' }, 'Zur Startseite'))); return; }
    const acc = account.get();
    if (!acc) {
      box.append(h('h1', {}, info.name), h('p', {}, 'Melde dich an, um mitzuspielen. Deine Punkte landen in der Bestenliste.'), MHAuth.box(() => showJoin()));
      return;
    }
    const s = info.settings;
    const rules = [
      `Runner teilen ihren Standort alle ${fmtInterval(s.locationIntervalSec)}.`,
      s.photosEnabled && `Runner laden alle ${s.photoIntervalMin} Minuten ein Foto hoch.`,
      s.photosEnabled && s.livePenaltyEnabled && `Wer ein Foto mehr als ${s.photoGraceSec} Sekunden zu spät schickt, wird live geortet – ${s.livePenaltyUntil === 'upload' ? 'bis zum nächsten Foto' : 'bis zum Foto der nächsten Runde'}.`,
      s.headStartMin > 0 && `Runner haben ${s.headStartMin} Minuten Vorsprung, bevor die Hunter sie sehen.`,
      s.fuzzMeters > 0 && `Hunter sehen die Runner nur ungefähr (bis zu ${s.fuzzMeters} m versetzt).`,
      s.zoneEnabled && 'Es gibt eine Spielzone. Wer sie verlässt, wird gewarnt.',
      s.questsEnabled && 'Regelmäßig gibt es Quests. Wer sie schafft, bekommt Punkte und Fähigkeiten.',
      s.abilitiesEnabled && 'Fähigkeiten wie Freeze, Tarnkappe oder Radar kannst du jederzeit einsetzen.',
      s.pickupsEnabled && 'An großen Orten (z. B. Supermärkten) liegen Fähigkeiten zum Einsammeln.',
      s.antiSpoof !== 'off' && 'GPS-Fälschungen und VPNs werden erkannt.',
      ({ classic: 'Gefangene Runner scheiden aus.', convert: 'Wer gefangen wird, jagt ab dann als Hunter mit.', prison: 'Gefangene Runner können im eingezeichneten Gefängnis befreit werden.', mission: 'Die Runner müssen eine geheime Mission erfüllen.' })[s.gameMode],
      s.chatEnabled && `Jedes Team hat einen eigenen Chat${s.voiceEnabled ? ' mit Sprachnachrichten' : ''}.`,
    ].filter(Boolean);
    const err = h('p', { class: 'err', role: 'alert' });
    const radio = (val, title, text) => h('label', { class: `choice ${val}` }, h('input', { type: 'radio', name: 'role', value: val }), h('span', {}, h('b', {}, title), text));
    const go = h('button', { class: 'btn big' }, 'Spiel beitreten');
    go.addEventListener('click', async () => {
      err.textContent = '';
      const role = (document.querySelector('input[name=role]:checked') || {}).value;
      if (!role) { err.textContent = 'Bitte wähle eine Rolle.'; return; }
      go.disabled = true;
      try {
        const r = await api(`/api/g/${CODE}/join`, { method: 'POST', acc: acc.token, body: { role } });
        localStorage.setItem(IDKEY, JSON.stringify({ token: r.token, id: r.id, name: r.name, role: r.role }));
        location.reload();
      } catch (e2) {
        if (e2.status === 401) { account.set(null); showJoin(); return; }
        err.textContent = e2.message; go.disabled = false;
      }
      updateMobileGameNav();
    });
    box.append(
      h('h1', {}, info.name),
      card('stack',
        h('div', { class: 'row between' }, h('span', {}, 'Du spielst als ', h('b', {}, acc.username)), h('button', { class: 'btn small light', onclick: () => { account.set(null); showJoin(); } }, 'Abmelden')),
        h('div', {}, h('label', {}, 'Rolle'), h('div', { class: 'choices' },
          radio('runner', 'Runner', 'Du wirst gejagt und teilst deinen Standort.'),
          radio('hunter', 'Hunter', 'Du suchst die Runner anhand ihres Standorts.'))),
        s.spectatorsEnabled && h('label', { class: 'field-bool' }, h('input', { type: 'radio', name: 'role', value: 'spectator' }),
          h('span', {}, h('b', {}, '👀 Nur zuschauen'), ` – du siehst alles, aber ${s.spectatorDelaySec} Sekunden verzögert.`)),
        err, go),
      card('', h('h3', {}, 'So läuft dieses Spiel'), h('ul', {}, rules.map((r) => h('li', {}, r))),
        h('p', { class: 'small muted' }, 'Mit dem Beitritt erlaubst du, dass dein Standort und deine Fotos für die Mitspielenden sichtbar sind (Runner) bzw. du die Positionen der Runner siehst (Hunter). Tipp: Mit der Android-App läuft das Tracking auch bei gesperrtem Bildschirm.')),
    );
  }

  /* ---------------------------------------------------------------- */
  /* App-Zustand                                                      */
  /* ---------------------------------------------------------------- */
  let S = null, offset = 0;
  const extensionInstances = new Map(), extensionPanels = new Map(), extensionListeners = new Map(), loadingExtensions = new Map();
  const extensionState = () => S ? JSON.parse(JSON.stringify(S)) : null;
  function removeExtension(id) {
    const active = extensionInstances.get(id);
    if (!active) return;
    try { active.cleanup(); }
    catch (error) { console.error(`Erweiterung ${id} konnte nicht beendet werden:`, error); MH.toast(`Erweiterung ${id}: Fehler beim Entfernen`); }
    active.script.remove();
    active.style?.remove();
    extensionInstances.delete(id);
    extensionListeners.delete(id);
    for (const [key, panel] of extensionPanels) if (panel.extensionId === id) extensionPanels.delete(key);
    if (S) renderLage();
  }
  window.ManhuntPlugins = Object.freeze({
    register(id, plugin) {
      if (typeof id !== 'string' || typeof plugin?.activate !== 'function') throw new Error('Ungültige Plugin-Registrierung.');
      const descriptor = loadingExtensions.get(id);
      if (!descriptor) throw new Error(`Plugin ${id} ist nicht zum Laden freigegeben.`);
      if (extensionInstances.has(id)) throw new Error(`Plugin ${id} wurde doppelt registriert.`);
      const listeners = new Set();
      extensionListeners.set(id, listeners);
      const pluginApi = Object.freeze({
        getState: extensionState,
        getMap: () => map,
        h: MH.h,
        toast: MH.toast,
        request: (path, options = {}) => {
          if (typeof path !== 'string' || !path.startsWith('/api/')) throw new Error('Plugin-Anfragen müssen einen lokalen /api/-Pfad verwenden.');
          return api(path, { ...options, token: TOKEN });
        },
        onState(listener) {
          if (typeof listener !== 'function') throw new Error('State-Listener muss eine Funktion sein.');
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        addPanel(panelId, title, render) {
          if (!/^[a-zA-Z0-9_-]{1,40}$/.test(panelId) || typeof render !== 'function') throw new Error('Ungültiges Erweiterungs-Panel.');
          const key = `${id}:${panelId}`;
          if (extensionPanels.has(key)) throw new Error(`Panel ${panelId} ist bereits registriert.`);
          extensionPanels.set(key, { extensionId: id, title: String(title || id).slice(0, 80), render });
          renderLage();
          return () => { extensionPanels.delete(key); renderLage(); };
        },
      });
      let cleanup;
      try { cleanup = plugin.activate(pluginApi); }
      catch (error) {
        extensionListeners.delete(id);
        for (const [key, panel] of extensionPanels) if (panel.extensionId === id) extensionPanels.delete(key);
        renderLage();
        throw error;
      }
      if (typeof cleanup !== 'function') {
        extensionListeners.delete(id);
        for (const [key, panel] of extensionPanels) if (panel.extensionId === id) extensionPanels.delete(key);
        renderLage();
        throw new Error(`Plugin ${id} muss aus activate() eine Cleanup-Funktion zurückgeben.`);
      }
      const loading = loadingExtensions.get(id);
      extensionInstances.set(id, { cleanup, script: loading.script, style: loading.style, revision: descriptor.revision });
      loading.registered = true;
      loadingExtensions.delete(id);
      renderLage();
    },
  });
  let extensionsLoading = false;
  async function syncExtensions() {
    if (extensionsLoading || !S) return;
    extensionsLoading = true;
    try {
      const { extensions } = await api('/api/extensions');
      const wanted = new Map(extensions.map((extension) => [extension.id, extension]));
      for (const [id, active] of extensionInstances) {
        if (wanted.get(id)?.revision !== active.revision) removeExtension(id);
      }
      for (const [id, pending] of loadingExtensions) {
        if (wanted.get(id)?.revision !== pending.revision) {
          pending.script.remove(); pending.style?.remove(); loadingExtensions.delete(id);
        }
      }
      for (const extension of extensions) {
        if (extensionInstances.has(extension.id) || loadingExtensions.has(extension.id)) continue;
        const loading = { revision: extension.revision, registered: false, script: null, style: null };
        if (extension.style) {
          loading.style = document.createElement('link');
          loading.style.rel = 'stylesheet';
          loading.style.href = `/extensions/${encodeURIComponent(extension.id)}/${extension.style.split('/').map(encodeURIComponent).join('/')}?v=${encodeURIComponent(extension.revision)}`;
          document.head.append(loading.style);
        }
        loadingExtensions.set(extension.id, loading);
        loading.script = document.createElement('script');
        loading.script.src = `/extensions/${encodeURIComponent(extension.id)}/${extension.entry.split('/').map(encodeURIComponent).join('/')}?v=${encodeURIComponent(extension.revision)}`;
        loading.script.onload = () => {
          if (!loading.registered) {
            loading.script.remove(); loading.style?.remove(); loadingExtensions.delete(extension.id);
            MH.toast(`Erweiterung „${extension.name}“ hat sich nicht registriert.`);
          }
        };
        loading.script.onerror = () => {
          loading.script.remove(); loading.style?.remove(); loadingExtensions.delete(extension.id);
          MH.toast(`Erweiterung „${extension.name}“ konnte nicht geladen werden.`);
        };
        document.head.append(loading.script);
      }
    } catch (error) {
      console.error('Erweiterungen konnten nicht synchronisiert werden:', error);
    } finally { extensionsLoading = false; }
  }
  const nowMs = () => Date.now() + offset;
  let map, didFit = false;
  const layers = { markers: new Map(), trails: new Map(), trailPoints: new Map(), circles: new Map(), chatBubbles: new Map(), drawings: [], self: null, selfAcc: null, zone: null, zoneKind: null, extras: [] };
  let lastFix = null, lastFixSpeedKmh = null, watchId = null, tracking = false, geoErr = '', wakeLock = null, nextSendAt = 0, sending = false;
  let activeDrawType = null, drawingSig = '', movingDrawingId = null, polygonDraft = [];
  let routeTarget = null, routeLayer = null, routeRequestId = 0, routePicking = false, routeNavigationButton = null;
  let routeStart = null;
  let zoneEditing = false, zoneDraft = [], zonePreviewLayer = null, zoneDraftShape = null;
  const CHAT_MAP_DURATION_MS = 10000;
  let replayActive = false;
  const pendingTrail = [];
  let previewDrawing = null, freehandPoints = [], freehandPointerId = null;
  let uploading = false, localLastPhoto = 0;
  let audioCtx = null, lastAlarmAt = 0, wasOverdue = false, releaseHandled = false;
  let seenPhotos = null, seenMsg = null, prevStatus = null, prevCaught = null, photoSig = '', bannerSig = '';
  let refreshing = false, again = false, tab = 'lage', mobileMapVisible = true, seenInbox = null;
  const seenChat = new Set();
  const unreadSeenChat = new Set(), unreadSeenPrivate = new Set();
  const deliveredReceiptIds = new Set(), readReceiptIds = new Set();
  let receiptRequest = false;
  const chatUnreadKey = `manhunt:${CODE}:chat-unread:${adminMode ? 'admin' : (ident?.id || 'player')}`;
  const chatHistoryKey = `${chatUnreadKey}:history`;
  let chatUnread = {};
  let chatHistoryInitialized = false;
  try {
    const stored = JSON.parse(localStorage.getItem(chatUnreadKey) || '{}');
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      chatUnread = Object.fromEntries(Object.entries(stored).filter(([, count]) => Number.isInteger(count) && count > 0));
    }
  } catch { chatUnread = {}; }
  try {
    const history = JSON.parse(localStorage.getItem(chatHistoryKey) || 'null');
    if (history && Array.isArray(history.chat) && Array.isArray(history.private)) {
      history.chat.forEach((id) => unreadSeenChat.add(id));
      history.private.forEach((id) => unreadSeenPrivate.add(id));
      chatHistoryInitialized = true;
    }
  } catch { chatHistoryInitialized = false; }

  function persistChatUnread() {
    localStorage.setItem(chatUnreadKey, JSON.stringify(chatUnread));
    updateChatTabBadge();
  }
  function persistChatHistory() {
    const trimHistory = (ids) => {
      while (ids.size > 600) ids.delete(ids.values().next().value);
      return [...ids];
    };
    localStorage.setItem(chatHistoryKey, JSON.stringify({
      chat: trimHistory(unreadSeenChat),
      private: trimHistory(unreadSeenPrivate),
    }));
    chatHistoryInitialized = true;
  }
  function clearChatUnread(view) {
    if (!chatUnread[view]) return;
    delete chatUnread[view];
    persistChatUnread();
  }
  function updateChatTabBadge() {
    const badge = $('#chatUnreadBadge');
    if (!badge) return;
    const count = Object.values(chatUnread).reduce((sum, value) => sum + value, 0);
    badge.hidden = count === 0;
    badge.textContent = String(count > 99 ? '99+' : count);
    $('#tabbtn-chat')?.setAttribute('aria-label', count ? `Chat, ${count} ungelesene Nachrichten` : 'Chat');
    updateMobileGameNav();
  }
  function classifyUnreadChat(message) {
    if (me().role === 'admin') {
      if (message.senderRole === 'admin' || message.pid === me().id) return null;
      return message.channel === 'all' ? 'admin-chat:all'
        : message.team === 'runner' ? 'admin-chat:runner'
          : message.team === 'hunter' ? 'admin-chat:hunter'
            : message.team === 'spectator' ? 'admin-chat:spectator' : null;
    }
    if (message.pid === me().id) return null;
    return message.channel === 'all' && S.settings.allChatEnabled ? 'all' : 'team';
  }
  function processChatUnread(prev) {
    const seedOnly = !prev && !chatHistoryInitialized;
    let historyChanged = false;
    let unreadChanged = false;
    const addUnread = (view) => {
      if (!view) return;
      if (tab === 'chat' && activeChatView === view) {
        unreadChanged ||= !!chatUnread[view];
        delete chatUnread[view];
        return;
      }
      chatUnread[view] = (chatUnread[view] || 0) + 1;
      unreadChanged = true;
    };
    for (const message of S.chat || []) {
      if (!unreadSeenChat.has(message.id)) {
        if (!seedOnly) addUnread(classifyUnreadChat(message));
        unreadSeenChat.add(message.id);
        historyChanged = true;
      }
    }
    for (const message of S.privateMessages || []) {
      if (!unreadSeenPrivate.has(message.id)) {
        if (!seedOnly && message.senderId !== me().id
          && !(me().role === 'admin' && message.senderRole === 'admin')) {
          addUnread(me().role === 'admin' ? `private:${message.playerId}` : 'private');
        }
        unreadSeenPrivate.add(message.id);
        historyChanged = true;
      }
    }
    if (historyChanged || !chatHistoryInitialized) persistChatHistory();
    if (unreadChanged) persistChatUnread();
    else updateChatTabBadge();
  }
  function reportChatReceipts() {
    if (!S || receiptRequest) return;
    const isAdmin = me().role === 'admin';
    const visibleChat = S.chat || [];
    const privateMessages = S.privateMessages || [];
    const deliveredChat = isAdmin ? [] : visibleChat
      .filter((message) => message.pid !== me().id && !deliveredReceiptIds.has(message.id))
      .map((message) => message.id);
    const privateTarget = isAdmin ? activeChatView.slice('private:'.length) : me().id;
    const privateOpen = tab === 'chat' && (isAdmin
      ? activeChatView.startsWith('private:') && !!privateTarget
      : activeChatView === 'private');
    const deliveredPrivate = privateMessages
      .filter((message) => !deliveredReceiptIds.has(`private:${message.id}`))
      .map((message) => message.id);
    const readChat = tab === 'chat' && !isAdmin
      ? visibleChat.filter((message) => {
        if (message.pid === me().id || readReceiptIds.has(message.id)) return false;
        if (activeChatView === 'all') return message.channel === 'all';
        if (activeChatView === 'team') return message.channel !== 'all';
        return false;
      }).map((message) => message.id)
      : [];
    const readPrivate = privateOpen ? privateMessages
      .filter((message) => {
        if (readReceiptIds.has(`private:${message.id}`)) return false;
        return isAdmin
          ? message.playerId === privateTarget && message.senderRole !== 'admin'
          : message.senderRole === 'admin';
      }).map((message) => message.id) : [];
    if (!deliveredChat.length && !deliveredPrivate.length && !readChat.length && !readPrivate.length) return;
    receiptRequest = true;
    api(`/api/g/${CODE}/chat/receipts`, {
      method: 'POST', token: TOKEN,
      body: { deliveredChat, readChat, deliveredPrivate, readPrivate },
    }).then(() => {
      deliveredChat.forEach((id) => deliveredReceiptIds.add(id));
      deliveredPrivate.forEach((id) => deliveredReceiptIds.add(`private:${id}`));
      readChat.forEach((id) => readReceiptIds.add(id));
      readPrivate.forEach((id) => readReceiptIds.add(`private:${id}`));
    }).catch((error) => toast(`Nachrichtenstatus konnte nicht aktualisiert werden: ${error.message}`))
      .finally(() => { receiptRequest = false; });
  }
  function receiptStatus(receipt, isPrivate = false) {
    if (!receipt || !receipt.total) return null;
    if (isPrivate) {
      const read = receipt.read > 0;
      const delivered = receipt.delivered > 0;
      const ts = read ? receipt.readAt : delivered ? receipt.deliveredAt : 0;
      return h('small', { class: 'chat-receipt' },
        read ? 'Gelesen' : delivered ? 'Zugestellt' : 'Gesendet',
        ts ? [' · ', clock(ts)] : null);
    }
    return h('small', { class: 'chat-receipt' },
      `${receipt.delivered}/${receipt.total} zugestellt · ${receipt.read}/${receipt.total} gelesen`,
      receipt.readAt ? [' · zuletzt gelesen ', clock(receipt.readAt)] : null);
  }
  function chatIcon(kind) {
    const paths = {
      send: 'M22 2 11 13 M22 2 15 22 11 13 2 9 22 2',
      mic: 'M12 1a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v5m-4 0h8',
    };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [name, value] of Object.entries({
      viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', 'aria-hidden': 'true', focusable: 'false',
    })) svg.setAttribute(name, value);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    for (const [name, value] of Object.entries({
      d: paths[kind], stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    })) path.setAttribute(name, value);
    svg.append(path);
    return svg;
  }
  function chatThemeToggle() {
    const button = h('button', {
      class: 'chat-theme-toggle', type: 'button',
      'aria-pressed': String(document.documentElement.classList.contains('theme-dark')),
      onclick: () => {
        const enabled = !document.documentElement.classList.contains('theme-dark');
        setDarkMode(enabled);
        button.textContent = enabled ? '☀️' : '🌙';
        button.title = enabled ? 'Helles Design einschalten' : 'Darkmode einschalten';
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-pressed', String(enabled));
      },
    }, document.documentElement.classList.contains('theme-dark') ? '☀️' : '🌙');
    button.title = document.documentElement.classList.contains('theme-dark') ? 'Helles Design einschalten' : 'Darkmode einschalten';
    button.setAttribute('aria-label', button.title);
    return button;
  }
  function mapIcon(kind) {
    const paths = {
      layers: 'M12 3 2 8l10 5 10-5-10-5Zm-8 9 8 4 8-4M4 16l8 5 8-5',
      draw: 'm4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Zm9.5-12.5 3 3',
      route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm12-10a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM7 15c0-5 10-2 10-6',
      zone: 'M4 5h6v6H4zM14 4l6 2v5l-6-2zM5 15l5-1 2 6-7-1zM15 14h5v6h-5z',
      fit: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 8l-5-5m13 5 5-5M8 16l-5 5m13-5 5 5',
      locate: 'M12 2v4m0 12v4M2 12h4m12 0h4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
    };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [name, value] of Object.entries({
      viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', 'aria-hidden': 'true', focusable: 'false',
    })) svg.setAttribute(name, value);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    for (const [name, value] of Object.entries({
      d: paths[kind], stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    })) path.setAttribute(name, value);
    svg.append(path);
    return svg;
  }
  function mapToolSummary(label, icon) {
    return h('summary', { title: label, 'aria-label': label }, mapIcon(icon), h('span', { class: 'map-tool-label' }, label));
  }
  function chatComposer(input, send, voiceButton = null) {
    const sendButton = h('button', {
      class: 'chat-send', type: 'button', title: 'Nachricht senden', 'aria-label': 'Nachricht senden',
      disabled: !input.value.trim(), onclick: send,
    }, chatIcon('send'));
    const updateSendState = () => { sendButton.disabled = !input.value.trim(); };
    input.addEventListener('input', updateSendState);
    input.classList.add('chat-message-input');
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); }
    });
    const inputWrap = h('div', { class: 'chat-input-wrap' }, input);
    return h('div', { class: 'chatbar chat-composer' }, voiceButton, inputWrap, sendButton);
  }
  function createVoiceButton(upload) {
    const button = h('button', {
      class: 'chat-mic', type: 'button', title: 'Gedrückt halten zum Sprechen', 'aria-label': 'Gedrückt halten zum Sprechen',
    }, chatIcon('mic'));
    const start = async (event) => {
      event.preventDefault();
      if (recorder) return;
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg']
          .find((type) => window.MediaRecorder && MediaRecorder.isTypeSupported(type)) || '';
        recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
        recChunks = [];
        recStart = Date.now();
        recorder.ondataavailable = (dataEvent) => recChunks.push(dataEvent.data);
        recorder.onstop = async () => {
          const activeRecorder = recorder;
          stream.getTracks().forEach((track) => track.stop());
          const blob = new Blob(recChunks, { type: (activeRecorder?.mimeType || 'audio/webm').split(';')[0] });
          const duration = Math.round((Date.now() - recStart) / 1000);
          recorder = null;
          button.replaceChildren(chatIcon('mic'));
          if (duration < 1) { toast('Zu kurz – gedrückt halten'); return; }
          try { await upload(blob, duration); refresh(); }
          catch (error) { toast(`Sprachnachricht konnte nicht gesendet werden: ${error.message}`); }
        };
        recorder.start();
        button.textContent = '⏺️';
        setTimeout(() => { if (recorder?.state === 'recording') recorder.stop(); }, 30000);
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop());
        recorder = null;
        toast(`Mikrofon nicht verfügbar: ${error.message}`);
      }
    };
    const stop = () => { if (recorder?.state === 'recording') recorder.stop(); };
    button.addEventListener('pointerdown', start);
    button.addEventListener('pointerup', stop);
    button.addEventListener('pointerleave', stop);
    button.addEventListener('pointercancel', stop);
    return button;
  }

  const me = () => S.self;
  const isPlayer = () => S && (S.self.role === 'runner' || S.self.role === 'hunter');
  const isHeadquartersHunter = () => !!(S && S.self.role === 'hunter' && S.settings.headquartersHunterId === S.self.id);
  const shouldShare = () => S && !isHeadquartersHunter() && S.game.status === 'running' && (!S.self.caught || (S.settings.gameMode === 'prison' && S.self.role === 'runner')) && isPlayer()
    && (S.self.role === 'runner' || S.settings.huntersVisibleToHunters || S.settings.huntersVisibleToRunners);

  /* --- Ton, Vibration, Bildschirm wach --- */
  function unlockAudio() {
    try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch { /* egal */ }
  }
  function beep(times = 3, frequency = 880, gap = 0.3) {
    if (!audioCtx) return;
    for (let i = 0; i < times; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = frequency; g.gain.value = 0.0001; o.connect(g); g.connect(audioCtx.destination);
      const t = audioCtx.currentTime + i * gap;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.start(t); o.stop(t + 0.21);
    }
  }
  const buzz = (pattern) => { try { navigator.vibrate && navigator.vibrate(pattern); } catch { /* egal */ } };
  function alertFeedback(kind = 'event') {
    const patterns = {
      alarm: { count: 4, frequency: 880, gap: 0.28, vibration: [0, 350, 120, 350, 120, 500] },
      call: { count: 2, frequency: 660, gap: 0.45, vibration: [0, 250, 150, 250] },
      message: { count: 1, frequency: 740, gap: 0.3, vibration: [0, 120] },
      event: { count: 2, frequency: 520, gap: 0.32, vibration: [0, 180, 100, 180] },
    };
    const signal = patterns[kind] || patterns.event;
    beep(signal.count, signal.frequency, signal.gap);
    buzz(signal.vibration);
  }
  document.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
  document.addEventListener('keydown', unlockAudio, { once: true, capture: true });
  async function requestWake() {
    try {
      if ('wakeLock' in navigator) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; if (S) renderLage(); });
        if (S) renderLage();
      }
    } catch { /* nicht unterstützt oder abgelehnt */ }
  }

  /* --- Standort --- */
  function onFix(pos) {
    const fix = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy || 0, ts: Date.now() };
    lastFixSpeedKmh = estimateSpeedKmh(lastFix, fix);
    lastFix = fix;
    if (S?.settings.recordTrail && shouldShare() && lastFix.acc <= 500
      && (!pendingTrail.length || haversine(pendingTrail[pendingTrail.length - 1].lat, pendingTrail[pendingTrail.length - 1].lng, lastFix.lat, lastFix.lng) >= 5)) {
      pendingTrail.push(lastFix);
      if (pendingTrail.length > 500) pendingTrail.shift();
    } else if (S && !S.settings.recordTrail) pendingTrail.length = 0;
    if (geoErr) { geoErr = ''; if (S) renderLage(); }
    updateSelfMarker();
  }
  function onGeoErr(err) {
    geoErr = err.code === 1 ? 'Standortzugriff wurde verweigert. Erlaube ihn in den Browser-Einstellungen für diese Seite.'
      : err.code === 3 ? 'Kein GPS-Signal (Zeitüberschreitung).' : 'Standort ist gerade nicht verfügbar.';
    if (err.code === 1) { tracking = false; if (watchId != null) navigator.geolocation.clearWatch(watchId); watchId = null; }
    if (S) renderLage();
  }
  function startTracking() {
    if (isHeadquartersHunter()) { toast('Als Headquarter-Hunter musst du keinen Standort freigeben.'); return; }
    unlockAudio();
    if (!('geolocation' in navigator)) { geoErr = 'Dein Browser unterstützt keinen Standort.'; renderLage(); return; }
    if (watchId == null) watchId = navigator.geolocation.watchPosition(onFix, onGeoErr, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    tracking = true; nextSendAt = 0;
    requestWake(); renderLage(); updateMapPingStatus();
  }
  function stopTracking() {
    if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    tracking = false;
    pendingTrail.length = 0;
    lastFix = null;
    layers.self?.remove(); layers.self = null;
    layers.selfAcc?.remove(); layers.selfAcc = null;
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    updateMapPingStatus();
  }
  function freshFix() {
    const maxAge = S && S.self.live ? 4000 : 20000;
    if (lastFix && Date.now() - lastFix.ts < maxAge) return Promise.resolve(lastFix);
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition((p) => { onFix(p); resolve(lastFix); }, () => resolve(lastFix && Date.now() - lastFix.ts < 300000 ? lastFix : null), { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
    });
  }
  async function maybeSend() {
    if (sending || !tracking || !shouldShare() || nowMs() < nextSendAt) return;
    sending = true;
    try {
      const fix = await freshFix();
      if (!fix) { nextSendAt = nowMs() + 10000; return; }
      if (S.settings.recordTrail) {
        const snapshot = pendingTrail.slice();
        const cutoff = Date.now() - 29 * 60 * 1000;
        const points = snapshot.filter((p) => p.ts >= cutoff).map((p) => ({
          lat: p.lat, lng: p.lng, acc: p.acc, ts: Math.round(p.ts + offset),
        }));
        const last = points[points.length - 1];
        if (!last || last.ts < Math.round(fix.ts + offset)) points.push({ lat: fix.lat, lng: fix.lng, acc: fix.acc, ts: Math.round(fix.ts + offset) });
        await api(`/api/g/${CODE}/locations`, { method: 'POST', token: TOKEN, body: { points } });
        pendingTrail.splice(0, snapshot.length);
        nextSendAt = nowMs() + (S.self.sendIntervalSec || S.settings.locationIntervalSec) * 1000;
      } else {
        const r = await api(`/api/g/${CODE}/location`, { method: 'POST', token: TOKEN, body: { lat: fix.lat, lng: fix.lng, acc: fix.acc } });
        nextSendAt = nowMs() + (r.nextInMs || (S.self.sendIntervalSec || S.settings.locationIntervalSec) * 1000);
      }
      if (S) renderLage();
    } catch (e) {
      if (e.status === 401) authLost();
      else { nextSendAt = nowMs() + 8000; if (e.status === 403 || e.status === 409) { geoErr = e.message; renderLage(); } }
    } finally { sending = false; }
  }

  /* ---------------------------------------------------------------- */
  /* Karte                                                            */
  /* ---------------------------------------------------------------- */
  function initMap() {
    map = L.map('map', { zoomControl: false }).setView([51.16, 10.45], 6);
    const mapControls = $('.mapbtns');
    L.DomEvent.disableClickPropagation(mapControls);
    L.DomEvent.disableScrollPropagation(mapControls);
    mapControls.addEventListener('wheel', (event) => event.preventDefault(), { passive: false });
    mapControls.addEventListener('touchmove', (event) => event.preventDefault(), { passive: false });
    const initialTiles = mapTileConfig();
    let activeTileLayer = L.tileLayer(initialTiles.url, initialTiles.options).addTo(map);
    const mapStyle = $('#mapStyle');
    L.DomEvent.disableClickPropagation(mapStyle.closest('.map-style-tools'));
    L.DomEvent.disableScrollPropagation(mapStyle.closest('.map-style-tools'));
    mapStyle.value = getMapStyle();
    map.getContainer().classList.toggle('map-theme-dark', mapStyle.value === 'dark');
    mapStyle.addEventListener('change', () => {
      try { setMapStyle(mapStyle.value); }
      catch (error) { toast(`Kartenstil konnte nicht gespeichert werden: ${error.message}`); }
      map.getContainer().classList.toggle('map-theme-dark', mapStyle.value === 'dark');
      const tiles = mapTileConfig(mapStyle.value);
      const nextTileLayer = L.tileLayer(tiles.url, tiles.options).addTo(map);
      activeTileLayer.remove();
      activeTileLayer = nextTileLayer;
    });
    $('#zoomInBtn').addEventListener('click', () => map.zoomIn());
    $('#zoomOutBtn').addEventListener('click', () => map.zoomOut());
    $('#fitBtn').addEventListener('click', fitAll);
    $('#meBtn').addEventListener('click', () => { if (lastFix) map.setView([lastFix.lat, lastFix.lng], Math.max(map.getZoom(), 16)); else toast('Dein Standort ist noch nicht bekannt.'); });
    if (me().role === 'admin') $('#meBtn').hidden = true;
    if (me().role === 'hunter' || me().role === 'admin') initDrawingControls();
    if (isPlayer()) initRouteControls();
    map.on('click', (event) => {
      if (event.originalEvent?.target.closest?.('.maptools')) return;
      if (zoneEditing) {
        if (zoneDraft.length >= 100) { toast('Ein Spielfeld kann höchstens 100 Eckpunkte haben.'); return; }
        zoneDraft.push({ lat: event.latlng.lat, lng: event.latlng.lng });
        drawZoneDraft();
        return;
      }
      if (movingDrawingId) {
        const drawing = (S.drawings || []).find((item) => item.id === movingDrawingId);
        movingDrawingId = null;
        if (!drawing) return;
        $('#drawingStatus').textContent = 'Wird verschoben …';
        const latOffset = event.latlng.lat - (drawing.lat ?? drawing.points.reduce((sum, point) => sum + point.lat, 0) / drawing.points.length);
        const lngOffset = event.latlng.lng - (drawing.lng ?? drawing.points.reduce((sum, point) => sum + point.lng, 0) / drawing.points.length);
        const body = drawing.points?.length
          ? { points: drawing.points.map((point) => ({ lat: point.lat + latOffset, lng: point.lng + lngOffset })) }
          : { lat: event.latlng.lat, lng: event.latlng.lng };
        api(`/api/g/${CODE}/drawings/${encodeURIComponent(drawing.id)}`, {
          method: 'PATCH', token: TOKEN, body,
        }).then(() => { $('#drawingStatus').textContent = ''; refresh(); })
          .catch((e) => { $('#drawingStatus').textContent = ''; toast(e.message); });
        return;
      }
      if (routePicking) {
        routePicking = false;
        map.getContainer().style.cursor = '';
        routeTarget = { lat: event.latlng.lat, lng: event.latlng.lng };
        requestRoute();
        return;
      }
      if (activeDrawType === 'polygon') {
        if (polygonDraft.length >= 100) { toast('Ein Polygon kann höchstens 100 Eckpunkte haben.'); return; }
        polygonDraft.push({ lat: event.latlng.lat, lng: event.latlng.lng });
        drawPolygonDraft();
        return;
      }
      if (!activeDrawType || activeDrawType === 'freehand') return;
      const type = activeDrawType;
      activeDrawType = null;
      map.getContainer().style.cursor = '';
      $('#drawingStatus').textContent = 'Wird gespeichert …';
      const body = { type, lat: event.latlng.lat, lng: event.latlng.lng, color: $('#drawingColor').value };
      if (type === 'text') body.text = $('#drawingLabel').value;
      else body.label = $('#drawingLabel').value;
      if (!['point', 'text'].includes(type)) body.sizeM = Number($('#drawingSize').value);
      if (me().role === 'admin') body.visibility = $('#drawingVisibility').value;
      api(`/api/g/${CODE}/drawings`, { method: 'POST', token: TOKEN, body })
        .then(() => { $('#drawingStatus').textContent = ''; refresh(); })
        .catch((e) => { $('#drawingStatus').textContent = ''; toast(e.message); });
    });
    const mapEl = map.getContainer();
    mapEl.addEventListener('pointerdown', (event) => {
      if (activeDrawType !== 'freehand' || event.button !== 0 || event.target.closest('.maptools')) return;
      event.preventDefault();
      freehandPointerId = event.pointerId;
      freehandPoints = [map.mouseEventToLatLng(event)];
      map.dragging.disable();
      previewDrawing = L.polyline(freehandPoints, { color: $('#drawingColor').value, weight: 4, dashArray: '6 4' }).addTo(map);
      mapEl.setPointerCapture(event.pointerId);
    });
    mapEl.addEventListener('pointermove', (event) => {
      if (event.pointerId !== freehandPointerId) return;
      const point = map.mouseEventToLatLng(event);
      const previous = freehandPoints[freehandPoints.length - 1];
      if (map.latLngToContainerPoint(point).distanceTo(map.latLngToContainerPoint(previous)) < 5) return;
      if (freehandPoints.length < 500) freehandPoints.push(point);
      previewDrawing?.setLatLngs(freehandPoints);
    });
    const stopFreehand = (event, save) => {
      if (event.pointerId !== freehandPointerId) return;
      freehandPointerId = null;
      map.dragging.enable();
      previewDrawing?.remove(); previewDrawing = null;
      const points = freehandPoints.map((point) => ({ lat: point.lat, lng: point.lng }));
      freehandPoints = [];
      if (!save) return;
      if (points.length < 2) { toast('Zum Freihandzeichnen die Karte gedrückt halten und ziehen.'); return; }
      activeDrawType = null; mapEl.style.cursor = '';
      $('#drawingStatus').textContent = 'Wird gespeichert …';
      api(`/api/g/${CODE}/drawings`, { method: 'POST', token: TOKEN, body: {
        type: 'freehand', points, color: $('#drawingColor').value, label: $('#drawingLabel').value,
        ...(me().role === 'admin' ? { visibility: $('#drawingVisibility').value } : {}),
      } })
        .then(() => { $('#drawingStatus').textContent = ''; refresh(); })
        .catch((e) => { $('#drawingStatus').textContent = ''; toast(e.message); });
    };
    mapEl.addEventListener('pointerup', (event) => stopFreehand(event, true));
    mapEl.addEventListener('pointercancel', (event) => stopFreehand(event, false));
  }
  function drawZoneDraft() {
    if (!zonePreviewLayer) zonePreviewLayer = L.layerGroup().addTo(map);
    zonePreviewLayer.clearLayers();
    const points = zoneDraft.map((point) => [point.lat, point.lng]);
    if (points.length > 1) {
      zoneDraftShape = points.length >= 3
        ? L.polygon(points, { color: '#f2bc0f', weight: 4, dashArray: '8 6', fillOpacity: 0.12 })
        : L.polyline(points, { color: '#f2bc0f', weight: 4, dashArray: '8 6' });
      zonePreviewLayer.addLayer(zoneDraftShape);
    } else {
      zoneDraftShape = null;
    }
    zoneDraft.forEach((point, index) => {
      const handle = L.marker(points[index], {
        draggable: true,
        icon: L.divIcon({ className: 'drawing-handle-icon', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
      });
      handle.on('drag', (event) => {
        const moved = event.target.getLatLng();
        zoneDraft[index] = { lat: moved.lat, lng: moved.lng };
        zoneDraftShape?.setLatLngs(zoneDraft.map((vertex) => [vertex.lat, vertex.lng]));
        updateZoneDraftStatus();
      });
      zonePreviewLayer.addLayer(handle);
    });
    updateZoneDraftStatus();
  }
  function updateZoneDraftStatus() {
    $('#zoneDrawingStatus').textContent = `${zoneDraft.length} Eckpunkte. Ziehe vorhandene Punkte zum Anpassen oder klicke für neue Punkte.`;
    $('#saveZoneBtn').disabled = zoneDraft.length < 3;
  }
  function existingZonePoints() {
    const points = S.settings.zonePolygon || [];
    if (points.length >= 3) return points.map(({ lat, lng }) => ({ lat, lng }));
    if (!S.settings.zoneEnabled || !S.settings.zoneRadiusM) return [];
    const latRadius = S.settings.zoneRadiusM / 111320;
    const lngRadius = S.settings.zoneRadiusM / Math.max(1000, 111320 * Math.cos(S.settings.zoneLat * Math.PI / 180));
    return Array.from({ length: 16 }, (_, index) => {
      const angle = index * Math.PI * 2 / 16;
      return {
        lat: S.settings.zoneLat + latRadius * Math.sin(angle),
        lng: S.settings.zoneLng + lngRadius * Math.cos(angle),
      };
    });
  }
  function initZoneDrawingControls() {
    const editButton = h('button', { class: 'btn small light map-tool-action', type: 'button', onclick: () => {
      tools.hidden = false;
      editButton.hidden = true;
      zonePanel.open = true;
      zoneEditing = true; zoneDraft = existingZonePoints(); activeDrawType = null; movingDrawingId = null;
      map.getContainer().style.cursor = 'crosshair';
      drawZoneDraft();
      $('#zoneDrawingStatus').textContent = zoneDraft.length
        ? 'Ziehe vorhandene Eckpunkte oder klicke, um weitere hinzuzufügen.'
        : 'Klicke mindestens drei Eckpunkte auf der Karte.';
    } }, mapIcon('zone'), 'Spielfeld anpassen');
    const undo = h('button', { class: 'btn small light', type: 'button', onclick: () => {
      if (!zoneEditing || !zoneDraft.length) return;
      zoneDraft.pop(); drawZoneDraft();
    } }, 'Letzten Punkt entfernen');
    const saveZone = h('button', { id: 'saveZoneBtn', class: 'btn small light', type: 'button', disabled: true, onclick: async () => {
      if (!zoneEditing || zoneDraft.length < 3) return;
      saveZone.disabled = true;
      zoneEditing = false;
      $('#zoneDrawingStatus').textContent = 'Spielfeld wird gespeichert …';
      try {
        await api(`/api/g/${CODE}/zone`, {
          method: 'PATCH', token: TOKEN, body: { zonePolygon: zoneDraft },
        });
        zoneDraft = []; zonePreviewLayer?.remove(); zonePreviewLayer = null; zoneDraftShape = null;
        map.getContainer().style.cursor = '';
        tools.hidden = true; editButton.hidden = false; zonePanel.open = false;
        $('#zoneDrawingStatus').textContent = 'Spielfeld gespeichert.';
        refresh();
      } catch (error) {
        zoneEditing = true;
        $('#zoneDrawingStatus').textContent = error.message;
        saveZone.disabled = false;
      }
    } }, 'Spielfeld speichern');
    const cancel = h('button', { class: 'btn small light', type: 'button', onclick: () => {
      zoneEditing = false; zoneDraft = []; zonePreviewLayer?.remove(); zonePreviewLayer = null; zoneDraftShape = null;
      map.getContainer().style.cursor = '';
      tools.hidden = true; editButton.hidden = false; zonePanel.open = false;
      $('#zoneDrawingStatus').textContent = '';
    } }, 'Abbrechen');
    const tools = h('div', { class: 'maptools-content zone-tools-content', hidden: true },
      h('strong', {}, 'Spielfeld anpassen'),
      h('span', { class: 'small' }, 'Vorhandene Eckpunkte lassen sich ziehen und die Fläche passt sich live an; Klicks fügen Punkte hinzu. Mindestens 3 Punkte speichern das Spielfeld. Ein Kreis-Spielfeld wird dabei in ein Polygon umgewandelt.'),
      h('div', { class: 'row' }, undo),
      h('div', { class: 'row' }, saveZone, cancel),
      h('span', { id: 'zoneDrawingStatus', class: 'small' }));
    const zonePanel = h('details', { class: 'maptools zone-tools' },
      mapToolSummary('Spielfeld anpassen', 'zone'),
      h('div', { class: 'maptools-content' }, editButton, tools));
    zonePanel.addEventListener('toggle', () => {
      if (zoneEditing && !zonePanel.open) zonePanel.open = true;
    });
    L.DomEvent.disableClickPropagation(zonePanel);
    L.DomEvent.disableScrollPropagation(zonePanel);
    $('.mapbtns').append(zonePanel);
  }
  function drawPolygonDraft() {
    if (!previewDrawing) previewDrawing = L.layerGroup().addTo(map);
    previewDrawing.clearLayers();
    const latlngs = polygonDraft.map((point) => [point.lat, point.lng]);
    if (latlngs.length > 1) previewDrawing.addLayer(L.polygon(latlngs, {
      color: $('#drawingColor')?.value || '#c7301f', weight: 3, dashArray: '7 5', fillOpacity: 0.1,
    }));
    for (const point of latlngs) previewDrawing.addLayer(L.circleMarker(point, {
      radius: 5, color: '#14201a', weight: 2, fillColor: $('#drawingColor')?.value || '#c7301f', fillOpacity: 1,
    }));
    $('#drawingStatus').textContent = `${polygonDraft.length} Eckpunkte. Mindestens 3 Punkte speichern.`;
    $('#polygonFinish').disabled = polygonDraft.length < 3;
    $('#polygonUndo').disabled = !polygonDraft.length;
  }
  async function savePolygonDraft() {
    if (polygonDraft.length < 3) return;
    $('#drawingStatus').textContent = 'Wird gespeichert …';
    try {
      await api(`/api/g/${CODE}/drawings`, {
        method: 'POST', token: TOKEN, body: {
          type: 'polygon', points: polygonDraft, color: $('#drawingColor').value,
          label: $('#drawingLabel').value, ...(me().role === 'admin' ? { visibility: $('#drawingVisibility').value } : {}),
        },
      });
      activeDrawType = null; polygonDraft = []; map.getContainer().style.cursor = '';
      previewDrawing?.remove(); previewDrawing = null;
      $('#polygonFinish').hidden = true; $('#polygonUndo').hidden = true;
      $('#drawingStatus').textContent = '';
      refresh();
    } catch (error) { $('#drawingStatus').textContent = error.message; }
  }
  async function requestRoute() {
    const requestId = ++routeRequestId;
    const status = $('#routeStatus');
    if (routeNavigationButton) routeNavigationButton.hidden = !routeTarget;
    status.textContent = 'Route wird berechnet …';
    routeLayer?.remove(); routeLayer = null;
    try {
      const start = await freshFix();
      if (!start) throw new Error('Dein Standort ist noch nicht verfügbar. Aktiviere GPS und versuche es erneut.');
      routeStart = start;
      const coords = `${start.lng},${start.lat};${routeTarget.lng},${routeTarget.lat}`;
      const url = `https://routing.openstreetmap.de/routed-foot/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Routing-Dienst antwortet mit HTTP ${response.status}`);
      const result = await response.json();
      if (requestId !== routeRequestId) return;
      if (result.code !== 'Ok' || !result.routes?.[0]?.geometry?.coordinates?.length) throw new Error('Für dieses Ziel wurde keine Route gefunden.');
      const route = result.routes[0];
      routeLayer = L.layerGroup([
        L.polyline(route.geometry.coordinates.map(([lng, lat]) => [lat, lng]), {
          color: '#1459bd', weight: 6, opacity: 0.88, lineCap: 'round', lineJoin: 'round',
        }),
        L.marker([routeTarget.lat, routeTarget.lng]).bindTooltip('Dein Routenziel'),
      ]).addTo(map);
      const distance = route.distance >= 1000 ? `${(route.distance / 1000).toFixed(1)} km` : `${Math.round(route.distance)} m`;
      const minutes = Math.max(1, Math.round(route.duration / 60));
      status.textContent = `Route: ${distance}, etwa ${minutes} Min. Fußweg. Nur für dich sichtbar.`;
      routeNavigationButton.hidden = false;
      routePicking = false;
    } catch (error) {
      if (requestId === routeRequestId) status.textContent = error instanceof TypeError
        ? 'Der Routendienst ist nicht erreichbar. Du kannst trotzdem „Navigation starten“ verwenden.'
        : error.message;
    }
  }
  function initRouteControls() {
    routeNavigationButton = h('button', { class: 'btn small runner', type: 'button', hidden: true, onclick: () => {
      if (!routeTarget) return;
      const params = new URLSearchParams({
        api: '1',
        destination: `${routeTarget.lat},${routeTarget.lng}`,
        travelmode: 'walking',
      });
      if (routeStart) params.set('origin', `${routeStart.lat},${routeStart.lng}`);
      window.open(`https://www.google.com/maps/dir/?${params}`, '_blank', 'noopener');
    } }, 'Navigation starten');
    const routeTools = h('details', { class: 'maptools route-tools' },
      mapToolSummary('Persönliche Route', 'route'),
      h('div', { class: 'maptools-content' },
      h('strong', {}, 'Persönliche Route'),
      h('button', { class: 'btn small light', type: 'button', onclick: () => {
        routeRequestId++; routePicking = true; activeDrawType = null; movingDrawingId = null;
        routeTarget = null; routeStart = null; routeLayer?.remove(); routeLayer = null;
        routeNavigationButton.hidden = true;
        polygonDraft = []; previewDrawing?.remove(); previewDrawing = null;
        const drawingStatus = $('#drawingStatus');
        if (drawingStatus) drawingStatus.textContent = '';
        const polygonFinish = $('#polygonFinish'), polygonUndo = $('#polygonUndo');
        if (polygonFinish) polygonFinish.hidden = true;
        if (polygonUndo) polygonUndo.hidden = true;
        map.getContainer().style.cursor = 'crosshair';
        $('#routeStatus').textContent = 'Tippe auf die Karte, um dein Routenziel zu setzen.';
      } }, 'Ziel auf Karte wählen'),
      h('button', { class: 'btn small light', type: 'button', onclick: () => {
        routeRequestId++; routePicking = false; routeTarget = null;
        routeStart = null; routeNavigationButton.hidden = true;
        routeLayer?.remove(); routeLayer = null; map.getContainer().style.cursor = '';
        $('#routeStatus').textContent = '';
      } }, 'Route löschen'),
      routeNavigationButton,
      h('span', { id: 'routeStatus', class: 'small' }),
      h('span', { class: 'small muted' }, 'Dein Standort und Ziel werden zur Routenberechnung an OpenStreetMap weitergegeben.')));
    L.DomEvent.disableClickPropagation(routeTools);
    L.DomEvent.disableScrollPropagation(routeTools);
    $('.mapbtns').append(routeTools);
  }
  function initDrawingControls() {
    const type = h('select', { id: 'drawingType', 'aria-label': 'Form der Kartenmarkierung' },
      h('option', { value: 'point' }, 'Punkt'),
      h('option', { value: 'circle' }, 'Kreis'),
      h('option', { value: 'square' }, 'Quadrat'),
      h('option', { value: 'polygon' }, 'Polygon'),
      h('option', { value: 'freehand' }, 'Freihandlinie'),
      h('option', { value: 'text' }, 'Text'));
    const size = h('input', { id: 'drawingSize', type: 'number', min: '25', max: '10000', step: '25', value: '200', title: 'Kreisradius oder halbe Seitenlänge in Metern' });
    const color = h('input', { id: 'drawingColor', type: 'color', value: '#c7301f', 'aria-label': 'Farbe der Markierung' });
    const label = h('input', { id: 'drawingLabel', type: 'text', maxlength: '60', placeholder: 'Beschriftung (optional)' });
    type.addEventListener('change', () => {
      const isText = type.value === 'text';
      label.maxLength = isText ? 300 : 60;
      label.placeholder = isText ? 'Text auf der Karte' : 'Beschriftung (optional)';
      size.disabled = isText || type.value === 'point' || type.value === 'polygon' || type.value === 'freehand';
    });
    const visibility = me().role === 'admin' ? h('select', { id: 'drawingVisibility', 'aria-label': 'Sichtbarkeit der Kartenmarkierung' },
      h('option', { value: 'all' }, 'Für alle sichtbar'),
      h('option', { value: 'hunter' }, 'Nur für Hunter sichtbar'),
      h('option', { value: 'runner' }, 'Nur für Runner sichtbar')) : null;
    const start = h('button', { class: 'btn small light', type: 'button', onclick: () => {
      const selected = type.value;
      if (selected === 'text' && !label.value.trim()) {
        toast('Bitte gib den Text ein, der auf der Karte erscheinen soll.'); return;
      }
      if (['circle', 'square'].includes(selected) && (!Number.isFinite(Number(size.value)) || Number(size.value) < 25 || Number(size.value) > 10000)) {
        toast('Größe muss zwischen 25 und 10.000 Metern liegen.'); return;
      }
      movingDrawingId = null;
      routePicking = false;
      activeDrawType = selected;
      polygonDraft = [];
      map.getContainer().style.cursor = 'crosshair';
      $('#drawingStatus').textContent = selected === 'freehand'
        ? 'Karte gedrückt halten und die Linie ziehen.'
        : selected === 'polygon' ? 'Klicke mindestens drei Punkte auf der Karte, dann „Polygon speichern“.'
          : selected === 'text' ? 'Tippe auf die Karte, um den Text zu platzieren.'
            : 'Tippe auf die Karte, um die Markierung zu setzen.';
      $('#polygonFinish').hidden = selected !== 'polygon';
      $('#polygonUndo').hidden = selected !== 'polygon';
    } }, 'Einzeichnen');
    const cancel = h('button', { class: 'btn small light', type: 'button', onclick: () => {
      activeDrawType = null; movingDrawingId = null; map.getContainer().style.cursor = ''; $('#drawingStatus').textContent = '';
      polygonDraft = []; previewDrawing?.remove(); previewDrawing = null;
      $('#polygonFinish').hidden = true; $('#polygonUndo').hidden = true;
      if (freehandPointerId != null) {
        freehandPointerId = null; map.dragging.enable(); previewDrawing?.remove(); previewDrawing = null; freehandPoints = [];
      }
    } }, 'Abbrechen');
    const polygonUndo = h('button', { id: 'polygonUndo', class: 'btn small light', type: 'button', hidden: true, disabled: true, onclick: () => { polygonDraft.pop(); drawPolygonDraft(); } }, 'Punkt zurück');
    const polygonFinish = h('button', { id: 'polygonFinish', class: 'btn small', type: 'button', hidden: true, disabled: true, onclick: savePolygonDraft }, 'Polygon speichern');
    const tools = h('details', { class: 'maptools drawing-tools' },
      mapToolSummary(me().role === 'admin' ? 'Kartenmarkierungen' : 'Hunter-Markierung', 'draw'),
      h('div', { class: 'maptools-content' },
      h('strong', {}, me().role === 'admin' ? 'Kartenmarkierung' : 'Hunter-Markierung'),
      type, label, color, size, visibility,
      h('span', { class: 'small' }, 'Kreisradius / halbe Quadratseite (m)'),
      h('div', { class: 'row' }, start, polygonUndo, polygonFinish, cancel),
      h('span', { id: 'drawingStatus', class: 'small' })));
    L.DomEvent.disableClickPropagation(tools);
    L.DomEvent.disableScrollPropagation(tools);
    type.addEventListener('change', () => { size.disabled = !['circle', 'square'].includes(type.value); });
    size.disabled = !['circle', 'square'].includes(type.value);
    $('.mapbtns').append(tools);
    if (me().role === 'admin') initZoneDrawingControls();
  }
  function pinIcon(cls, name, avatar = null, speedKmh = null) {
    const el = h('div', { class: `pin ${cls}${avatar ? ' has-avatar' : ''}` },
      avatar ? h('img', { class: 'pin-avatar', src: `/api/avatar/${encodeURIComponent(name)}?v=${encodeURIComponent(avatar)}`, alt: '' }) : null,
      speedKmh == null ? null : h('div', { class: 'speed', text: `${speedKmh.toFixed(1)} km/h` }),
      h('div', { class: 'dot' }), h('div', { class: 'nm', text: name }));
    return L.divIcon({ className: '', html: el.outerHTML, iconSize: [0, 0] });
  }
  const livePingLabels = { photo: 'Foto zu spät', order: 'Fotobefehl', radar: 'Radar', ping: 'Peilung', rescue: 'Befreiung' };
  function trailTooltip(player, point) {
    const speed = point[3];
    return h('div', {},
      h('strong', {}, player.name),
      h('div', {}, `Zeit: ${new Date(point[2]).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}`),
      point[4] ? h('div', {}, `Live-Ping: ${livePingLabels[point[4]] || 'Live'}`) : null,
      speed == null ? h('div', {}, 'Geschwindigkeit: nicht verfügbar') : h('div', {}, `Geschwindigkeit: ca. ${speed.toFixed(1)} km/h`));
  }
  function popupFor(pid) {
    const p = S && S.players.find((x) => x.id === pid);
    if (!p) return '';
    return h('div', {},
      h('strong', {}, p.name), ` (${roleName(p.role)})`, p.caught ? h('div', {}, 'gefangen') : null,
      h('div', {}, `Stand: ${ago(nowMs() - p.loc.ts)}`), p.loc.acc ? h('div', {}, `Genauigkeit ca. ${Math.round(p.loc.acc)} m`) : null,
      p.loc.speedKmh != null ? h('div', {}, `Letzte Geschwindigkeit: ca. ${p.loc.speedKmh.toFixed(1)} km/h`) : null,
      p.outside ? h('div', {}, 'außerhalb der Spielzone') : null);
  }
  function chatBubbleMarker(message, position = message.position) {
    const bubble = h('div', { class: `map-chat-bubble ${message.team || 'runner'}` },
      h('strong', {}, message.name),
      h('small', { class: 'chat-source' }, message.sourceLabel || 'Chat'),
      h('span', {}, message.voice ? '🎙️ Sprachnachricht' : message.text));
    const icon = L.divIcon({ className: 'map-chat-icon', html: bubble, iconSize: [220, 112], iconAnchor: [110, 112] });
    return L.marker([position.lat, position.lng], { icon, keyboard: false, zIndexOffset: 1000 });
  }
  function updateChatBubbles() {
    if (!map || !S || replayActive) return;
    const current = mapChatMessages().filter((message) =>
      message.position && nowMs() >= message.ts && nowMs() < message.ts + CHAT_MAP_DURATION_MS);
    const wanted = new Set(current.map((message) => message.id));
    for (const [id, marker] of layers.chatBubbles) {
      if (!wanted.has(id)) { marker.remove(); layers.chatBubbles.delete(id); }
    }
    for (const message of current) {
      const currentLoc = S.players.find((player) => player.id === message.mapPid)?.loc;
      const position = currentLoc || message.position;
      const marker = layers.chatBubbles.get(message.id);
      if (marker) marker.setLatLng([position.lat, position.lng]);
      else layers.chatBubbles.set(message.id, chatBubbleMarker(message, position).addTo(map));
    }
  }
  function mapChatMessages() {
    const messages = (S?.chat || []).map((message) => ({ ...message, mapPid: message.pid }));
    if (me()?.role === 'admin') {
      for (const message of S.privateMessages || []) {
        messages.push({
          ...message,
          pid: message.playerId,
          mapPid: message.playerId,
          team: message.playerRole,
          sourceLabel: `Privat · ${message.playerName || 'Spieler'}`,
          voice: null,
        });
      }
    }
    return messages;
  }
  function updateMap() {
    const s = S.settings, seen = new Set();
    for (const p of S.players) {
      const isSelf = p.id === me().id;
      if (!p.loc || (isSelf && lastFix)) continue;
      seen.add(p.id);
      const stale = S.game.status === 'running' && nowMs() - p.loc.ts > s.locationIntervalSec * 2500 + 30000;
      const cls = `${p.role}${p.caught ? ' caught' : ''}${stale ? ' stale' : ''}${p.outside ? ' outside' : ''}`;
      const speed = p.role === 'runner' && Number.isFinite(p.loc.speedKmh) ? p.loc.speedKmh : null;
      const key = `${cls}|${p.name}|${p.avatar || ''}|${speed == null ? '' : speed.toFixed(1)}`;
      let mk = layers.markers.get(p.id);
      if (!mk) {
        mk = L.marker([p.loc.lat, p.loc.lng], { icon: pinIcon(cls, p.name, p.avatar, speed), keyboard: false }).addTo(map);
        mk._pid = p.id; mk._key = key;
        mk.bindTooltip(() => popupFor(mk._pid), { direction: 'top', sticky: true, opacity: 0.98, className: 'player-stats-tooltip' });
        layers.markers.set(p.id, mk);
      } else {
        mk.setLatLng([p.loc.lat, p.loc.lng]);
        if (mk._key !== key) { mk.setIcon(pinIcon(cls, p.name, p.avatar, speed)); mk._key = key; }
      }
      const color = p.role === 'runner' ? '#0f8a4a' : '#c7301f';
      const trail = p.trail || [];
      const pts = trail.map((t) => [t[0], t[1]]);
      let tr = layers.trails.get(p.id);
      if (pts.length > 1) { if (!tr) { tr = L.polyline(pts, { color, weight: 3, opacity: 0.7 }).addTo(map); layers.trails.set(p.id, tr); } else tr.setLatLngs(pts); }
      else if (tr) { tr.remove(); layers.trails.delete(p.id); }
      let trailPointLayer = layers.trailPoints.get(p.id);
      const trailDisplayPoints = p.role === 'runner' ? trail : trail.filter((point) => point[4]);
      if (trailDisplayPoints.length) {
        const trailKey = trailDisplayPoints.map((point) => point.join(',')).join(';');
        if (!trailPointLayer || trailPointLayer._trailKey !== trailKey) {
          trailPointLayer?.remove();
          trailPointLayer = L.layerGroup(trailDisplayPoints.map((point) => L.circleMarker([point[0], point[1]], {
            radius: point[4] ? 5 : 7, color: point[4] ? '#e53935' : color, weight: point[4] ? 2 : 0,
            fill: true, fillColor: point[4] ? '#ff5252' : color, fillOpacity: point[4] ? 0.9 : 0.01, interactive: true,
          }).bindTooltip(trailTooltip(p, point), { direction: 'top', sticky: true }))).addTo(map);
          trailPointLayer._trailKey = trailKey;
          layers.trailPoints.set(p.id, trailPointLayer);
        }
      } else if (trailPointLayer) { trailPointLayer.remove(); layers.trailPoints.delete(p.id); }
      const fuzzed = s.fuzzMeters > 0 && me().role === 'hunter' && p.role === 'runner' && S.game.status !== 'ended';
      let ci = layers.circles.get(p.id);
      if (fuzzed) { if (!ci) { ci = L.circle([p.loc.lat, p.loc.lng], { radius: s.fuzzMeters, color, weight: 1, fillOpacity: 0.1 }).addTo(map); layers.circles.set(p.id, ci); } else { ci.setLatLng([p.loc.lat, p.loc.lng]); ci.setRadius(s.fuzzMeters); } }
      else if (ci) { ci.remove(); layers.circles.delete(p.id); }
    }
    for (const [id, mk] of layers.markers) if (!seen.has(id)) { mk.remove(); layers.markers.delete(id); }
    for (const coll of [layers.trails, layers.trailPoints, layers.circles]) for (const [id, l] of coll) if (!seen.has(id)) { l.remove(); coll.delete(id); }

    const polygonZone = s.zonePolygon && s.zonePolygon.length >= 3;
    const zoneKind = polygonZone ? 'polygon' : 'circle';
    if (s.zoneEnabled) {
      if (layers.zone && layers.zoneKind !== zoneKind) { layers.zone.remove(); layers.zone = null; }
      if (!layers.zone) {
        layers.zone = polygonZone
          ? L.polygon(s.zonePolygon.map((p) => [p.lat, p.lng]), { color: '#f2bc0f', weight: 4, dashArray: '10 8', fill: false }).addTo(map)
          : L.circle([s.zoneLat, s.zoneLng], { radius: s.zoneRadiusM, color: '#f2bc0f', weight: 4, dashArray: '10 8', fill: false }).addTo(map);
        layers.zoneKind = zoneKind;
      } else if (polygonZone) layers.zone.setLatLngs(s.zonePolygon.map((p) => [p.lat, p.lng]));
      else { layers.zone.setLatLng([s.zoneLat, s.zoneLng]); layers.zone.setRadius(s.zoneRadiusM); }
    } else if (layers.zone) { layers.zone.remove(); layers.zone = null; layers.zoneKind = null; }
    updateDrawings();
    for (const l of layers.extras) l.remove();
    layers.extras = [];
    const prison = S.gameplay?.prisonZone || [];
    if (prison.length >= 3) layers.extras.push(L.polygon(prison.map((p) => [p.lat, p.lng]), {
      color: '#c7301f', weight: 3, fillOpacity: 0.12,
    }).bindTooltip('Gefängnis – Hunter dürfen diesen Bereich nicht betreten').addTo(map));
    const mission = S.gameplay?.mission;
    const missionSites = mission?.location ? [mission.location] : (mission?.possibleLocations || []);
    for (const site of missionSites) {
      const activeTarget = !!mission?.location;
      const icon = L.divIcon({ className: '', html: `<div class="pickup-pin">${activeTarget ? '🎯' : '❔'}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
      layers.extras.push(L.marker([site.lat, site.lng], { icon }).addTo(map)
        .bindTooltip(activeTarget ? `Missionsziel: ${esc(site.name)}` : `Möglicher Missionsstandort: ${esc(site.name)}`),
      L.circle([site.lat, site.lng], { radius: site.radiusM, color: activeTarget ? '#0f8a4a' : '#6a55bc', weight: 2, dashArray: '6 6', fillOpacity: 0.05 }).addTo(map));
    }
    for (const pu of S.pickups || []) {
      const icon = L.divIcon({ className: '', html: `<div class="pickup-pin${pu.drop ? ' drop' : ''}">${pu.drop ? '📦' : '🎁'}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
      const mk = L.marker([pu.lat, pu.lng], { icon }).addTo(map).bindPopup(() => pickupPopup(pu));
      layers.extras.push(mk, L.circle([pu.lat, pu.lng], { radius: S.settings.pickupCollectM, color: '#f2bc0f', weight: 2, fillOpacity: 0.1 }).addTo(map));
    }
    for (const q of (S.self.quests || [])) {
      if (q.status !== 'active' || !q.target) continue;
      const d = { ...(CAT.quests[q.key] || {}), ...(q.title ? { title: q.title, icon: q.icon } : {}) };
      const icon = L.divIcon({ className: '', html: `<div class="pickup-pin">${esc(d.icon || '🚩')}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
      layers.extras.push(L.marker([q.target.lat, q.target.lng], { icon }).addTo(map).bindPopup(h('div', {}, `Quest: ${d.title || ''} – ${q.target.name}`)),
        L.circle([q.target.lat, q.target.lng], { radius: q.target.radiusM, color: '#2a62d9', weight: 2, dashArray: '6 6', fillOpacity: 0.05 }).addTo(map));
    }
    updateChatBubbles();
    if (!didFit) fitAll(true);
  }
  function drawingVertices(drawing) {
    if (drawing.points?.length) return drawing.points.map((point) => ({ lat: point.lat, lng: point.lng }));
    if (drawing.type === 'point') return [];
    if (drawing.type === 'text') return [];
    const latRadius = drawing.sizeM / 111320;
    const lngRadius = drawing.sizeM / Math.max(1000, 111320 * Math.cos(drawing.lat * Math.PI / 180));
    if (drawing.type === 'circle') return Array.from({ length: 32 }, (_, index) => {
      const angle = index * Math.PI * 2 / 32;
      return { lat: drawing.lat + latRadius * Math.sin(angle), lng: drawing.lng + lngRadius * Math.cos(angle) };
    });
    return [
      { lat: drawing.lat - latRadius, lng: drawing.lng - lngRadius },
      { lat: drawing.lat - latRadius, lng: drawing.lng + lngRadius },
      { lat: drawing.lat + latRadius, lng: drawing.lng + lngRadius },
      { lat: drawing.lat + latRadius, lng: drawing.lng - lngRadius },
    ];
  }
  function updateDrawings() {
    const drawings = S.drawings || [];
    const signature = JSON.stringify(drawings);
    if (signature === drawingSig) return;
    drawingSig = signature;
    for (const layer of layers.drawings) layer.remove();
    layers.drawings = [];
    for (const drawing of drawings) {
      const color = drawing.color || '#c7301f';
      const vertices = drawingVertices(drawing);
      let layer;
      if (drawing.type === 'point') {
        layer = L.circleMarker([drawing.lat, drawing.lng], { radius: 8, color: '#14201a', weight: 2, fillColor: color, fillOpacity: 1 });
      } else if (drawing.type === 'text') {
        const icon = L.divIcon({
          className: 'map-text-drawing',
          html: `<span style="--drawing-color:${color}">${esc(drawing.text)}</span>`,
          iconSize: null,
        });
        layer = L.marker([drawing.lat, drawing.lng], { icon });
      } else if (drawing.type === 'freehand') {
        layer = L.polyline(vertices.map((p) => [p.lat, p.lng]), { color, weight: 4, opacity: 0.9 });
      } else if (drawing.type === 'circle') {
        layer = L.circle([drawing.lat, drawing.lng], { radius: drawing.sizeM, color, weight: 3, fillOpacity: 0.15 });
      } else if (drawing.type === 'square') {
        layer = L.rectangle([
          [drawing.lat - drawing.sizeM / 111320, drawing.lng - drawing.sizeM / Math.max(1000, 111320 * Math.cos(drawing.lat * Math.PI / 180))],
          [drawing.lat + drawing.sizeM / 111320, drawing.lng + drawing.sizeM / Math.max(1000, 111320 * Math.cos(drawing.lat * Math.PI / 180))],
        ], { color, weight: 3, fillOpacity: 0.15 });
      } else {
        layer = L.polygon(vertices.map((p) => [p.lat, p.lng]), { color, weight: 3, fillOpacity: 0.15 });
      }
      const label = drawing.type === 'text' ? drawing.text : drawing.label || ({
        point: 'Punkt', circle: `Kreis (${drawing.sizeM} m Radius)`,
        square: `Quadrat (${drawing.sizeM} m halbe Seitenlänge)`,
        freehand: 'Freihandlinie', polygon: 'Polygon', text: 'Text',
      }[drawing.type]);
      const canEdit = me().role === 'admin' || drawing.createdByRole === 'hunter';
      const colorInput = h('input', { type: 'color', value: color, 'aria-label': 'Farbe', disabled: !canEdit });
      const labelInput = h('input', {
        type: 'text', maxlength: drawing.type === 'text' ? '300' : '60',
        value: drawing.type === 'text' ? drawing.text : drawing.label || '',
        placeholder: drawing.type === 'text' ? 'Kartentext' : 'Beschriftung', disabled: !canEdit,
      });
      const controls = [
        canEdit ? h('label', { class: 'small drawing-color' }, 'Farbe', colorInput) : h('span', { class: 'small' }, `Farbe: ${color}`),
        labelInput,
      ];
      if (canEdit) controls.push(h('button', { class: 'btn small', type: 'button', onclick: () => updateDrawing(drawing.id, {
        color: colorInput.value, ...(drawing.type === 'text' ? { text: labelInput.value } : { label: labelInput.value }),
      }) }, 'Änderungen speichern'));
      if (canEdit) controls.push(h('button', { class: 'btn small light', type: 'button', onclick: () => {
          movingDrawingId = drawing.id;
          $('#drawingStatus').textContent = 'Tippe auf die Karte, um die Form zu verschieben.';
          toast('Tippe auf die Karte, um die Form zu verschieben.');
        } }, 'Verschieben'));
      if (canEdit) controls.push(h('button', { class: 'btn small light', type: 'button', onclick: async () => {
          try { await api(`/api/g/${CODE}/drawings/${encodeURIComponent(drawing.id)}`, { method: 'DELETE', token: TOKEN }); refresh(); }
          catch (e) { toast(e.message); }
        } }, 'Entfernen'));
      const popup = h('div', { class: 'stack drawing-popup' },
        h('strong', {}, label),
        h('div', { class: 'small' }, `Eingezeichnet von ${drawing.createdBy}`),
        h('div', { class: 'row' }, controls));
      layer.addTo(map).bindPopup(popup);
      layers.drawings.push(layer);
      if (canEdit && !['point', 'text'].includes(drawing.type) && vertices.length <= 100) {
        const handleIcon = L.divIcon({ className: 'drawing-handle-icon', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] });
        const editHandles = () => {
          const staleHandles = layers.drawings.filter((item) => item.options?.drawingHandle === drawing.id);
          for (const handle of staleHandles) handle.remove();
          layers.drawings = layers.drawings.filter((item) => item.options?.drawingHandle !== drawing.id);
          const points = drawingVertices(drawing);
          const handles = [];
          let livePreview = null;
          const updatePreview = () => {
            const latlngs = points.map((vertex) => [vertex.lat, vertex.lng]);
            if (!livePreview) {
              const style = drawing.type === 'freehand'
                ? { color, weight: 4, opacity: 0.9 }
                : { color, weight: 3, fillOpacity: 0.15 };
              livePreview = drawing.type === 'freehand'
                ? L.polyline(latlngs, style)
                : L.polygon(latlngs, style);
              livePreview.addTo(map);
              layer.setStyle({ opacity: 0, fillOpacity: 0 });
            } else {
              livePreview.setLatLngs(latlngs);
            }
          };
          const savePoints = async () => {
            const saved = await updateDrawing(drawing.id, {
              points,
              ...(drawing.type === 'freehand' ? {} : { type: 'polygon' }),
            });
            livePreview?.remove();
            livePreview = null;
            if (!saved) {
              drawingSig = '';
              updateDrawings();
            }
          };
          points.forEach((point, index) => {
            const handle = L.marker([point.lat, point.lng], { draggable: true, icon: handleIcon, keyboard: true });
            handle.on('drag', (event) => {
              const moved = event.target.getLatLng();
              points[index] = { lat: moved.lat, lng: moved.lng };
              updatePreview();
            });
            handle.on('dragend', savePoints);
            handles.push(handle);
            if (index < points.length - (drawing.type === 'freehand' ? 1 : 0)) {
              const next = points[(index + 1) % points.length];
              const mid = { lat: (point.lat + next.lat) / 2, lng: (point.lng + next.lng) / 2 };
              const edge = L.marker([mid.lat, mid.lng], { draggable: true, icon: handleIcon, keyboard: true, opacity: 0.7 });
              let insertedIndex = null;
              edge.on('drag', (event) => {
                const moved = event.target.getLatLng();
                if (insertedIndex == null) {
                  insertedIndex = index + 1;
                  points.splice(insertedIndex, 0, { lat: moved.lat, lng: moved.lng });
                } else {
                  points[insertedIndex] = { lat: moved.lat, lng: moved.lng };
                }
                updatePreview();
              });
              edge.on('dragend', (event) => {
                if (insertedIndex == null) {
                  const moved = event.target.getLatLng();
                  insertedIndex = index + 1;
                  points.splice(insertedIndex, 0, { lat: moved.lat, lng: moved.lng });
                }
                savePoints();
              });
              handles.push(edge);
            }
          });
          for (const handle of handles) {
            handle.options.drawingHandle = drawing.id;
            handle.addTo(map);
            layers.drawings.push(handle);
          }
        };
        layer.on('popupopen', editHandles);
      }
    }
  }
  async function updateDrawing(id, body) {
    try {
      await api(`/api/g/${CODE}/drawings/${encodeURIComponent(id)}`, { method: 'PATCH', token: TOKEN, body });
      await refresh();
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    }
  }
  function pickupPopup(pu) {
    const d = lastFix ? haversine(lastFix.lat, lastFix.lng, pu.lat, pu.lng) : null;
    const waiting = pu.drop && pu.activeAt && pu.activeAt > nowMs();
    return h('div', {}, h('strong', {}, `${pu.drop ? '📦' : '🎁'} ${pu.name}`),
      h('div', {}, pu.drop ? (waiting ? `Versorgungsabwurf – landet in ${dur(pu.activeAt - nowMs())}` : `Versorgungsabwurf mit ${S.settings.supplyDropAbilities} Fähigkeiten!`) : 'Hier liegt eine Fähigkeit.'),
      d != null ? h('div', {}, `Entfernung: ${fmtDist(d)}`) : null,
      h('button', { class: 'btn small', onclick: () => collect(pu) }, 'Einsammeln'));
  }
  async function collect(pu) {
    if (!lastFix) { toast('Warte auf GPS …'); return; }
    try {
      const r = await api(`/api/g/${CODE}/pickup`, { method: 'POST', token: TOKEN, body: { id: pu.id, lat: lastFix.lat, lng: lastFix.lng, acc: lastFix.acc } });
      const a = CAT.abilities[r.ability];
      toast(a ? `Eingesammelt: ${a.icon} ${a.name}` : 'Eingesammelt!', 5000); refresh();
    } catch (e) { toast(e.message); }
  }
  function updateSelfMarker() {
    if (!map || !lastFix) return;
    const ll = [lastFix.lat, lastFix.lng];
    const own = S.players.find((p) => p.id === me().id);
    const speed = own?.role === 'runner' ? lastFixSpeedKmh ?? own.loc?.speedKmh ?? null : null;
    const key = `me|${own?.name || 'Ich'}|${own?.avatar || ''}|${speed == null ? '' : speed.toFixed(1)}`;
    if (!layers.self) {
      layers.self = L.marker(ll, { icon: pinIcon('me', 'Ich', own?.avatar, speed), keyboard: false, zIndexOffset: 1000 }).addTo(map);
      layers.self._key = key;
      layers.selfAcc = L.circle(ll, { radius: lastFix.acc, color: '#2a62d9', weight: 1, fillOpacity: 0.08 }).addTo(map);
      if (!didFit) fitAll(true);
    } else {
      layers.self.setLatLng(ll); layers.selfAcc.setLatLng(ll); layers.selfAcc.setRadius(lastFix.acc);
      if (layers.self._key !== key) { layers.self.setIcon(pinIcon('me', 'Ich', own?.avatar, speed)); layers.self._key = key; }
    }
  }
  function fitAll(auto) {
    const pts = [];
    for (const mk of layers.markers.values()) pts.push(mk.getLatLng());
    if (layers.self) pts.push(layers.self.getLatLng());
    if (!pts.length && layers.zone) { map.fitBounds(layers.zone.getBounds()); didFit = true; return; }
    if (!pts.length) { if (auto !== true) toast('Noch keine Positionen zu sehen.'); return; }
    map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 17 });
    didFit = true;
  }

  /* ---------------------------------------------------------------- */
  /* Foto                                                             */
  /* ---------------------------------------------------------------- */
  const myPlayer = () => S.players.find((p) => p.id === me().id);
  const isDesktopDevice = () => {
    const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
      || navigator.userAgentData?.mobile === true;
    return !mobileUA && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  };
  const myLastPhotoTs = () => Math.max((myPlayer() && myPlayer().lastPhotoTs) || 0, localLastPhoto);
  function photoState() {
    const s = S.settings, g = S.game;
    if (me().role !== 'runner' || !s.photosEnabled || g.status !== 'running' || me().caught) return null;
    const iv = s.photoIntervalMin * 60000, slot = Math.floor((nowMs() - g.startedAt) / iv);
    const prevDue = g.startedAt + slot * iv, nextDue = prevDue + iv;
    if (slot >= 1 && !(myLastPhotoTs() >= prevDue)) return { overdue: true, since: prevDue, prevDue, nextDue };
    return { overdue: false, prevDue, nextDue };
  }
  async function shrink(file, max = 1280, quality = 0.82) {
    let src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch {
      src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Bild konnte nicht gelesen werden')); im.src = URL.createObjectURL(file); });
    }
    const w = src.naturalWidth || src.width, hgt = src.naturalHeight || src.height;
    const sc = Math.min(1, max / Math.max(w, hgt));
    const c = document.createElement('canvas'); c.width = Math.round(w * sc); c.height = Math.round(hgt * sc);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Bild konnte nicht verarbeitet werden'))), 'image/jpeg', quality));
  }
  let photoQuest = null;
  async function onPhotoChosen(file) {
    if (!file) return;
    uploading = true; renderLage();
    const q = photoQuest; photoQuest = null;
    try {
      const blob = await shrink(file);
      const r = await api(`/api/g/${CODE}/photo${q ? `?quest=${q}` : ''}`, { method: 'POST', token: TOKEN, body: blob, contentType: 'image/jpeg' });
      if (me().role === 'runner') localLastPhoto = nowMs();
      if (r && r.stored === false) toast(r.warning || 'Foto gezählt, aber nicht gespeichert', 6000);
      else toast(q ? 'Quest-Foto hochgeladen' : 'Foto hochgeladen');
      refresh();
    } catch (e) { toast(`Foto-Upload fehlgeschlagen: ${e.message}`, 6000); }
    finally {
      uploading = false;
      renderLage();
      if (tab === 'photos') { photoSig = ''; renderPhotos(); }
    }
  }
  function alarm() { alertFeedback('alarm'); toast('Foto fällig!', 5000); }

  /* ---------------------------------------------------------------- */
  /* Darstellung                                                      */
  /* ---------------------------------------------------------------- */
  function statusCard() {
    const g = S.game, s = S.settings, r = me().role;
    if (g.status === 'lobby') {
      return card('', h('h2', {}, 'Noch nicht gestartet'), h('p', {}, `Sobald die Spielleitung startet, teilen Runner ihren Standort alle ${fmtInterval(s.locationIntervalSec)}.`));
    }
    if (g.status === 'ended') {
      const last = [...S.messages].reverse().find((m) => m.text.startsWith('Spiel beendet'));
      return card('ok', h('h2', {}, 'Spiel beendet'), h('p', {}, last ? last.text.replace('Spiel beendet: ', '') : ''), h('p', {}, 'Auf der Karte siehst du jetzt alle Wege und exakten Positionen.'));
    }
    const kids = [h('h2', {}, 'Das Spiel läuft'), h('p', {}, 'Seit ', clk('since', g.startedAt))];
    if (g.releaseAt > nowMs() && r === 'hunter') kids.push(h('p', {}, 'Die Runner haben Vorsprung. Du siehst sie in ', clk('until', g.releaseAt), '.'));
    if (g.releaseAt > nowMs() && r === 'runner') kids.push(h('p', {}, 'Dein Vorsprung: Hunter sehen dich erst in ', clk('until', g.releaseAt), '.'));
    if (s.autoEndAfterMin > 0) kids.push(h('p', {}, 'Zeitlimit in ', clk('until', g.startedAt + s.autoEndAfterMin * 60000), '.'));
    return card('', ...kids);
  }
  function trackingCard() {
    const r = me().role, s = S.settings;
    if (isHeadquartersHunter()) {
      return card('ok stack', h('h3', {}, 'Headquarter-Hunter'), h('p', {}, 'Du musst deinen Standort nicht freigeben. Standort-Pings und Wegerfassung sind für dich deaktiviert.'));
    }
    if (!tracking) {
      const why = r === 'runner' ? `Dein Standort geht alle ${fmtInterval(s.locationIntervalSec)} an die Hunter.`
        : shouldShareRole() ? 'Dein Standort wird mit den anderen geteilt, wie in den Spielregeln eingestellt.' : 'So siehst du dich selbst auf der Karte und die Entfernung zu den Runnern.';
      const btn = h('button', { class: 'btn big gold', onclick: startTracking }, 'Standort freigeben');
      return card('gold stack', h('h3', {}, 'Standort freigeben'), h('p', {}, why, ' Lass diese Seite geöffnet und den Bildschirm an. Sobald der Browser im Hintergrund pausiert, stoppt das Tracking.'), geoErr && h('p', { class: 'err' }, geoErr), btn);
    }
    const kids = [h('h3', {}, 'Standort aktiv'), h('p', { id: 'gpsInfo' }, 'Suche GPS …'),
      h('p', { class: 'small muted' }, wakeLock ? 'Bildschirm bleibt an.' : 'Bildschirm kann ausgehen. Halte ihn selbst wach, sonst pausiert das Tracking.')];
    if (shouldShare()) kids.splice(2, 0, h('p', {}, 'Nächstes Update in ', clk('until', nextSendAt || nowMs())));
    return card('ok', ...kids);
  }
  const shouldShareRole = () => !isHeadquartersHunter()
    && (me().role === 'runner' || S.settings.huntersVisibleToHunters || S.settings.huntersVisibleToRunners);
  function photoCard() {
    const g = S.game;
    if (g.status === 'lobby') return card('', h('h3', {}, 'Fotos'), h('p', {}, `Nach dem Start fragt dich das Spiel alle ${S.settings.photoIntervalMin} Minuten nach einem Foto.`));
    const ps = photoState();
    if (!ps) return null;
    const btn = (label, cls) => h('button', { class: `btn big ${cls}`, disabled: uploading, onclick: () => { unlockAudio(); $('#photoInput').click(); } }, uploading ? 'Lade hoch …' : label);
    if (ps.overdue) return card('danger stack', h('h3', {}, 'Foto fällig!'), h('p', {}, 'Seit ', clk('since', ps.since), ' überfällig. Mach ein Foto von deiner Umgebung.'), btn('Foto aufnehmen', 'hunter'));
    return card('stack', h('h3', {}, 'Nächstes Foto in'), h('div', { class: 'big-clock' }, clk('until', ps.nextDue)),
      h('div', { class: 'bar-progress' }, h('i', { 'data-progress': `${ps.prevDue},${ps.nextDue}` })), btn('Foto jetzt schon aufnehmen', 'light'));
  }
  function hunterPhotoCard() {
    const g = S.game, iv = S.settings.photoIntervalMin * 60000;
    const slot = Math.floor((nowMs() - g.startedAt) / iv);
    return card('', h('h3', {}, 'Runner-Fotos'), h('p', {}, `Alle ${S.settings.photoIntervalMin} Minuten müssen Runner ein Foto hochladen. Nächste Runde in `, clk('until', g.startedAt + (slot + 1) * iv), '.'));
  }
  function distanceCard() {
    return card('', h('h3', {}, 'Nächster Runner'), h('p', { id: 'distInfo' }, '…'));
  }
  function updateDistance() {
    const el = $('#distInfo'); if (!el) return;
    const fix = lastFix; const cands = S.players.filter((p) => p.role === 'runner' && !p.caught && p.loc);
    if (!cands.length) { el.textContent = S.game.releaseAt > nowMs() ? 'Noch Vorsprung: die Runner sind noch nicht sichtbar.' : 'Noch kein Runner sichtbar.'; return; }
    if (!fix) { el.textContent = 'Gib deinen Standort frei, um die Entfernung zu sehen.'; return; }
    let best = null;
    for (const p of cands) { const d = haversine(fix.lat, fix.lng, p.loc.lat, p.loc.lng); if (!best || d < best.d) best = { p, d }; }
    const approx = S.settings.fuzzMeters > 0 ? 'ca. ' : '';
    el.textContent = `${best.p.name}: ${approx}${fmtDist(best.d)} Richtung ${compass(fix.lat, fix.lng, best.p.loc.lat, best.p.loc.lng)} (Stand ${ago(nowMs() - best.p.loc.ts)})`;
  }
  function adminCard() {
    const g = S.game;
    const call = async (action, body) => { try { await api(`/api/admin/games/${CODE}/${action}`, { method: 'POST', token: TOKEN, body: body || {} }); } catch (e) { toast(e.message); } };
    return card('stack', h('h3', {}, 'Spielleitung'), h('p', { class: 'small muted' }, 'Du siehst alle Positionen exakt und ohne Vorsprung. Alle Einstellungen findest du im Admin-Bereich.'),
      h('div', { class: 'row' },
        g.status === 'lobby' && h('button', { class: 'btn runner', onclick: () => call('start') }, 'Spiel starten'),
        g.status === 'running' && h('button', { class: 'btn hunter', onclick: () => confirm('Spiel jetzt beenden?') && call('end') }, 'Spiel beenden'),
        h('button', { class: 'btn light', onclick: () => { const t = prompt('Nachricht an alle Spieler:'); if (t) call('announce', { text: t }); } }, 'Nachricht senden'),
        h('a', { class: 'btn light', href: '/admin' }, 'Admin-Bereich')));
  }
  function messagesCard() {
    const list = [...S.messages].reverse().slice(0, 15);
    return card('', h('h3', {}, 'Meldungen'), list.length ? h('ul', { class: 'msgs' }, list.map((m) => h('li', { class: m.kind }, h('span', { class: 't' }, clock(m.ts)), m.text))) : h('p', { class: 'muted' }, 'Noch nichts passiert.'));
  }
  function renderLage() {
    if (!S) return;
    const g = S.game, s = S.settings, r = me().role;
    const kids = [statusCard()];
    if (r === 'spectator') kids.push(card('', h('h3', {}, '👀 Du schaust zu'), h('p', {}, `Du siehst alle Positionen exakt, aber ${me().spectatorDelaySec} Sekunden verzögert.`)));
    if (isPlayer() && g.status !== 'ended') kids.push(trackingCard());
    if (me().converted && g.status === 'running') kids.push(card('gold', h('h3', {}, '🔄 Seitenwechsel'), h('p', {}, 'Du wurdest gefangen und jagst jetzt als Hunter mit.')));
    if (g.status === 'ended') kids.push(replayCard());
    if (g.status === 'ended' && S.photos.length) kids.push(card('stack', h('h3', {}, '📷 Alle Fotos'), h('p', { class: 'small muted' }, `${S.photos.length} Fotos, sortiert nach Fotograf.`),
      h('a', { class: 'btn', href: `/api/g/${CODE}/photos.zip?t=${encodeURIComponent(TOKEN)}` }, '⬇️ Als ZIP herunterladen')));
    if (isPlayer() && g.status !== 'ended') kids.push(inviteCard());
    kids.push(MH.pushCard());
    if (g.status === 'running' && s.gameMode === 'prison' && r === 'runner' && S.gameplay?.rescue) {
      const rescue = S.gameplay.rescue;
      if (me().caught) kids.push(card('gold', h('h3', {}, '🔒 Auf dem Weg ins Gefängnis'), h('p', {}, 'Dein Standort ist nur für dich und die Spielleitung sichtbar. Sobald du im Gefängnisbereich bist, kannst du von einem Runner befreit werden.')));
      else if (rescue.hasPrisoners) kids.push(card('gold',
        h('h3', {}, rescue.active ? '🛟 Befreiungsversuch läuft' : '🛟 Gefangene befreien'),
        h('p', {}, rescue.active
          ? `Bleib im Gefängnisbereich. Noch ` : `Geh zum roten Gefängnisbereich auf der Karte und bleib dort ${rescue.durationSec} Sekunden, um einen Gefangenen zu befreien. `,
          rescue.active ? clk('until', rescue.startedAt + rescue.durationSec * 1000) : ''),
        rescue.canSeeLive && h('p', { class: 'small muted' }, `Hunter sehen deinen Live-Standort nach ${rescue.liveDelaySec} Sekunden.`)));
    }
    if (g.status === 'running' && s.gameMode === 'mission' && S.gameplay?.mission) {
      const mission = S.gameplay.mission;
      if (r === 'runner') kids.push(card('gold', h('h3', {}, `🎯 Mission: ${mission.title}`),
        h('p', {}, mission.description || 'Erreicht den Missionsstandort.'),
        h('p', {}, `Ziel: ${mission.location.name}. `, mission.alarmAfterMin > 0 ? `Bleibt ihr ${mission.alarmAfterMin} Minuten dort, werden die Hunter alarmiert.` : ''),
        h('button', { class: 'btn big', disabled: me().caught, onclick: completeMission }, 'Mission erfüllt bestätigen')));
      else if (r === 'hunter') kids.push(card('', h('h3', {}, '❔ Mögliche Missionsstandorte'),
        h('p', {}, 'Die Mission und der ausgeloste Standort bleiben geheim. Auf der Karte sind alle möglichen Standorte markiert.'),
        h('ul', {}, (mission.possibleLocations || []).map((site) => h('li', {}, site.name)))));
      else if (r === 'admin' && mission.location) kids.push(card('', h('h3', {}, `🎯 Ausgeloste Mission: ${mission.title}`),
        h('p', {}, mission.description || ''), h('p', {}, `Ausgeloster Standort: ${mission.location.name}`),
        mission.alarmAfterMin > 0 ? h('p', {}, `Hunter-Alarm nach ${mission.alarmAfterMin} Minuten am Missionspunkt.`) : null));
    }
    if ((r === 'hunter' || r === 'admin') && (S.hunterAlerts || []).length) {
      kids.push(card('danger', h('h3', {}, '🚨 Hunter-Alarm'),
        h('ul', {}, S.hunterAlerts.slice(-5).reverse().map((alert) => h('li', {}, clk('ago', alert.ts), ' · ', alert.text)))));
    }
    if (r === 'runner' && s.photosEnabled && g.status !== 'ended') kids.push(photoCard());
    if (r === 'hunter' && s.photosEnabled && g.status === 'running') kids.push(hunterPhotoCard());
    if (r === 'hunter' && s.showDistance && g.status === 'running') kids.push(distanceCard());
    if (r === 'runner' && s.caughtEnabled && g.status === 'running' && s.gameMode !== 'prison') {
      kids.push(me().caught
        ? card('gold', h('h3', {}, 'Du wurdest gefangen'), h('p', {}, 'Danke fürs Mitspielen! Dein Standort wird nicht mehr geteilt.'))
        : card('', h('button', { class: 'btn light big', onclick: () => confirm('Wirklich als gefangen melden?') && setCaught(me().id, true) }, 'Ich wurde gefangen')));
    }
    if (r === 'admin') kids.push(adminCard());
    for (const panel of extensionPanels.values()) {
      try {
        const content = panel.render({ state: extensionState(), h: MH.h, request: (path, options = {}) => api(path, { ...options, token: TOKEN }) });
        kids.push(card('stack', h('h3', {}, panel.title), content));
      } catch (error) {
        console.error(`Erweiterungs-Panel ${panel.title} ist fehlgeschlagen:`, error);
        kids.push(card('danger', h('h3', {}, panel.title), h('p', { class: 'err' }, 'Dieses Erweiterungs-Panel konnte nicht angezeigt werden.')));
      }
    }
    kids.push(messagesCard());
    $('#tab-lage').replaceChildren(...kids.filter(Boolean));
    updateClocks(); updateDistance(); updateGps();
  }
  function renderActions() {
    const el = $('#tab-actions'); if (!el || !S) return;
    if (me().role === 'admin') {
      const eligiblePlayers = (ability) => S.players.filter((player) => {
        if (player.role !== 'runner' && player.role !== 'hunter') return false;
        if (ability?.target === 'caughtRunner') return player.role === 'runner' && player.caught;
        return !player.caught && (ability?.team === 'any' || ability?.team === player.role);
      }).sort((a, b) => a.name.localeCompare(b.name));
      const abilities = Object.values(CAT.abilities || {})
        .filter((ability) => S.settings.abilitiesEnabled
          && S.settings.abilities?.[ability.key]?.enabled !== false
          && (ability.key !== 'photoJoker' || S.settings.photosEnabled)
          && eligiblePlayers(ability).length)
        .sort((a, b) => a.name.localeCompare(b.name));
      const abilitySelect = h('select', { 'aria-label': 'Fähigkeit zum Verschenken' },
        abilities.map((ability) => h('option', { value: ability.key }, `${ability.icon} ${ability.name}`)));
      const playerSelect = h('select', { 'aria-label': 'Spieler auswählen' });
      const countInput = h('input', {
        type: 'number', min: '1', max: '20', value: '1', inputmode: 'numeric',
        'aria-label': 'Anzahl',
      });
      const populatePlayers = () => {
        const ability = CAT.abilities[abilitySelect.value];
        const players = ability ? eligiblePlayers(ability) : [];
        playerSelect.replaceChildren(...players.map((player) => h('option', { value: player.id }, player.name)));
        playerSelect.disabled = players.length === 0;
      };
      abilitySelect.addEventListener('change', populatePlayers);
      populatePlayers();
      const giftAbility = async () => {
        const ability = CAT.abilities[abilitySelect.value];
        const player = S.players.find((item) => item.id === playerSelect.value);
        const count = Number(countInput.value);
        if (!ability || !player || !Number.isInteger(count) || count < 1 || count > 20) {
          toast('Bitte Fähigkeit, Spieler und eine Anzahl von 1 bis 20 auswählen.');
          return;
        }
        if (!confirm(`${ability.icon} ${ability.name} ×${count} an ${player.name} verschenken?`)) return;
        try {
          await api(`/api/admin/games/${CODE}/give`, {
            method: 'POST', token: TOKEN,
            body: { playerId: player.id, ability: ability.key, count },
          });
          toast(`${ability.icon} ${ability.name} ×${count} an ${player.name} verschenkt.`);
          refresh();
        } catch (error) { toast(error.message); }
      };
      const gifts = !S.settings.adminGiftsEnabled
        ? h('p', { class: 'small muted' }, 'Aktiviere in den Spieleinstellungen „Spielleitung darf Fähigkeiten verschenken“, um Fähigkeiten zu vergeben.')
        : !S.settings.abilitiesEnabled
          ? h('p', { class: 'small muted' }, 'Fähigkeiten sind in dieser Runde ausgeschaltet.')
          : !abilities.length
            ? h('p', { class: 'small muted' }, 'Es gibt derzeit keine aktivierten Fähigkeiten mit passenden Spielern.')
            : h('div', { class: 'gift-ability-form' },
              h('label', {}, 'Fähigkeit', abilitySelect),
              h('label', {}, 'Spieler', playerSelect),
              h('label', {}, 'Anzahl', countInput),
              h('button', { class: 'btn runner', type: 'button', onclick: giftAbility }, '🎁 Fähigkeit verschenken'));
      el.replaceChildren(
        card('stack', h('h3', {}, 'Joker & Fähigkeiten verschenken'),
          h('p', { class: 'small muted' }, 'Wähle eine aktivierte Fähigkeit und einen passenden Spieler aus. Fotojoker erscheinen nur, wenn Fotos eingeschaltet sind.'),
          gifts));
      return;
    }
    if (me().role === 'spectator') { el.replaceChildren(card('', h('p', {}, 'Als Zuschauer hast du keine Fähigkeiten und Quests. Aktive Effekte siehst du auf der Karte und in den Meldungen.'))); return; }
    const g = S.game, sf = S.self;
    const kids = [];
    const eff = (S.effects || []).map((e) => {
      const a = CAT.abilities[e.key] || { icon: '', name: e.key };
      return h('li', {}, `${a.icon} ${a.name}${e.byName ? ` (${e.byName})` : ''}${e.onMe ? ' – betrifft dich' : ''} · noch `, clk('until', e.until));
    });
    if (eff.length) kids.push(card('gold', h('h3', {}, 'Aktive Effekte'), h('ul', {}, eff)));
    // Fähigkeiten
    const abil = (sf.abilities || []).map((x) => {
      const a = CAT.abilities[x.key] || { icon: '?', name: x.key, desc: '' };
      const cd = (sf.cooldowns || []).find((c) => c.key === x.key);
      return h('button', { disabled: g.status !== 'running' || sf.caught || (cd && cd.until > nowMs()), onclick: () => useAbility(x.key, a) },
        h('span', { class: 'n' }, `×${x.count}`), h('b', {}, `${a.icon} ${a.name}`), h('span', { class: 'small muted' }, a.desc),
        cd && cd.until > nowMs() ? h('div', { class: 'small' }, '⏳ wieder bereit in ', clk('until', cd.until)) : null);
    });
    kids.push(card('', h('h3', {}, `Deine Fähigkeiten`), abil.length ? h('div', { class: 'abil' }, abil) : h('p', { class: 'muted' }, 'Keine. Schaff Quests oder sammle Fähigkeiten auf der Karte ein (🎁).')));
    // Quests
    const qs = (sf.quests || []).slice().reverse().map((q) => {
      const d = { ...(CAT.quests[q.key] || { icon: '', title: q.key, desc: '' }), ...(q.title ? { title: q.title, desc: q.desc, icon: q.icon, kind: q.kind, points: q.points } : {}) };
      const extra = [];
      if (q.status === 'active') {
        extra.push(h('div', { class: 'small' }, 'Noch ', clk('until', q.until)));
        if (q.target) extra.push(h('div', { class: 'small' }, `Ziel: ${q.target.name}`, lastFix ? ` · ${fmtDist(haversine(lastFix.lat, lastFix.lng, q.target.lat, q.target.lng))}` : '', ' ',
          h('button', { class: 'btn small light', onclick: () => map.setView([q.target.lat, q.target.lng], 17) }, 'Auf Karte')));
        if (q.progress != null && d.kind === 'distance') extra.push(h('div', { class: 'small' }, `Geschafft: ${q.progress} m`));
        if (q.progress != null && d.kind === 'still') extra.push(h('div', { class: 'small' }, `Stillgehalten: ${Math.floor(q.progress / 60)}:${String(q.progress % 60).padStart(2, '0')}`));
        if (d.kind === 'photo') extra.push(h('button', { class: 'btn small', disabled: uploading, onclick: () => { photoQuest = q.id; $('#photoInput').click(); } }, '📷 Quest-Foto aufnehmen'));
      }
      return h('div', { class: `quest ${q.status}` }, h('b', {}, `${d.icon} ${d.title}`, q.status === 'done' ? ' ✅' : q.status === 'failed' ? ' ⌛' : '', ` · ${d.points} P`), h('div', { class: 'small' }, d.desc), ...extra);
    });
    if (S.settings.questsEnabled) kids.push(card('', h('h3', {}, 'Quests'), qs.length ? qs : h('p', { class: 'muted' }, g.status === 'running' ? 'Die nächste Quest kommt bald.' : 'Quests gibt es, sobald das Spiel läuft.')));
    // Pickups
    const pus = (S.pickups || []).map((pu) => ({ pu, d: lastFix ? haversine(lastFix.lat, lastFix.lng, pu.lat, pu.lng) : null })).sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
    if (pus.length) kids.push(card('', h('h3', {}, '🎁 Fähigkeiten zum Einsammeln'), h('ul', { class: 'plist' }, pus.slice(0, 8).map(({ pu, d }) => h('li', {},
      h('div', { class: 'grow' }, h('div', { class: 'name' }, `${pu.drop ? '📦 ' : ''}${pu.name}`), h('div', { class: 'small muted' }, d != null ? fmtDist(d) : 'Entfernung unbekannt',
        pu.drop && pu.activeAt > nowMs() ? h('span', {}, ' · landet in ', clk('until', pu.activeAt)) : null)),
      h('button', { class: 'btn small light', onclick: () => map.setView([pu.lat, pu.lng], 17) }, 'Karte'),
      h('button', { class: 'btn small', onclick: () => collect(pu) }, 'Einsammeln'))))));
    kids.push(card('', h('p', {}, `Deine Punkte in diesem Spiel: `, h('b', {}, String(sf.points || 0))), h('a', { class: 'btn small light', href: '/leaderboard' }, '🏆 Bestenliste')));
    el.replaceChildren(...kids);
    updateClocks();
  }
  async function useAbility(key, a) {
    let targetId;
    if (a.target === 'caughtRunner') {
      const caught = S.players.filter((p) => p.role === 'runner' && p.caught);
      if (!caught.length) { toast('Gerade ist kein Runner gefangen.'); return; }
      const name = prompt(`Wen befreien? ${caught.map((p) => p.name).join(', ')}`, caught[0].name);
      const t = caught.find((p) => p.name.toLowerCase() === String(name || '').toLowerCase());
      if (!t) return;
      targetId = t.id;
    } else if (!confirm(`${a.icon} ${a.name} jetzt einsetzen?\n${a.desc}`)) return;
    try { await api(`/api/g/${CODE}/ability`, { method: 'POST', token: TOKEN, body: { key, targetId } }); toast(`${a.icon} ${a.name} eingesetzt!`); refresh(); }
    catch (e) { toast(e.message); }
  }
  /* ---------------- Team-Chat mit Sprachnachrichten ---------------- */
  let chatSig = '', recorder = null, recChunks = [], recStart = 0, chatChannel = 'team', adminChatChannel = 'all', privatePlayerId = '';
  let activeChatView = 'team', chatSidebarCollapsed = localStorage.getItem('manhunt:chat-sidebar-collapsed') === '1';
  let chatIconsOnly = localStorage.getItem('manhunt:chat-sidebar-icons') === '1';
  let chatSidebarWidth = Number(localStorage.getItem('manhunt:chat-sidebar-width')) || 248;
  let chatResizeCleanup = null;
  let callJoined = false, callMuted = false, callSelfId = '', callParticipants = [], callPeers = new Map(), callLocalStream = null;
  let callMode = 'group', activeDirectCallId = '', directCalls = [], directCallStates = new Map(), directCallPollTimer = null, directCallPollBusy = false;
  let callParticipantIds = null;
  let callPollBusy = false, callAudioContext = null, callSpeaking = new Set(), callIceServers = [{ urls: 'stun:stun.l.google.com:19302' }], callUiSignature = '', callPlaybackWarning = false, callPollWarning = '';
  function playCallAudio(audio) {
    audio.play().catch(() => {
      if (callPlaybackWarning) return;
      callPlaybackWarning = true;
      toast('Der Browser blockiert die Anruf-Audioausgabe. Tippe auf die Seite und prüfe die Audio-Berechtigung.');
    });
  }
  function callCard() {
    if (!S.settings.hunterCallEnabled || S.game.status !== 'running' || !['hunter', 'admin'].includes(me().role)) return null;
    const isAdmin = me().role === 'admin';
    const participants = callParticipants.filter((participant) => participant.role !== 'admin').map((participant) => h('div', {
      class: `call-user${callSpeaking.has(participant.id) && !participant.muted ? ' speaking' : ''}${participant.muted ? ' muted' : ''}`,
      'data-call-id': participant.id,
      'aria-label': `${participant.name}: ${participant.muted ? 'Mikrofon aus' : callSpeaking.has(participant.id) ? 'Spricht gerade' : 'Im Anruf'}`,
    },
    participant.avatar ? h('img', { src: `/api/avatar/${encodeURIComponent(participant.name)}?v=${encodeURIComponent(participant.avatar)}`, alt: '' })
      : h('span', { class: 'call-initial' }, participant.name.trim().charAt(0).toUpperCase() || '?'),
    h('span', {}, participant.name), h('small', {}, participant.muted ? 'Mikrofon aus' : callSpeaking.has(participant.id) ? 'Spricht gerade' : 'Hunter'),
    participant.muted ? h('span', { class: 'call-mute-indicator', 'aria-label': 'Mikrofon stummgeschaltet' }, '🔇') : null));
    const controls = callJoined
      ? h('div', { class: 'row call-controls' },
        me().role === 'hunter' ? h('button', {
          class: `btn ${callMuted ? 'light' : 'gold'}`, onclick: toggleCallMute, 'aria-pressed': String(callMuted),
        }, callMuted ? '🔇 Stummschaltung aufheben' : '🎙️ Mikrofon stummschalten') : null,
        h('button', { class: 'btn danger', onclick: leaveCall }, 'Anruf verlassen'))
      : h('button', { class: 'btn', onclick: joinCall }, 'Anruf beitreten');
    const directRows = directCalls.map((call) => {
      if (call.status === 'ringing' && call.incoming) return h('div', { class: 'row direct-call-row' },
        h('span', { class: 'grow' }, `📞 ${call.fromName} ruft dich an`),
        h('button', { class: 'btn small runner', onclick: () => acceptDirectCall(call.id) }, 'Annehmen'),
        h('button', { class: 'btn small light', onclick: () => respondDirectCall(call.id, 'decline') }, 'Ablehnen'));
      if (call.status === 'ringing') return h('div', { class: 'row direct-call-row' },
        h('span', { class: 'grow' }, `Rufe ${call.toName} an …`),
        h('button', { class: 'btn small light', onclick: () => respondDirectCall(call.id, 'cancel') }, 'Abbrechen'));
      if (call.status === 'active' && !callJoined) return h('div', { class: 'row direct-call-row' },
        h('span', { class: 'grow' }, `Einzelanruf mit ${call.incoming ? call.fromName : call.toName} ist bereit`),
        h('button', { class: 'btn small runner', onclick: () => joinCall('direct', call.id) }, 'Verbinden'));
      return null;
    }).filter(Boolean);
    const hasPendingDirectCall = directCalls.some((call) => call.status === 'ringing' && [call.fromId, call.toId].includes(me().id));
    const otherHunters = !callJoined && !hasPendingDirectCall && me().role === 'hunter'
      ? S.players.filter((player) => player.role === 'hunter' && player.id !== me().id && !player.caught
        && !directCalls.some((call) => call.status === 'active' && [call.fromId, call.toId].includes(player.id))
        && !directCalls.some((call) => call.status === 'ringing' && call.toId === player.id))
        .map((player) => h('button', { class: 'btn small light', onclick: () => startDirectCall(player.id) }, `📞 ${player.name}`))
      : [];
    return h('section', { id: 'hunter-call', class: `card hunter-call ${isAdmin ? 'manager-call-widget' : 'hunter-call-widget'}` },
      h('h3', {}, 'Call'),
      h('p', { class: 'small muted' }, isAdmin
        ? 'Hier kannst du dem Hunter-Call beitreten und live mithören. Dein Mikrofon bleibt stumm.'
        : 'Hunter können sprechen, sich stummschalten und Einzelanrufe starten.'),
      controls,
      participants.length ? h('div', { class: 'call-users' }, participants) : h('p', { class: 'small muted' }, callJoined ? 'Warte auf weitere Teilnehmer …' : 'Noch niemand im Anruf.'),
      !callJoined && me().role === 'hunter' ? h('div', { class: 'direct-call-tools stack' },
        h('strong', {}, 'Einzelanruf (separat vom Gruppenanruf)'),
        otherHunters.length ? h('div', { class: 'row' }, otherHunters) : h('p', { class: 'small muted' }, 'Keine weiteren Hunter verfügbar.'),
        ...directRows) : null,
      ...[...callPeers.entries()].map(([id, peer]) => peer.audio ? h('audio', { autoplay: true, playsinline: true, 'data-call-audio': id }) : null));
  }
  function updateCallCard() {
    const old = $('#hunter-call');
    const host = $('#tab-call');
    const next = callCard();
    const signature = next ? `${callJoined}|${callMode}|${activeDirectCallId}|${callMuted}|${callParticipants.map((participant) => `${participant.id}:${participant.name}:${participant.avatar || ''}:${participant.muted ? 1 : 0}`).join('|')}|${directCalls.map((call) => `${call.id}:${call.status}`).join(',')}` : '';
    if (old && !next) { old.remove(); callUiSignature = ''; }
    else if (next && (!old || signature !== callUiSignature)) {
      if (old) old.replaceWith(next);
      else host?.replaceChildren(next);
      callUiSignature = signature;
    }
    for (const [id, peer] of callPeers) {
      if (!peer.audio) continue;
      const audio = $(`[data-call-audio="${CSS.escape(id)}"]`);
      if (audio && audio.srcObject !== peer.audio) {
        audio.srcObject = peer.audio;
        playCallAudio(audio);
      }
    }
    for (const participant of callParticipants) {
      if (participant.role === 'admin') continue;
      const tile = $(`[data-call-id="${CSS.escape(participant.id)}"]`);
      if (!tile) continue;
      tile.classList.toggle('muted', !!participant.muted);
      tile.classList.toggle('speaking', callSpeaking.has(participant.id) && !participant.muted);
      const status = tile.querySelector('small');
      if (status) status.textContent = participant.muted ? 'Mikrofon aus' : 'Hunter';
      let indicator = tile.querySelector('.call-mute-indicator');
      if (participant.muted && !indicator) {
        indicator = h('span', { class: 'call-mute-indicator', 'aria-label': 'Mikrofon stummgeschaltet' }, '🔇');
        tile.append(indicator);
      } else if (!participant.muted) indicator?.remove();
    }
    if (S?.settings.hunterCallEnabled && S.game.status === 'running' && me().role === 'hunter' && !directCallPollTimer) {
      pollDirectCalls();
      directCallPollTimer = setInterval(pollDirectCalls, 2500);
    }
    updateMobileGameNav();
  }
  async function pollDirectCalls() {
    if (directCallPollBusy || callJoined || !S?.settings.hunterCallEnabled || me().role !== 'hunter' || S.game.status !== 'running') return;
    directCallPollBusy = true;
    try {
      const result = await api(`/api/g/${CODE}/call/direct`, { token: TOKEN });
      const previousCalls = directCallStates;
      directCalls = result.calls || [];
      directCallStates = new Map(directCalls.map((call) => [call.id, call.status]));
      const ringingCalls = directCalls.filter((call) => call.incoming && call.status === 'ringing');
      if (ringingCalls.some((call) => previousCalls.get(call.id) !== 'ringing')) {
        const incoming = ringingCalls.find((call) => previousCalls.get(call.id) !== 'ringing');
        alertFeedback('call');
        toast(`📞 ${incoming.fromName} ruft dich an`, 8000);
      }
      updateCallCard();
    } catch (error) {
      if (error.status && error.status < 500 && directCallPollTimer) {
        clearInterval(directCallPollTimer); directCallPollTimer = null;
      }
    } finally { directCallPollBusy = false; }
  }
  async function startDirectCall(targetId) {
    if (callJoined) { toast('Verlasse zuerst den Gruppenanruf.'); return; }
    try {
      const result = await api(`/api/g/${CODE}/call/direct`, { method: 'POST', token: TOKEN, body: { targetId } });
      directCalls = [...directCalls.filter((call) => call.id !== result.id), {
        id: result.id, status: result.status, fromId: me().id, fromName: me().name,
        toId: targetId, toName: S.players.find((player) => player.id === targetId)?.name || 'Hunter', incoming: false,
      }];
      updateCallCard();
    } catch (error) { toast(`Einzelanruf konnte nicht gestartet werden: ${error.message}`); }
  }
  async function respondDirectCall(id, action) {
    try {
      await api(`/api/g/${CODE}/call/direct/${encodeURIComponent(id)}/${action}`, { method: 'POST', token: TOKEN, body: {} });
      await pollDirectCalls();
    } catch (error) { toast(error.message); }
  }
  async function acceptDirectCall(id) {
    try {
      await api(`/api/g/${CODE}/call/direct/${encodeURIComponent(id)}/accept`, { method: 'POST', token: TOKEN, body: {} });
      directCalls = directCalls.map((call) => call.id === id ? { ...call, status: 'active' } : call);
      await joinCall('direct', id);
    } catch (error) { toast(`Einzelanruf konnte nicht angenommen werden: ${error.message}`); }
  }
  function callBasePath() {
    return callMode === 'direct'
      ? `/api/g/${CODE}/call/direct/${encodeURIComponent(activeDirectCallId)}`
      : `/api/g/${CODE}/call`;
  }
  async function toggleCallMute() {
    const next = !callMuted;
    callLocalStream?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    callMuted = next;
    updateCallCard();
    try {
      await api(`${callBasePath()}/mute`, { method: 'POST', token: TOKEN, body: { muted: next } });
      pollCall();
    } catch (error) {
      callMuted = !next;
      callLocalStream?.getAudioTracks().forEach((track) => { track.enabled = !callMuted; });
      toast(`Mikrofonstatus konnte nicht aktualisiert werden: ${error.message}`);
      updateCallCard();
    }
  }
  function signalCall(targetId, type, data) {
    return api(`${callBasePath()}/signal`, {
      method: 'POST', token: TOKEN, body: { targetId, type, data },
    });
  }
  function makeCallPeer(remote) {
    if (callPeers.has(remote.id)) return callPeers.get(remote.id);
    const pc = new RTCPeerConnection({ iceServers: callIceServers });
    const peer = { pc, audio: null, pendingCandidates: [] };
    callPeers.set(remote.id, peer);
    if (callLocalStream) callLocalStream.getAudioTracks().forEach((track) => pc.addTrack(track, callLocalStream));
    else pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.onicecandidate = (event) => {
      if (event.candidate) signalCall(remote.id, 'candidate', event.candidate.toJSON()).catch((error) => toast(error.message));
    };
    pc.ontrack = (event) => {
      peer.audio = event.streams[0] || new MediaStream([event.track]);
      const audio = $(`[data-call-audio="${CSS.escape(remote.id)}"]`);
      if (audio) {
        audio.srcObject = peer.audio;
        playCallAudio(audio);
      }
      trackSpeaker(remote.id, peer.audio);
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) closeCallPeer(remote.id);
    };
    return peer;
  }
  function trackSpeaker(id, stream) {
    try {
      callAudioContext ||= new AudioContext();
      const analyser = callAudioContext.createAnalyser();
      analyser.fftSize = 512;
      callAudioContext.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const watch = () => {
        if (!callJoined || !callPeers.has(id)) return;
        analyser.getByteTimeDomainData(data);
        let energy = 0;
        for (const value of data) energy += (value - 128) ** 2;
        const speaking = Math.sqrt(energy / data.length) > 8;
        if (speaking !== callSpeaking.has(id)) {
          if (speaking) callSpeaking.add(id); else callSpeaking.delete(id);
          document.querySelectorAll('.call-user').forEach((tile) => tile.classList.toggle('speaking', callSpeaking.has(tile.dataset.callId)));
        }
        requestAnimationFrame(watch);
      };
      watch();
    } catch { /* Audio level indication is optional; audio playback continues. */ }
  }
  function closeCallPeer(id) {
    const peer = callPeers.get(id);
    if (!peer) return;
    peer.pc.ontrack = null;
    peer.pc.close();
    callPeers.delete(id); callSpeaking.delete(id);
  }
  async function handleCallSignal(signal, participants) {
    const remote = participants.find((participant) => participant.id === signal.senderId);
    if (!remote || !callJoined) return;
    const { pc, pendingCandidates } = makeCallPeer(remote);
    if (signal.type === 'offer') {
      await pc.setRemoteDescription(signal.data);
      for (const candidate of pendingCandidates.splice(0)) await pc.addIceCandidate(candidate);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await signalCall(remote.id, 'answer', pc.localDescription.toJSON());
    } else if (signal.type === 'answer') {
      if (pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription(signal.data);
      for (const candidate of pendingCandidates.splice(0)) await pc.addIceCandidate(candidate);
    } else if (signal.type === 'candidate') {
      if (pc.remoteDescription) await pc.addIceCandidate(signal.data);
      else pendingCandidates.push(signal.data);
    }
  }
  async function pollCall() {
    if (!callJoined || callPollBusy) return;
    callPollBusy = true;
    try {
      const result = await api(callBasePath(), { token: TOKEN });
      callSelfId = result.selfId;
      callParticipants = result.participants;
      const participantIds = new Set(callParticipants.filter((participant) => participant.role !== 'admin').map((participant) => participant.id));
      if (callParticipantIds && [...participantIds].some((id) => !callParticipantIds.has(id))) alertFeedback('call');
      callParticipantIds = participantIds;
      if (Array.isArray(result.iceServers) && result.iceServers.length) callIceServers = result.iceServers;
      const present = new Set(callParticipants.map((participant) => participant.id));
      for (const id of callPeers.keys()) if (!present.has(id)) closeCallPeer(id);
      for (const participant of callParticipants) {
        if (participant.id !== callSelfId && callSelfId < participant.id && !callPeers.has(participant.id)) {
          const peer = makeCallPeer(participant);
          const offer = await peer.pc.createOffer();
          await peer.pc.setLocalDescription(offer);
          await signalCall(participant.id, 'offer', peer.pc.localDescription.toJSON());
        }
      }
      for (const signal of result.signals) await handleCallSignal(signal, callParticipants);
      callPollWarning = '';
      updateCallCard();
    } catch (error) {
      if (callPollWarning !== error.message) toast(`Anruf: ${error.message}`);
      callPollWarning = error.message;
      if (error.status && error.status < 500) await leaveCall(false);
    } finally { callPollBusy = false; }
  }
  async function joinCall(mode = 'group', directId = '') {
    if (callJoined) { toast('Verlasse zuerst den aktuellen Anruf.'); return; }
    callMode = mode;
    activeDirectCallId = mode === 'direct' ? directId : '';
    try {
      if (me().role === 'hunter') callLocalStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      callJoined = true; callParticipants = [];
      updateCallCard();
      await pollCall();
      callPollTimer = setInterval(pollCall, 1800);
    } catch (error) {
      callLocalStream?.getTracks().forEach((track) => track.stop());
      callLocalStream = null; callJoined = false;
      callMode = 'group'; activeDirectCallId = '';
      toast(`Anruf konnte nicht gestartet werden: ${error.message}`);
      updateCallCard();
    }
  }
  let callPollTimer = null;
  async function leaveCall(notifyServer = true) {
    callJoined = false;
    if (callPollTimer) clearInterval(callPollTimer);
    callPollTimer = null;
    for (const id of callPeers.keys()) closeCallPeer(id);
    callLocalStream?.getTracks().forEach((track) => track.stop());
    callLocalStream = null; callParticipants = []; callSpeaking.clear();
    callParticipantIds = null;
    callMuted = false;
    callPlaybackWarning = false; callPollWarning = '';
    callAudioContext?.close(); callAudioContext = null;
    if (notifyServer && callSelfId) await api(`${callBasePath()}/leave`, { method: 'POST', token: TOKEN, body: {} }).catch((error) => toast(error.message));
    callSelfId = '';
    callMode = 'group'; activeDirectCallId = '';
    callUiSignature = '';
    updateCallCard();
  }
  function ensureChatWorkspace() {
    const root = $('#tab-chat');
    if (!root || !S) return null;
    let workspace = $('#chatWorkspace');
    if (workspace) return workspace;
    const sidebar = h('aside', { id: 'chatSidebar', class: 'chat-sidebar' });
    const main = h('section', { id: 'chatMain', class: 'chat-main', 'aria-live': 'polite' });
    const resizer = h('div', { class: 'chat-sidebar-resizer', role: 'separator', tabindex: '0', 'aria-label': 'Seitenleistenbreite ändern' });
    workspace = h('div', { id: 'chatWorkspace', class: 'chat-workspace' }, sidebar, resizer, main);
    workspace.style.setProperty('--chat-sidebar-width', `${Math.min(360, Math.max(210, chatSidebarWidth))}px`);
    root.replaceChildren(workspace);
    let toggleButton, iconsButton;
    const applyCollapsed = () => {
      workspace.classList.toggle('sidebar-collapsed', chatSidebarCollapsed);
      workspace.classList.toggle('sidebar-icons-only', chatIconsOnly && !chatSidebarCollapsed);
      sidebar.setAttribute('aria-label', chatSidebarCollapsed ? 'Chat-Seitenleiste eingeklappt' : 'Chat-Seitenleiste');
      if (toggleButton) {
        toggleButton.textContent = chatSidebarCollapsed ? '»' : '«';
        toggleButton.setAttribute('aria-expanded', String(!chatSidebarCollapsed));
      }
      if (iconsButton) {
        iconsButton.textContent = chatIconsOnly ? 'Aa' : '☷';
        iconsButton.title = chatIconsOnly ? 'Chatnamen anzeigen' : 'Chatliste auf Symbole begrenzen';
        iconsButton.setAttribute('aria-label', iconsButton.title);
        iconsButton.setAttribute('aria-pressed', String(chatIconsOnly));
      }
    };
    const toggle = () => {
      chatSidebarCollapsed = !chatSidebarCollapsed;
      localStorage.setItem('manhunt:chat-sidebar-collapsed', chatSidebarCollapsed ? '1' : '0');
      applyCollapsed();
    };
    const move = (event) => {
      if (!resizer.hasPointerCapture(event.pointerId)) return;
      const maxWidth = Math.min(360, Math.max(120, workspace.clientWidth - 190));
      const width = Math.min(maxWidth, Math.max(120, event.clientX - workspace.getBoundingClientRect().left));
      chatSidebarWidth = width;
      workspace.style.setProperty('--chat-sidebar-width', `${width}px`);
    };
    const stop = (event) => {
      if (!resizer.hasPointerCapture(event.pointerId)) return;
      resizer.releasePointerCapture(event.pointerId);
      localStorage.setItem('manhunt:chat-sidebar-width', String(Math.round(chatSidebarWidth)));
    };
    resizer.addEventListener('pointerdown', (event) => {
      if (chatSidebarCollapsed) return;
      resizer.setPointerCapture(event.pointerId);
    });
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('pointerup', stop);
    resizer.addEventListener('pointercancel', stop);
    resizer.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const maxWidth = Math.min(360, Math.max(120, workspace.clientWidth - 190));
        chatSidebarWidth = Math.min(maxWidth, Math.max(120, chatSidebarWidth + (event.key === 'ArrowRight' ? 16 : -16)));
        workspace.style.setProperty('--chat-sidebar-width', `${chatSidebarWidth}px`);
        localStorage.setItem('manhunt:chat-sidebar-width', String(chatSidebarWidth));
      }
    });
    toggleButton = h('button', {
      class: 'chat-sidebar-toggle', type: 'button', title: 'Seitenleiste ein- oder ausklappen',
      'aria-label': 'Seitenleiste ein- oder ausklappen',
      onclick: toggle,
    }, chatSidebarCollapsed ? '»' : '«');
    iconsButton = h('button', {
      class: 'chat-sidebar-toggle chat-sidebar-icons-toggle', type: 'button',
      title: 'Chatliste auf Symbole begrenzen',
      'aria-label': 'Chatliste auf Symbole begrenzen',
      'aria-pressed': String(chatIconsOnly),
      onclick: () => {
        chatIconsOnly = !chatIconsOnly;
        localStorage.setItem('manhunt:chat-sidebar-icons', chatIconsOnly ? '1' : '0');
        applyCollapsed();
      },
    }, chatIconsOnly ? 'Aa' : '☷');
    sidebar.append(h('div', { class: 'chat-sidebar-head' },
      h('strong', {}, 'Unterhaltungen'),
      h('div', { class: 'chat-sidebar-actions' }, iconsButton, toggleButton)));
    applyCollapsed();
    return workspace;
  }
  function renderChatSidebar() {
    const workspace = ensureChatWorkspace();
    const sidebar = workspace?.querySelector('.chat-sidebar');
    if (!sidebar) return;
    const head = sidebar.querySelector('.chat-sidebar-head');
    const entries = [];
    const isAdmin = me().role === 'admin';
    const allOn = S.settings.allChatEnabled && S.settings.chatEnabled;
    if (isAdmin) {
      entries.push(['admin-chat:all', 'Chat für alle', '🌍']);
      entries.push(['admin-chat:runner', 'Runner-Chat', '🟢']);
      entries.push(['admin-chat:hunter', 'Hunter-Chat', '🔴']);
      entries.push(['admin-chat:spectator', 'Zuschauer-Chat', '👁️']);
    } else if (S.settings.chatEnabled) {
      entries.push(['team', 'Team-Chat', '💬']);
      if (allOn) entries.push(['all', 'Chat für alle', '🌍']);
    }
    if (isAdmin) {
      for (const player of [...S.players].sort((a, b) => a.name.localeCompare(b.name))) {
        entries.push([`private:${player.id}`, player.name, '🔒', roleName(player.role)]);
      }
    } else {
      entries.push(['private', 'Spielleitung', '🔒']);
    }
    const nav = h('nav', { class: 'chat-sidebar-nav', 'aria-label': 'Chats und Anrufe' },
      entries.map(([view, label, icon, detail]) => {
        const selected = view === activeChatView || (view === 'team' && activeChatView === 'team')
          || (view.startsWith('private:') && activeChatView === view);
        const navIcon = view.startsWith('private:') ? (label.trim().charAt(0).toUpperCase() || icon) : icon;
        const unread = chatUnread[view] || 0;
        const button = h('button', {
          class: `chat-nav-item${selected ? ' selected' : ''}`,
          type: 'button',
          'aria-current': selected ? 'page' : null,
          'aria-label': unread ? `${label}, ${unread} ungelesene Nachrichten` : label,
          title: `${label}${detail ? ` · ${detail}` : ''}`,
          onclick: () => {
            activeChatView = view;
            clearChatUnread(view);
            if (view.startsWith('private:')) privatePlayerId = view.slice('private:'.length);
            if (view === 'all') chatChannel = 'all';
            else if (view === 'team') chatChannel = 'team';
            if (view.startsWith('admin-chat:')) {
              const target = view.slice('admin-chat:'.length);
              adminChatChannel = target;
              chatChannel = target === 'all' ? 'all' : 'team';
            }
            chatSig = '';
            renderChat(true);
            reportChatReceipts();
          },
        }, h('span', { class: 'chat-nav-icon', 'aria-hidden': 'true' }, navIcon),
        h('span', { class: 'chat-nav-copy' }, h('strong', {}, label), detail ? h('small', {}, detail) : null),
        unread ? h('span', { class: 'chat-unread-badge', 'aria-label': `${unread} ungelesene Nachrichten` }, String(unread > 99 ? '99+' : unread)) : null);
        return button;
      }));
    sidebar.replaceChildren(head, nav);
    updateMobileGameNav();
  }
  function scrollChatToLatest(container) {
    const feed = container.querySelector('.chat-feed');
    if (!feed) return;
    const scroll = () => { feed.scrollTop = feed.scrollHeight; };
    scroll();
    requestAnimationFrame(scroll);
  }
  function renderPrivateChat() {
    const workspace = ensureChatWorkspace();
    const main = workspace?.querySelector('#chatMain');
    if (!main) return;
    const isAdmin = me().role === 'admin';
    const players = S.players || [];
    if (isAdmin && !players.some((p) => p.id === privatePlayerId)) privatePlayerId = players[0]?.id || '';
    const target = isAdmin ? privatePlayerId : me().id;
    const player = players.find((p) => p.id === target);
    const list = (S.privateMessages || []).filter((msg) => msg.playerId === target);
    const input = h('input', { type: 'text', maxlength: '1000', placeholder: 'Nachricht schreiben …', 'aria-label': 'Private Nachricht' });
    const send = async () => {
      const text = input.value.trim(); if (!text || !target) return;
      try {
        await api(`/api/g/${CODE}/private-chat`, { method: 'POST', token: TOKEN, body: { text, ...(isAdmin ? { playerId: target } : {}) } });
        input.value = ''; input.dispatchEvent(new Event('input')); refresh();
      } catch (e) { toast(e.message); }
    };
    const items = list.map((msg) => h('li', { class: msg.senderRole === 'admin' || msg.senderId === me().id ? 'mine' : '' },
      h('div', { class: 'who' }, `${msg.sender} · ${clock(msg.ts)}`),
      msg.voice ? h('audio', { controls: true, preload: 'none', src: `/api/g/${CODE}/chat/voice/${msg.voice.id}?t=${encodeURIComponent(TOKEN)}` }) : h('div', {}, msg.text),
      msg.receipt ? receiptStatus(msg.receipt, true) : null));
    const voice = target && S.settings.voiceEnabled
      ? createVoiceButton(async (blob, duration) => {
        const query = new URLSearchParams({ dur: String(duration), ...(isAdmin ? { playerId: target } : {}) });
        await api(`/api/g/${CODE}/private-chat/voice?${query}`, { method: 'POST', token: TOKEN, body: blob, contentType: blob.type });
      })
      : null;
    main.replaceChildren(card('chat-conversation',
      h('header', { class: 'chat-conversation-head' },
        h('div', {}, h('strong', {}, isAdmin ? (player ? `Privat · ${player.name}` : 'Privater Chat') : 'Privater Chat mit der Spielleitung'),
          h('small', {}, isAdmin ? `Nur du und ${player?.name || 'dieser Spieler'} können mitlesen.` : 'Nur du und die Spielleitung können mitlesen.')),
        chatThemeToggle()),
      items.length ? h('ul', { class: 'chat chat-feed' }, items) : h('div', { class: 'chat-empty' }, 'Noch keine privaten Nachrichten. Schreib die erste Nachricht.'),
      chatComposer(input, send, voice)));
    scrollChatToLatest(main);
    renderChatSidebar();
    updateCallCard();
    reportChatReceipts();
  }
  function renderChat(force) {
    if (!$('#tab-chat') || !S) return;
    if (me().role === 'admin' && !activeChatView.startsWith('admin-chat:')
      && !activeChatView.startsWith('private:')) {
      activeChatView = 'admin-chat:all';
      adminChatChannel = 'all';
      chatChannel = 'all';
    }
    const workspace = ensureChatWorkspace();
    const main = workspace?.querySelector('#chatMain');
    if (!main) return;
    renderChatSidebar();
    if (activeChatView.startsWith('private:') || activeChatView === 'private') {
      renderPrivateChat();
      return;
    }
    const allOn = S.settings.allChatEnabled && S.settings.chatEnabled;
    if (!allOn) chatChannel = 'team';
    const adminView = me().role === 'admin' ? activeChatView.slice('admin-chat:'.length) : '';
    const list = (S.chat || []).filter((c) => {
      if (me().role !== 'admin') return (c.channel || 'team') === chatChannel;
      if (adminView === 'all') return c.channel === 'all';
      return c.team === adminView && c.channel !== 'all';
    });
    const sig = `${activeChatView}:${chatChannel}:${adminChatChannel}:` + list
      .map((c) => `${c.id}:${c.receipt?.delivered || 0}:${c.receipt?.read || 0}:${c.receipt?.readAt || 0}`)
      .join(',');
    if (!force && sig === chatSig && main.childElementCount) return;
    chatSig = sig;
    const team = chatChannel === 'all' ? 'alle' : { runner: 'Runner', hunter: 'Hunter', spectator: 'Zuschauer', admin: 'alle Teams' }[me().role] || '';
    const items = list.map((c) => h('li', { class: c.pid === me().id || c.senderRole === 'admin' ? 'mine' : '' },
      h('div', { class: 'who' }, `${c.sourceLabel ? `[${c.sourceLabel}] ` : c.channel === 'all' ? '[Alle] ' : ''}${c.name}${me().role === 'admin' || chatChannel === 'all' ? ` (${{ runner: 'Runner', hunter: 'Hunter', spectator: 'Zuschauer', admin: 'Spielleitung' }[c.team] || c.team})` : ''} · ${clock(c.ts)}`),
      c.voice ? h('audio', { controls: true, preload: 'none', src: `/api/g/${CODE}/chat/voice/${c.voice.id}?t=${encodeURIComponent(TOKEN)}` }) : h('div', {}, c.text),
      c.receipt ? receiptStatus(c.receipt) : null));
    const input = h('input', { type: 'text', maxlength: '300', placeholder: me().role === 'admin' ? 'Nachricht senden …' : 'Nachricht ans Team …' });
    const send = async () => {
      const t = input.value.trim(); if (!t) return;
      try { await api(`/api/g/${CODE}/chat`, { method: 'POST', token: TOKEN, body: { text: t, channel: me().role === 'admin' ? adminChatChannel : chatChannel } }); input.value = ''; input.dispatchEvent(new Event('input')); refresh(); }
      catch (e) { toast(e.message); }
    };
    const canWrite = me().role === 'admin'
      ? adminView !== 'spectator'
      : S.settings.chatEnabled && !(chatChannel === 'all' && me().role === 'spectator');
    const voiceChannel = me().role === 'admin' ? adminChatChannel : chatChannel;
    const rec = createVoiceButton(async (blob, duration) => {
      const channel = voiceChannel;
      await api(`/api/g/${CODE}/chat/voice?dur=${duration}&channel=${encodeURIComponent(channel)}`, {
        method: 'POST', token: TOKEN, body: blob, contentType: blob.type,
      });
    });
    main.replaceChildren(card('chat-conversation',
      h('header', { class: 'chat-conversation-head' },
        h('div', {}, h('strong', {}, me().role === 'admin'
          ? adminView === 'all' ? 'Chat für alle' : `${{ runner: 'Runner', hunter: 'Hunter', spectator: 'Zuschauer' }[adminView] || 'Team'}-Chat`
          : chatChannel === 'all' ? 'Chat für alle' : `Team-Chat (${team})`),
        h('small', {}, me().role === 'admin'
          ? adminView === 'all' ? 'Nachrichten des Chats für alle Teams' : `Nachrichten des ${({ runner: 'Runner', hunter: 'Hunter', spectator: 'Zuschauer' })[adminView] || 'Teams'}`
          : chatChannel === 'all' ? 'Hier lesen alle Teams mit.' : 'Nur dein Team kann hier mitlesen.')),
        chatThemeToggle()),
      items.length ? h('ul', { class: 'chat chat-feed' }, items) : h('div', { class: 'chat-empty' }, me().role === 'admin'
        ? 'Noch keine Nachrichten in diesem Chat.'
        : chatChannel === 'all' ? 'Noch keine Nachrichten. Starte die Unterhaltung.' : 'Noch keine Nachrichten. Schreib deinem Team.'),
      chatChannel === 'all' && me().role === 'spectator' ? h('p', { class: 'small muted' }, 'Als Zuschauer liest du hier nur mit.') : null,
      canWrite ? chatComposer(input, send, S.settings.voiceEnabled ? rec : null) : null));
    scrollChatToLatest(main);
    updateCallCard();
    reportChatReceipts();
  }

  /* ---------------- Freunde einladen ---------------- */
  let friendsCache = null, friendsAt = 0;
  function inviteCard() {
    const acc = account.get();
    if (!acc) return null;
    const box = h('div', { class: 'card stack' }, h('h3', {}, '👥 Freunde einladen'));
    const fill = (f) => {
      const list = f.friends;
      box.append(list.length ? h('ul', { class: 'plist' }, list.map((x) => h('li', {},
        h('span', {}, x.online ? '🟢' : '⚪'), h('span', { class: 'grow name' }, x.username),
        h('button', { class: 'btn small light', onclick: async (e) => {
          try { await api('/api/friends/invite', { method: 'POST', acc: acc.token, body: { username: x.username, code: CODE } }); e.target.textContent = '✔ Eingeladen'; e.target.disabled = true; }
          catch (x2) { toast(x2.message); }
        } }, 'Einladen')))) : h('p', { class: 'small muted' }, 'Noch keine Freunde – füge welche in deinem ', h('a', { href: '/profile' }, 'Profil'), ' hinzu.'));
    };
    if (friendsCache && Date.now() - friendsAt < 60000) fill(friendsCache);
    else api('/api/friends', { acc: acc.token }).then((f) => { friendsCache = f; friendsAt = Date.now(); fill(f); }).catch(() => box.remove());
    return box;
  }

  /* ---------------- Wiederholung nach Spielende ---------------- */
  let replayTimer = null, replayLayers = [], replaySpeed = 1;
  function replayCard() {
    const g = S.game;
    if (!g.startedAt || !g.endedAt) return null;
    const slider = h('input', { type: 'range', min: String(g.startedAt), max: String(g.endedAt), value: String(g.endedAt), step: '1000' });
    const lbl = h('span', { class: 'mono' }, dur(g.endedAt - g.startedAt));
    const draw = (t) => {
      for (const l of replayLayers) l.remove();
      replayLayers = [];
      lbl.textContent = dur(t - g.startedAt);
      for (const p of S.players) {
        const pts = (p.trail || []).filter((x) => x[2] <= t);
        if (!pts.length) continue;
        const color = p.role === 'runner' ? '#0f8a4a' : p.converted ? '#8a3a0f' : '#c7301f';
        replayLayers.push(L.polyline(pts.map((x) => [x[0], x[1]]), { color, weight: 4, opacity: 0.85 }).addTo(map));
        const livePoints = pts.filter((point) => point[4]);
        if (livePoints.length > 1) replayLayers.push(L.polyline(livePoints.map((point) => [point[0], point[1]]), {
          color: '#e53935', weight: 7, opacity: 0.5, dashArray: '1 8', lineCap: 'round',
        }).addTo(map));
        const latestLivePoint = livePoints.at(-1);
        if (latestLivePoint) replayLayers.push(L.circleMarker([latestLivePoint[0], latestLivePoint[1]], {
          radius: 5, color: '#e53935', weight: 2, fillColor: '#ff5252', fillOpacity: 0.9,
        }).bindTooltip(trailTooltip(p, latestLivePoint), { direction: 'top', sticky: true }).addTo(map));
        const last = pts[pts.length - 1];
        replayLayers.push(L.circleMarker([last[0], last[1]], { radius: 7, color: '#14201a', weight: 2, fillColor: color, fillOpacity: 1 }).bindTooltip(p.name, { permanent: true, direction: 'top' }).addTo(map));
      }
      for (const message of mapChatMessages()) {
        if (!message.position || message.ts > t || message.ts + CHAT_MAP_DURATION_MS <= t) continue;
        const replayPosition = S.players.flatMap((player) => {
          const point = (player.trail || []).filter((entry) => entry[2] <= t).at(-1);
          return player.id === message.mapPid && point ? [{ lat: point[0], lng: point[1] }] : [];
        })[0] || message.position;
        replayLayers.push(chatBubbleMarker(message, replayPosition).addTo(map));
      }
    };
    const speed = h('select', { 'aria-label': 'Replay-Geschwindigkeit' },
      ...[0.25, 0.5, 1, 2, 4].map((rate) => h('option', { value: String(rate) }, `${rate}×`)));
    speed.value = String(replaySpeed);
    speed.addEventListener('change', () => { replaySpeed = Number(speed.value); });
    const stopPlay = () => { if (replayTimer) clearInterval(replayTimer); replayTimer = null; };
    slider.addEventListener('input', () => { stopPlay(); replayActive = true; hideLive(true); draw(Number(slider.value)); });
    const play = h('button', { class: 'btn', onclick: () => {
      stopPlay(); replayActive = true; hideLive(true);
      let t = g.startedAt;
      const step = Math.max(1000, (g.endedAt - g.startedAt) / 300);
      replayTimer = setInterval(() => {
        t = Math.min(g.endedAt, t + step * replaySpeed);
        slider.value = String(t); draw(t);
        if (t >= g.endedAt) stopPlay();
      }, 100);
    } }, '▶️ Abspielen');
    const back = h('button', { class: 'btn light', onclick: () => {
      stopPlay(); for (const l of replayLayers) l.remove(); replayLayers = [];
      replayActive = false; hideLive(false); updateChatBubbles();
    } }, 'Live-Ansicht');
    return card('stack', h('h3', {}, '🎬 Wiederholung'), h('p', { class: 'small muted' }, 'Spiel das ganze Spiel noch einmal auf der Karte ab.'),
      h('div', { class: 'replay' }, slider, h('div', { class: 'row between' }, lbl,
        h('div', { class: 'row replay-controls' }, h('label', {}, 'Geschwindigkeit ', speed), play, back))));
  }
  function hideLive(hide) {
    for (const coll of [layers.markers, layers.trails, layers.trailPoints, layers.circles, layers.chatBubbles]) for (const l of coll.values()) { if (hide) l.remove(); else l.addTo(map); }
  }

  function renderFreeze() {
    let ov = $('#freeze');
    const until = S && S.self.frozenUntil;
    if (until && until > nowMs()) {
      if (!ov) { ov = h('div', { id: 'freeze' }); document.body.append(ov); }
      ov.replaceChildren(h('div', {}, h('h1', {}, '🧊 Eingefroren!'), h('p', {}, 'Ein Runner hat dich eingefroren. Du siehst keine Runner und kannst niemanden fangen.'),
        h('div', { class: 'big-clock' }, dur(until - nowMs())),
        (S.self.abilities || []).some((x) => x.key === 'thaw') ? h('button', { class: 'btn big', onclick: () => useAbility('thaw', CAT.abilities.thaw || { icon: '🔥', name: 'Eisbrecher', desc: '' }) }, '🔥 Eisbrecher einsetzen') : null));
    } else if (ov) ov.remove();
  }
  async function setCaught(pid, caught) {
    try { await api(`/api/g/${CODE}/caught`, { method: 'POST', token: TOKEN, body: { playerId: pid, caught } }); refresh(); }
    catch (e) { toast(e.message); }
  }
  async function completeMission() {
    try { await api(`/api/g/${CODE}/mission/complete`, { method: 'POST', token: TOKEN, body: {} }); refresh(); }
    catch (e) { toast(e.message); }
  }
  function renderPlayers() {
    const r = me().role, g = S.game;
    const canCatch = (r === 'hunter' || r === 'admin') && S.settings.caughtEnabled && g.status === 'running';
    const order = { runner: 0, hunter: 1 };
    const rows = [...S.players].sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name)).map((p) => {
      let info;
      if (p.hidden) info = 'Position noch gesperrt (Vorsprung)';
      else if (p.loc) info = h('span', {}, 'Position ', clk('ago', p.loc.ts));
      else info = g.status === 'lobby' ? 'wartet' : 'keine Position';
      const flags = [];
      if (p.outside) flags.push(h('span', { class: 'chip gold' }, 'außerhalb'));
      if (p.caught) flags.push(h('span', { class: 'chip plain' }, 'gefangen'));
      const btns = [];
      if (p.loc && map) btns.push(h('button', { class: 'btn small light', onclick: () => { map.setView([p.loc.lat, p.loc.lng], Math.max(map.getZoom(), 16)); window.scrollTo({ top: 0, behavior: 'smooth' }); const mk = layers.markers.get(p.id); if (mk) mk.openPopup(); } }, 'Auf Karte'));
      if (canCatch && p.role === 'runner' && !(p.caught && S.settings.gameMode === 'prison')) btns.push(h('button', { class: 'btn small light', onclick: () => (p.caught ? setCaught(p.id, false) : confirm(`${p.name} als gefangen markieren?`) && setCaught(p.id, true)) }, p.caught ? 'Wieder frei' : 'Gefangen'));
      if (r === 'admin') btns.push(h('button', { class: 'btn small light', onclick: async () => { if (!confirm(`${p.name} aus dem Spiel entfernen?`)) return; try { await api(`/api/admin/games/${CODE}/kick`, { method: 'POST', token: TOKEN, body: { playerId: p.id } }); } catch (e) { toast(e.message); } } }, 'Entfernen'));
      if (r === 'admin') btns.push(h('button', { class: 'btn small light', title: 'Entfernen und sperren: kann nicht wieder beitreten', onclick: async () => { if (!confirm(`${p.name} entfernen und für diese Runde sperren?`)) return; try { await api(`/api/admin/games/${CODE}/ban`, { method: 'POST', token: TOKEN, body: { playerId: p.id } }); toast('Gesperrt'); } catch (e) { toast(e.message); } } }, '🚫 Sperren'));
      if (r !== 'admin' && p.id !== me().id) btns.push(h('button', { class: 'btn small light', title: 'An Admins und Spielleitung melden', onclick: async () => {
        const rep = MH.askReport(p.name); if (!rep) return;
        try { await api(`/api/g/${CODE}/report`, { method: 'POST', token: TOKEN, body: { playerId: p.id, ...rep } }); toast('Danke, die Meldung ist raus.'); } catch (e) { toast(e.message); }
      } }, '🚩'));
      return h('li', { class: p.caught ? 'caught' : '' },
        h('span', { class: `chip ${p.role}` }, roleName(p.role)),
        h('div', { class: 'grow' }, h('div', { class: 'name' }, p.name, p.id === me().id ? ' (du)' : ''), h('div', { class: 'small muted' }, info, p.photoCount ? ` · ${p.photoCount} Fotos` : '')),
        ...flags, ...btns);
    });
    $('#tab-players').replaceChildren(card('', h('h3', {}, `Spieler (${S.players.length})`), S.players.length ? h('ul', { class: 'plist' }, rows) : h('p', { class: 'muted' }, 'Noch niemand beigetreten. Teile den Link mit deinen Mitspielern.')));
    updateClocks();
  }
  const REACTIONS = ['👍', '❤️', '😂', '😮', '🔥', '👏', '🤩', '👎', '🥰', '🎉', '💯', '🤔', '😢', '🙏', '🖕', '🙊'];
  const reactionText = (r) => Object.entries(r || {}).sort((a, b) => b[1] - a[1]).map(([e, n]) => `${e}${n > 1 ? n : ''}`).join(' ');
  function renderPhotos() {
    syncPhotosTab();
    if (!S.settings.photosEnabled) {
      photoSig = '';
      $('#tab-photos').replaceChildren();
      return;
    }
    const sig = S.photos.map((p) => p.id + reactionText(p.reactions) + (p.myReaction || '')).join(',');
    $('#tabbtn-photos').textContent = S.photos.length ? `Fotos (${S.photos.length})` : 'Fotos';
    if (lbPhoto && $('#lightbox').open) { const cur = S.photos.find((x) => x.id === lbPhoto); if (cur) renderReactions(cur); }
    if (sig === photoSig) return;
    photoSig = sig;
    const names = Object.fromEntries(S.players.map((p) => [p.id, p.name]));
    const list = [...S.photos].sort((a, b) => b.ts - a.ts);
    const canUploadFromDesktop = isDesktopDevice()
      && me().role === 'runner'
      && S.game.status === 'running'
      && !me().caught;
    const uploadButton = canUploadFromDesktop
      ? h('button', {
        class: 'btn big gold', type: 'button', disabled: uploading,
        onclick: () => { photoQuest = null; $('#desktopPhotoInput').click(); },
      }, uploading ? 'Wird hochgeladen …' : 'Foto vom Computer hochladen')
      : null;
    const grid = list.length ? h('div', { class: 'photos' }, list.map((ph) => {
      const src = `/api/g/${CODE}/photo/${ph.id}?t=${encodeURIComponent(TOKEN)}`;
      const cap = `${names[ph.pid] || '?'}, ${clock(ph.ts)} Uhr${ph.questTitle ? ` · ${ph.questTitle}` : ''}`;
      return h('figure', {}, h('button', { onclick: () => openLightbox(ph, src, cap), 'aria-label': `Foto von ${cap}` }, h('img', { src, alt: '', loading: 'lazy' })),
        h('figcaption', {}, cap, ph.reactions && Object.keys(ph.reactions).length ? h('div', { class: 'reacts' }, reactionText(ph.reactions)) : null));
    })) : h('p', { class: 'muted' }, S.settings.photosEnabled ? 'Noch keine Fotos. Sie erscheinen hier, sobald Runner welche hochladen.' : 'Fotos sind in diesem Spiel ausgeschaltet.');
    $('#tab-photos').replaceChildren(card('stack', h('h3', {}, 'Fotos'), uploadButton, grid));
  }
  function syncPhotosTab() {
    const button = $('#tabbtn-photos');
    const panel = $('#tab-photos');
    if (!button || !panel || !S) return;
    const enabled = !!S.settings.photosEnabled;
    button.hidden = !enabled;
    if (!enabled && tab === 'photos') selectTab('lage');
  }
  let lbPhoto = null;
  function openLightbox(ph, src, cap) {
    lbPhoto = ph.id;
    $('#lbImg').src = src; $('#lbCap').textContent = cap;
    renderReactions(ph);
    $('#lightbox').showModal();
  }
  /* Emoji-Reaktionen wie bei WhatsApp (Issue #6): eine pro Person, nochmal tippen = entfernen */
  function renderReactions(ph) {
    const box = $('#lbReact'); if (!box) return;
    const own = ph.pid === me().id;
    const canReact = !own && (me().role === 'runner' || me().role === 'hunter' || me().role === 'spectator');
    const react = async (emoji) => {
      try {
        const r = await api(`/api/g/${CODE}/photo/${ph.id}/react`, { method: 'POST', token: TOKEN, body: { emoji } });
        ph.myReaction = r.reaction; refresh();
      } catch (error) { toast(error.message); }
    };
    const customEmoji = h('input', {
      class: 'photo-emoji-input', type: 'text', maxlength: '16', placeholder: '😀', 'aria-label': 'Eigenes Emoji eingeben',
      onkeydown: (event) => {
        if (event.key === 'Enter') { event.preventDefault(); const emoji = event.currentTarget.value.trim(); if (emoji) react(emoji); }
      },
    });
    box.replaceChildren(
      h('div', { class: 'reacts' }, reactionText(ph.reactions) || (own ? 'Noch keine Reaktionen auf dein Foto.' : '')),
      canReact ? h('div', { class: 'reactbar' }, REACTIONS.map((e) => h('button', {
        class: ph.myReaction === e ? 'on' : '', 'aria-label': `Reagieren mit ${e}`,
        onclick: () => react(e),
      }, e))) : null,
      canReact ? h('div', { class: 'photo-custom-reaction' },
        customEmoji,
        h('button', { class: 'btn small light', type: 'button', onclick: () => {
          const emoji = customEmoji.value.trim();
          if (!emoji) { toast('Gib ein Emoji ein.'); return; }
          react(emoji);
        } }, 'Emoji senden')) : null,
      !own && me().role !== 'admin' ? h('button', { class: 'btn small light', onclick: async () => {
        const rep = MH.askReport('Foto'); if (!rep) return;
        try { await api(`/api/g/${CODE}/photo/${ph.id}/report`, { method: 'POST', token: TOKEN, body: rep }); toast('Danke, die Admins schauen sich das an.'); } catch (x) { toast(x.message); }
      } }, '🚩 Foto melden') : null);
  }

  /* --- Uhren und Live-Felder (jede Sekunde) --- */
  function updateClocks() {
    const t = nowMs();
    for (const el of document.querySelectorAll('[data-clock]')) {
      const ts = Number(el.dataset.ts), k = el.dataset.clock;
      el.textContent = k === 'until' ? dur(ts - t) : k === 'since' ? dur(t - ts) : ago(t - ts);
    }
    for (const el of document.querySelectorAll('[data-progress]')) {
      const [a, b] = el.dataset.progress.split(',').map(Number);
      el.style.width = `${Math.min(100, Math.max(0, ((t - a) / (b - a)) * 100))}%`;
    }
  }
  function updateGps() {
    const el = $('#gpsInfo'); if (!el) return;
    el.textContent = lastFix ? `GPS ±${Math.round(lastFix.acc)} m, zuletzt ${ago(Date.now() - lastFix.ts)}` : 'Suche GPS …';
  }
  function computeAlerts() {
    const a = [];
    if (!S) return a;
    const g = S.game, s = S.settings, r = me().role;
    if (g.status === 'running' && shouldShare() && !tracking) a.push({ bad: true, text: 'Dein Standort ist nicht freigegeben. Tippe im Tab „Lage“ auf „Standort freigeben“.' });
    if (tracking && geoErr) a.push({ bad: true, text: geoErr });
    if (g.status === 'running' && r === 'runner' && !me().caught && s.zoneEnabled && lastFix && !isInsideZone(lastFix.lat, lastFix.lng)) a.push({ bad: true, text: 'Du bist außerhalb der Spielzone!' });
    const ps = photoState();
    if (ps && ps.overdue) a.push({ bad: false, text: 'Foto fällig! Tippe im Tab „Lage“ auf „Foto aufnehmen“.' });
    const live = S.self.live;
    if (live) a.push({ bad: true, text: { photo: '📡 Foto zu spät – dein Standort wird LIVE geteilt!', order: '📸 Fotobefehl verpasst – dein Standort ist LIVE!', radar: '📡 Radar der Hunter – du bist live sichtbar!', ping: '🎯 Du wurdest angepeilt – live sichtbar!' }[live] || 'Dein Standort ist live.' });
    if (S.self.photoOrderDue && S.self.photoOrderDue > nowMs()) a.push({ bad: true, text: `📸 Fotobefehl! Noch ${dur(S.self.photoOrderDue - nowMs())} für ein Foto.` });
    return a;
  }
  function updateBanner() {
    const alerts = computeAlerts(), sig = JSON.stringify(alerts);
    if (sig === bannerSig) return;
    bannerSig = sig;
    $('#banner').replaceChildren(...alerts.map((x) => h('div', { class: `alert${x.bad ? ' bad' : ''}`, role: 'alert' }, x.text)));
  }
  function checkPhotoAlarm() {
    const ps = photoState(), overdue = !!(ps && ps.overdue);
    if (overdue && (!wasOverdue || Date.now() - lastAlarmAt > 30000)) { alarm(); lastAlarmAt = Date.now(); }
    if (overdue !== wasOverdue) { wasOverdue = overdue; document.title = (overdue ? 'FOTO! – ' : '') + baseTitle; renderLage(); }
  }
  function tick() {
    if (!S) return;
    updateClocks(); updateGps(); updateDistance(); updateChatBubbles(); updateMapPingStatus(); checkPhotoAlarm(); updateBanner(); renderFreeze();
    if (!releaseHandled && S.game.status === 'running' && S.game.releaseAt && nowMs() >= S.game.releaseAt) { releaseHandled = true; refresh(); }
    maybeSend();
  }

  /* ---------------------------------------------------------------- */
  /* Daten laden                                                      */
  /* ---------------------------------------------------------------- */
  function authLost() {
    if (adminMode) { alert('Die Admin-Anmeldung ist abgelaufen. Bitte melde dich im Admin-Bereich neu an.'); location.href = '/admin'; return; }
    localStorage.removeItem(IDKEY);
    alert('Du bist in diesem Spiel nicht mehr angemeldet (entfernt oder Spiel gelöscht).');
    location.href = '/';
  }
  async function refresh() {
    if (refreshing) { again = true; return; }
    refreshing = true;
    try {
      const st = await api(`/api/g/${CODE}/state`, { token: TOKEN });
      offset = st.now - Date.now();
      const prev = S; S = st;
      onState(prev);
      for (const listeners of extensionListeners.values()) for (const listener of listeners) {
        try { listener(extensionState(), prev ? JSON.parse(JSON.stringify(prev)) : null); }
        catch (error) { console.error('Erweiterungs-State-Listener ist fehlgeschlagen:', error); }
      }
      reportChatReceipts();
    } catch (e) {
      if (e.status === 401 || e.status === 404) authLost();
    } finally { refreshing = false; if (again) { again = false; refresh(); } }
  }
  function onState(prev) {
    const g = S.game, r = me().role;
    if (isHeadquartersHunter() && tracking) stopTracking();
    $('#gameName').textContent = g.name.trim().toLocaleLowerCase('de') === 'manhunt' ? '' : g.name;
    const chip = $('#roleChip'); chip.hidden = false; chip.textContent = roleName(r);
    const pill = $('#statusPill'); pill.hidden = false; pill.textContent = { lobby: 'Lobby', running: 'Läuft', ended: 'Beendet' }[g.status];

    if (seenPhotos === null) { seenPhotos = new Set(S.photos.map((p) => p.id)); seenMsg = new Set(S.messages.map((m) => m.id)); }
    else {
      for (const m of S.messages) if (!seenMsg.has(m.id)) { seenMsg.add(m.id); if (m.kind === 'admin') { toast(`Spielleitung: ${m.text}`, 8000); alertFeedback('event'); } else toast(m.text, 4500); }
      if (r !== 'runner') for (const ph of S.photos) if (!seenPhotos.has(ph.id)) { seenPhotos.add(ph.id); const p = S.players.find((x) => x.id === ph.pid); toast(`Neues Foto von ${p ? p.name : 'einem Runner'}`); alertFeedback('message'); }
      for (const ph of S.photos) seenPhotos.add(ph.id);
    }
    if (prev && prev.game.status !== g.status) {
      if (g.status === 'running') { nextSendAt = 0; releaseHandled = false; alertFeedback('event'); }
      if (g.status === 'ended') alertFeedback('event');
      if (g.status === 'lobby') { seenPhotos = new Set(); photoSig = ''; localLastPhoto = 0; }
    }
    if (prev && (prev.settings.locationIntervalSec !== S.settings.locationIntervalSec || prev.self.live !== S.self.live)) nextSendAt = 0;
    if (prev?.settings.recordTrail && !S.settings.recordTrail) pendingTrail.length = 0;
    if (seenInbox === null) seenInbox = new Set((S.self.inbox || []).map((m) => m.id));
    else for (const m of S.self.inbox || []) if (!seenInbox.has(m.id)) { seenInbox.add(m.id); toast(m.text, 6000); alertFeedback(m.kind === 'bad' ? 'alarm' : 'message'); }
    if (g.status === 'running' && !prev) releaseHandled = !(g.releaseAt && nowMs() < g.releaseAt);
    if (prev && prevCaught === false && me().caught) alertFeedback('alarm');
    prevCaught = me().caught;

    if (!map) { initMap(); if (r !== 'admin' && !tracking) autoStart(); }
    processChatUnread(prev);
    updateMap(); renderLage(); renderPlayers(); renderPhotos(); renderActions(); renderChat(); renderFreeze(); updateBanner();
    updateMapPingStatus();
    const newChat = (S.chat || []).filter((c) => c.pid !== me().id && !seenChat.has(c.id));
    if (seenChat.size || !prev) for (const c of newChat) if (prev && tab !== 'chat') {
      toast(`💬 ${c.name}: ${c.voice ? '🎙️ Sprachnachricht' : c.text}`, 5000);
      alertFeedback('message');
    }
    for (const c of S.chat || []) seenChat.add(c.id);
    updateChatTabBadge();
  }
  async function autoStart() {
    if (isHeadquartersHunter()) return;
    try {
      if (navigator.permissions && navigator.permissions.query) {
        const st = await navigator.permissions.query({ name: 'geolocation' });
        if (st.state === 'granted') startTracking();
      }
    } catch { /* Permissions-API nicht verfügbar */ }
  }

  function startApp() {
    $('#app').hidden = false;
    $('#mobileGameNav').hidden = false;
    $('#gameName').textContent = ident ? '' : 'Spielleitung';
    document.addEventListener('pointerdown', unlockAudio, { once: true });
    for (const b of document.querySelectorAll('.dock > .tabs button')) b.addEventListener('click', () => selectTab(b.dataset.tab));
    for (const b of document.querySelectorAll('#mobileGameNav [data-mobile-tab]')) {
      b.addEventListener('click', () => selectTab(b.dataset.mobileTab));
    }
    $('[data-mobile-call]').addEventListener('click', () => {
      selectTab('call');
    });
    $('#photoInput').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; onPhotoChosen(f); });
    $('#desktopPhotoInput').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; onPhotoChosen(f); });
    $('#lbClose').addEventListener('click', () => $('#lightbox').close());
    $('#lightbox').addEventListener('click', (e) => { if (e.target === $('#lightbox')) $('#lightbox').close(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); if (tracking && !wakeLock) requestWake(); } });
    refresh();
    syncExtensions();
    setInterval(syncExtensions, 15000);
    try {
      const es = new EventSource(`/api/g/${CODE}/events?t=${encodeURIComponent(TOKEN)}`);
      es.addEventListener('update', () => refresh());
    } catch { /* Polling reicht als Ersatz */ }
    setInterval(refresh, 20000);
    setInterval(tick, 1000);
    updateMobileGameNav();
  }
  function updateMobileGameNav() {
    const nav = $('#mobileGameNav');
    if (!nav || !S) return;
    const photos = nav.querySelector('[data-mobile-tab="photos"]');
    const photosDisabled = !S.settings.photosEnabled;
    if (photos) photos.hidden = photosDisabled;
    const desktopPhotos = $('#tabbtn-photos');
    if (desktopPhotos) desktopPhotos.hidden = photosDisabled;
    const call = nav.querySelector('[data-mobile-call]');
    const canCall = S.settings.hunterCallEnabled && S.game.status === 'running'
      && ['hunter', 'admin'].includes(me().role);
    const desktopCall = $('#tabbtn-call');
    if (desktopCall) {
      desktopCall.hidden = !canCall;
      desktopCall.textContent = 'Call';
      desktopCall.setAttribute('aria-label', me().role === 'admin' ? 'Spielleitung Call' : 'Hunter Call');
    }
    if (call) {
      call.hidden = !canCall;
      call.setAttribute('aria-label', me().role === 'admin' ? 'Spielleitung-Call' : 'Hunter-Call');
      call.classList.toggle('is-ringing', directCalls.some((item) => item.incoming && item.status === 'ringing'));
    }
    const chatBadge = nav.querySelector('[data-mobile-chat-badge]');
    const unreadCount = Object.values(chatUnread).reduce((sum, count) => sum + count, 0);
    if (chatBadge) {
      chatBadge.hidden = unreadCount === 0;
      chatBadge.textContent = String(unreadCount > 99 ? '99+' : unreadCount);
    }
    const callBadge = nav.querySelector('[data-mobile-call-badge]');
    if (callBadge) {
      const ringing = directCalls.some((item) => item.incoming && item.status === 'ringing');
      callBadge.hidden = !ringing;
      callBadge.textContent = ringing ? '!' : '';
    }
    const active = mobileMapVisible ? 'map' : tab;
    for (const button of nav.querySelectorAll('button')) {
      const selected = button.dataset.mobileTab === active || (button.hasAttribute('data-mobile-call') && active === 'call');
      if (selected) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    $('#app').dataset.activeTab = mobileMapVisible ? 'map' : tab;
    $('#app').dataset.chatView = activeChatView;
    if (photos && !S.settings.photosEnabled && tab === 'photos') selectTab('lage');
    if (!canCall && tab === 'call') selectTab('lage');
  }
  function selectTab(name) {
    if (name === 'map') {
      mobileMapVisible = true;
      updateMobileGameNav();
      requestAnimationFrame(() => map?.invalidateSize());
      return;
    }
    mobileMapVisible = false;
    if (name === 'photos' && S && !S.settings.photosEnabled) name = 'lage';
    tab = name;
    for (const b of document.querySelectorAll('.dock > .tabs button')) {
      const on = b.dataset.tab === name;
      b.setAttribute('aria-selected', String(on));
      $(`#tab-${b.dataset.tab}`).hidden = !on;
    }
    updateMobileGameNav();
    if (name === 'lage') requestAnimationFrame(() => map?.invalidateSize());
    if (name === 'photos') { photoSig = ''; if (S) renderPhotos(); }
    if (name === 'chat' && S) { clearChatUnread(activeChatView); renderChat(true); }
    if (name === 'call') updateCallCard();
  }

  if (TOKEN) startApp();
  else if (account.token()) {
    // Mit dem Account schon in diesem Spiel (z. B. in der App beigetreten) oder vergangenes Spiel aus dem Spielverlauf
    api(`/api/g/${CODE}/state`, { token: account.token() })
      .then(() => { TOKEN = account.token(); startApp(); })
      .catch(() => showJoin());
  } else showJoin();
})();
