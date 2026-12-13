<div align="center">
  <img src="public/luminashot-mark.svg" width="80" alt="">
  <h1>LuminaShot</h1>
  <p><strong>Capture um detalhe, faça suas anotações e compartilhe em segundos.</strong><br>
  Capturas de tela, gravação e histórico da área de transferência em um só aplicativo.</p>
  <p>
    <a href="https://github.com/wilywork/LuminaShot/releases/latest"><img alt="Última versão" src="https://img.shields.io/github/v/release/wilywork/LuminaShot?color=7c3aed&label=LuminaShot"></a>
    <a href="https://github.com/wilywork/LuminaShot/actions/workflows/linux-check.yml"><img alt="Linux build" src="https://github.com/wilywork/LuminaShot/actions/workflows/linux-check.yml/badge.svg?branch=main"></a>
    <a href="https://github.com/sponsors/wilywork"><img alt="Apoiar o LuminaShot" src="https://img.shields.io/badge/Apoiar%20o%20LuminaShot-6d28d9?logo=githubsponsors&amp;logoColor=white"></a>
    <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24c8db?logo=tauri&logoColor=white">
  </p>
  <p><a href="https://github.com/wilywork/LuminaShot/releases/latest"><strong>Baixar</strong></a> &nbsp; · &nbsp; <a href="https://wilywork.github.io/LuminaShot/">Demonstração</a> &nbsp; · &nbsp; <a href="#instalação">Instalação</a> &nbsp; · &nbsp; <a href="README.md">English</a> &nbsp; · &nbsp; <a href="LICENSE">Licença GPL-3.0</a></p>
</div>

![Seleção do LuminaShot com gravação, microfone e som do computador à esquerda, ferramentas de anotação à direita e ações de exportação abaixo](docs/capture-overlay.jpg)

## Da captura à explicação

Pressione **Print Screen**, selecione o detalhe que quer mostrar e adicione uma seta ou passos numerados. Use **Ctrl+C** para colar a imagem em uma conversa ou **Ctrl+S** para salvá-la. As barras de ferramentas ficam fora da imagem exportada.

| Tarefa | Recursos |
| --- | --- |
| Capturar | Selecione uma região, um monitor, a janela ativa ou a tela inteira. Use o temporizador para capturar um menu aberto. |
| Anotar | Desenhe formas e setas, insira textos, numere instruções, destaque uma linha ou cubra detalhes com preenchimento sólido. |
| Gravar | Escolha área, qualidade, FPS e contagem regressiva. Controle o microfone e o som do computador separadamente. |
| Reutilizar | Reabra capturas recentes, pesquise textos e imagens copiados e fixe itens de uso frequente. |

![No editor de captura, um círculo destaca a casa e uma seta aponta para ela](docs/annotate.gif)

## Instalação

