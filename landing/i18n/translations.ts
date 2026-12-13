export const translations = {
  en: {
    language: "Language",
    install: "Installation",
    installTitle: "Get LuminaShot",
    installHint: "Choose your operating system to download the latest version.",
    guides: {
      Windows: "Download the x64 setup executable and follow the installer prompts.",
      Linux: "On Debian, Ubuntu or Zorin OS, open the amd64 package with your software installer.",
      macOS: "Open the universal disk image and drag LuminaShot into Applications.",
    },
    downloadError: "Couldn’t get the latest installer. Try again in a moment.",
    title: "Capture it.",
    titleAccent: "Your way.",
    description:
      "Annotate screenshots, record video and find what you copied, all in one lightweight desktop app.",
    theme: "Dark mode",
    modes: { capture: "Capture", recording: "Record", clipboard: "Clipboard" },
    demo: "Interactive preview",
    example: "Notes from the trip",
    heading: "More than screenshots",
    download: "Download LuminaShot",
    downloadShort: "Download",
    platformsLabel: "Supported operating systems",
    previewAlt:
      "LuminaShot capture with recording and audio controls on the left, annotation tools on the right and export controls below.",
    featuresLabel: "Features",
    available: "available",
    features: {
      capture: {
        title: "Screenshots",
        description: "Select a region, add arrows, text or blur, then copy or save the screenshot.",
      },
      clipboard: {
        title: "Clipboard history",
        description: "Turn on history to search, pin and reuse text, links and images you copied.",
      },
      recording: {
        title: "Screen recording",
        description: "On Windows and Linux, record a selected region and pause or resume as needed.",
      },
    },
    releaseHistory: "Releases",
    license: "Noncommercial license",
    star: "Star on GitHub",
    sponsor: "Support LuminaShot",
  },
  pt: {
    language: "Idioma",
    install: "Instalação",
    installTitle: "Baixe o LuminaShot",
    installHint: "Escolha seu sistema operacional para baixar a versão mais recente.",
    guides: {
      Windows: "Baixe o instalador x64 e siga as instruções na tela.",
      Linux: "No Debian, Ubuntu ou Zorin OS, abra o pacote amd64 com o instalador de aplicativos.",
      macOS: "Abra a imagem de disco universal e arraste o LuminaShot para a pasta Aplicativos.",
    },
    downloadError: "Não foi possível obter o instalador mais recente. Tente novamente em instantes.",
    title: "Capture a tela.",
    titleAccent: "Do seu jeito.",
    description: "Faça anotações nas capturas, grave a tela e acesse seu histórico de cópias em um só lugar.",
    theme: "Modo escuro",
    modes: { capture: "Captura", recording: "Gravação", clipboard: "Histórico" },
    demo: "Prévia interativa",
    example: "Anotações da viagem",
    heading: "Além da captura de tela",
    download: "Baixar LuminaShot",
    downloadShort: "Baixar",
    platformsLabel: "Sistemas compatíveis",
    previewAlt:
      "Captura do LuminaShot com controles de gravação e áudio à esquerda, ferramentas de anotação à direita e opções de exportação abaixo.",
    featuresLabel: "Recursos",
    available: "disponível",
    features: {
      capture: {
        title: "Captura de tela",
        description: "Selecione uma área, adicione setas, texto ou desfoque e copie ou salve a imagem.",
      },
      clipboard: {
        title: "Histórico de cópias",
        description:
          "Ative o histórico para buscar, fixar e reutilizar textos, links e imagens que você copiou.",
      },
      recording: {
        title: "Gravação de tela",
        description: "No Windows e no Linux, grave a área selecionada e pause ou retome quando precisar.",
      },
    },
    releaseHistory: "Versões",
    license: "Licença não comercial",
    star: "Dar estrela no GitHub",
    sponsor: "Apoiar o LuminaShot",
  },
};

export type Language = keyof typeof translations;
export type Translations = (typeof translations)[Language];
