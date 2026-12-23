import type { WhatsNewTexts } from "./types"

const texts: WhatsNewTexts = {
  "0.1.10": {
    summary:
      "Ein Plugin-Store, 11 neue Sprachen und ein aufgefrischtes Aussehen. Mit großen Vaults arbeitet Amby schneller.",
    notice: {
      title: "Die Kreativwerkstatt ist jetzt ein eigenes Plugin.",
      text: "Laden Sie es einmal herunter. Ihre Dateien liegen weiterhin im Vault.",
    },
    plugins: {
      title: "Plugins aus dem Store",
      text: [
        "Offizielle Plugins und Plugins der Community lassen sich mit einem Klick installieren und automatisch aktualisieren. Eigene Plugins fügen Sie als ZIP oder von GitHub hinzu.",
        "Wenn etwas nicht funktioniert, schaltet der abgesicherte Modus die Plugins aus, ohne sie zu entfernen.",
      ],
    },
    themes: {
      title: "Neues Aussehen",
      text: "Die Farben sind ruhiger, und ein Design-Editor bietet 18 Grundfarben.",
    },
    languages: {
      title: "11 weitere Sprachen",
    },
    groups: [
      {
        title: "Schreiben und Datenbanken",
        items: [
          "`/` → „Datum“ fügt das heutige Datum ein, `==Text==` hebt Text farbig hervor.",
          "Aufgabenboard: Status, zuständige Person, Labels und Abhängigkeiten.",
          "Datenbankseiten öffnen sich in voller Fensterbreite.",
        ],
      },
      {
        title: "Oberfläche",
        items: [
          "Lesezeichen und Dateien teilen sich einen Bereich, dessen Abschnitte Sie verschieben oder ausblenden können.",
          "Ein Klick mit der mittleren Maustaste öffnet Datei, Link oder Tag in einem neuen Tab.",
          "Die Suche in den Einstellungen findet auch bei Tippfehlern das Richtige.",
        ],
      },
      {
        title: "Befehlszeile und KI",
        items: [
          "Hilfe auf Englisch und Russisch, verständliche Fehler und Vervollständigung.",
          "Vor einer Änderung zeigt die KI genau, was sich ändert.",
        ],
      },
      {
        title: "Korrekturen",
        items: [
          "Windows: Tastenkürzel funktionieren mit jeder Tastaturbelegung, und das Speichern wird wiederholt, wenn eine Datei kurz gesperrt ist.",
          "Rückgängig stellt Verschiebungen, Umbenennungen und Löschungen wieder her und lässt später entstandene Dateien unberührt.",
          "Änderungen, die nur mit der Maus gemacht wurden, landen immer in der Datei.",
        ],
      },
    ],
  },
  "0.1.9": {
    summary:
      "Notizen lassen sich in Seiten aufteilen. Die Kreativwerkstatt erhält ein Kapitelboard, Szenen und Erwähnungen nach Namen. Die KI schlägt Änderungen als Karten vor, die Sie bestätigen und rückgängig machen können.",
  },
  "0.1.8": {
    summary:
      "Die Kreativwerkstatt ist neu aufgebaut: ein Ordner pro Vault, Figuren und Orte sind mit Geschichten verknüpft, und Ankerpunkte und Handlungsbögen halten die Handlung zusammen.",
  },
}

export default texts
