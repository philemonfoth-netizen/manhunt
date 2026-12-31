// Schneller Test der Funktionen aus Version 2.1 (ohne Wartezeiten). Aufruf: node test/features.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import crypto from 'node:crypto';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3800 + Math.floor(Math.random() * 90);
const B = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'manhunt-feat-'));
let LOG = '', srv = null;
function start(extraEnv = {}) {
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server.js')], {
    env: { ...process.env, PUSH_ALLOW_HTTP: '1', ADMIN_PASSWORD: 'test', DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1', SMTP_HOST: '', VPN_CHECK: 'off', OVERPASS_URL: 'http://127.0.0.1:1/none', ...extraEnv },
  });
  srv.stdout.on('data', (d) => { LOG += d; });
  srv.stderr.on('data', (d) => { LOG += d; });
  return new Promise((r) => { const t = setInterval(() => { if (LOG.includes('läuft auf')) { clearInterval(t); r(); } }, 50); });
}
async function stop() { const p = new Promise((r) => srv.once('exit', r)); srv.kill('SIGTERM'); await p; LOG = LOG.replace(/läuft auf/g, 'lief auf'); }
process.on('exit', () => { try { srv.kill(); } catch {} fs.rmSync(DATA, { recursive: true, force: true }); });

let fails = 0;
const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(p, { method, body, token, acc, headers = {}, raw } = {}) {
  const h = { ...headers }; if (token) h['x-token'] = token; if (acc) h['x-account'] = acc;
  let payload;
  if (Buffer.isBuffer(body)) { payload = body; h['content-type'] ||= 'image/jpeg'; }
  else if (body !== undefined) { payload = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const r = await fetch(B + p, { method: method || (body !== undefined ? 'POST' : 'GET'), headers: h, body: payload });
  if (raw) return r;
  let j = {}; try { j = await r.json(); } catch {}
  return { http: r.status, ...j };
}
async function uploadExtension(token, files) {
  const form = new FormData();
  for (const [filePath, contents] of files) {
    form.append('path', filePath);
    form.append('file', new Blob([contents]), path.basename(filePath));
  }
  const response = await fetch(`${B}/api/admin/extensions`, { method: 'POST', headers: { 'x-token': token }, body: form });
  let data = {}; try { data = await response.json(); } catch {}
  return { http: response.status, ...data };
}
const code = (email) => { const t = LOG.split(`Mail an ${email}`); return t[t.length - 1].match(/\b(\d{6})\b/)[1]; };
async function account(name, adminKey) {
  await api('/api/auth/register', { body: { username: name, email: `${name.toLowerCase()}@x.de`, password: 'geheim123', adminKey, acceptPrivacy: true } });
  await sleep(100);
  return api('/api/auth/verify', { body: { login: name, code: code(`${name.toLowerCase()}@x.de`) } });
}
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(300, 1)]);

await start();
const admin = await account('ProfImpossible', 'test');
const T = admin.adminToken;
const A = {}; for (const n of ['Rita', 'Rolf', 'Hans', 'Zoe', 'Alex']) A[n] = await account(n);

let r;
console.log('Web-Erweiterungen');
r = await api('/api/admin/extensions', { token: A.Rita.token });
ok(r.http === 403, 'Nur Server-Admins können Erweiterungen verwalten');
const plugin = await uploadExtension(T, [
  ['probe/manifest.json', JSON.stringify({ id: 'probe-plugin', name: 'Probe', version: '1', entry: 'main.js', style: 'style.css' })],
  ['probe/main.js', "window.ManhuntPlugins.register('probe-plugin', { activate(api) { return () => {}; } });"],
  ['probe/style.css', '.probe { color: red; }'],
]);
ok(plugin.http === 201 && plugin.extension.id === 'probe-plugin', 'Admin kann eine Plugin-Erweiterung aus einem Ordner installieren');
const publicPlugins = await api('/api/extensions');
ok(publicPlugins.extensions.some((extension) => extension.id === 'probe-plugin' && extension.style === 'style.css'),
  'Installierte Erweiterung wird für laufende Webspiele ausgeliefert');
let pluginFile = await fetch(`${B}/extensions/probe-plugin/main.js`);
ok(pluginFile.status === 200 && (await pluginFile.text()).includes('ManhuntPlugins.register'), 'Plugin-JavaScript ist aus dem Spielclient erreichbar');
const invalidPlugin = await uploadExtension(T, [['bad/manifest.json', '{"id":"../bad"}'], ['bad/main.js', 'alert(1)']]);
ok(invalidPlugin.http === 400, 'Ungültige Plugin-IDs werden beim Upload abgelehnt');

console.log('Headquarter-Hunter ohne Standortfreigabe');
const ghq = await api('/api/admin/games', { token: T, body: { name: 'Headquarter-Test', settings: { questsEnabled: false, pickupsEnabled: false } } });
const hqRunner = await api(`/api/g/${ghq.code}/join`, { acc: A.Rita.token, body: { role: 'runner' } });
const hqHunter = await api(`/api/g/${ghq.code}/join`, { acc: A.Hans.token, body: { role: 'hunter' } });
r = await api(`/api/admin/games/${ghq.code}`, { method: 'PATCH', token: T, body: { settings: { ...ghq.settings, headquartersHunterId: hqHunter.id } } });
ok(r.settings.headquartersHunterId === hqHunter.id && r.hunterPlayers.some((player) => player.id === hqHunter.id),
  'Spielleitung kann in den Einstellungen einen beigetretenen Hunter als Headquarter wählen');
r = await api(`/api/admin/games/${ghq.code}`, { method: 'PATCH', token: T, body: { settings: { ...r.settings, headquartersHunterId: hqRunner.id } } });
ok(r.http === 400, 'Runner können nicht als Headquarter-Hunter ausgewählt werden');
await api(`/api/admin/games/${ghq.code}/start`, { token: T, body: {} });
r = await api(`/api/g/${ghq.code}/location`, { token: hqHunter.token, body: { lat: 52.5, lng: 13.4, acc: 5 } });
ok(r.http === 409 && /Headquarter-Hunter/.test(r.error), 'Server nimmt für den Headquarter-Hunter keine Standort-Pings an');
r = await api(`/api/g/${ghq.code}/locations`, { token: hqHunter.token, body: { points: [{ lat: 52.5, lng: 13.4, acc: 5, ts: Date.now() }] } });
ok(r.http === 409, 'Server nimmt auch keinen nachgereichten Wegverlauf des Headquarter-Hunters an');
ok(!(await api(`/api/g/${ghq.code}/state`, { token: hqRunner.token })).players.find((player) => player.id === hqHunter.id).loc,
  'Headquarter-Hunter wird ohne Standort auf der Karte dargestellt');
await stop(); await start();
ok((await api('/api/extensions')).extensions.some((extension) => extension.id === 'probe-plugin'),
  'Installierte Erweiterungen bleiben nach einem Serverneustart verfügbar');
r = await api('/api/admin/extensions/probe-plugin', { method: 'DELETE', token: T });
ok(r.http === 200 && !(await api('/api/extensions')).extensions.some((extension) => extension.id === 'probe-plugin'),
  'Admin kann Erweiterungen entfernen und sie werden nicht länger ausgeliefert');

