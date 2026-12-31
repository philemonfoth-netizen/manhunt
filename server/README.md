# Manhunt

Ein echtes Manhunt im Browser: **Runner** (die Gejagten) teilen alle paar Minuten ihren Standort und laden regelmäßig Fotos hoch, **Hunter** (die Sucher) sehen sie auf einer Karte und jagen sie.

Keine App nötig. Alle öffnen einfach den Link (`https://manhunt.nebendahl.eu/g/ABCDE`) im Handy-Browser.

## Ablauf

1. Du öffnest `/admin` (oder „Meine Runden“ in der App), meldest dich mit deinem Account an und legst ein Spiel an. Dabei schaltest du die Features ein oder aus.
2. Du verschickst den Einladungslink oder den 5-stelligen Code.
3. Jeder trägt Namen und Rolle ein (Runner oder Hunter).
4. Sobald du auf **Spiel starten** drückst, teilen Runner ihren Standort im eingestellten Intervall. Nach jeweils X Minuten (Standard 15) schlagen die Runner-Handys Alarm, bis ein Foto hochgeladen ist.
5. Hunter markieren gefangene Runner. Wenn alle gefangen sind oder das Zeitlimit abläuft, endet das Spiel. Danach sehen alle die komplette Route und alle exakten Positionen.

## Accounts, Bestenliste, Galerie

* Reguläre Accounts werden mit Benutzername, E-Mail und Passwort registriert. Bei aktivem Mailversand kommt ein 6-stelliger **Bestätigungscode per E-Mail**; erst danach kann man sich anmelden. „Passwort vergessen“ funktioniert genauso über einen Code.
* Ist SMTP ausdrücklich in `/admin` → „Allgemein“ deaktiviert, wartet eine manuelle Registrierung auf die Freigabe der Spielleitung. Der Admin erhält ein Popup mit „Konto bestätigen“; die Registrierungsseite wartet und meldet die Freigabe automatisch. Ohne SMTP-Adminabschaltung, aber auch ohne Mailserver, bleiben Codes wie bisher im Server-Log.
* Im Admin-Dashboard → „Allgemein“ lassen sich außerdem QR-Einladungen erstellen. Der Scan öffnet eine Kurzregistrierung mit Benutzername und Passwort (ohne E-Mail), die Einladung ist wiederverwendbar und bleibt bis zum Widerruf aktiv.
* Server-Admins können unter `/admin` → „Allgemein“ den Mailversand abschalten und SMTP ohne Neustart konfigurieren. Die Einstellung wird in `DATA_DIR/smtp-config.json` mit Dateirechten `0600` gespeichert; API-Antworten enthalten nie das Passwort. Solange dort noch keine Konfiguration gespeichert ist, gelten die SMTP-Umgebungsvariablen.
* **Admin-Accounts** sind `ProfImpossible` und `Mrcoolgamer11` (änderbar über `ADMIN_USERNAMES`). Damit niemand diese Namen wegschnappt, lassen sie sich nur mit dem Server-Passwort (`ADMIN_PASSWORD`) als „Admin-Schlüssel“ registrieren. Danach melden sich die beiden in `/admin` mit Benutzername und Passwort an.
* **Bestenliste** (`/leaderboard`): Punkte für Fänge, Siege, Überlebenszeit, Quests, eingesammelte Fähigkeiten, Fotos und Galerie-Fotos.
* **Galerie** (`/gallery`): Die Spielleitung wählt in `/admin` → Spiel → „Fotos“ mit ⭐ die besten Fotos aus; sie bleiben mit dem Namen des Fotografen erhalten, auch wenn das Spiel gelöscht wird.
* In `/admin` → „Galerie“ lassen sich **alle Fotos aller Spiele vom Server löschen** (wahlweise inklusive Galerie).

## Quests, Fähigkeiten, Live-Strafe, Anti-Cheat

