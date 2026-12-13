# Auditoria de Funcionalidades - 2026-04-11

## Resumo

Esta auditoria compara o estado atual do projeto com a lista de funcionalidades solicitadas.

Legenda:
- IMPLEMENTADO: funcional e acessivel na UI/fluxo principal.
- PARCIAL: existe base tecnica, mas falta UX completa, configuracao, robustez ou backend dedicado.
- PENDENTE: ainda nao implementado no produto.

## Captura

- IMPLEMENTADO: captura de area selecionada.
- IMPLEMENTADO: captura fullscreen.
- IMPLEMENTADO: captura de monitor especifico.
- IMPLEMENTADO: captura com delay/timer (0s a 10s).
- IMPLEMENTADO: copiar imagem para a area de transferencia.
- IMPLEMENTADO: salvar imagem em arquivo.

## Compartilhamento

- PENDENTE: upload da captura para a internet.
- PENDENTE: gerar link compartilhavel.

## Edicao

- IMPLEMENTADO: editar a captura.
- IMPLEMENTADO: desenho livre / lapis.
- IMPLEMENTADO: linhas.
- IMPLEMENTADO: setas.
- IMPLEMENTADO: retangulos.
- IMPLEMENTADO: circulos.
- IMPLEMENTADO: texto.
- IMPLEMENTADO: highlight / marca-texto.
- PENDENTE: blur / desfoque.
- PENDENTE: pixelate / pixelizacao.
- PENDENTE: numeracao incremental.
- IMPLEMENTADO: caixa solida de cor.
- PENDENTE: seletor de cor / color picker (amostragem de pixel da imagem).
- IMPLEMENTADO: undo.
- IMPLEMENTADO: redo.

## Interacao e produtividade

- IMPLEMENTADO: mover a selecao por teclado (setas, Ctrl/Cmd para passo maior).
- IMPLEMENTADO: redimensionar a selecao por teclado (Shift + setas).
- PARCIAL: abrir em outro aplicativo (atualmente revela no explorador; falta acao direta abrir no app-alvo).
- IMPLEMENTADO: atalhos de teclado (conjunto padrao na overlay/editor).
- PENDENTE: atalhos configuraveis.

## Produto e plataforma

- PENDENTE: linha de comando (CLI).
- PARCIAL: configuracao de interface, botoes, atalhos e salvamento (interface e salvamento existem; falta configuracao completa de atalhos e preferencias avancadas).
- IMPLEMENTADO: historico de screenshots (local, com miniaturas e metadados).
- PENDENTE: pesquisa por imagens semelhantes.

## Riscos / Observacoes tecnicas

- A base de captura nativa esta estavel para Windows/Linux no fluxo principal.
- O editor de anotacao agora cobre ferramentas de marcacao essenciais; filtros de processamento de imagem (blur/pixelate) exigem pipeline dedicado.
- Funcionalidades online (upload/share/similaridade) exigem definicao de servico remoto, politica de privacidade e tratamento de credenciais.

## Proximo lote recomendado

1. Upload + link compartilhavel com provedor configuravel.
2. Blur e pixelate com processamento em canvas e exportacao consistente.
3. Atalhos configuraveis com persistencia e conflito de teclas.
4. Numeracao incremental e color picker real (amostragem do pixel).
5. CLI para captura automatizada e integracao com scripts.