console.log('SQLite + Neustart');
let g = await api('/api/admin/games', { token: T, body: { name: 'Feat', settings: {
  locationIntervalSec: 10, spectatorDelaySec: 60, questsEnabled: false, pickupsEnabled: false,
  recordTrail: true, hunterCallEnabled: true,
  zoneEnabled: true, zonePolygon: [{ lat: 52.4, lng: 13.3 }, { lat: 52.4, lng: 13.5 }, { lat: 52.6, lng: 13.4 }],
  abilities: { freeze: { start: 2, cooldownSec: 60 }, radar: { start: 1 } },
} } });
const C = g.code;
const R = await api(`/api/g/${C}/join`, { acc: A.Rita.token, body: { role: 'runner' } });
const R2 = await api(`/api/g/${C}/join`, { acc: A.Rolf.token, body: { role: 'runner' } });
const H = await api(`/api/g/${C}/join`, { acc: A.Hans.token, body: { role: 'hunter' } });
const H2 = await api(`/api/g/${C}/join`, { acc: A.Alex.token, body: { role: 'hunter' } });
const S = await api(`/api/g/${C}/join`, { acc: A.Zoe.token, body: { role: 'spectator' } });
ok(S.role === 'spectator', 'Zuschauer kann beitreten');
let marks = await api(`/api/g/${C}/state`, { token: H.token });
ok(marks.self.role === 'hunter' && marks.drawings.length === 0, 'Hunter sehen den gemeinsamen privaten Kartenbereich');
ok((await api(`/api/g/${C}/state`, { token: R.token })).drawings.length === 0, 'Runner erhalten keine privaten Hunter-Kartenmarkierungen');
let mark = await api(`/api/g/${C}/drawings`, { token: H.token, body: { type: 'point', lat: 52.5, lng: 13.4 } });
ok(mark.http === 201 && mark.type === 'point', 'Hunter können einen Kartenpunkt einzeichnen');
mark = await api(`/api/g/${C}/drawings`, { token: H.token, body: { type: 'square', lat: 52.5, lng: 13.4, sizeM: 150 } });
ok(mark.http === 201 && mark.type === 'square', 'Hunter können ein Quadrat einzeichnen');
let movedMark = await api(`/api/g/${C}/drawings/${mark.id}`, { method: 'PATCH', token: H.token, body: { lat: 52.51, lng: 13.41, sizeM: 250 } });
ok(movedMark.lat === 52.51 && movedMark.sizeM === 250, 'Hunter können Formen verschieben und skalieren');
mark = await api(`/api/g/${C}/drawings`, { token: H.token, body: { type: 'freehand', points: [{ lat: 52.49, lng: 13.39 }, { lat: 52.5, lng: 13.4 }] } });
ok(mark.http === 201 && mark.type === 'freehand' && mark.points.length === 2, 'Hunter können Freihandlinien einzeichnen');
mark = await api(`/api/g/${C}/drawings`, { token: H.token, body: {
  type: 'polygon', points: [{ lat: 52.49, lng: 13.39 }, { lat: 52.5, lng: 13.4 }, { lat: 52.51, lng: 13.39 }],
  color: '#2277cc', label: 'Sammelbereich',
} });
ok(mark.http === 201 && mark.type === 'polygon' && mark.color === '#2277cc' && mark.label === 'Sammelbereich',
  'Hunter können Polygone mit eigener Farbe und Beschriftung einzeichnen');
mark = await api(`/api/g/${C}/drawings/${mark.id}`, { method: 'PATCH', token: H.token, body: {
  points: [{ lat: 52.49, lng: 13.39 }, { lat: 52.5, lng: 13.4 }, { lat: 52.51, lng: 13.39 }, { lat: 52.52, lng: 13.4 }],
  color: '#33aa55',
} });
ok(mark.type === 'polygon' && mark.points.length === 4 && mark.color === '#33aa55', 'Polygonpunkte und Farbe lassen sich nach dem Einzeichnen anpassen');
ok((await api(`/api/g/${C}/drawings`, { token: R.token, body: { type: 'circle', lat: 52.5, lng: 13.4, sizeM: 100 } })).http === 403, 'Runner dürfen keine Hunter-Kartenmarkierungen anlegen');
marks = await api(`/api/g/${C}/state`, { token: H.token });
ok(marks.drawings.length === 4, 'Markierungen werden dem Hunter-Team angezeigt');
marks = await api(`/api/g/${C}/state`, { token: T });
ok(marks.drawings.length === 4, 'Spielleitung sieht die Hunter-Kartenmarkierungen');
marks = await api(`/api/g/${C}/state`, { token: S.token });
ok(marks.drawings.length === 0, 'Zuschauer erhalten keine privaten Hunter-Kartenmarkierungen');
const allMark = await api(`/api/g/${C}/drawings`, { token: T, body: { type: 'point', lat: 52.51, lng: 13.41, visibility: 'all' } });
const hunterMark = await api(`/api/g/${C}/drawings`, { token: T, body: { type: 'circle', lat: 52.51, lng: 13.41, sizeM: 100, visibility: 'hunter' } });
const runnerMark = await api(`/api/g/${C}/drawings`, { token: T, body: { type: 'square', lat: 52.51, lng: 13.41, sizeM: 100, visibility: 'runner' } });
ok(allMark.visibility === 'all' && hunterMark.visibility === 'hunter' && runnerMark.visibility === 'runner', 'Spielleitung kann die Sichtbarkeit pro Kartenmarkierung festlegen');
ok((await api(`/api/g/${C}/drawings/${allMark.id}`, { method: 'PATCH', token: H.token, body: { lat: 52.52, lng: 13.42 } })).http === 403, 'Hunter können Admin-Markierungen nicht bearbeiten');
ok((await api(`/api/g/${C}/drawings/${allMark.id}`, { method: 'DELETE', token: H.token })).http === 403, 'Hunter können Admin-Markierungen nicht entfernen');
marks = await api(`/api/g/${C}/state`, { token: H.token });
ok(marks.drawings.length === 6 && marks.drawings.some((drawing) => drawing.id === allMark.id)
  && marks.drawings.some((drawing) => drawing.id === hunterMark.id)
  && !marks.drawings.some((drawing) => drawing.id === runnerMark.id), 'Hunter sehen allgemeine und für Hunter bestimmte Markierungen');
marks = await api(`/api/g/${C}/state`, { token: R.token });
ok(marks.drawings.length === 2 && marks.drawings.some((drawing) => drawing.id === allMark.id)
  && marks.drawings.some((drawing) => drawing.id === runnerMark.id)
  && !marks.drawings.some((drawing) => drawing.id === hunterMark.id), 'Runner sehen allgemeine und für Runner bestimmte Markierungen');
marks = await api(`/api/g/${C}/state`, { token: S.token });
ok(marks.drawings.length === 1 && marks.drawings[0].id === allMark.id, 'Zuschauer sehen allgemeine, aber keine Team-Markierungen');
marks = await api(`/api/g/${C}/state`, { token: T });
ok(marks.drawings.length === 7, 'Spielleitung sieht Markierungen aller Sichtbarkeiten');
mark = await api(`/api/g/${C}/drawings`, { token: H.token, body: {
  type: 'text', lat: 52.51, lng: 13.41, color: '#2277cc', text: 'Sammelpunkt A',
} });
ok(mark.http === 201 && mark.type === 'text' && mark.text === 'Sammelpunkt A' && mark.visibility === 'hunter',
  'Hunter können farbige Texte auf der Karte platzieren');
mark = await api(`/api/g/${C}/drawings/${mark.id}`, { method: 'PATCH', token: H.token, body: { text: 'Sammelpunkt B' } });
ok(mark.text === 'Sammelpunkt B', 'Kartentexte lassen sich bearbeiten');
ok((await api(`/api/g/${C}/state`, { token: H.token })).drawings.some((drawing) => drawing.type === 'text' && drawing.text === 'Sammelpunkt B'),
  'Kartentext wird für berechtigte Spieler auf der Karte bereitgestellt');
ok((await api(`/api/g/${C}/drawings`, { token: H.token, body: { type: 'text', lat: 52.5, lng: 13.4, text: '' } })).http === 400,
  'Leere Kartentexte werden abgelehnt');
await api(`/api/admin/games/${C}/start`, { token: T, body: {} });
await api(`/api/g/${C}/location`, { token: R.token, body: { lat: 52.501, lng: 13.401, acc: 6 } });
await api(`/api/g/${C}/location`, { token: H.token, body: { lat: 52.502, lng: 13.402, acc: 6 } });
let privateMsg = await api(`/api/g/${C}/private-chat`, { token: R.token, body: { text: 'Bitte Rückruf' } });
ok(privateMsg.http === 201, 'Spieler kann privat an die Spielleitung schreiben');
let privateState = await api(`/api/g/${C}/state`, { token: T });
const incomingPrivate = privateState.privateMessages.find((message) => message.playerId === R.id && message.text === 'Bitte Rückruf');
ok(privateState.privateMessages.some((message) => message.playerId === R.id && message.text === 'Bitte Rückruf'
  && message.position?.lat === 52.501 && message.playerName === 'Rita'), 'Spielleitung sieht private Spielernachricht samt Kartenposition und Absenderzuordnung');
ok(incomingPrivate.receipt === undefined && !('audience' in incomingPrivate) && !('readBy' in incomingPrivate),
  'Private Empfangsdaten bleiben für Nicht-Absender verborgen');