Baixe o instalador correspondente na [última versão](https://github.com/wilywork/LuminaShot/releases/latest). Os arquivos de assinatura e o `latest.json` são usados pelo atualizador.

| Sistema | Instalador | Gravação | Histórico da área de transferência |
| --- | --- | --- | --- |
| Windows 10/11 x64 | `_x64-setup.exe` | MP4 | Criptografado ou só na sessão |
| Ubuntu, Debian e Zorin OS x64 | `_amd64.deb` | WebM | Criptografado com o chaveiro do sistema ou só na sessão |
| macOS Intel e Apple Silicon | `_universal.dmg` | Indisponível | Só na sessão |

No Linux, execute `sudo apt install ./luminashot_*_amd64.deb` em uma pasta que contenha apenas o pacote baixado. No macOS, abra o DMG e arraste o LuminaShot para Aplicativos. A assinatura é ad hoc.

**Já usa o canal antigo?** Instale a versão 1.0.0 pelo atualizador. Depois de reiniciar, o LuminaShot passa a consultar as versões assinadas deste repositório. Você também pode verificar as atualizações no rodapé da tela inicial.

## Idioma

> Se a sua instalação da v1.0.0 ainda não tem o seletor de idioma, reinstale o [instalador atualizado da mesma versão](https://github.com/wilywork/LuminaShot/releases/tag/v1.0.0). O atualizador só oferece versões mais recentes.

Abra **Configurações → Sistema → Idioma**. A opção **Padrão do sistema** usa português do Brasil em sistemas configurados em português e inglês nos demais. Se preferir, escolha **English** ou **Português (Brasil)**. O aplicativo salva sua escolha.

<details>
<summary>Ver configurações de idioma</summary>

![Alternando entre o idioma do sistema, português do Brasil e inglês](docs/language.gif)

</details>

## Atalhos de teclado

| Padrão | Ação |
| --- | --- |
| <kbd>Print Screen</kbd> | Selecionar uma região |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> | Capturar a tela inteira |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>M</kbd> | Capturar o monitor selecionado |
| <kbd>Super</kbd> + <kbd>V</kbd> | Abrir o histórico da área de transferência quando ativado |
| <kbd>A</kbd> / <kbd>T</kbd> / <kbd>N</kbd> | Usar seta, texto ou numeração no editor |

Se o sistema já usar alguma combinação, altere os atalhos globais em **Configurações → Atalhos**.

### Privacidade da área de transferência

O histórico começa desativado. Para registrar cópias, abra **Configurações → Área de transferência**. Desative o armazenamento criptografado para manter as cópias apenas na sessão ou escolha limpar itens não fixados ao sair. [Como os dados são protegidos](docs/clipboard-privacy.md).

<details>
<summary>Gravação no Linux</summary>

Na tela inicial, configure o áudio, a qualidade e os FPS. Clique em **Selecionar área para gravar**, marque a região e clique no botão de gravação. No Wayland, selecione uma área de um único monitor. O GNOME usa o Mutter e mostra o indicador de gravação na barra do sistema. Em ambientes que usam o portal, autorize o compartilhamento do monitor da área se o seletor aparecer. O LuminaShot reutiliza a autorização quando o portal permite lembrar a seleção.

A barra permite pausar, retomar, alternar o microfone e o som do computador, finalizar e abrir o WebM salvo em **Vídeos/LuminaShot**. Em X11 e em sessões Wayland com XWayland disponível, o contorno tracejado fica do lado de fora do recorte para preservar os pixels do vídeo. Onde houver espaço, a barra também abre fora da área. Arraste-a pela alça para mudar de posição.

A gravação usa os componentes GStreamer disponíveis no sistema. Em Debian e Ubuntu, os plugins de vídeo vêm de `gstreamer1.0-plugins-base` e `gstreamer1.0-plugins-good`. O Wayland também precisa de `gstreamer1.0-pipewire` e de um compositor ou portal de desktop compatível com ScreenCast. O aplicativo informa quando um componente necessário está ausente. Para gravar o microfone ou o som do computador, é preciso ter PulseAudio ou a interface PulseAudio do PipeWire. A barra abre cada fonte quando você a ativa e a libera ao silenciar.

</details>

## Desenvolvimento

Instale **Bun**, **Rust estável** e os [pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/) para a sua plataforma.

<details>
<summary>Dependências do Linux · Ubuntu 24.04 recomendado</summary>

```bash
sudo apt update && sudo apt install -y \
  build-essential \
  curl \
  wget \
  file \
  libssl-dev \
  libgtk-3-dev \
  libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  libxdo-dev \
  libpipewire-0.3-dev \
  libspa-0.2-dev \
  libclang-dev \
  libdbus-1-dev \
  libgbm-dev \
  libdrm-dev
```

Versões antigas dos cabeçalhos do PipeWire/SPA podem não ter as APIs usadas pelo gravador.

</details>

```bash
git clone https://github.com/wilywork/LuminaShot.git
cd LuminaShot
bun install --frozen-lockfile
bun run tauri dev
```

| Comando | Função |
| --- | --- |
| `bun run dev` | Abrir a interface no navegador com funções nativas limitadas |
| `bun run build` · `bun run test` | Verificar tipos, compilar e testar o frontend |
| `bun run build:exe` · `bun run build:deb` · `bun run build:dmg` | Gerar o instalador no sistema correspondente |
| `bun run dev:landing` · `bun run build:landing` | Visualizar o site ou gerar o conteúdo de `dist-landing/` |

<details>
<summary>Publicação de uma versão assinada</summary>

1. Execute `bun run version:sync X.Y.Z` e atualize a entrada do aplicativo em `src-tauri/Cargo.lock` com `cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1`.
2. Confira com `bun run version:sync vX.Y.Z --check`, rode os testes e envie o commit à main.
3. Envie a tag `vX.Y.Z` ou execute o workflow **Release** na main com essa tag. O GitHub Actions cria um rascunho, monta os pacotes, valida o manifesto e as assinaturas e publica a versão.

Configure `TAURI_SIGNING_PRIVATE_KEY` nos secrets do Actions e, se necessário, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. A chave deve corresponder à chave pública instalada. O workflow usa o token automático do próprio repositório para publicar.

</details>

[Arquitetura](docs/architecture.md) · [Fluxos de interface](docs/ui-flows.md) · [Roadmap](docs/roadmap.md) · [ADR 0001](docs/decisions/0001-tauri-rust-react.md)

## Apoie o LuminaShot

O LuminaShot foi útil? [Dê uma estrela no GitHub](https://github.com/wilywork/LuminaShot) ou compartilhe a [demonstração interativa](https://wilywork.github.io/LuminaShot/).

Se o LuminaShot ajuda você a explicar um problema ou criar um tutorial, [apoie o desenvolvimento pelo GitHub Sponsors](https://github.com/sponsors/wilywork). Escolha qualquer valor, uma vez ou mensalmente. Sua contribuição me ajuda a testar diferentes sistemas, corrigir falhas e manter todos os recursos gratuitos.

### Sugestões e problemas

[Relate um problema ou sugira uma melhoria](https://github.com/wilywork/LuminaShot/issues). Inclua a versão do aplicativo, o sistema operacional e os passos para reproduzir o problema. Remova informações privadas de capturas e logs.

## Licença

Copyright © 2026 WilyWork. O LuminaShot é distribuído sob a [Licença Pública Geral GNU, versão 3 apenas](LICENSE) (`GPL-3.0-only`).

Você pode usar, modificar e redistribuir o LuminaShot, inclusive comercialmente. Se distribuir uma versão modificada, mantenha a GPLv3. Ao distribuir binários, disponibilize também o código-fonte correspondente conforme os termos da licença.