* **Live-Strafe:** Schickt ein Runner sein Foto mehr als die Schonfrist (Standard 60 s) zu spät, wird sein Standort **live** (exakt, alle 5 s) an die Hunter geteilt – bis zum Foto der nächsten Runde (oder wahlweise bis zum nächsten Foto).
* **Quests:** Alle paar Minuten bekommt jeder eine Quest, z. B. *Kurierlauf* (zu einem Punkt laufen), *Einkaufsliste* (zu einem Supermarkt), *Mutprobe* (einem Hunter bis auf 250 m nahe kommen), *Statue* (4 Minuten stillhalten), *Rot sehen* (Foto-Quest); für Hunter *Kopfgeld* (Runner fangen), *Zange* (zu zweit einen Runner einkreisen), *Witterung*, *Patrouille*, *Paparazzi* u. v. m. Belohnung: Punkte und eine Fähigkeit.
* **Fähigkeiten:** Runner: Freeze (Hunter eingefroren), Tarnkappe, Köder (falsche Position), Nebelwand, Fotojoker, Befreiung. Hunter: Radar (Live-Standort aller Runner), Peilung, Fotobefehl, Spurenleser, Eisbrecher. Beide: Schild. Pro Spiel einstellbar: erlaubt, Anzahl zum Start, im Spiel erhältlich, Dauer.
* **Pickups:** An großen Orten (Supermärkte, Märkte, Bahnhöfe – Daten von OpenStreetMap/Overpass) tauchen Fähigkeiten zum Einsammeln auf, **höchstens eine pro 1 km Umkreis**. Ohne passende Orte werden zufällige Punkte verwendet.
* **Anti-Cheat:** Die Android-App meldet aktive VPNs und Fake-GPS-Apps. Der Server erkennt außerdem Teleports (unmögliche Geschwindigkeit), Genauigkeit 0 m und exakt gleichbleibende Koordinaten. Pro Spiel: aus / Spielleitung warnen / blockieren. Optional prüft der Server IP-Adressen auf VPN/Proxy (`VPN_CHECK=ipapi`).
* **Kartenmarkierungen:** Hunter und Spielleitung können Punkte, Kreise, Quadrate, Polygone, Freihandlinien und farbige Texte einzeichnen, benennen und einfärben. Die Kartenwerkzeuge für Markierungen und Spielfeld sind kompakte, einklappbare Icon-Menüs, deren Inhalt nach links aufklappt, während das Icon am rechten Kartenrand stehen bleibt. Hunter-Markierungen bleiben im Hunter-Team; die Spielleitung kann pro Markierung „Alle“, „Hunter“ oder „Runner“ als Sichtbarkeit festlegen. Bei Flächen und Linien lassen sich Rand- und Zwischenpunkte ziehen; die Form folgt der Maus direkt während des Ziehens. Markierungen können außerdem verschoben und entfernt werden.
* **Persönliche Routenplanung:** Runner und Hunter öffnen auf der Livekarte das einklappbare Routen-Icon, wählen „Ziel auf Karte wählen“ und tippen das Ziel an. Danach können sie die eingezeichnete Route mit „Navigation starten“ in Google Maps öffnen; das funktioniert auch, wenn der externe Routendienst die Linienberechnung nicht erreicht. Die Fußwegroute wird nur auf dem eigenen Gerät angezeigt und nicht an die Spielrunde oder den Manhunt-Server übertragen. Für die Berechnung werden Startposition und Ziel direkt an `routing.openstreetmap.de` übermittelt; die Funktion benötigt eine Internetverbindung.
* **Akustische und haptische Hinweise:** Fotoalarme, wichtige Spielereignisse, Nachrichten und eingehende Hunter-Einzelanrufe geben je nach Browser-/Geräteunterstützung einen Ton und/oder eine Vibration aus. Im Browser muss die Seite mindestens einmal berührt oder per Tastatur aktiviert werden, damit der Browser spätere Alarmtöne freigibt. Android verwendet die Benachrichtigungskanäle für Ereignisse, Chat und Anrufe; Ton und Vibration müssen in den System-Benachrichtigungseinstellungen zugelassen sein.
* **Chatansicht:** Team-, Alle- und private Unterhaltungen sowie der Hunter-Call sind innerhalb des Chat-Tabs über eine Seitenleiste erreichbar. Auf breiten Bildschirmen lässt sie sich einklappen, auf reine Chat-Symbole reduzieren oder am Griff in der Breite anpassen; auf schmalen Geräten wird sie zu einer horizontalen Chat-Auswahl. Ungelesene Nachrichten werden als rote Zähler an Chat-Icons angezeigt. Absender sehen Zustell- und Lesebestätigungen; Gruppenchats zeigen zugestellte und gelesene Empfänger als Zähler. Die Eingabeleiste ist für Text- und Sprachnachrichten optimiert. Ein heller und dunkler Darstellungsmodus ist auch in der Spielleitungsoberfläche und den Spieleinstellungen verfügbar; die Auswahl bleibt geräteübergreifend innerhalb der Website auf dem Gerät gespeichert.
* **Foto-Reaktionen:** Auf Fotos kann mit den Schnellreaktionen oder jedem einzelnen Emoji reagiert werden. Zusammengesetzte Emojis wie Flaggen, Hauttöne und ZWJ-Emojis werden unterstützt; mehrere separate Emojis oder Text sind keine einzelne Reaktion.
* **Live-Spielbereich:** Die Spielleitung kann auf der Livekarte „Spielfeld anpassen“ wählen, vorhandene Eckpunkte ziehen oder durch Klicks ergänzen; die Fläche passt sich während des Ziehens live an. Ohne bestehende Form kann ein neues Polygon mit mindestens drei Eckpunkten gezeichnet werden. Ein kreisförmiger Spielbereich wird beim Bearbeiten in ein Polygon umgewandelt.
* **Wegerfassung:** In den Spieleinstellungen aktivieren. GPS-Punkte werden lokal gesammelt und erst mit dem nächsten Standort-Ping gebündelt als Wegverlauf übertragen.
* **Live-Pings im Replay:** Die Spielleitung sieht Live-Pings aller Spieler auf der Karte markiert. Im Replay bleiben alle aufgezeichneten Live-Pings für alle sichtbar; die Abspielgeschwindigkeit ist von 0,25× bis 4× einstellbar.
* **Headquarter-Hunter:** In den Spieleinstellungen der Lobby kann ein beigetretener Hunter als Headquarter ausgewählt werden. Dieser Spieler muss keinen Standort freigeben; der Server nimmt für ihn auch keine Standort-Pings oder nachgereichten Wege an. Während einer laufenden Runde ist die Auswahl gesperrt.
* **Chat-Scroll:** Beim Öffnen und bei neuen Nachrichten springt der Chat automatisch zur neuesten Nachricht am Ende des Verlaufs.
* **Web-Erweiterungen:** Server-Admins können unter `/admin` im Tab „Erweiterungen“ eine einzelne JavaScript-Datei (optional eine gleichnamige CSS-Datei) oder einen Plugin-Ordner installieren und wieder entfernen. Bei einer Einzeldatei ist die Plugin-ID der Dateiname ohne Endung, kleingeschrieben und mit Bindestrichen statt Sonderzeichen. Ein Ordner enthält `manifest.json`, die JavaScript-Einstiegsdatei und optional CSS. Plugins werden ohne Serverneustart aktiviert; offene Spielseiten gleichen Änderungen spätestens nach 15 Sekunden ab. Erweiterungen sind global und werden in allen Web-Spielseiten geladen.
  - Beispiel-Manifest: `{"id":"mein-plugin","name":"Mein Plugin","version":"1","entry":"main.js","style":"style.css"}` (`style` ist optional).
  - Einstiegsskript: `window.ManhuntPlugins.register('mein-plugin', { activate(api) { const off = api.onState(state => console.log(state.game)); const removePanel = api.addPanel('info', 'Zusatzinfo', ({ state, h }) => h('p', {}, state.game.name)); return () => { off(); removePanel(); }; } });`
  - Die Plugin-API bietet `getState()`, `getMap()`, `onState(listener)`, `addPanel(id, titel, render)`, `request('/api/...')`, `h()` und `toast()`. `activate()` muss eine Cleanup-Funktion zurückgeben, damit Änderungen beim Entfernen oder Aktualisieren zurückgebaut werden können.
  - **Sicherheitswarnung:** Plugins führen beliebigen JavaScript-Code ohne Sandbox auf allen Spielseiten aus. Sie können Inhalte und lokale Browserdaten lesen oder verändern. Nur selbst geprüften, vertrauenswürdigen Code installieren. Uploads sind auf 3 MB insgesamt und 1 MB pro Datei begrenzt; ausführbare HTML-Dateien sind nicht erlaubt.
