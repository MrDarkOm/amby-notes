import type { WhatsNewTexts } from "./types"

const texts: WhatsNewTexts = {
  "0.1.10": {
    summary:
      "Uma loja de plugins, 11 novos idiomas e um visual renovado. O Amby também está mais rápido com cofres grandes.",
    notice: {
      title: "O Estúdio criativo agora é um plugin separado.",
      text: "Baixe-o uma vez. Seus arquivos continuam no cofre.",
    },
    plugins: {
      title: "Plugins da loja",
      text: [
        "Os plugins oficiais e da comunidade são instalados com um clique e podem ser atualizados automaticamente. Você também pode adicionar o seu de um ZIP ou do GitHub.",
        "Se algo der errado, o modo de segurança desativa os plugins sem removê-los.",
      ],
    },
    themes: {
      title: "Novo visual",
      text: "As cores estão mais suaves, e um editor de temas oferece 18 cores principais.",
    },
    languages: {
      title: "Mais 11 idiomas",
    },
    groups: [
      {
        title: "Escrita e bancos de dados",
        items: [
          "Digite `/` → “Data” para inserir a data de hoje e `==texto==` para destacar.",
          "Quadro de tarefas: status, responsável, etiquetas e dependências.",
          "As páginas de bancos de dados abrem na largura total da janela.",
        ],
      },
      {
        title: "Interface",
        items: [
          "Favoritos e arquivos dividem uma área, e você pode reordenar ou ocultar suas seções.",
          "O clique do meio abre um arquivo, link ou tag em uma nova aba.",
          "A busca nas configurações encontra o que você precisa mesmo com erro de digitação.",
        ],
      },
      {
        title: "Linha de comando e IA",
        items: [
          "Ajuda em inglês e russo, erros claros e preenchimento automático.",
          "Antes de uma alteração, a IA mostra exatamente o que vai mudar.",
        ],
      },
      {
        title: "Correções",
        items: [
          "Windows: os atalhos funcionam em qualquer layout de teclado, e o salvamento é repetido quando um arquivo fica bloqueado por um momento.",
          "Desfazer recupera movimentações, renomeações e exclusões e não mexe em arquivos que surgiram depois.",
          "Alterações feitas só com o mouse sempre chegam ao arquivo.",
        ],
      },
    ],
  },
  "0.1.9": {
    summary:
      "As notas podem ser divididas em páginas. O Estúdio criativo ganhou um quadro de capítulos, cenas e menções por nome. A IA sugere alterações em cartões que você aprova e pode desfazer.",
  },
  "0.1.8": {
    summary:
      "O Estúdio criativo foi refeito: uma pasta por cofre, personagens e lugares ligados às histórias, e uma trama sustentada por eventos-chave e arcos.",
  },
}

export default texts
