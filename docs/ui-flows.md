# Fluxos de UI

## Fluxo 1 - Captura por regiao

1. Usuario pressiona `PrintScreen`.
2. Overlay fullscreen aparece.
3. Usuario arrasta a area desejada.
4. Captura e recorte sao confirmados.
5. Editor rapido abre.
6. Usuario salva, copia ou descarta.

## Fluxo 2 - Janela ativa

1. Usuario escolhe "Capturar janela".
2. O backend identifica a janela alvo.
3. A imagem e capturada.
4. Preview ou editor rapido e exibido.

## Fluxo 3 - Captura silenciosa

1. Usuario escolhe um modo automatico.
2. Captura e exportacao acontecem sem abrir editor.
3. Arquivo e salvo na pasta padrao.
4. Caminho ou imagem vao para o clipboard.

## Regras de UX importantes

- **NUNCA dar foco ou restaurar o painel principal após tirar screenshot**:
  - Ações rápidas como cópia (`copy`), salvamento (`save`), copiar caminho (`copy-path`), revelar (`reveal`) ou abrir (`open-app`) executam silenciosamente em segundo plano sem trazer a janela principal para a frente e sem roubar o foco do usuário;
  - O painel principal só deve ser restaurado e focado se o usuário escolher explicitamente uma ferramenta de anotação/edição (`annotate-rectangle`, `annotate-arrow`, `annotate-text`, `print`);
  - Se a captura for iniciada via atalho global (`PrintScreen`) e cancelada (`Esc`), o painel principal deve continuar exatamente como estava (oculto em segundo plano);
  - Forçar `show()` ou `setFocus()` no painel após fechar a overlay em sessões Wayland/Linux quebra o contexto gráfico do WebKitGTK, causa tela preta (#09111a) e trava o app;
- a overlay nao deve capturar a si mesma;
- multi-monitor precisa respeitar coordenadas globais;
- o feedback visual deve ser imediato;
- `Esc` precisa cancelar sem deixar residuos;
- o pos-captura deve exigir o menor numero de cliques possivel.