* **Runner-Geschwindigkeit:** Die Karte zeigt die geschätzte Durchschnittsgeschwindigkeit zwischen den letzten GPS-Messpunkten am Runner-Pin. Beim Überfahren oder Antippen eines Wegpunkts erscheinen Uhrzeit und Geschwindigkeit dieses Streckenabschnitts.
* **Chat auf der Karte:** Chat- und Sprachnachrichten erscheinen zehn Sekunden als Sprechblase am zuletzt geteilten Standort des Schreibers und werden an derselben Stelle im Replay eingeblendet. Die bestehende Team-/Positionssichtbarkeit und Zuschauerverzögerung gelten auch für diese Positionen. Nur die Spielleitung sieht zusätzlich private Nachrichten zur Spielleitung auf der Karte und im Replay; jedes Overlay benennt den Chat-Kanal.
* **Foto-Upload im Web:** Runner können am Desktop im Tab „Fotos“ ein Bild vom Computer auswählen und hochladen. Auf Mobilgeräten bleibt der Kamera-Upload unter „Lage“ verfügbar.
* **Spielleitung im Chat:** Die Spielleitung sieht Runner-, Hunter-, Zuschauer-, Alle- und private Chats als einzelne Einträge in der Chat-Seitenleiste statt über eine Kanalauswahl. Sie kann Textnachrichten aus Runner-, Hunter- oder Alle-Chat senden und sieht die Herkunft jedes Karten-Chat-Overlays. Spielerwerte einschließlich der letzten berechneten Geschwindigkeit erscheinen beim Überfahren eines Pins als Tooltip.
* **Spielmodi:** In den Spieleinstellungen kann zwischen klassisch (Gefangene scheiden aus), Überläufer (Gefangene werden Hunter), Gefängnis (Runner befreien Gefangene durch Aufenthalt in einem von der Spielleitung eingezeichneten Bereich; Hunter werden dort blockiert) und Mission gewählt werden. Im Missionsmodus legt die Spielleitung Missionen und eine gemeinsame Liste möglicher Missionsstandorte an. Standorte werden über eine Karte hinzugefügt; in den Karteneinstellungen kann zwischen normaler OSM-Karte und Satellitenansicht gewechselt werden. Jeder Standort kann bei jeder Mission ausgelost werden; doppelte Koordinaten werden zusammengefasst. Beim Start lost der Server Mission und Standort unabhängig voneinander aus. Runner sehen das Ziel, Hunter alle möglichen Standorte, aber weder die Mission noch den ausgelosten Standort. Missionsabschluss wird anhand eines aktuellen Server-Standorts geprüft. Gefängnis- und Missionsalarme sowie die verzögerte Live-Sichtbarkeit des befreienden Runners werden serverseitig kontrolliert.
* **Hunter-Anrufe:** In den Spieleinstellungen aktivieren. Hunter treten dem Gruppenanruf mit Mikrofonberechtigung bei und können sich stummschalten; der Teilnehmerrahmen zeigt Sprechen bzw. Stummschaltung. Zusätzlich kann ein Hunter einen separaten Einzelanruf an einen anderen Hunter senden; der Angerufene muss ihn annehmen. Gruppen- und Einzelanruf können nicht gleichzeitig auf demselben Gerät genutzt werden. Die Spielleitung kann dem Gruppenanruf zuhören, wird aber nicht in der Teilnehmerliste angezeigt; der Server erzwingt für ihre Audioverbindung Empfang ohne Mikrofon. Jeder Spieler kann außerdem einen privaten Textchat mit der Spielleitung führen. Eine zentrale Aufzeichnung mit Replay-Synchronisierung ist noch nicht verfügbar. Browser benötigen HTTPS und Mikrofonberechtigung. Standardmäßig wird STUN verwendet; für Verbindungen hinter restriktiven NATs sollte ein eigener TURN-Dienst über `WEBRTC_ICE_SERVERS` konfiguriert werden (JSON-Array im Format der WebRTC-ICE-Server-Konfiguration). Ohne TURN kann die Verbindung je nach Netz scheitern.