await api(`/api/g/${C}/chat/receipts`, { method: 'POST', token: T, body: { deliveredPrivate: [incomingPrivate.id] } });
await api(`/api/g/${C}/chat/receipts`, { method: 'POST', token: T, body: { readPrivate: [incomingPrivate.id] } });
privateState = await api(`/api/g/${C}/state`, { token: R.token });
ok(privateState.privateMessages.find((message) => message.id === incomingPrivate.id).receipt?.read === 1
  && privateState.privateMessages.find((message) => message.id === incomingPrivate.id).receipt.readAt > 0,
  'Private Nachricht zeigt Zustellung und Lesen durch die Spielleitung');
privateState = await api(`/api/g/${C}/state`, { token: R2.token });
ok(!privateState.privateMessages.some((message) => message.playerId === R.id || message.position), 'Andere Spieler sehen weder private Nachrichten noch deren Kartenpositionen');
ok((await api(`/api/g/${C}/private-chat`, { token: T, body: { playerId: R.id, text: 'Ich melde mich' } })).http === 201, 'Spielleitung kann privat auf einen Spieler antworten');
ok((await api(`/api/g/${C}/private-chat`, { token: T, body: { playerId: R.id, text: 'Unbefugt', senderRole: 'hunter' } })).http === 201
  && (await api(`/api/g/${C}/state`, { token: T })).privateMessages.some((message) => message.text === 'Unbefugt' && message.senderRole === 'admin'), 'Server ignoriert vom Client vorgetäuschte Rollen und nutzt Admin-Absender');
privateState = await api(`/api/g/${C}/state`, { token: R.token });
const reply = privateState.privateMessages.find((message) => message.text === 'Ich melde mich');
await api(`/api/g/${C}/chat/receipts`, { method: 'POST', token: R.token, body: { deliveredPrivate: [reply.id], readPrivate: [reply.id] } });
privateState = await api(`/api/g/${C}/state`, { token: T });
ok(privateState.privateMessages.find((message) => message.id === reply.id).receipt?.read === 1,
  'Spielleitung sieht den Lesestatus einer privaten Antwort');
const privateVoiceUpload = await api(`/api/g/${C}/private-chat/voice?dur=2&playerId=${encodeURIComponent(R.id)}`, {
  token: T, body: Buffer.alloc(4000, 9), headers: { 'content-type': 'audio/mp4' },
});
ok(privateVoiceUpload.http === 201, 'Spielleitung kann eine Sprachnachricht privat an einen Spieler senden');
privateState = await api(`/api/g/${C}/state`, { token: R.token });
const privateVoiceMessage = privateState.privateMessages.find((message) => message.voice?.id === privateVoiceUpload.id);
ok(privateVoiceMessage?.senderRole === 'admin' && privateVoiceMessage.voice.dur === 2, 'Spieler erhält private Sprachnachricht mit Absender und Dauer');
let privateVoiceResponse = await api(`/api/g/${C}/chat/voice/${privateVoiceUpload.id}`, { token: R2.token, raw: true });
ok(privateVoiceResponse.status === 404, 'Andere Spieler können private Sprachnachrichten nicht abrufen');
privateVoiceResponse = await api(`/api/g/${C}/chat/voice/${privateVoiceUpload.id}`, { token: R.token, raw: true });
ok(privateVoiceResponse.status === 200, 'Adressierter Spieler kann private Sprachnachricht abspielen');
ok((await api(`/api/g/${C}/chat`, { token: T, body: { text: 'Runner-Ansage', channel: 'runner' } })).http === 201, 'Spielleitung kann in den Runner-Chat schreiben');
ok((await api(`/api/g/${C}/chat`, { token: T, body: { text: 'Hunter-Ansage', channel: 'hunter' } })).http === 201, 'Spielleitung kann in den Hunter-Chat schreiben');
ok((await api(`/api/g/${C}/chat`, { token: T, body: { text: 'Ansage an alle', channel: 'all' } })).http === 201, 'Spielleitung kann in den Chat für alle schreiben');
const adminChatState = await api(`/api/g/${C}/state`, { token: T });
ok(['Runner-Chat', 'Hunter-Chat', 'Alle-Chat'].every((source) => adminChatState.chat.some((message) => message.sourceLabel === source))
  && adminChatState.chat.filter((message) => message.senderRole === 'admin').length === 3, 'Spielleitung liest alle Teamkanäle live mit eindeutiger Chat-Herkunft');
const runnerAnnouncement = adminChatState.chat.find((message) => message.text === 'Runner-Ansage');
ok(runnerAnnouncement.receipt?.total === 2 && runnerAnnouncement.receipt.delivered === 0,
  'Gruppennachrichten erfassen die Empfänger zum Versandzeitpunkt');
await api(`/api/g/${C}/chat/receipts`, { method: 'POST', token: R.token, body: { deliveredChat: [runnerAnnouncement.id] } });
await api(`/api/g/${C}/chat/receipts`, { method: 'POST', token: R2.token, body: { readChat: [runnerAnnouncement.id] } });
await api(`/api/g/${C}/chat/receipts`, { method: 'POST', token: H.token, body: { readChat: [runnerAnnouncement.id] } });
const updatedAdminChat = await api(`/api/g/${C}/state`, { token: T });
const runnerReceipt = updatedAdminChat.chat.find((message) => message.id === runnerAnnouncement.id).receipt;
ok(runnerReceipt.delivered === 2 && runnerReceipt.read === 1 && runnerReceipt.total === 2 && runnerReceipt.readAt > 0,
  'Gruppenstatus zählt Zustellung und Lesen nur bei vorgesehenen Empfängern');
ok((await api(`/api/g/${C}/state`, { token: H.token })).chat.some((message) => message.text === 'Hunter-Ansage')
  && !(await api(`/api/g/${C}/state`, { token: H.token })).chat.some((message) => message.text === 'Runner-Ansage'), 'Admin-Teamnachrichten erreichen nur den ausgewählten Teamchat');
ok((await api(`/api/g/${C}/state`, { token: R.token })).chat.some((message) => message.text === 'Ansage an alle')
  && (await api(`/api/g/${C}/state`, { token: R2.token })).chat.some((message) => message.text === 'Ansage an alle'), 'Admin-Nachricht an alle erreicht Spieler auch bei deaktiviertem Alle-Chat');
const adminVoiceUpload = await api(`/api/g/${C}/chat/voice?dur=2&channel=all`, {
  token: T, body: Buffer.alloc(4000, 8), headers: { 'content-type': 'audio/mp4' },
});
ok(adminVoiceUpload.http === 201, 'Spielleitung kann Sprachnachrichten in Team- und Alle-Chats senden');
privateState = await api(`/api/g/${C}/state`, { token: R.token });
ok(privateState.chat.some((message) => message.voice?.id === adminVoiceUpload.id && message.senderRole === 'admin'),
  'Runner erhält Sprachnachricht der Spielleitung im Alle-Chat');

console.log('Spielmodi: Gefängnis und Mission');
const jail = await api('/api/admin/games', { token: T, body: { name: 'Gefängnis-Test', settings: {
  gameMode: 'prison', locationIntervalSec: 10, prisonRescueSeconds: 10, prisonRescueLiveEnabled: true,
  prisonRescueLiveDelaySec: 0, prisonPolygon: [{ lat: 52.48, lng: 13.39 }, { lat: 52.49, lng: 13.39 }, { lat: 52.49, lng: 13.41 }, { lat: 52.48, lng: 13.41 }],
} } });
const JR = await api(`/api/g/${jail.code}/join`, { acc: A.Rolf.token, body: { role: 'runner' } });
const JH = await api(`/api/g/${jail.code}/join`, { acc: A.Hans.token, body: { role: 'hunter' } });
const JHELP = await api(`/api/g/${jail.code}/join`, { acc: A.Zoe.token, body: { role: 'runner' } });
await api(`/api/admin/games/${jail.code}/start`, { token: T, body: {} });
await sleep(8100);
await api(`/api/g/${jail.code}/location`, { token: JH.token, body: { lat: 52.51, lng: 13.4, acc: 5 } });
await sleep(8100);
ok((await api(`/api/g/${jail.code}/location`, { token: JH.token, body: { lat: 52.485, lng: 13.4, acc: 5 } })).http === 409,
  'Hunter-Standorte im Gefängnisbereich werden serverseitig abgelehnt');
