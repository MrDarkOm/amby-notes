import type { WhatsNewTexts } from "./types"

const texts: WhatsNewTexts = {
  "0.1.10": {
    summary:
      "Una tienda de complementos, 11 idiomas nuevos y un aspecto renovado. Amby también es más rápido con bóvedas grandes.",
    notice: {
      title: "El Estudio creativo es ahora un complemento aparte.",
      text: "Descárguelo una vez. Sus archivos siguen en la bóveda.",
    },
    plugins: {
      title: "Complementos de la tienda",
      text: [
        "Los complementos oficiales y de la comunidad se instalan con un clic y pueden actualizarse automáticamente. También puede añadir el suyo desde un ZIP o GitHub.",
        "Si algo falla, el modo seguro desactiva los complementos sin eliminarlos.",
      ],
    },
    themes: {
      title: "Nuevo aspecto",
      text: "Los colores son más suaves y hay un editor de temas con 18 colores principales.",
    },
    languages: {
      title: "11 idiomas más",
    },
    groups: [
      {
        title: "Escritura y bases de datos",
        items: [
          "Escriba `/` → «Fecha» para insertar la fecha de hoy y `==texto==` para resaltar.",
          "Tablero de tareas: estado, responsable, etiquetas y dependencias.",
          "Las páginas de bases de datos se abren a todo el ancho de la ventana.",
        ],
      },
      {
        title: "Interfaz",
        items: [
          "Los marcadores y los archivos comparten un área, y sus secciones se pueden reordenar u ocultar.",
          "El botón central del ratón abre un archivo, enlace o etiqueta en una pestaña nueva.",
          "La búsqueda en los ajustes encuentra lo que necesita incluso con una errata.",
        ],
      },
      {
        title: "Línea de comandos e IA",
        items: [
          "Ayuda en inglés y ruso, errores claros y autocompletado.",
          "Antes de un cambio, la IA muestra exactamente qué será distinto.",
        ],
      },
      {
        title: "Correcciones",
        items: [
          "Windows: los atajos funcionan con cualquier distribución de teclado y el guardado se reintenta si un archivo está bloqueado un momento.",
          "Deshacer recupera movimientos, cambios de nombre y eliminaciones, y no toca los archivos que aparecieron después.",
          "Los cambios hechos solo con el ratón siempre llegan al archivo.",
        ],
      },
    ],
  },
  "0.1.9": {
    summary:
      "Las notas se pueden dividir en páginas. El Estudio creativo incorpora un tablero de capítulos, escenas y menciones por nombre. La IA propone cambios en tarjetas que usted aprueba y puede deshacer.",
  },
  "0.1.8": {
    summary:
      "El Estudio creativo se ha rehecho: una carpeta por bóveda, personajes y lugares vinculados a las historias, y una trama sostenida por eventos clave y arcos.",
  },
}

export default texts
