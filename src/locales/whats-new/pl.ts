import type { WhatsNewTexts } from "./types"

const texts: WhatsNewTexts = {
  "0.1.10": {
    summary:
      "Sklep z wtyczkami, 11 nowych języków i odświeżony wygląd. Amby działa też szybciej z dużymi sejfami.",
    notice: {
      title: "Studio twórcze jest teraz osobną wtyczką.",
      text: "Wystarczy pobrać ją raz. Twoje pliki nadal są w sejfie.",
    },
    plugins: {
      title: "Wtyczki ze sklepu",
      text: [
        "Oficjalne wtyczki i wtyczki społeczności instaluje się jednym kliknięciem i mogą aktualizować się automatycznie. Własną wtyczkę możesz dodać z pliku ZIP lub z GitHuba.",
        "Gdy coś nie działa, tryb bezpieczny wyłącza wtyczki, ale ich nie usuwa.",
      ],
    },
    themes: {
      title: "Nowy wygląd",
      text: "Kolory są spokojniejsze, a edytor motywów oferuje 18 kolorów podstawowych.",
    },
    languages: {
      title: "11 kolejnych języków",
    },
    groups: [
      {
        title: "Pisanie i bazy danych",
        items: [
          "Wpisz `/` → „Data”, aby wstawić dzisiejszą datę, a `==tekst==`, aby wyróżnić tekst.",
          "Tablica zadań: status, osoba przypisana, etykiety i zależności.",
          "Strony baz danych otwierają się na całą szerokość okna.",
        ],
      },
      {
        title: "Interfejs",
        items: [
          "Zakładki i pliki są w jednym obszarze, a jego sekcje można przestawiać lub ukrywać.",
          "Środkowy przycisk myszy otwiera plik, link lub tag w nowej karcie.",
          "Wyszukiwanie w ustawieniach znajduje to, czego szukasz, nawet z literówką.",
        ],
      },
      {
        title: "Wiersz poleceń i AI",
        items: [
          "Pomoc po angielsku i rosyjsku, zrozumiałe błędy i uzupełnianie.",
          "Przed zmianą AI pokazuje dokładnie, co będzie inaczej.",
        ],
      },
      {
        title: "Poprawki",
        items: [
          "Windows: skróty działają w każdym układzie klawiatury, a zapis jest ponawiany, gdy plik jest chwilowo zablokowany.",
          "Cofanie przywraca przeniesienia, zmiany nazw i usunięcia i nie rusza plików, które pojawiły się później.",
          "Zmiany zrobione samą myszą zawsze trafiają do pliku.",
        ],
      },
    ],
  },
  "0.1.9": {
    summary:
      "Notatki można dzielić na strony. Studio twórcze zyskało tablicę rozdziałów, sceny i wzmianki po imieniu. AI proponuje zmiany na kartach, które zatwierdzasz i możesz cofnąć.",
  },
  "0.1.8": {
    summary:
      "Studio twórcze zostało zbudowane od nowa: jeden folder na sejf, postacie i miejsca powiązane z historiami oraz fabuła oparta na kluczowych wydarzeniach i wątkach.",
  },
}

export default texts
