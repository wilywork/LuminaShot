# Arquitetura do LuminaShot

## Visao geral

O LuminaShot esta organizado em duas metades complementares:

- **frontend React** para experiencia visual, fluxo de sessao e editor;
- **backend Tauri/Rust** para integracao com sistema operacional e capacidades nativas.

## Camadas

### 1. Interface

Responsavel por:

- janela principal;
- overlay de selecao;
- editor rapido;
- telas de configuracoes e historico.

Mapa atual no repositório:

- `src/app`
- `src/components`
- `src/features`

### 2. Orquestracao

Responsavel por:

- receber eventos da UI;
- carregar estado inicial;
- coordenar comandos Tauri;
- manter contratos do dominio no frontend.

Mapa atual no repositório:

- `src/stores`
- `src/types`
- `src/utils`

### 3. Captura

Responsavel por:

- listar monitores;
- capturar fullscreen;
- capturar janela;
- recortar regiao;
- lidar com diferencas entre Windows e Linux.

Mapa previsto:

- `src-tauri/src/capture`

### 4. Processamento

Responsavel por:

- crop;
- anotacoes;
- blur/pixelate;
- exportacao.

Mapa previsto:

- `src-tauri/src/image`

### 5. Persistencia

Responsavel por:

- salvar configuracoes;
- manter historico;
- gerenciar cache temporario;
- suportar perfis de exportacao.

Mapa previsto:

- `src-tauri/src/storage`

## Contratos atuais

Hoje a ponte frontend-backend ja usa dois comandos reais:

- `get_bootstrap_snapshot()`
- `get_command_catalog()`

Eles servem para:

- substituir o comando demo do template;
- validar o fluxo `React -> Tauri -> Rust -> React`;
- manter a home do projeto sincronizada com o planejamento do produto.

## Atalhos globais Linux

Fluxo atual de atalhos globais no Linux:

- sessao `x11`: registro real via passive grab no backend `x11rb`;
- sessao `wayland`: registro via `xdg-desktop-portal` com `ashpd::desktop::global_shortcuts`;
- identidade do app registrada no host portal com `register_host_app`;
- App ID esperado: `com.github.wilywork.luminashot`;
- desktop entry esperado: `com.github.wilywork.luminashot.desktop` com `Exec`, `Icon`, `Categories` e `StartupNotify`.

Comandos de diagnostico expostos no Tauri:

- `linux_register_global_shortcut`
- `linux_unregister_global_shortcut`
- `linux_get_shortcut_diagnostics`
- `linux_get_portal_identity_status`

### Limitacoes reais

- `PrintScreen` pode estar reservado pelo compositor/desktop shell (conflito comum no GNOME/KDE).
- no Wayland, o bind depende da resposta do portal; o atalho so e considerado valido quando `shortcutRegistered=true`.
- quando `shortcutRegistered=false`, o frontend nao executa captura por evento de atalho e mostra mensagem explicita.
- quando houver conflito com `PrintScreen`, a UX sugere `Ctrl+Shift+Alt+S` como alternativa.

## Principios adotados

- **UI e captura nao ficam acopladas**.
- **Comportamento pós-captura silencioso**: Após capturar e realizar ações rápidas (`copy`, `save`, etc.), o aplicativo **nunca** deve focar ou restaurar o painel principal. O usuário deve permanecer no aplicativo de trabalho sem interrupção. No Wayland/Linux, restaurar ou focar o painel durante o ciclo de fechamento das overlays causa falha no WebKitGTK (tela preta e travamento). O painel só deve aparecer quando for expressamente solicitada a edição/anotação.
- **Comandos nativos devem expor contratos pequenos e estaveis**.
- **Fluxos de produto entram no codigo cedo**, mesmo antes da engine completa.
- **Diferencas de plataforma viram responsabilidade explicita do backend**.