await api(`/api/g/${jail.code}/caught`, { token: T, body: { playerId: JR.id, caught: true } });
ok((await api(`/api/g/${jail.code}/caught`, { token: T, body: { playerId: JR.id, caught: false } })).http === 409,
  'Spielleitung kann Gefangene im Gefängnis-Modus nicht per Knopfdruck freilassen');
await api(`/api/g/${jail.code}/location`, { token: JR.token, body: { lat: 52.485, lng: 13.4, acc: 5 } });
ok((await api(`/api/g/${jail.code}/state`, { token: JH.token })).players.find((player) => player.id === JR.id).loc === null
  && (await api(`/api/g/${jail.code}/state`, { token: JR.token })).players.find((player) => player.id === JR.id).loc.lat === 52.485,
  'Gefangener Runner kann zum Gefängnis navigieren, ohne seine Position an Hunter preiszugeben');
await api(`/api/g/${jail.code}/location`, { token: JHELP.token, body: { lat: 52.485, lng: 13.4, acc: 5 } });
ok((await api(`/api/g/${jail.code}/state`, { token: JH.token })).hunterAlerts.some((alert) => alert.kind === 'rescue'),
  'Befreiungsversuch löst einen Hunter-Alarm aus');
await sleep(10100);
await api(`/api/g/${jail.code}/location`, { token: JHELP.token, body: { lat: 52.485, lng: 13.4, acc: 5 } });
ok(!(await api(`/api/g/${jail.code}/state`, { token: JR.token })).self.caught, 'Runner wird nach konstanter Aufenthaltszeit im Gefängnis befreit');
const missionGame = await api('/api/admin/games', { token: T, body: { name: 'Mission-Test', settings: {
  gameMode: 'mission', missions: [
    { title: 'Geheime Aufgabe', description: 'Hole den Umschlag', alarmAfterMin: 0, enabled: true },
    { title: 'Zweite Aufgabe', description: 'Finde die Karte', alarmAfterMin: 0, enabled: true },
  ], missionLocations: [
    { name: 'Park', lat: 52.52, lng: 13.42, radiusM: 100 }, { name: 'Brücke', lat: 52.53, lng: 13.43, radiusM: 100 },
  ],
} } });
const MR = await api(`/api/g/${missionGame.code}/join`, { acc: A.Rolf.token, body: { role: 'runner' } });
const MH = await api(`/api/g/${missionGame.code}/join`, { acc: A.Hans.token, body: { role: 'hunter' } });
await api(`/api/admin/games/${missionGame.code}/start`, { token: T, body: {} });
const runnerMission = await api(`/api/g/${missionGame.code}/state`, { token: MR.token });
const hunterMission = await api(`/api/g/${missionGame.code}/state`, { token: MH.token });
ok(['Geheime Aufgabe', 'Zweite Aufgabe'].includes(runnerMission.gameplay.mission.title)
  && ['Park', 'Brücke'].includes(runnerMission.gameplay.mission.location.name),
  'Mission und Standort werden unabhängig aus den gemeinsamen Listen ausgelost');
ok(!hunterMission.gameplay.mission.title && !hunterMission.gameplay.mission.location
  && hunterMission.gameplay.mission.possibleLocations.length === 2
  && hunterMission.gameplay.mission.possibleLocations.some((site) => site.name === runnerMission.gameplay.mission.location.name)
  && hunterMission.settings.missions.length === 0,
  'Hunter sehen alle gemeinsamen Missionsstandorte, aber weder Mission noch ausgelosten Standort');
await api(`/api/g/${missionGame.code}/location`, { token: MR.token, body: {
  lat: runnerMission.gameplay.mission.location.lat, lng: runnerMission.gameplay.mission.location.lng, acc: 5,
} });
ok((await api(`/api/g/${missionGame.code}/mission/complete`, { method: 'POST', token: MR.token, body: {} })).http === 200
  && (await api(`/api/g/${missionGame.code}/state`, { token: T })).game.status === 'ended',
  'Runner können die am Standort serverseitig geprüfte Mission erfüllen und gewinnen');

const directCall = await api(`/api/g/${C}/call/direct`, { token: H.token, body: { targetId: H2.id } });
ok(directCall.http === 201, 'Hunter kann einen separaten Einzelanruf starten');
const incomingDirect = await api(`/api/g/${C}/call/direct`, { token: H2.token });
ok(incomingDirect.calls.some((call) => call.id === directCall.id && call.incoming && call.status === 'ringing'),
  'Angerufener Hunter sieht den Einzelanruf und kann ihn annehmen');
ok((await api(`/api/g/${C}/call/direct`, { token: R.token, body: { targetId: H2.id } })).http === 403,
  'Runner dürfen keine Hunter-Einzelanrufe starten');
await api(`/api/g/${C}/call/direct/${directCall.id}/accept`, { method: 'POST', token: H2.token, body: {} });
const directRoom = await api(`/api/g/${C}/call/direct/${directCall.id}`, { token: H.token });
ok(directRoom.participants.some((member) => member.id === H.id) && directRoom.participants.some((member) => member.id === H2.id),
  'Angenommener Einzelanruf verbindet genau die beiden Hunter');
await api(`/api/g/${C}/call/direct/${directCall.id}`, { token: H2.token });
ok((await api(`/api/g/${C}/call/direct/${directCall.id}/signal`, { method: 'POST', token: H.token, body: {
  targetId: H2.id, type: 'offer', data: { type: 'offer', sdp: 'test' },
} })).http === 201, 'WebRTC-Signalisierung wird innerhalb des Einzelanrufs weitergeleitet');
const directSignal = await api(`/api/g/${C}/call/direct/${directCall.id}`, { token: H2.token });
ok(directSignal.signals.some((signal) => signal.senderId === H.id), 'Empfänger erhält die Einzelanruf-Signalisierung');
await api(`/api/g/${C}/call/direct/${directCall.id}/leave`, { method: 'POST', token: H.token, body: {} });
ok((await api(`/api/g/${C}/call/direct/${directCall.id}`, { token: H2.token })).http === 409,
  'Einzelanruf endet für beide, sobald ein Teilnehmer auflegt');

