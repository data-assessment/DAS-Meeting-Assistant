# Fehler beheben

## Microsoft öffnet localhost

Die Desktop-App verwendet eine lokale Oberfläche. Nach der Anmeldung auf der Microsoft-Seite kann der Browser zu localhost zurückkehren. Wechseln Sie zur App und prüfen Sie **Einstellungen → Verbindungen → Microsoft**. Bei einem Fehler genügt dem Support die Meldung. Die vollständige Anmeldeadresse kann einen Anmeldecode enthalten.

## Die Sprachverbindung bricht im Meeting ab

Die Aufnahme läuft weiter. Die App behält bis zu etwa eine Minute Ton im Arbeitsspeicher, verbindet sich selbst neu und setzt nach den zuletzt erkannten Worten fort. Eine Windows-Benachrichtigung meldet Abbruch und Wiederaufnahme. Bleibt eine Lücke, nennt das Protokoll sie. Die Sprechernummern beginnen nach einer Neuverbindung neu. Es wird kein Ton auf der Festplatte gespeichert. Bleibt der Dienst zehn Minuten unerreichbar, endet die Aufnahme und das Protokoll umfasst das Meeting bis dahin.

## Die Aufnahme endet an einem Zeitlimit

Prüfen Sie **Einstellungen → Allgemein → Maximale Minuten**. Die App warnt fünf Minuten vorher. `0` bedeutet kein Limit.

## Kein automatischer Start

Prüfen Sie den automatischen Start und die Microsoft-Verbindung. Für einen manuellen Start öffnen Sie den Recorder. Das Schließen des Recorder-Fensters beendet kein laufendes Meeting.

## Nur eine Gesprächsseite erscheint

Prüfen Sie während des Sprechens beide Quellen unter **Audio prüfen**. Kontrollieren Sie das in Teams ausgewählte Gerät, die PC-Wiedergabe und die Erkennungssprache. Aus einem knappen Protokoll allein lässt sich die Ursache nicht bestimmen.

## Export ist nicht verfügbar

Prüfen Sie, ob das Protokoll noch verarbeitet wird, das lokale Speichern erfolgreich war und das Ziel aktiviert ist. Prüfen Sie Verbindung und Kontoberechtigung. Wenn eine vorherige Übermittlung erfolgreich gewesen sein könnte, sehen Sie zuerst am Ziel nach.

## Im Fenster steht „Not Found“

Öffnen Sie die App erneut über den Infobereich. Fehlt die lokale Oberfläche nach einem Update, reparieren oder installieren Sie dieselbe Edition erneut. Das Diagnoseprotokoll der Managed-Edition liegt unter `%LOCALAPPDATA%\MeetingTranscriber\Managed\transcriber.log`.
