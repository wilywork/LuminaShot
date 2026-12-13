# Captura no Windows — 12/09/2026

## Diagnóstico

No desktop local de 5120 × 1600, o caminho anterior reutilizava um DIB, mas
executava BitBlt e gravava o BMP antes de responder ao frontend. Os registros
do aplicativo instalado mostravam capturas de 71 ms até mais de 1 segundo.
O benchmark reproduziu uma mediana de 299,77 ms em 15 capturas após inicialização.

A instalação local do Lightshot 5.5.0.7 contém `DXGIODScreenshot.dll`. Essa
observação motivou testar Desktop Duplication no LuminaShot; o executável do
Lightshot não foi modificado nem seu tempo de resposta foi medido.

## Implementação

- DXGI Desktop Duplication, com um dispositivo por adaptador e uma textura
  de leitura por monitor. Recursos pertencem a um único worker persistente.
- Preparação dos recursos na inicialização do aplicativo. O worker fica
  bloqueado entre solicitações: não há captura contínua do desktop.
- Leitura das linhas BGRA respeitando o pitch da textura, posições negativas,
  escala física dos monitores e lacunas entre telas. O BMP continua sem perdas.
- Cada solicitação adquire um novo frame. Se DXGI informa ausência de mudanças,
  os pixels anteriores continuam válidos. A posse do frame é liberada antes da
  próxima aquisição, conforme a recomendação da Microsoft para reduzir trabalho
  do sistema entre capturas.
- GDI permanece como fallback para rotação de tela, falhas de dispositivo,
  mudança de configuração e sessões sem suporte a Desktop Duplication.
  Uma falha descarta os recursos DXGI; uma solicitação posterior pode tentar
  inicializá-los novamente após 5 segundos.
- Captura fullscreen fora da thread da interface no Windows. O caminho síncrono
  de GTK/portal no Linux foi preservado.
- Preparação da janela principal em uma chamada nativa, sem temporizador
  JavaScript após ocultar a webview.
- Sincronização com DWM em vez dos 120 ms fixos de espera na recaptura.
- Animações DWM desabilitadas nas janelas de captura para que o backend mais
  rápido não fotografe o desaparecimento gradual da própria janela.
- Carregamento da imagem em paralelo com o posicionamento do overlay, usando
  a mesma configuração CORS no pré-carregamento e no elemento visível.
- Tempos de preparação, captura, overlay e total no log de diagnóstico quando
  o modo Debug está habilitado.

## Medições

Cada execução faz 16 capturas e calcula a mediana das últimas 15. O tempo
inclui aquisição nativa, composição dos monitores e gravação do BMP. Validação
da imagem e exclusão do arquivo ocorrem fora do intervalo medido.

| Execução | GDI anterior | DXGI | Redução da mediana |
| --- | ---: | ---: | ---: |
| Primeira comparação | 299,77 ms | 48,29 ms | 83,9% |
| Segunda comparação | 201,68 ms | 49,36 ms | 75,5% |

A segunda execução aconteceu durante o build e teve maior variabilidade:
p95 de 324,41 ms no GDI e 290,50 ms no DXGI. Os números são do backend local;
não medem todo o intervalo entre pressionar o atalho e a primeira pintura.
Na validação do executável instalado, uma captura registrou 50 ms no backend.

A primeira chamada do benchmark DXGI, incluindo a criação dos recursos, levou
739–765 ms. Na implementação de setembro, essa preparação começava no startup,
mas uma captura imediata ainda podia aguardar sua conclusão. A revisão de
outubro descrita abaixo elimina essa espera usando GDI durante a preparação.

Reprodução em PowerShell, com acesso ao desktop interativo:

```powershell
cd src-tauri
cargo run --release --offline --example capture_benchmark
cargo run --release --offline --example capture_benchmark -- --gdi
```

## Verificação

- Build TypeScript/Vite e instalador NSIS concluídos.
- 11 testes do frontend: warmup, entrega durante inicialização, sinais antigos,
  falhas, timeout, Linux, posicionamento concorrente e recaptura no Windows.