const callAdmin = await api(`/api/g/${C}/call`, { token: T });
const callHunter = await api(`/api/g/${C}/call`, { token: H.token });
ok(callAdmin.http === 200 && callAdmin.iceServers.some((server) => server.urls), 'Spielleitung kann dem Hunter-Anruf als Zuhörer mit ICE-Konfiguration beitreten');
ok(callHunter.participants.some((member) => member.role === 'hunter') && callHunter.participants.some((member) => member.role === 'admin'), 'Hunter-Anruf zeigt Hunter und zuhörende Spielleitung');
ok((await api(`/api/g/${C}/call`, { token: R.token })).http === 403, 'Runner dürfen dem Hunter-Anruf nicht beitreten');
ok((await api(`/api/g/${C}/call/mute`, { method: 'POST', token: T, body: { muted: true } })).http === 403, 'Spielleitung kann das Hunter-Mikrofon nicht schalten');
ok((await api(`/api/g/${C}/call/mute`, { method: 'POST', token: H.token, body: { muted: true } })).muted === true, 'Hunter kann sich im Anruf stummschalten');
ok((await api(`/api/g/${C}/call`, { token: T })).participants.some((member) => member.id === H.id && member.muted === true), 'Stummschaltung wird für alle Call-Teilnehmer aktualisiert');
ok((await api(`/api/g/${C}/call/signal`, { method: 'POST', token: H.token, body: {
  targetId: callAdmin.selfId, type: 'offer', data: { type: 'offer', sdp: 'test' },
} })).http === 201, 'Hunter können WebRTC-Angebote an Call-Teilnehmer senden');
const pendingCallSignal = await api(`/api/g/${C}/call`, { token: T });
ok(pendingCallSignal.signals.some((signal) => signal.senderId === callHunter.selfId), 'Anrufteilnehmer erhalten Signalisierung');
await api(`/api/g/${C}/call/signal`, { method: 'POST', token: T, body: {
  targetId: callHunter.selfId, type: 'offer', data: { type: 'offer', sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n' },
} });
const adminOffer = await api(`/api/g/${C}/call`, { token: H.token });
ok(adminOffer.signals.some((signal) => signal.senderId === callAdmin.selfId && /a=recvonly/.test(signal.data.sdp) && !/a=sendrecv/.test(signal.data.sdp)), 'Spielleitung kann technisch nur empfangen, nicht sprechen');
await api(`/api/g/${C}/call/leave`, { method: 'POST', token: H.token });
ok((await api(`/api/g/${C}/call/mute`, { method: 'POST', token: H.token, body: { muted: false } })).http === 409, 'Nicht verbundene Hunter können keinen Call-Mute setzen');
ok(!(await api(`/api/g/${C}/call`, { token: T })).participants.some((member) => member.id === callHunter.selfId), 'Teilnehmer kann den Anruf verlassen');
await api(`/api/g/${C}/call/leave`, { method: 'POST', token: T });
const zoneUpdate = await api(`/api/g/${C}/zone`, { method: 'PATCH', token: T, body: {
  zonePolygon: [{ lat: 52.39, lng: 13.3 }, { lat: 52.4, lng: 13.5 }, { lat: 52.6, lng: 13.4 }],
} });
ok(zoneUpdate.ok && zoneUpdate.zonePolygon[0].lat === 52.39, 'Spielleitung kann das Spielfeld während des laufenden Spiels aktualisieren');
ok((await api(`/api/g/${C}/zone`, { method: 'PATCH', token: H.token, body: { zonePolygon: [] } })).http === 403, 'Nur die Spielleitung darf das Live-Spielfeld anpassen');
ok((await api(`/api/g/${C}/zone`, { method: 'PATCH', token: T, body: { zonePolygon: [{ lat: 52, lng: 13 }, { lat: 53, lng: 14 }] } })).http === 400, 'Ungültige Polygonanzahl wird beim Ändern der Live-Spielzone abgelehnt');
await api(`/api/g/${C}/location`, { token: R.token, body: { lat: 52.5, lng: 13.4, acc: 6 } });
await stop(); await start();
let st = await api(`/api/g/${C}/state`, { token: R.token });
ok(st.game.status === 'running' && st.players.find((p) => p.name === 'Rita').loc?.lat === 52.5, 'Spiel und Position überleben einen Neustart');
ok(st.settings.zonePolygon.length === 3 && !st.players.find((p) => p.name === 'Rita').outside, 'Gezeichneter Spielbereich wird gespeichert und für Runner ausgewertet');
ok(st.settings.recordTrail === true, 'Wegerfassungseinstellung wird gespeichert');
marks = await api(`/api/g/${C}/state`, { token: H.token });
ok(marks.drawings.length === 7 && marks.drawings.some((drawing) => drawing.label === 'Sammelbereich' && drawing.color === '#33aa55')
  && marks.drawings.some((drawing) => drawing.type === 'text' && drawing.text === 'Sammelpunkt B'),
  'Hunter-Kartenmarkierungen einschließlich Polygonfarbe überleben einen Neustart und bleiben gefiltert');
ok(fs.existsSync(path.join(DATA, 'manhunt.sqlite')), 'Datenbank-Datei manhunt.sqlite angelegt');

console.log('Offline-Positionen nachreichen');
const now = st.now;
r = await api(`/api/g/${C}/locations`, { token: R.token, body: { points: [
  { lat: 52.5001, lng: 13.4, acc: 5, ts: now + 1000 }, { lat: 52.5002, lng: 13.4, acc: 5, ts: now + 2000 }, { lat: 52.5003, lng: 13.4, acc: 5, ts: now - 60 * 60000 },
] } });
ok(r.accepted === 2, `2 von 3 Punkten angenommen (zu alter verworfen): ${r.accepted}`);
st = await api(`/api/g/${C}/state`, { token: T });
ok(st.players.find((p) => p.name === 'Rita').trail.length === 3, 'Route enthält die nachgereichten Punkte');
const speedState = await api(`/api/g/${C}/state`, { token: H.token });
const speedRunner = speedState.players.find((p) => p.name === 'Rita');
ok(speedRunner.loc.speedKmh > 0 && speedRunner.trail[2][3] > 0, 'Runner-Geschwindigkeit wird für Position und Wegpunkte berechnet');
await api(`/api/g/${C}/locations`, { token: H.token, body: { points: [
  { lat: 52.5021, lng: 13.402, acc: 5, ts: now + 1000 }, { lat: 52.5022, lng: 13.402, acc: 5, ts: now + 2000 },
] } });
const adminSpeedState = await api(`/api/g/${C}/state`, { token: T });
ok(adminSpeedState.players.find((p) => p.name === 'Hans').loc.speedKmh > 0, 'Spielleitung erhält auch die aktuelle Geschwindigkeit der Hunter für den Hover-Tooltip');
r = await api(`/api/g/${C}/ability`, { token: H.token, body: { key: 'radar' } });
ok(r.ok, 'Hunter kann Radar für Live-Positionspings aktivieren');
await api(`/api/g/${C}/location`, { token: R2.token, body: { lat: 52.501, lng: 13.402, acc: 5 } });
const liveAdminState = await api(`/api/g/${C}/state`, { token: T });
const liveAdminRunner = liveAdminState.players.find((player) => player.id === R2.id);
ok(liveAdminRunner.trail.some((point) => point[4] === 'radar'), 'Spielleitung sieht jeden Radar-Live-Ping markiert im Verlauf');
await stop(); await start();
const livePersistedState = await api(`/api/g/${C}/state`, { token: T });
ok(livePersistedState.players.find((player) => player.id === R2.id).trail.some((point) => point[4] === 'radar'),
  'Markierungen von Live-Pings bleiben nach einem Serverneustart erhalten');

console.log('Abklingzeit und Freeze-Immunität');
r = await api(`/api/g/${C}/ability`, { token: R.token, body: { key: 'freeze' } });
ok(r.ok, 'Freeze 1 eingesetzt');
r = await api(`/api/g/${C}/ability`, { token: R.token, body: { key: 'freeze' } });
ok(r.http === 409 && /Abklingzeit/.test(r.error), `Freeze 2 sofort danach: Abklingzeit (${r.error})`);
st = await api(`/api/g/${C}/state`, { token: R.token });
ok(st.self.cooldowns.some((c) => c.key === 'freeze'), 'Abklingzeit steht im Zustand');
r = await api(`/api/g/${C}/ability`, { token: R2.token, body: { key: 'freeze' } });
ok(r.http === 409 && /immun/.test(r.error), `Zweiter Runner: Hunter noch immun (${r.error})`);

console.log('Team-Chat und Sprachnachricht');
r = await api(`/api/g/${C}/chat`, { token: R.token, body: { text: 'Treffpunkt am Brunnen' } });
ok(r.ok, 'Runner schreibt im Chat');
r = await api(`/api/g/${C}/chat`, { token: R.token, body: { text: 'Spam' } });
ok(r.http === 429, 'Zu schnelle Nachrichten gebremst');
const audio = Buffer.alloc(4000, 7);
r = await api(`/api/g/${C}/chat/voice?dur=3`, { token: R2.token, body: audio, headers: { 'content-type': 'audio/mp4' } });
ok(r.ok, 'Sprachnachricht hochgeladen');
st = await api(`/api/g/${C}/state`, { token: R.token });
const vmsg = st.chat.find((c) => c.voice);
ok(st.chat.length === 2 && vmsg?.voice.dur === 3, 'Runner sehen Text und Sprachnachricht');
let sh = await api(`/api/g/${C}/state`, { token: H.token });
ok(sh.chat.length === 0, 'Hunter sehen den Runner-Chat nicht');
let resp = await api(`/api/g/${C}/chat/voice/${vmsg.voice.id}`, { token: H.token, raw: true });
ok(resp.status === 404, 'Hunter kann Runner-Sprachnachricht nicht abrufen');
resp = await api(`/api/g/${C}/chat/voice/${vmsg.voice.id}`, { token: R.token, raw: true });
ok(resp.status === 200 && resp.headers.get('content-type') === 'audio/mp4', 'Runner kann sie abspielen');

console.log('Zuschauer');
let ss = await api(`/api/g/${C}/state`, { token: S.token });
ok(ss.self.role === 'spectator' && ss.self.spectatorDelaySec === 60, 'Zuschauer-Zustand mit Verzögerung');
ok(!ss.players.find((p) => p.name === 'Rita').loc || ss.players.find((p) => p.name === 'Rita').loc.ts <= ss.now - 60000, 'Zuschauer sehen keine Positionen jünger als 60 s');
r = await api(`/api/g/${C}/location`, { token: S.token, body: { lat: 52.5, lng: 13.4, acc: 5 } });
ok(r.http === 403, 'Zuschauer können keine Position senden');

console.log('Quest-Foto ablehnen, Fotos');
r = await api(`/api/g/${C}/photo`, { token: R.token, body: jpeg });
st = await api(`/api/g/${C}/state`, { token: T });
r = await api(`/api/admin/games/${C}/rejectphoto`, { token: T, body: { photoId: st.photos[0].id } });
st = await api(`/api/g/${C}/state`, { token: R.token });
ok(st.photos.length === 0 && st.self.inbox.some((m) => m.text.includes('abgelehnt')), 'Foto abgelehnt und entfernt, Spieler informiert');

console.log('Gefangen -> Hunter');
r = await api(`/api/g/${C}/caught`, { token: H.token, body: { playerId: R.id, caught: true } });
ok(r.http === 409, 'Eingefrorener Hans kann nicht fangen');
r = await api(`/api/g/${C}/caught`, { token: T, body: { playerId: R.id, caught: true } });
st = await api(`/api/g/${C}/state`, { token: R.token });
ok(st.self.role === 'hunter' && st.self.converted && st.game.status === 'running', 'Gefangene Rita ist jetzt Hunter, Spiel läuft weiter');
ok(st.self.abilities.some((a) => a.key === 'shield') && !st.self.abilities.some((a) => a.key === 'freeze'), 'Rita hat jetzt die Hunter-Startausstattung (Schild statt Freeze)');
r = await api(`/api/g/${C}/caught`, { token: R.token, body: { playerId: R2.id, caught: true } });
st = await api(`/api/g/${C}/state`, { token: T });
ok(st.game.status === 'ended', 'Rita fängt Rolf -> alle gefangen -> Spiel vorbei');
const replayState = await api(`/api/g/${C}/state`, { token: R.token });
ok(replayState.players.find((player) => player.id === R2.id).trail.some((point) => point[4] === 'radar'),
  'Alle Spieler sehen die aufgezeichneten Live-Pings im Replay nach Spielende');
const lb = await api('/api/leaderboard');
const rita = lb.rows.find((x) => x.username === 'Rita');
ok(rita.badges.includes('turncoat') && rita.badges.includes('firstCatch') && rita.badges.includes('iceAge') === false, `Abzeichen für Rita: ${rita.badges.join(', ')}`);
ok(rita.wins === 1, 'Übergelaufene Rita gewinnt mit den Huntern');
st = await api(`/api/g/${C}/state`, { token: R.token });
ok(st.self.inbox.some((m) => m.text.includes('Abzeichen')), 'Abzeichen werden gemeldet');

console.log('Profil, Verlauf, Saison');
let pr = await api('/api/profile/Rita');
ok(pr.history?.length === 1 && pr.history[0].result === 'win' && pr.history[0].converted && pr.history[0].role === 'runner', 'Spielverlauf: als Runner gestartet, übergelaufen, gewonnen');
ok(pr.history[0].catches === 1, 'Fänge pro Spiel im Verlauf');
ok(pr.seasons?.[0]?.rank >= 1 && pr.seasons[0].wins === 1, `Saison ${pr.seasons?.[0]?.season}: Platz ${pr.seasons?.[0]?.rank}`);
let lbS = await api('/api/leaderboard?season=current');
ok(lbS.season === lbS.currentSeason && lbS.rows.some((x) => x.username === 'Rita'), 'Saison-Bestenliste (aktueller Monat)');
lbS = await api('/api/leaderboard?season=2001-01');
ok(lbS.rows.length === 0, 'Alte Saison ohne Einträge ist leer');
ok((await api('/api/seasons')).seasons.includes(lbS.currentSeason), 'Saison-Liste');

console.log('Freunde, Einladung, Push');
// Mini-Push-Dienst: nimmt Benachrichtigungen an und entschlüsselt sie
const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
const authSecret = crypto.randomBytes(16);
const received = [];
const pushSrv = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
    const ecdhSecret = ua.computeSecret(asPub);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32));
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
    const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    received.push({ auth: req.headers.authorization, data: JSON.parse(plain.subarray(0, plain.length - 1).toString()) });
    res.writeHead(201); res.end();
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => pushSrv.once('listening', r));
const sub = { endpoint: `http://127.0.0.1:${pushSrv.address().port}/push/abc`, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') } };
r = await api('/api/push/subscribe', { acc: A.Hans.token, body: { subscription: sub } });
ok(r.ok, 'Hans abonniert Push');
r = await api('/api/friends/request', { acc: A.Rita.token, body: { username: 'Hans' } });
ok(r.outgoing?.[0]?.username === 'Hans', 'Rita fragt Hans an');
await sleep(300);
ok(received.some((x) => x.data.title === 'Freundschaftsanfrage' && x.data.body.includes('Rita')), 'Hans bekommt die Anfrage als verschlüsselten Push');
ok(received[0]?.auth?.startsWith('vapid t='), 'Push mit VAPID-Signatur');
r = await api('/api/friends/respond', { acc: A.Hans.token, body: { username: 'Rita', accept: true } });
ok(r.friends?.[0]?.username === 'Rita', 'Hans nimmt an – befreundet');
const g2 = await api('/api/admin/games', { token: T, body: { name: 'Revanche' } });
r = await api('/api/friends/invite', { acc: A.Rita.token, body: { username: 'Hans', code: g2.code } });
r = await api('/api/friends', { acc: A.Hans.token });
ok(r.invites?.[0]?.code === g2.code && r.invites[0].from === 'Rita', 'Hans hat eine Einladung zu „Revanche“');
r = await api('/api/friends/invite', { acc: A.Rita.token, body: { username: 'Zoe', code: g2.code } });
ok(r.http === 403, 'Nur Freunde können eingeladen werden');
pr = await api('/api/profile/Hans', { acc: A.Rita.token });
ok(pr.friendship === 'friends' && pr.online, 'Profil zeigt Freundschaft und online');
pushSrv.close();

console.log('Chat für alle (Issue #4)');
const gc = await api('/api/admin/games', { token: T, body: { name: 'Allchat', settings: { questsEnabled: false, pickupsEnabled: false } } });
const cR = await api(`/api/g/${gc.code}/join`, { acc: A.Rita.token, body: { role: 'runner' } });
const cH = await api(`/api/g/${gc.code}/join`, { acc: A.Hans.token, body: { role: 'hunter' } });
const cS = await api(`/api/g/${gc.code}/join`, { acc: A.Zoe.token, body: { role: 'spectator' } });
await api(`/api/admin/games/${gc.code}/start`, { token: T, body: {} });
await api(`/api/g/${gc.code}/location`, { token: cR.token, body: { lat: 52.51, lng: 13.41, acc: 8 } });
await api(`/api/g/${gc.code}/chat`, { token: cR.token, body: { text: 'nur Runner' } });
await sleep(1600);
r = await api(`/api/g/${gc.code}/chat`, { token: cR.token, body: { text: 'Hallo an alle', channel: 'all' } });
ok(r.ok, 'Runner schreibt in den Chat für alle');
sh = await api(`/api/g/${gc.code}/state`, { token: cH.token });
ok(sh.chat.length === 1 && sh.chat[0].channel === 'all' && sh.chat[0].text === 'Hallo an alle'
  && sh.chat[0].position?.lat === 52.51 && sh.chat[0].position?.lng === 13.41, 'Hunter sehen Nachricht samt Senderposition für Karte und Replay');
st = await api(`/api/g/${gc.code}/state`, { token: cR.token });
ok(st.chat.length === 2 && st.chat.every((message) => message.position?.lat === 52.51), 'Runner sehen Chat und Positionen für Karten-Overlay und Replay');
ss = await api(`/api/g/${gc.code}/state`, { token: cS.token });
ok(ss.chat.length === 1 && ss.chat[0].position === null, 'Zuschauer liest den Chat mit, aber die Position bleibt bis zum Verzögerungsablauf verborgen');
r = await api(`/api/g/${gc.code}/chat`, { token: cS.token, body: { text: 'Rita ist am Bahnhof!', channel: 'all' } });
ok(r.http === 403, 'Zuschauer dürfen im Chat für alle nicht schreiben');

console.log('Fotos als ZIP (Issue #3)');
await api(`/api/g/${gc.code}/photo`, { token: cR.token, body: jpeg });
await sleep(1100);
await api(`/api/g/${gc.code}/photo`, { token: cR.token, body: Buffer.concat([jpeg, Buffer.alloc(50, 9)]) });
resp = await api(`/api/g/${gc.code}/photos.zip`, { token: cH.token, raw: true });
ok(resp.status === 409, 'Während des Spiels kein ZIP für Spieler');
await api(`/api/admin/games/${gc.code}/end`, { token: T, body: {} });
resp = await api(`/api/g/${gc.code}/photos.zip`, { token: cH.token, raw: true });
const zipBuf = Buffer.from(await resp.arrayBuffer());
ok(resp.status === 200 && resp.headers.get('content-type') === 'application/zip' && zipBuf.readUInt32LE(0) === 0x04034b50, 'Nach Spielende: ZIP für jeden Spieler');
const zipPath = path.join(DATA, 'test.zip'); fs.writeFileSync(zipPath, zipBuf);
const { execFileSync } = await import('node:child_process');
let zipOk = false, zipList = '';
try { zipList = execFileSync('unzip', ['-l', zipPath]).toString(); execFileSync('unzip', ['-tq', zipPath]); zipOk = true; } catch (e) { zipList = String(e); }
ok(zipOk && /Rita\/\d\d-\d\d-\d\d\.jpg/.test(zipList) && (zipList.match(/\.jpg/g) || []).length === 2, 'ZIP ist gültig (unzip -t), Ordner pro Fotograf, 2 Fotos');

console.log('Spielleitung spielt mit: keine Vorteile (Issue #2)');
const ga = await api('/api/admin/games', { token: T, body: { name: 'Fair', settings: { questsEnabled: false } } });
const aP = await api(`/api/g/${ga.code}/join`, { acc: admin.token, body: { role: 'runner' } });
const aH = await api(`/api/g/${ga.code}/join`, { acc: A.Hans.token, body: { role: 'hunter' } });
await api(`/api/admin/games/${ga.code}/start`, { token: T, body: {} });
r = await api(`/api/g/${ga.code}/state`, { token: T });
ok(r.http === 403, 'Mitspielender Admin bekommt keine Rundumsicht');
r = await api(`/api/admin/games/${ga.code}/give`, { token: T, body: { playerId: aP.id, ability: 'cloak' } });
ok(r.http === 403, 'Mitspielender Admin kann sich keine Fähigkeiten geben');
r = await api(`/api/admin/games/${ga.code}/kick`, { token: T, body: { playerId: aH.id } });
ok(r.http === 403, 'Mitspielender Admin kann niemanden entfernen');
r = await api(`/api/admin/games/${ga.code}/announce`, { token: T, body: { text: 'Pause in 5 Minuten' } });
ok(r.code === ga.code, 'Durchsagen gehen weiter');
const pwToken = (await api('/api/admin/login', { body: { password: 'test' } })).token;
r = await api(`/api/admin/games/${ga.code}/give`, { token: pwToken, body: { playerId: aH.id, ability: 'radar' } });
ok(r.http === 403 && /verschenken/.test(r.error), 'Verschenken ist standardmäßig aus');
await api(`/api/admin/games/${ga.code}`, { method: 'PATCH', token: pwToken, body: { settings: { adminGiftsEnabled: true } } });
r = await api(`/api/admin/games/${ga.code}/give`, { token: pwToken, body: { playerId: aH.id, ability: 'radar' } });
ok(r.code === ga.code, 'Eingeschaltet: unbeteiligte Spielleitung kann verschenken');
r = await api(`/api/admin/games/${ga.code}/give`, { token: pwToken, body: { playerId: aP.id, ability: 'photoJoker' } });
const jokerState = await api(`/api/g/${ga.code}/state`, { token: aP.token });
ok(r.code === ga.code && jokerState.self.abilities.some((ability) => ability.key === 'photoJoker'), 'Spielleitung kann Fotojoker an Runner verschenken');
const list = await api('/api/admin/games', { token: T });
ok(list.games.find((x) => x.code === ga.code).youPlay === true, 'Spieleliste zeigt „du spielst mit“');

console.log('Eigene Quests (Issue #2)');
const noBuiltin = Object.fromEntries(Object.keys((await api('/api/catalog')).quests).map((k) => [k, { enabled: false }]));
const gq = await api('/api/admin/games', { token: T, body: { name: 'Eigene Quests', settings: {
  questsEnabled: true, questIntervalMin: 1, pickupsEnabled: false, quests: noBuiltin,
  customQuests: [{ title: 'Zum Rathaus', desc: 'Lauf zum Rathaus', team: 'any', kind: 'place', lat: 52.5005, lng: 13.4, radiusM: 30, points: 77, reward: 'none', icon: '🏛️' }],
} } });
ok(gq.settings.customQuests.length === 1 && gq.settings.customQuests[0].id, 'Eigene Quest gespeichert');
const qR = await api(`/api/g/${gq.code}/join`, { acc: A.Rolf.token, body: { role: 'runner' } });
await api(`/api/admin/games/${gq.code}/start`, { token: T, body: {} });
await api(`/api/g/${gq.code}/location`, { token: qR.token, body: { lat: 52.5, lng: 13.4, acc: 5 } });

console.log('Versorgungsabwurf');
const g3 = await api('/api/admin/games', { token: T, body: { name: 'Abwurf', settings: { supplyDropsEnabled: true, supplyDropIntervalMin: 1, supplyDropWarnMin: 0, supplyDropAbilities: 3, pickupsEnabled: false, questsEnabled: false, zoneEnabled: true, zoneLat: 52.5, zoneLng: 13.4, zoneRadiusM: 800 } } });
const Rd = await api(`/api/g/${g3.code}/join`, { acc: A.Rolf.token, body: { role: 'runner' } });
await api(`/api/admin/games/${g3.code}/start`, { token: T, body: {} });
let drop = null;
for (let i = 0; i < 20 && !drop; i++) { await sleep(5000); drop = (await api(`/api/g/${g3.code}/state`, { token: Rd.token })).pickups.find((p) => p.drop); }
ok(!!drop, 'Abwurf erscheint nach 1 Minute');
st = await api(`/api/g/${g3.code}/state`, { token: Rd.token });
ok(st.messages.some((m) => m.text.includes('Versorgungsabwurf')), 'Abwurf wird angekündigt');
r = await api(`/api/g/${g3.code}/pickup`, { token: Rd.token, body: { id: drop.id, lat: drop.lat, lng: drop.lng, acc: 5 } });
ok(r.abilities?.length === 3, `Abwurf enthält 3 Fähigkeiten: ${r.abilities}`);

console.log('Eigene Quests – Auswertung');
let cq = null;
for (let i = 0; i < 20 && !cq; i++) { st = await api(`/api/g/${gq.code}/state`, { token: qR.token }); cq = st.self.quests[0]; if (!cq) await sleep(5000); }
ok(cq?.title === 'Zum Rathaus' && cq.custom && cq.target?.lat === 52.5005, 'Eigene Ort-Quest wird zugeteilt, mit Titel und Ziel');
await api(`/api/g/${gq.code}/location`, { token: qR.token, body: { lat: 52.5005, lng: 13.4, acc: 5 } });
st = await api(`/api/g/${gq.code}/state`, { token: qR.token });
ok(st.self.quests[0]?.status === 'done' && st.self.points >= 77, 'Am Rathaus angekommen: Quest geschafft, 77 Punkte');

console.log('Balance (Issue #9)');
const cat = await api('/api/catalog');
ok(cat.abilities.freeze.rarity === 'epic' && cat.abilities.radar.rarity === 'epic', 'Freeze und Radar sind episch (selten)');
const defs = (await api('/api/admin/catalog', { token: T })).defaults;
ok(defs.pickupMax === 3 && defs.pickupIntervalMin === 12, 'Weniger Pickups (max. 3, alle 12 min)');
ok(defs.quests.r_red.reward === 'none' && defs.quests.h_bounty.reward === 'random', 'Nur schwere Quests geben eine Fähigkeit');
ok(defs.abilities.freeze.start === 0 && defs.abilities.radar.start === 0 && defs.abilities.shield.start === 1, 'Start: nur ein Schild');

console.log('Reaktionen auf Fotos (Issue #6)');
const gr = await api('/api/admin/games', { token: T, body: { name: 'Reaktionen', settings: { questsEnabled: false, pickupsEnabled: false } } });
const rR = await api(`/api/g/${gr.code}/join`, { acc: A.Rita.token, body: { role: 'runner' } });
const rH = await api(`/api/g/${gr.code}/join`, { acc: A.Hans.token, body: { role: 'hunter' } });
await api(`/api/admin/games/${gr.code}/start`, { token: T, body: {} });
await api(`/api/g/${gr.code}/photo`, { token: rR.token, body: jpeg });
const phId = (await api(`/api/g/${gr.code}/state`, { token: rR.token })).photos[0].id;
r = await api(`/api/g/${gr.code}/photo/${phId}/react`, { token: rH.token, body: { emoji: '🔥' } });
ok(r.reaction === '🔥', 'Hunter reagiert mit 🔥');
st = await api(`/api/g/${gr.code}/state`, { token: rR.token });
ok(st.photos[0].reactions['🔥'] === 1 && st.self.inbox.some((x) => x.text.includes('🔥')), 'Runner sieht die Reaktion und bekommt eine Meldung');
r = await api(`/api/g/${gr.code}/photo/${phId}/react`, { token: rR.token, body: { emoji: '❤️' } });
ok(r.http === 409, 'Keine Reaktion auf eigene Fotos');
r = await api(`/api/g/${gr.code}/photo/${phId}/react`, { token: rH.token, body: { emoji: '💩' } });
ok(r.reaction === '💩', 'Eigene Emoji-Reaktion wird akzeptiert');
r = await api(`/api/g/${gr.code}/photo/${phId}/react`, { token: rH.token, body: { emoji: '🧑‍🚀' } });
ok(r.reaction === '🧑‍🚀', 'Zusammengesetzte Emoji-Reaktion wird akzeptiert');
r = await api(`/api/g/${gr.code}/photo/${phId}/react`, { token: rH.token, body: { emoji: 'kein Emoji' } });
ok(r.http === 400, 'Text wird als Reaktion abgelehnt');
r = await api(`/api/g/${gr.code}/photo/${phId}/react`, { token: rH.token, body: { emoji: '😀😎' } });
ok(r.http === 400, 'Mehrere Emoji werden als eine Reaktion abgelehnt');
await api(`/api/g/${gr.code}/photo/${phId}/react`, { token: rH.token, body: { emoji: '🔥' } });
st = await api(`/api/g/${gr.code}/state`, { token: rH.token });
ok(!st.photos[0].reactions['🔥'] && st.photos[0].myReaction === null, 'Gleiches Emoji nochmal = Reaktion entfernt');

console.log('Profilbild, Spielverlauf, persönliche Galerie, Vitrine (Issues #7, #8)');
r = await api('/api/me/avatar', { acc: A.Rita.token, body: jpeg, headers: { 'content-type': 'image/jpeg' } });
ok(r.ok && r.avatar, 'Profilbild hochgeladen');
resp = await api('/api/avatar/Rita', { raw: true });
ok(resp.status === 200 && resp.headers.get('content-type') === 'image/jpeg', 'Profilbild öffentlich abrufbar');
st = await api(`/api/g/${gr.code}/state`, { token: rH.token });
ok(st.players.find((p) => p.name === 'Rita').avatar, 'Profilbild steht beim Spieler im Spiel');
await api(`/api/admin/games/${gr.code}/end`, { token: T, body: {} });
st = await api(`/api/g/${gr.code}/state`, { acc: A.Rita.token, token: A.Rita.token });
ok(st.self?.name === 'Rita' && st.game.status === 'ended', 'Vergangenes Spiel mit dem Account-Token öffnen (Spielverlauf)');
resp = await api(`/api/g/${gr.code}/photos.zip?t=${encodeURIComponent(A.Rita.token)}`, { raw: true });
ok(resp.status === 200, 'Fotos des alten Spiels als ZIP über den Account');
resp = await api(`/api/g/${gr.code}/state`, { token: A.Zoe.token, raw: true });
ok(resp.status === 401, 'Fremde Accounts kommen nicht an das Spiel');
pr = await api('/api/profile/Rita');
ok(pr.history.find((h) => h.code === gr.code)?.available === true && pr.avatar, 'Profil: Spiel im Verlauf abrufbar, mit Profilbild');
const mp = await api('/api/me/photos', { acc: A.Rita.token });
ok(mp.photos.length >= 1 && mp.photos.every((x) => x.code && x.id), `Persönliche Galerie: ${mp.photos.length} eigene Fotos`);
r = await api('/api/me/showcase', { acc: A.Rita.token, body: { code: gr.code, photoId: phId, caption: 'Mein bestes' } });
ok(r.showcase?.length === 1, 'Foto auf dem Profil ausgestellt');
r = await api('/api/me/showcase', { acc: A.Hans.token, body: { code: gr.code, photoId: phId } });
ok(r.http === 404, 'Fremde Fotos kann man nicht ausstellen');
pr = await api('/api/profile/Rita');
ok(pr.showcase[0]?.caption === 'Mein bestes', 'Profil zeigt die Vitrine');
resp = await api(`/api/showcase/${pr.showcase[0].id}.jpg`, { raw: true });
ok(resp.status === 200, 'Vitrinen-Foto öffentlich');
await api('/api/admin/photos/purge', { token: T, body: {} });
resp = await api(`/api/showcase/${pr.showcase[0].id}.jpg`, { raw: true });
ok(resp.status === 200, 'Vitrine bleibt, auch wenn Spielfotos gelöscht werden');
r = await api(`/api/me/showcase/${pr.showcase[0].id}`, { method: 'DELETE', acc: A.Rita.token });
ok(r.showcase.length === 0, 'Aus der Vitrine entfernt');

console.log('Konto: Passwort ändern, löschen (Issue #10)');
const tmp = await account('Tim');
r = await api('/api/me/password', { acc: tmp.token, body: { oldPassword: 'falsch', newPassword: 'neuesPasswort' } });
ok(r.http === 401, 'Passwort ändern mit falschem alten Passwort abgelehnt');
r = await api('/api/me/password', { acc: tmp.token, body: { oldPassword: 'geheim123', newPassword: 'neuesPasswort' } });
ok(r.token && r.token !== tmp.token, 'Passwort geändert, neues Token');
ok((await api('/api/auth/me', { acc: tmp.token })).http === 401, 'Altes Token ist danach ungültig');
await api('/api/friends/request', { acc: r.token, body: { username: 'Hans' } });
r = await api('/api/me/delete', { acc: r.token, body: { password: 'falsch' } });
ok(r.http === 401, 'Löschen nur mit richtigem Passwort');
const tmpLogin = await api('/api/auth/login', { body: { login: 'Tim', password: 'neuesPasswort' } });
r = await api('/api/me/delete', { acc: tmpLogin.token, body: { password: 'neuesPasswort' } });
ok(r.ok, 'Konto gelöscht');
ok((await api('/api/profile/Tim')).http === 404, 'Profil ist weg');
ok(!(await api('/api/friends', { acc: A.Hans.token })).incoming.some((x) => x.username === 'Tim'), 'Freundschaftsanfrage bei anderen entfernt');
r = await api('/api/me/delete', { acc: admin.token, body: { password: 'geheim123' } });
ok(r.http === 409, 'Admin-Konten lassen sich nicht in der App löschen');

console.log('IP hinter Proxy');
await stop(); await start({ TRUST_PROXY: 'never' }); // wie ein direkt aus dem Internet erreichbarer Server
for (let i = 0; i < 6; i++) await api('/api/admin/login', { body: { password: 'falsch' }, headers: { 'x-forwarded-for': `1.2.3.${i}` } });
r = await api('/api/admin/login', { body: { password: 'falsch' }, headers: { 'x-forwarded-for': '9.9.9.9' } });
ok(r.http === 429, 'Gefälschtes X-Forwarded-For umgeht die Bremse nicht (direkte Verbindung)');

console.log(fails ? `\n${fails} FEHLER` : '\nAlles OK');
await stop();
process.exit(fails ? 1 : 0);
