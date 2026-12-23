import type { WhatsNewTexts } from "./types"

const texts: WhatsNewTexts = {
  "0.1.10": {
    summary:
      "Un negozio di plugin, 11 nuove lingue e un aspetto rinnovato. Amby è anche più veloce con i vault grandi.",
    notice: {
      title: "Lo Studio creativo ora è un plugin separato.",
      text: "Scaricalo una volta. I tuoi file sono ancora nel vault.",
    },
    plugins: {
      title: "Plugin dal negozio",
      text: [
        "I plugin ufficiali e della community si installano con un clic e possono aggiornarsi automaticamente. Puoi anche aggiungerne uno tuo da ZIP o da GitHub.",
        "Se qualcosa non funziona, la modalità provvisoria disattiva i plugin senza rimuoverli.",
      ],
    },
    themes: {
      title: "Nuovo aspetto",
      text: "I colori sono più tranquilli e un editor dei temi offre 18 colori principali.",
    },
    languages: {
      title: "Altre 11 lingue",
    },
    groups: [
      {
        title: "Scrittura e database",
        items: [
          "Digita `/` → «Data» per inserire la data di oggi e `==testo==` per evidenziare.",
          "Bacheca delle attività: stato, assegnatario, etichette e dipendenze.",
          "Le pagine dei database si aprono a tutta la larghezza della finestra.",
        ],
      },
      {
        title: "Interfaccia",
        items: [
          "Segnalibri e file condividono un'area, e puoi riordinarne o nasconderne le sezioni.",
          "Il clic centrale apre un file, un link o un tag in una nuova scheda.",
          "La ricerca nelle impostazioni trova ciò che serve anche con un errore di battitura.",
        ],
      },
      {
        title: "Riga di comando e IA",
        items: [
          "Guida in inglese e russo, errori chiari e completamento.",
          "Prima di una modifica, l'IA mostra esattamente che cosa cambierà.",
        ],
      },
      {
        title: "Correzioni",
        items: [
          "Windows: le scorciatoie funzionano con qualsiasi layout di tastiera e il salvataggio viene ritentato se un file è bloccato per un momento.",
          "Annulla ripristina spostamenti, rinomine ed eliminazioni, e non tocca i file comparsi dopo.",
          "Le modifiche fatte solo con il mouse arrivano sempre nel file.",
        ],
      },
    ],
  },
  "0.1.9": {
    summary:
      "Le note si possono dividere in pagine. Lo Studio creativo riceve una bacheca dei capitoli, le scene e le menzioni per nome. L'IA propone le modifiche come schede che approvi e puoi annullare.",
  },
  "0.1.8": {
    summary:
      "Lo Studio creativo è stato ricostruito: una cartella per vault, personaggi e luoghi collegati alle storie, e una trama tenuta insieme da eventi chiave e archi.",
  },
}

export default texts