## Neu in 2.7: Schönere E-Mails und Datenschutz (DSGVO)

**E-Mails (Issue #13)**
* Gestaltete HTML-Mails (mit Text-Fassung, ohne externe Bilder oder Tracking) für: Bestätigungscode, Willkommen, Passwort zurücksetzen, Passwort geändert (Sicherheitshinweis), Konto gelöscht, Freundschaftsanfrage, neue Freundschaft, Einladung zu einer Runde, Mit-Spielleitung, Ergebnis nach jeder Runde, Speicher fast voll/voll, Fotos werden bald gelöscht.
* **Einwilligung:** Benachrichtigungs-Mails (Freunde, Einladungen, Ergebnisse) nur mit Opt-in (Häkchen bei der Registrierung, nicht vorausgewählt) oder in den Einstellungen. Hinweise zu den eigenen Daten sind an, aber abbestellbar. Pflicht-Mails (Bestätigung, Passwort, Sicherheit) kommen immer.
* Jede Benachrichtigungs-Mail hat einen **Abmeldelink** (einzelne Kategorie oder alle) und die Kopfzeilen `List-Unsubscribe`/`List-Unsubscribe-Post` für die Ein-Klick-Abmeldung im Mailprogramm (RFC 8058). Bremse: dieselbe Mail höchstens alle 10 Minuten, höchstens 15 Benachrichtigungen pro Tag.

**Datenschutz (Issue #14)**
* **Datenschutzerklärung** (`/datenschutz`) und **Impressum** (`/impressum`), verlinkt auf allen Seiten, in der App und in jeder Mail. Die Betreiber-Angaben kommen aus `OPERATOR_NAME`, `OPERATOR_ADDRESS` (Zeilen mit `|` trennen), `OPERATOR_EMAIL`, `OPERATOR_PHONE` – **bitte setzen**, sonst steht dort ein Hinweis.
* **Einwilligung bei der Registrierung:** Datenschutzerklärung gelesen und Mindestalter 16 (Art. 8 DSGVO) sind Pflicht, mit Zeitpunkt und Version gespeichert.
* **Datenauskunft** (Art. 15/20): Profil → „Konto & Datenschutz“ bzw. App → Einstellungen → Datenschutz lädt ein ZIP mit `daten.json` (Konto, Einwilligungen, Statistik, Freunde, Runden mit eigenen Standorten, Chat, Fotos, Vorlagen, Meldungen) und allen eigenen Fotos.
* **Löschen** (Art. 17): Beim Löschen eines Kontos werden jetzt auch die Standorte, Fotos, Chat- und Sprachnachrichten der Person in allen Runden gelöscht und ihr Name in Ergebnissen durch „Gelöschter Spieler“ ersetzt; Galerie-Fotos der Person werden entfernt. Admins löschen Konten genauso gründlich. Im Web kann man jetzt auch Passwort ändern und das Konto löschen.
* **Aufbewahrung:** Nach `RETENTION_DAYS` (30) werden neben den Standorten jetzt auch Chat, Sprachnachrichten und private Spielmeldungen beendeter Runden gelöscht. Unbestätigte Konten nach `UNVERIFIED_DAYS` (7) Tagen, erledigte Meldungen nach 90, alle nach 180 Tagen.
* **Kartenstile:** In der App unter Einstellungen → Darstellung oder im Kartenmenü einer Runde können Taktisch dunkel (OpenStreetMap-Kacheln von tile.openstreetmap.de, lokal gefiltert; ohne API-Key), Standard (OpenStreetMap), Topografisch (OpenTopoMap) und Satellit (Esri World Imagery) gewählt werden. Neue Geräte starten mit der dunklen Kartenansicht; die Auswahl wird lokal auf dem Gerät gespeichert und kann jederzeit geändert werden.

## Neu in 2.6.1: Mit-Spielleitung, Melden, Sperren, Vorlagen, offene Runden

* **Mit-Spielleitung:** Wer eine Runde angelegt hat, ernennt bis zu 5 Mit-Spielleiter (Benutzername). Sie dürfen starten, beenden, Einstellungen ändern, Spieler verwalten und Durchsagen machen – aber die Runde nicht löschen und keine weitere Mit-Spielleitung ernennen.
* **Melden:** Spieler melden Fotos (🚩 in der Vollbild-Ansicht) und Mitspieler (🚩 in der Spielerliste) mit Grund und optionaler Beschreibung. Admins bekommen eine Benachrichtigung und bearbeiten Meldungen unter `/admin` → „Meldungen“ (Foto löschen, Spieler sperren, erledigt). Spieler-Meldungen gehen zusätzlich an die Spielleitung der Runde.
* **Sperren:** Die Spielleitung kann Spieler entfernen und sperren – sie können der Runde mit diesem Account nicht wieder beitreten. Sperren lassen sich unter „Team“ aufheben.
* **Fotos laufen ab:** Fotos und Sprachnachrichten beendeter Runden werden nach `PHOTO_RETENTION_DAYS` (Standard 30) Tagen automatisch gelöscht. Galerie und Vitrine sind Kopien und bleiben.
* **Vorlagen:** Einstellungen als eigenes Regelwerk speichern (bis zu 20) und beim Anlegen neuer Runden laden – in App und Web.
* **Admin-Runden-Presets:** Server-Admins können im Web-Dashboard globale Rundeneinstellungen als Admin-Vorlagen speichern, beim Anlegen weiterer Runden laden und wieder löschen. Sie sind von persönlichen Account-Vorlagen getrennt und können nur von Server-Admins verwaltet werden.
* **Offene Runden:** Mit „🌍 Unter Offene Runden anzeigen“ wird eine Runde öffentlich auffindbar. Startseite und App zeigen offene Runden, mit Standort nach Entfernung sortiert (bis 50 km). Der Ort der Runde wird auf ~1 km gerundet; mit Spielzone zählt deren Mittelpunkt.

## Neu in 2.6: Runden für alle

* **Jeder bestätigte Account kann Runden anlegen und leiten** – in der App („🎮 Meine Runden“) oder unter `/admin` (mit Benutzername und Passwort anmelden). Man sieht und steuert nur seine eigenen Runden; Admins sehen und verwalten weiterhin alle.
* **Speicherkontingent:** Fotos und Sprachnachrichten der eigenen Runden zählen gegen ein Kontingent von **1 GB** pro Account (`USER_QUOTA_MB`). Bei 80 % kommt eine Warnung. Ist es voll, zählen Fotos im Spiel weiter (keine Live-Strafe, Quest erfüllt), werden aber nicht mehr gespeichert, und neue Runden lassen sich erst nach dem Aufräumen anlegen. Admins haben kein Limit und können pro Account ein eigenes Kontingent setzen (`/admin` → Accounts → „Kontingent“); unter „Speicher“ steht, wer wie viel belegt.
* **Aufräumen:** Eigene Runden löschen (nicht während sie laufen) oder nur deren **Fotos löschen** – Ergebnis, Karte und Verlauf bleiben. Admins können jede Runde löschen.
* **Grenzen gegen Missbrauch:** höchstens 3 offene Runden gleichzeitig pro Account (`MAX_OPEN_GAMES`), höchstens 20 neue Runden pro Stunde, laufende Runden enden spätestens nach 24 Stunden (`MAX_GAME_HOURS`).
* Galerie, Accounts und „Alle Fotos löschen“ bleiben den Admins vorbehalten. Für Spielleiter, die selbst mitspielen, gelten dieselben Fairness-Regeln wie bisher für Admins; sie können die Runde aber direkt im Spiel starten und beenden.
* Wird ein Konto gelöscht, werden seine offenen Runden beendet bzw. gelöscht und die Fotos seiner Runden entfernt; beendete Runden bleiben für die Mitspieler im Verlauf.

## Neu in 2.5

* Spieler können ihr **Passwort ändern** (`POST /api/me/password`, meldet andere Geräte ab) und ihr **Konto selbst löschen** (`POST /api/me/delete`, mit Passwort): Profilbild, Vitrine, Freundschaften und Statistik werden entfernt, in alten Spielen bleibt nur der Name. Admin-Konten lassen sich so nicht löschen.
* App: Einstellungen und neuer Startbildschirm (siehe `android/README.md`).

## Neu in 2.4

* **Fotos im Vollbild** in der App (wischen, zoomen) und **Emoji-Reaktionen** auf Fotos (👍 ❤️ 😂 😮 🔥 👏 🤩 👎) – der Fotograf bekommt eine Meldung.
* **Karten-Tab nur mit Karte:** Countdowns, Hinweise und die Entfernung zum nächsten Runner stehen im Aktionen-Tab; ein „!“ am Tab zeigt Wichtiges an.
* **Spielverlauf:** Vergangene Runden im Profil antippen → Karte mit Wiederholung, Endstand, Fotos (mit Reaktionen) und ZIP-Download.
* **Profilbild** hochladen (Website und App); erscheint im Profil, in der Bestenliste, bei Freunden und in der Spielerliste.
* **Persönliche Galerie** („Meine Fotos“) mit allen eigenen Fotos und **Vitrine**: ausgewählte Fotos dauerhaft auf dem eigenen Profil ausstellen.
* **Balance:** Fähigkeiten haben eine Seltenheit (häufig/selten/episch). Freeze und Radar sind episch (~4 %), kürzere Wirkdauer, viel längere Abklingzeiten, zum Start nur ein Schild, nur schwere Quests geben eine Fähigkeit, Pickups seltener (max. 3, alle 12 min). Gilt für neu angelegte Spiele.

## Neu in 2.3

* **Chat für alle** zusätzlich zum Team-Chat (abschaltbar). Zuschauer lesen dort nur mit.
* **Alle Fotos als ZIP:** Nach Spielende kann jeder Mitspieler alle Fotos herunterladen (ein Ordner pro Fotograf, Dateiname mit Uhrzeit und Quest). Die Spielleitung kann das jederzeit.
* **Eigene Quests:** Die Spielleitung legt pro Spiel eigene Foto-Quests oder Ort-Quests (fester Punkt mit Radius) an – für Runner, Hunter oder alle.
* **Faire Spielleitung:** Spielt ein Admin-Account selbst mit, sind alle Vorteile gesperrt (Rundumsicht/Live-Karte, Fähigkeiten verschenken, Spieler fangen/entfernen, Fotos ablehnen, Einstellungen außerhalb der Lobby). Fähigkeiten verschenken ist außerdem standardmäßig aus und muss pro Spiel eingeschaltet werden.

## Neu in 2.2

* **Profile** (`/profile?u=NAME`, in der App über „Profil & Freunde“ oder die Bestenliste): Statistik, alle Abzeichen, Platzierungen pro Saison und die letzten 30 Spiele.
* **Saisons:** Jeden Kalendermonat beginnt eine neue Bestenliste. Die ewige Bestenliste bleibt; ältere Saisons lassen sich auswählen.
* **Freunde und Einladungen:** Freunde über den Benutzernamen hinzufügen, sehen wer online ist und Freunde direkt in ein Spiel einladen (Benachrichtigung auf Handy bzw. per Push).
* **Versorgungsabwürfe (optional, pro Spiel):** Alle X Minuten wird ein Abwurf mit mehreren Fähigkeiten angekündigt (bevorzugt auf Märkten/Bahnhöfen) und landet nach der Vorwarnzeit – wer zuerst da ist, bekommt ihn.
* **Spielleitung in der App:** Spiele mit allen Einstellungen (inkl. Fähigkeiten- und Quest-Tabellen) anlegen und bearbeiten.
* **Web-App fürs iPhone:** Die Website lässt sich installieren (Teilen → „Zum Home-Bildschirm“) und bekommt **Push-Benachrichtigungen** (iOS ab 16.4, Android-Chrome, Desktop): Einladungen, Durchsagen, Team-Chat, Quests, Spielstart/-ende. Umgesetzt mit Web Push (VAPID, ohne Fremddienst-Konto); die Schlüssel erzeugt der Server beim ersten Start selbst. Optional `PUBLIC_URL`/`VAPID_SUBJECT` setzen.

## Neu in 2.1

* **Seitenwechsel:** Gefangene Runner spielen automatisch als Hunter weiter (abschaltbar). „Befreiung“ oder „Wieder frei“ macht sie wieder zu Runnern.
* **Team-Chat** mit **Sprachnachrichten** (Walkie-Talkie: Knopf gedrückt halten, max. 30 s). Jedes Team sieht nur seinen eigenen Chat, die Spielleitung alle. Echter Live-Sprachfunk bräuchte einen eigenen Medienserver (WebRTC/TURN) und ist daher nicht eingebaut.
* **Zuschauer-Modus:** Zuschauer sehen alles exakt, aber standardmäßig 2 Minuten verzögert, damit sie nichts verraten können.
* **Abklingzeiten** pro Fähigkeit und **Freeze-Immunität** (kein Dauer-Freeze durch mehrere Runner), ein Radar gleichzeitig.
* **Quest-Fotos ablehnen:** In `/admin` → Spiel → „Fotos“ (oder in der App) nimmt „Ablehnen“ Punkte und Belohnung zurück.
* **Wiederholung:** Nach Spielende das ganze Spiel als Animation auf der Karte abspielen (Website und App).
* **Abzeichen** (18 Stück) in der Bestenliste, z. B. Phantom (nie live geortet), Seitenwechsel, Eiszeit.
* **Spielleitung in der App** für Admin-Accounts: Spiele starten/beenden, Durchsagen, Live-Karte, Fähigkeiten schenken, Fotos in die Galerie übernehmen oder ablehnen.
* **Funkloch:** Die App sammelt Positionen ohne Netz und reicht sie nach (`POST /api/g/CODE/locations`).
* **Datenbank:** SQLite statt `db.json` (eingebaut in Node.js ab 22.13). Eine vorhandene `db.json` wird beim ersten Start automatisch übernommen (danach heißt sie `db.json.migrated`). Standorte werden nur noch angehängt statt jedes Mal komplett neu geschrieben.
* **Datenschutz:** Standortdaten beendeter Spiele werden nach `RETENTION_DAYS` (Standard 30) Tagen gelöscht.
* **Sicherheit:** `X-Forwarded-For` wird nur noch von Proxys im eigenen Netz akzeptiert (`TRUST_PROXY`), damit niemand die Bremse gegen Passwort-Durchprobieren mit gefälschten Adressen umgehen kann.

## Features (alle in `/admin` pro Spiel schaltbar)

| Feature | Standard |
|---|---|
| Standort-Intervall (Sekunden) | 120 |
| Foto-Aufforderung mit Alarm, Intervall in Minuten | an, 15 |
| Vorsprung für Runner (Hunter sehen sie erst nach X Min.) | aus |
| Standort verwischen (Hunter sehen nur ±X Meter genau) | aus |
| Spur der bisherigen Route | an |
| Wegerfassung: GPS-Punkte sammeln und beim Standort-Ping als Weg senden | aus |
| Hunter sehen Entfernung + Himmelsrichtung zum nächsten Runner | an |
| Runner sehen sich gegenseitig / Hunter sehen sich / Runner sehen Hunter | an / an / aus |
| „Gefangen“-Funktion, Auto-Ende wenn alle gefangen | an |
| Zeitlimit (Runner gewinnen bei Ablauf) | aus |
| Spielzone (Kreis oder eingezeichnetes Polygon, Warnung beim Verlassen) | aus |
| Nachrichten der Spielleitung an alle | immer |
| Live-Ansicht der Spielleitung (alles exakt), Spieler entfernen, Spiel zurücksetzen | immer |

## Wichtige Grenzen (Browser, nicht dieses Programm)

* **HTTPS ist Pflicht.** Standort und Kamera funktionieren nur über HTTPS. Mit Caddy hast du das.
* **Die Seite muss im Vordergrund bleiben.** Browser pausieren Webseiten im Hintergrund oder bei gesperrtem Bildschirm, dann kommen keine Standorte mehr an. Die Seite hält den Bildschirm per „Wake Lock“ wach und warnt, wenn der Standort nicht freigegeben ist. Ein Handy mit Powerbank in der Jackentasche geht also, gesperrtes Display nicht.
* **Foto-Erinnerungen** kommen als Ton, Vibration und Banner, solange die Seite offen ist. Echte Push-Nachrichten bei gesperrtem Handy wären ein späteres Upgrade (Web Push, geht bei iPhones nur mit installierter Web-App).
* Karte: Leaflet wird selbst ausgeliefert. Kartenkacheln kommen je nach gewähltem Stil direkt von OpenStreetMap, OpenTopoMap oder Esri World Imagery. Dabei sieht der jeweilige Anbieter die IP-Adresse des Geräts; Hinweise dazu stehen in der Datenschutzerklärung.

## Installation

Es gibt **keine npm-Abhängigkeiten**. Nötig ist Node.js ab Version 22.13 (wegen der eingebauten SQLite-Datenbank).

### Empfehlung: Linux-VPS

Der Linux-VPS ist die bessere Wahl: läuft dauerhaft, Caddy ist dort schon eingerichtet, Docker ist auf Linux problemlos, und du brauchst keine Portfreigabe im Heimnetz. Docker Desktop auf einem Windows Server ist dafür unnötig kompliziert.

### Variante 1: Docker (mit deinem Caddy)

```bash
cp .env.example .env        # ADMIN_PASSWORD setzen
nano .env                   # ggf. CADDY_NETWORK=<Netzwerk deines Caddy-Containers> (Standard: caddy)
docker compose up -d --build
```

Alle Variablen aus der `.env` werden automatisch in den Container übernommen (`env_file`). Dann den Block aus `Caddyfile.example` in deine Caddyfile übernehmen und Caddy neu laden (`docker exec <caddy> caddy reload --config /etc/caddy/Caddyfile`). Spielstände und Fotos liegen im Docker-Volume `manhunt-data`.

### Variante 2: Ohne Docker (Node.js direkt)

Ja, das läuft auf Linux problemlos ohne Docker:

```bash
cd /opt/manhunt
ADMIN_PASSWORD='dein-langes-passwort' HOST=127.0.0.1 PORT=3000 DATA_DIR=/var/lib/manhunt node server.js
```

Als Dauerdienst siehe `manhunt.service.example` (systemd). Läuft dein Caddy in Docker, muss er den Host erreichen können (siehe Variante B in `Caddyfile.example`). Dann setzt du `HOST=0.0.0.0` und sperrst Port 3000 per Firewall nach außen.

### Umgebungsvariablen

| Variable | Bedeutung | Standard |
|---|---|---|
| `ADMIN_PASSWORD` | Passwort für `/admin`. Ohne Angabe wird beim Start ein zufälliges ausgegeben. | zufällig |
| `PORT` | Port des Servers | 3000 |
| `HOST` | Adresse, auf der gelauscht wird | 0.0.0.0 |
| `DATA_DIR` | Ordner für Spielstände (`db.json`), Accounts, Fotos und Galerie | `./data` |
| `ADMIN_USERNAMES` | Accounts mit diesen Namen sind Admins | `ProfImpossible,Mrcoolgamer11` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Mailserver für Bestätigungscodes | – (Codes nur im Log) |
| `VPN_CHECK` | `ipapi` = IP-Adressen auf VPN/Proxy prüfen | `off` |
| `OVERPASS_URL` | Overpass-Server für große Orte (Pickups, Quests) | `https://overpass-api.de/api/interpreter` |
| `ANDROID_CERT_SHA256` | Fingerabdruck der App für App-Links | – |
| `PUBLIC_URL` | Öffentliche Adresse (für Push-Absenderkennung) | `https://manhunt.nebendahl.eu` |
| `RETENTION_DAYS` | Standortdaten beendeter Spiele nach so vielen Tagen löschen (0 = nie) | 30 |
| `USER_QUOTA_MB` | Speicherkontingent pro Account für Fotos/Sprachnachrichten der eigenen Runden (Admins unbegrenzt) | 1024 |
| `MAX_OPEN_GAMES` | So viele nicht beendete Runden darf ein Account gleichzeitig haben | 3 |
| `MAX_GAME_HOURS` | Laufende Runden enden spätestens nach so vielen Stunden | 24 |
| `PHOTO_RETENTION_DAYS` | Fotos/Sprachnachrichten beendeter Runden nach so vielen Tagen löschen (0 = nie) | 30 |
| `OPERATOR_NAME`, `OPERATOR_ADDRESS`, `OPERATOR_EMAIL`, `OPERATOR_PHONE` | Angaben für Impressum und Datenschutzerklärung (Adresszeilen mit `\|` trennen) | – |
| `UNVERIFIED_DAYS` | Nicht bestätigte Registrierungen nach so vielen Tagen löschen | 7 |
| `TRUST_PROXY` | `private`: X-Forwarded-For nur von Proxys im eigenen Netz, `always`, `never` | `private` |

## Sicherheit und Datenschutz

* Mitspielen erfordert einen bestätigten Account. Passwörter werden mit scrypt gehasht, Bestätigungscodes laufen nach 30 Minuten ab und sind auf 5 Versuche begrenzt. Wer den Spielcode kennt und einen Account hat, kann beitreten – verschicke den Code also nur an Mitspieler.
* Jeder bestätigte Account kann eigene Runden anlegen, steuern und löschen; Admins (bzw. das Server-Passwort) alle. Falsche Passwörter werden gebremst.
* Runner sehen vor dem Beitritt, was geteilt wird. Nach dem Spiel kannst du das Spiel in `/admin` mit **Löschen** entfernen, dann verschwinden Positionen und Fotos vom Server.
* Auch bei aktivierter Verwischung sieht die Spielleitung immer die exakten Positionen.

## Dateien

```
server.js          Server (API, Live-Updates, Sichtbarkeitsregeln, Accounts, Quests, Fähigkeiten)
lib/catalog.js     Alle Fähigkeiten und Quests (Namen, Texte, Standardwerte)
lib/smtp.js        Mini-SMTP-Client für Bestätigungs-Mails
lib/geo.js         Entfernungen, große Orte über Overpass
lib/anticheat.js   VPN- und GPS-Fälschungs-Erkennung
lib/store.js       SQLite-Speicher (Spiele, Accounts, Standorte)
lib/social.js      Profile, Saisons, Freunde, Einladungen, Push-Abos
lib/zip.js         ZIP-Download aller Fotos (ohne Abhängigkeiten)
lib/webpush.js     Web Push (VAPID + Verschlüsselung nach RFC 8291), ohne Abhängigkeiten
test/features.mjs  Schneller Test (Neustart, Chat, Zuschauer, Abklingzeiten, Seitenwechsel …)
test/e2e.mjs       End-to-End-Test inkl. Quests/Pickups/Live-Strafe (npm test, ca. 2 Minuten)
public/            Startseite, Spielseite, Admin-Bereich, Bestenliste, Galerie
Dockerfile, docker-compose.yml, Caddyfile.example, manhunt.service.example
```