- Testes nativos: leitura de linhas com padding e coordenadas negativas,
  buffers inválidos, cores e orientação BMP, reutilização do DIB e liberação
  dos objetos GDI.
- Executável instalado substituído com backup local; hash SHA-256 comparado
  ao artefato de release.
- Na versão final instalada, a primeira captura abriu o overlay, a seleção
  de uma região exibiu as ferramentas de edição e Escape encerrou o teste.

## Referências técnicas

- [Desktop Duplication API](https://learn.microsoft.com/en-us/windows/win32/direct3ddxgi/desktop-dup-api)
- [AcquireNextFrame](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/nf-dxgi1_2-idxgioutputduplication-acquirenextframe)
- [ReleaseFrame e desempenho](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/nf-dxgi1_2-idxgioutputduplication-releaseframe)

## Inicialização e múltiplos monitores — 15/10/2026

A revisão encontrou três caminhos de falha que não eram cobertos pelos testes
anteriores:

- O overlay criado pelo Rust no startup já existia quando o frontend fazia o
  warmup. Isso pulava a espera pelo listener React, podendo perder a primeira
  captura. Agora o frontend assina BOOTSTRAPPED antes de consultar a janela e
  solicita uma confirmação nova. Uma janela ainda carregando anuncia quando
  os listeners estiverem instalados.
- O worker aguardava a inicialização do driver e, sem primeiro frame, chamava
  `RedrawWindow` com `RDW_UPDATENOW` para as janelas do desktop. Essa atualização
  síncrona foi removida. Enquanto o worker inicializa ou está ocupado, a captura
  usa GDI com contexto DPI por monitor. A resposta DXGI tem limite de 750 ms;
  uma resposta atrasada perde seu destinatário e tem seu arquivo descartado.
  Novas tentativas de inicialização ocorrem após entregar uma captura GDI,
  respeitando o intervalo de cinco segundos, sem polling durante ociosidade.
- As chamadas separadas de posição e tamanho do Tauri usavam
  `SWP_ASYNCWINDOWPOS`; a mudança de DPI podia intercalar um redimensionamento.
  No Windows, a geometria agora é aplicada por `SetWindowPos` na thread da
  janela, com posição e tamanho físicos juntos. Após os handlers de DPI, a
  aplicação repete a operação se necessário e verifica tanto o retângulo
  externo quanto a área cliente antes de exibir o overlay. Falhas são
  propagadas, em vez de ignoradas.

Arquivos BMP têm identificadores exclusivos por processo e sequência. Assim,
uma resposta DXGI atrasada e seu fallback GDI não sobrescrevem o mesmo arquivo
quando terminam no mesmo milissegundo. Esperas de READY são canceladas se a
entrega ou o posicionamento falhar.

Validação automatizada:

- 23 testes Bun, incluindo janela nativa ainda carregando, sinal de startup
  perdido, recaptura, retângulo físico com origem negativa e falha de geometria.
- 20 testes Rust, incluindo timeout de GPU, fila ocupada, captura durante
  inicialização, gravações concorrentes e uma janela Win32 real, oculta,
  posicionada em `(-2560, -320)` com área de `6400 × 2480`.
- O teste existente que escreve no clipboard falhou porque a área de
  transferência estava ocupada por outro processo. Foi excluído da execução
  dos testes de captura; não houve alteração no código de clipboard.
- Build TypeScript/Vite, release pelo Tauri com frontend incorporado e
  instalador NSIS concluídos. Artefato local:
  `src-tauri/target/release/bundle/nsis/luminashot_0.1.0_x64-setup.exe`.
  O instalador não foi executado; a versão instalada e seu autostart só serão
  atualizados ao instalar esse artefato.

No benchmark do desktop local de `5120 × 1600`, a execução com acesso ao DXGI
registrou a primeira captura em **366,64 ms**, mediana das outras 15 em
**276,00 ms** e maior amostra em **335,94 ms**. O primeiro pedido usa GDI
enquanto a GPU inicializa; o log confirmou `backend=dxgi ready` antes da
segunda captura. As 16 imagens foram decodificadas e suas dimensões conferidas,
com exclusão dos arquivos ao final. Esses tempos incluem captura e escrita do
BMP, sem medir o carregamento do overlay ou um login real do Windows. Não são
uma comparação controlada com as medições de setembro.

Reinicialização real do Windows e validação visual com escalas diferentes,
conexão/desconexão de monitor e retorno de suspensão ainda precisam ser
confirmados no aplicativo em uso. Os testes de geometria não substituem essas
condições de hardware e sessão.

## Capturas repetidas — 15/10/2026

Os cinco registros mais recentes da versão instalada mostraram captura nativa
em 97–163 ms, mas o Debug desativado não registrava a etapa seguinte. A revisão
anterior não media o carregamento da imagem na janela WebView2 real.

Foi adicionado `examples/overlay_benchmark.rs`: ele abre uma janela WebView2
oculta com o frontend real, usa um perfil separado em `target`, entrega 12
capturas novas pelo evento OPEN e aguarda READY. Cada amostra também consulta
a imagem no DOM para verificar suas dimensões. Os arquivos de captura são
apagados após a amostra, inclusive em caso de erro. O benchmark não altera a
instalação, os atalhos, o clipboard nem as preferências do usuário.

O BMP de `5120 × 1600` transfere cerca de 32,8 MB para o WebView2. Na primeira
execução, a mediana de OPEN até READY nas 11 amostras após a inicial foi
**233,77 ms**. A alteração isolada de agendamento do React não reduziu esse
tempo: a mediana seguinte foi **250,48 ms**. Um experimento com PNG sem perda
reduziu o arquivo a 1,69 MB e levou 12–14 ms para codificar; a mediana de
carregamento caiu para **78,57 ms**.

A implementação final codifica diretamente os pixels BGRA em PNG RGB opaco,
com compressão rápida e filtro Sub. Dispensa o canal alpha indefinido do
desktop, sem reduzir resolução ou alterar as cores. Na execução final, os
arquivos tinham **1.479.356 bytes**, e OPEN até READY teve mediana de
**29,73 ms**, com máximo de **32,42 ms** nas amostras quentes. A primeira amostra
da janela recém-criada levou 562,09 ms nessa etapa. O teste confere a carga e
o DOM em uma janela oculta; não mede a primeira pintura visível nem o atalho.
O DXGI retornou acesso negado nesse processo de teste e as capturas usaram
GDI, com grande variação de aquisição (60–515 ms nas amostras quentes). Portanto,
a redução de cerca de 87% se refere exclusivamente à preparação da imagem no
overlay, e não à captura completa ou a uma garantia de latência do hardware.

Também foram removidos custos específicos de recaptura:

- A dica de seleção consultava por 900 ms o proprietário do ponteiro GTK,
  que sempre retorna `None` no Windows. A consulta agora ocorre apenas no
  Linux; Windows/macOS usam diretamente a posição nativa confiável.
- O overlay aquecido mantém seu handle e a confirmação de inicialização.
  Recapturas não repetem descoberta de janela e probe BOOTSTRAPPED. Destruição,
  falha ou timeout invalidam o cache e permitem uma inicialização nova.
- O evento OPEN faz o commit do estado com `flushSync`, e o gate de imagem
  inicia em `useLayoutEffect`. Sua conclusão não depende da pintura de uma
  janela oculta. A espera de oito milissegundos após ocultar, necessária ao
  Wayland, foi retirada do Windows para não adiar o reset da sessão.
- Um registro compacto `capture-performance` passa a persistir os tempos de
  preparação, captura, overlay e total mesmo quando o Debug está desligado.

Validação: 25 testes Bun, 21 testes Rust de captura/estado e 12 amostras do
WebView2 real com o PNG nativo. O teste externo de clipboard permanece
excluído pelo conflito de acesso já documentado acima. Build Tauri release
com frontend incorporado e instalador NSIS foram regerados com essas mudanças.

Reprodução, no desktop interativo com WebView2 instalado:

```powershell
bun run build
cd src-tauri
cargo run --release --offline --features tauri/custom-protocol --example overlay_benchmark
```

O manifesto Common Controls v6/DPI dos exemplos é incorporado pelo `build.rs`.
Os resultados também ficam em `src-tauri/target/overlay-benchmark.log`.
