import type { WhatsNewTexts } from "./types"

const texts: WhatsNewTexts = {
  "0.1.10": {
    summary:
      "Une boutique de plugins, 11 nouvelles langues et une apparence rafraîchie. Amby est aussi plus rapide avec les grands coffres.",
    notice: {
      title: "L’Atelier créatif est désormais un plugin à part.",
      text: "Téléchargez-le une fois. Vos fichiers sont toujours dans le coffre.",
    },
    plugins: {
      title: "Des plugins depuis la boutique",
      text: [
        "Les plugins officiels et ceux de la communauté s’installent en un clic et peuvent se mettre à jour automatiquement. Vous pouvez aussi ajouter le vôtre depuis un ZIP ou GitHub.",
        "En cas de problème, le mode sans échec désactive les plugins sans les supprimer.",
      ],
    },
    themes: {
      title: "Une nouvelle apparence",
      text: "Les couleurs sont plus douces et un éditeur de thèmes propose 18 couleurs principales.",
    },
    languages: {
      title: "11 langues de plus",
    },
    groups: [
      {
        title: "Écriture et bases de données",
        items: [
          "Tapez `/` → « Date » pour insérer la date du jour et `==texte==` pour surligner.",
          "Tableau des tâches : statut, responsable, étiquettes et dépendances.",
          "Les pages de bases de données s’ouvrent sur toute la largeur de la fenêtre.",
        ],
      },
      {
        title: "Interface",
        items: [
          "Les favoris et les fichiers partagent une zone dont vous pouvez réordonner ou masquer les sections.",
          "Le clic du milieu ouvre un fichier, un lien ou une étiquette dans un nouvel onglet.",
          "La recherche dans les réglages trouve ce qu’il faut même avec une faute de frappe.",
        ],
      },
      {
        title: "Ligne de commande et IA",
        items: [
          "Aide en anglais et en russe, erreurs claires et complétion.",
          "Avant une modification, l’IA montre exactement ce qui va changer.",
        ],
      },
      {
        title: "Corrections",
        items: [
          "Windows : les raccourcis fonctionnent avec toutes les dispositions de clavier, et l’enregistrement est retenté si un fichier est brièvement verrouillé.",
          "Annuler rétablit les déplacements, renommages et suppressions, sans toucher aux fichiers apparus ensuite.",
          "Les modifications faites uniquement à la souris arrivent toujours dans le fichier.",
        ],
      },
    ],
  },
  "0.1.9": {
    summary:
      "Les notes peuvent être divisées en pages. L’Atelier créatif gagne un tableau des chapitres, des scènes et des mentions par nom. L’IA propose des modifications sous forme de cartes que vous approuvez et pouvez annuler.",
  },
  "0.1.8": {
    summary:
      "L’Atelier créatif est entièrement refait : un dossier par coffre, des personnages et des lieux liés aux histoires, et une intrigue portée par des événements clés et des arcs.",
  },
}

export default texts
