import type { BootstrapSnapshot, NativeCommandSpec } from "../../types/bootstrap";

export const fallbackBootstrapSnapshot: BootstrapSnapshot = {
  app: {
    name: "LuminaShot",
    slogan: "Capture. Marque. Compartilhe.",
    version: "0.1.0",
    status: "Fase 1 em andamento",
    currentPhase: "Fundacao do aplicativo",
    summary:
      "Base inicial do desktop app com shell Tauri, modulos React, contratos de dominio e painel de produto para orientar a implementacao do MVP.",
  },
  pillars: [
    {
      label: "Captura sem atrito",
      detail: "Atalhos globais, overlay rapida e menor friccao possivel entre a intencao e o screenshot.",
    },
    {
      label: "Edicao imediata",
      detail: "Preview, anotacoes e exportacao precisam acontecer sem tirar o usuario do fluxo.",
    },
    {
      label: "Base para crescer",
      detail: "A arquitetura ja considera historico, OCR, gravacao e integracoes futuras sem colar tudo na UI.",
    },
  ],
  architecture: [
    {
      title: "Interface",
      summary: "Janela principal, overlay de selecao, editor e telas de configuracoes/historico.",
      ownership: "Frontend React e componentes reutilizaveis",
    },
    {
      title: "Orquestracao",
      summary: "Fluxos de sessao, eventos da UI e ponte entre webview e comandos Tauri.",
      ownership: "Hooks, store e contratos de dominio",
    },
    {
      title: "Captura",
      summary: "Enumeracao de monitores, captura fullscreen, janela ativa e recorte por regiao.",
      ownership: "Rust + abstracoes por plataforma",
    },
    {
      title: "Processamento",
      summary: "Crop, anotacoes, blur e exportacao futura em multiplos formatos.",
      ownership: "Pipeline de imagem isolado da interface",
    },
    {
      title: "Persistencia",
      summary: "Configuracoes, historico, cache temporario e perfis de exportacao.",
      ownership: "Storage local com comandos nativos dedicados",
    },
  ],
  captureModes: [
    {
      id: "region",
      title: "Selecao por regiao",
      description: "Fluxo principal do produto, com overlay fullscreen, drag e toolbar contextual.",
      trigger: "PrintScreen",
      status: "scaffolded",
    },
    {
      id: "full-screen",
      title: "Tela inteira",
      description: "Captura direta para exportacao automatica ou abertura no editor rapido.",
      trigger: "Ctrl + Shift + S",
      status: "planned",
    },
    {
      id: "window",
      title: "Janela ativa",
      description: "Recorte voltado para produtividade, com foco em janelas de trabalho.",
      trigger: "Alt + PrintScreen",
      status: "planned",
    },
    {
      id: "monitor",
      title: "Monitor especifico",
      description: "Necessario para setups multi-monitor com coordenadas globais e DPI misto.",
      trigger: "Menu do tray",
      status: "planned",
    },
  ],
  editorTools: [
    {
      name: "Seta",
      purpose: "Anotacao de apontamento rapido para tutoriais, bugs e feedback visual.",
      status: "planned",
    },
    {
      name: "Retangulo",
      purpose: "Marcacao objetiva de trechos importantes logo apos a captura.",
      status: "planned",
    },
    {
      name: "Texto",
      purpose: "Notas curtas e rotulos sem precisar abrir um editor externo.",
      status: "planned",
    },
    {
      name: "Blur simples",
      purpose: "Ocultacao rapida de dados sensiveis antes de salvar ou compartilhar.",
      status: "planned",
    },
  ],
  exportActions: [
    "Salvar PNG em pasta configuravel",
    "Copiar imagem para clipboard",
    "Copiar caminho do arquivo",
    "Cancelar e descartar a sessao",
  ],
  settingsAreas: [
    {
      name: "Atalhos globais",
      summary: "Persistir combinacoes, validar conflitos e expor defaults seguros.",
      status: "planned",
    },
    {
      name: "Exportacao",
      summary: "Pasta padrao, nomeacao automatica e comportamento pos-captura.",
      status: "planned",
    },
    {
      name: "Inicializacao",
      summary: "Subir com o sistema, operar em tray e reduzir friccao no dia a dia.",
      status: "planned",
    },
    {
      name: "Historico",
      summary: "Retencao local, miniaturas e reabertura de capturas recentes.",
      status: "scaffolded",
    },
  ],
  shortcutPresets: [
    {
      keys: "PrintScreen",
      purpose: "Abrir selecao por regiao",
      status: "planned",
    },
    {
      keys: "Ctrl + Shift + S",
      purpose: "Capturar tela inteira",
      status: "planned",
    },
    {
      keys: "Alt + PrintScreen",
      purpose: "Capturar janela ativa",
      status: "planned",
    },
  ],
  historyPreview: [
    {
      title: "Mock de recorte por regiao",
      capturedAt: "08 Abr 2026, 21:10",
      mode: "region",
      action: "Salvar PNG",
    },
    {
      title: "Preview de janela ativa",
      capturedAt: "08 Abr 2026, 20:42",
      mode: "window",
      action: "Copiar imagem",
    },
    {
      title: "Sessao fullscreen automatica",
      capturedAt: "08 Abr 2026, 19:58",
      mode: "full-screen",
      action: "Copiar caminho",
    },
  ],
  platformNotes: [
    {
      platform: "Windows",
      focus: "DPI scaling, clipboard de imagem e overlay sem flicker precisam ser validados cedo.",
      considerations: [
        "Validar multi-monitor com escalas diferentes.",
        "Garantir que WebView2 nao degrade a transparencia da overlay.",
        "Preparar autostart e tray para instalacao final.",
      ],
    },
    {
      platform: "Linux",
      focus: "Wayland e X11 exigem estrategia explicita de captura e fallback por compositor.",
      considerations: [
        "Documentar restricoes de Wayland desde a PoC.",
        "Testar fullscreen e regiao em ambientes com portais.",
        "Separar bugs por compositor para reduzir ambiguidade.",
      ],
    },
  ],
  roadmap: [
    {
      phase: "Fase 1",
      title: "Setup do projeto",
      focus: "Base visual, contratos de dominio, organizacao modular e documentacao viva.",
      status: "current",
      deliverables: [
        "Shell Tauri ativo",
        "Workspace React organizado por features",
        "Comandos nativos de bootstrap",
      ],
    },
    {
      phase: "Fase 2",
      title: "Infraestrutura nativa",
      focus: "Tray icon, atalhos globais, clipboard e persistencia inicial.",
      status: "next",
      deliverables: [
        "Atalho global configuravel",
        "Configuracoes persistidas",
        "App residente na bandeja",
      ],
    },
    {
      phase: "Fase 3",
      title: "Modulo de captura",
      focus: "Enumeracao de monitores, fullscreen, janela e regiao com tratamento de erros.",
      status: "later",
      deliverables: [
        "Captura de tela inteira",
        "Captura por monitor",
        "Captura por janela ativa",
      ],
    },
    {
      phase: "Fase 4",
      title: "Overlay de selecao",
      focus: "Experiencia estilo Flameshot com dimmer, resize e toolbar contextual.",
      status: "later",
      deliverables: [
        "Selecao com drag",
        "Confirmacao com Enter",
        "Cancelamento com Esc",
      ],
    },
    {
      phase: "Fase 5",
      title: "Editor e exportacao",
      focus: "Anotacao, undo/redo, exportacao e automacoes de uso diario.",
      status: "later",
      deliverables: [
        "Ferramentas basicas de anotacao",
        "Salvar e copiar",
        "Historico de capturas",
      ],
    },
  ],
  acceptanceChecklist: [
    {
      label: "App inicializa corretamente no shell desktop",
      status: "scaffolded",
    },
    {
      label: "Atalho global abre a overlay de captura",
      status: "planned",
    },
    {
      label: "Usuario consegue selecionar uma regiao",
      status: "planned",
    },
    {
      label: "Imagem pode ser salva",
      status: "planned",
    },
    {
      label: "Imagem pode ser copiada para o clipboard",
      status: "planned",
    },
    {
      label: "Editor oferece ao menos 3 anotacoes basicas",
      status: "planned",
    },
    {
      label: "App fica acessivel pela bandeja do sistema",
      status: "planned",
    },
    {
      label: "Configuracoes persistem entre execucoes",
      status: "planned",
    },
  ],
};

export const fallbackCommandCatalog: NativeCommandSpec[] = [
  {
    name: "get_bootstrap_snapshot",
    signature: "get_bootstrap_snapshot()",
    purpose: "Entrega a visao consolidada do workspace para a UI inicial.",
    readiness: "available",
  },
  {
    name: "get_command_catalog",
    signature: "get_command_catalog()",
    purpose: "Explicita o contrato de comandos planejados para o backend Tauri.",
    readiness: "available",
  },
  {
    name: "list_monitors",
    signature: "list_monitors()",
    purpose: "Listar monitores e metadados necessarios para escolhas de captura.",
    readiness: "planned",
  },
  {
    name: "capture_region",
    signature: "capture_region(x, y, width, height)",
    purpose: "Recortar uma regiao global apos a selecao feita na overlay.",
    readiness: "planned",
  },
  {
    name: "copy_image_to_clipboard",
    signature: "copy_image_to_clipboard(payload)",
    purpose: "Enviar a captura resultante para o clipboard do sistema.",
    readiness: "planned",
  },
  {
    name: "get_recent_captures",
    signature: "get_recent_captures()",
    purpose: "Popular o historico e permitir reabertura de sessoes recentes.",
    readiness: "planned",
  },
];
