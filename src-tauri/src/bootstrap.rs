use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppManifest {
    pub name: &'static str,
    pub slogan: &'static str,
    pub version: &'static str,
    pub status: &'static str,
    pub current_phase: &'static str,
    pub summary: &'static str,
}

#[derive(Serialize)]
pub struct Pillar {
    pub label: &'static str,
    pub detail: &'static str,
}

#[derive(Serialize)]
pub struct ArchitectureLayer {
    pub title: &'static str,
    pub summary: &'static str,
    pub ownership: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureModeCard {
    pub id: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    pub trigger: &'static str,
    pub status: &'static str,
}

#[derive(Serialize)]
pub struct EditorTool {
    pub name: &'static str,
    pub purpose: &'static str,
    pub status: &'static str,
}

#[derive(Serialize)]
pub struct SettingsArea {
    pub name: &'static str,
    pub summary: &'static str,
    pub status: &'static str,
}

#[derive(Serialize)]
pub struct ShortcutPreset {
    pub keys: &'static str,
    pub purpose: &'static str,
    pub status: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    pub title: &'static str,
    pub captured_at: &'static str,
    pub mode: &'static str,
    pub action: &'static str,
}

#[derive(Serialize)]
pub struct PlatformNote {
    pub platform: &'static str,
    pub focus: &'static str,
    pub considerations: Vec<&'static str>,
}

#[derive(Serialize)]
pub struct RoadmapPhase {
    pub phase: &'static str,
    pub title: &'static str,
    pub focus: &'static str,
    pub status: &'static str,
    pub deliverables: Vec<&'static str>,
}

#[derive(Serialize)]
pub struct ChecklistItem {
    pub label: &'static str,
    pub status: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapSnapshot {
    pub app: AppManifest,
    pub pillars: Vec<Pillar>,
    pub architecture: Vec<ArchitectureLayer>,
    pub capture_modes: Vec<CaptureModeCard>,
    pub editor_tools: Vec<EditorTool>,
    pub export_actions: Vec<&'static str>,
    pub settings_areas: Vec<SettingsArea>,
    pub shortcut_presets: Vec<ShortcutPreset>,
    pub history_preview: Vec<HistoryItem>,
    pub platform_notes: Vec<PlatformNote>,
    pub roadmap: Vec<RoadmapPhase>,
    pub acceptance_checklist: Vec<ChecklistItem>,
}

#[derive(Serialize)]
pub struct NativeCommandSpec {
    pub name: &'static str,
    pub signature: &'static str,
    pub purpose: &'static str,
    pub readiness: &'static str,
}

pub fn bootstrap_snapshot() -> BootstrapSnapshot {
    BootstrapSnapshot {
        app: AppManifest {
            name: "LuminaShot",
            slogan: "Capture. Marque. Compartilhe.",
            version: env!("CARGO_PKG_VERSION"),
            status: "Fase 1 em andamento",
            current_phase: "Fundacao do aplicativo",
            summary: "Base inicial do desktop app com shell Tauri, modulos React, contratos de dominio e painel de produto para orientar a implementacao do MVP.",
        },
        pillars: vec![
            Pillar {
                label: "Captura sem atrito",
                detail: "Atalhos globais, overlay rapida e menor friccao possivel entre a intencao e o screenshot.",
            },
            Pillar {
                label: "Edicao imediata",
                detail: "Preview, anotacoes e exportacao precisam acontecer sem tirar o usuario do fluxo.",
            },
            Pillar {
                label: "Base para crescer",
                detail: "A arquitetura ja considera historico, OCR, gravacao e integracoes futuras sem colar tudo na UI.",
            },
        ],
        architecture: vec![
            ArchitectureLayer {
                title: "Interface",
                summary: "Janela principal, overlay de selecao, editor e telas de configuracoes/historico.",
                ownership: "Frontend React e componentes reutilizaveis",
            },
            ArchitectureLayer {
                title: "Orquestracao",
                summary: "Fluxos de sessao, eventos da UI e ponte entre webview e comandos Tauri.",
                ownership: "Hooks, store e contratos de dominio",
            },
            ArchitectureLayer {
                title: "Captura",
                summary: "Enumeracao de monitores, captura fullscreen, janela ativa e recorte por regiao.",
                ownership: "Rust + abstracoes por plataforma",
            },
            ArchitectureLayer {
                title: "Processamento",
                summary: "Crop, anotacoes, blur e exportacao futura em multiplos formatos.",
                ownership: "Pipeline de imagem isolado da interface",
            },
            ArchitectureLayer {
                title: "Persistencia",
                summary: "Configuracoes, historico, cache temporario e perfis de exportacao.",
                ownership: "Storage local com comandos nativos dedicados",
            },
        ],
        capture_modes: vec![
            CaptureModeCard {
                id: "region",
                title: "Selecao por regiao",
                description: "Fluxo principal do produto, com overlay fullscreen, drag e toolbar contextual.",
                trigger: "PrintScreen",
                status: "scaffolded",
            },
            CaptureModeCard {
                id: "full-screen",
                title: "Tela inteira",
                description: "Captura direta para exportacao automatica ou abertura no editor rapido.",
                trigger: "Ctrl + Shift + S",
                status: "planned",
            },
            CaptureModeCard {
                id: "window",
                title: "Janela ativa",
                description: "Recorte voltado para produtividade, com foco em janelas de trabalho.",
                trigger: "Alt + PrintScreen",
                status: "planned",
            },
            CaptureModeCard {
                id: "monitor",
                title: "Monitor especifico",
                description: "Necessario para setups multi-monitor com coordenadas globais e DPI misto.",
                trigger: "Menu do tray",
                status: "planned",
            },
        ],
        editor_tools: vec![
            EditorTool {
                name: "Seta",
                purpose: "Anotacao de apontamento rapido para tutoriais, bugs e feedback visual.",
                status: "planned",
            },
            EditorTool {
                name: "Retangulo",
                purpose: "Marcacao objetiva de trechos importantes logo apos a captura.",
                status: "planned",
            },
            EditorTool {
                name: "Texto",
                purpose: "Notas curtas e rotulos sem precisar abrir um editor externo.",
                status: "planned",
            },
            EditorTool {
                name: "Blur simples",
                purpose: "Ocultacao rapida de dados sensiveis antes de salvar ou compartilhar.",
                status: "planned",
            },
        ],
        export_actions: vec![
            "Salvar PNG em pasta configuravel",
            "Copiar imagem para clipboard",
            "Copiar caminho do arquivo",
            "Cancelar e descartar a sessao",
        ],
        settings_areas: vec![
            SettingsArea {
                name: "Atalhos globais",
                summary: "Persistir combinacoes, validar conflitos e expor defaults seguros.",
                status: "planned",
            },
            SettingsArea {
                name: "Exportacao",
                summary: "Pasta padrao, nomeacao automatica e comportamento pos-captura.",
                status: "planned",
            },
            SettingsArea {
                name: "Inicializacao",
                summary: "Subir com o sistema, operar em tray e reduzir friccao no dia a dia.",
                status: "planned",
            },
            SettingsArea {
                name: "Historico",
                summary: "Retencao local, miniaturas e reabertura de capturas recentes.",
                status: "scaffolded",
            },
        ],
        shortcut_presets: vec![
            ShortcutPreset {
                keys: "PrintScreen",
                purpose: "Abrir selecao por regiao",
                status: "planned",
            },
            ShortcutPreset {
                keys: "Ctrl + Shift + S",
                purpose: "Capturar tela inteira",
                status: "planned",
            },
            ShortcutPreset {
                keys: "Alt + PrintScreen",
                purpose: "Capturar janela ativa",
                status: "planned",
            },
        ],
        history_preview: vec![
            HistoryItem {
                title: "Mock de recorte por regiao",
                captured_at: "08 Abr 2026, 21:10",
                mode: "region",
                action: "Salvar PNG",
            },
            HistoryItem {
                title: "Preview de janela ativa",
                captured_at: "08 Abr 2026, 20:42",
                mode: "window",
                action: "Copiar imagem",
            },
            HistoryItem {
                title: "Sessao fullscreen automatica",
                captured_at: "08 Abr 2026, 19:58",
                mode: "full-screen",
                action: "Copiar caminho",
            },
        ],
        platform_notes: vec![
            PlatformNote {
                platform: "Windows",
                focus: "DPI scaling, clipboard de imagem e overlay sem flicker precisam ser validados cedo.",
                considerations: vec![
                    "Validar multi-monitor com escalas diferentes.",
                    "Garantir que WebView2 nao degrade a transparencia da overlay.",
                    "Preparar autostart e tray para instalacao final.",
                ],
            },
            PlatformNote {
                platform: "Linux",
                focus: "Wayland e X11 exigem estrategia explicita de captura e fallback por compositor.",
                considerations: vec![
                    "Documentar restricoes de Wayland desde a PoC.",
                    "Testar fullscreen e regiao em ambientes com portais.",
                    "Separar bugs por compositor para reduzir ambiguidade.",
                ],
            },
        ],
        roadmap: vec![
            RoadmapPhase {
                phase: "Fase 1",
                title: "Setup do projeto",
                focus: "Base visual, contratos de dominio, organizacao modular e documentacao viva.",
                status: "current",
                deliverables: vec![
                    "Shell Tauri ativo",
                    "Workspace React organizado por features",
                    "Comandos nativos de bootstrap",
                ],
            },
            RoadmapPhase {
                phase: "Fase 2",
                title: "Infraestrutura nativa",
                focus: "Tray icon, atalhos globais, clipboard e persistencia inicial.",
                status: "next",
                deliverables: vec![
                    "Atalho global configuravel",
                    "Configuracoes persistidas",
                    "App residente na bandeja",
                ],
            },
            RoadmapPhase {
                phase: "Fase 3",
                title: "Modulo de captura",
                focus: "Enumeracao de monitores, fullscreen, janela e regiao com tratamento de erros.",
                status: "later",
                deliverables: vec![
                    "Captura de tela inteira",
                    "Captura por monitor",
                    "Captura por janela ativa",
                ],
            },
            RoadmapPhase {
                phase: "Fase 4",
                title: "Overlay de selecao",
                focus: "Experiencia estilo Flameshot com dimmer, resize e toolbar contextual.",
                status: "later",
                deliverables: vec![
                    "Selecao com drag",
                    "Confirmacao com Enter",
                    "Cancelamento com Esc",
                ],
            },
            RoadmapPhase {
                phase: "Fase 5",
                title: "Editor e exportacao",
                focus: "Anotacao, undo/redo, exportacao e automacoes de uso diario.",
                status: "later",
                deliverables: vec![
                    "Ferramentas basicas de anotacao",
                    "Salvar e copiar",
                    "Historico de capturas",
                ],
            },
        ],
        acceptance_checklist: vec![
            ChecklistItem {
                label: "App inicializa corretamente no shell desktop",
                status: "scaffolded",
            },
            ChecklistItem {
                label: "Atalho global abre a overlay de captura",
                status: "planned",
            },
            ChecklistItem {
                label: "Usuario consegue selecionar uma regiao",
                status: "planned",
            },
            ChecklistItem {
                label: "Imagem pode ser salva",
                status: "planned",
            },
            ChecklistItem {
                label: "Imagem pode ser copiada para o clipboard",
                status: "planned",
            },
            ChecklistItem {
                label: "Editor oferece ao menos 3 anotacoes basicas",
                status: "planned",
            },
            ChecklistItem {
                label: "App fica acessivel pela bandeja do sistema",
                status: "planned",
            },
            ChecklistItem {
                label: "Configuracoes persistem entre execucoes",
                status: "planned",
            },
        ],
    }
}

pub fn command_catalog() -> Vec<NativeCommandSpec> {
    vec![
        NativeCommandSpec {
            name: "get_bootstrap_snapshot",
            signature: "get_bootstrap_snapshot()",
            purpose: "Entrega a visao consolidada do workspace para a UI inicial.",
            readiness: "available",
        },
        NativeCommandSpec {
            name: "get_command_catalog",
            signature: "get_command_catalog()",
            purpose: "Explicita o contrato de comandos planejados para o backend Tauri.",
            readiness: "available",
        },
        NativeCommandSpec {
            name: "list_monitors",
            signature: "list_monitors()",
            purpose: "Listar monitores e metadados necessarios para escolhas de captura.",
            readiness: "planned",
        },
        NativeCommandSpec {
            name: "capture_region",
            signature: "capture_region(x, y, width, height)",
            purpose: "Recortar uma regiao global apos a selecao feita na overlay.",
            readiness: "planned",
        },
        NativeCommandSpec {
            name: "copy_image_to_clipboard",
            signature: "copy_image_to_clipboard(payload)",
            purpose: "Enviar a captura resultante para o clipboard do sistema.",
            readiness: "planned",
        },
        NativeCommandSpec {
            name: "get_recent_captures",
            signature: "get_recent_captures()",
            purpose: "Popular o historico e permitir reabertura de sessoes recentes.",
            readiness: "planned",
        },
    ]
}
