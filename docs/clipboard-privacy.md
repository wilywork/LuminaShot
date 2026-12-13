# Privacidade do histórico do clipboard

Em instalações novas, **Registrar histórico** começa desligado. No Windows e no Linux, **Guardar histórico criptografado** começa ligado e passa a proteger as cópias assim que você ativa o registro. O mesmo padrão de criptografia vale para configurações antigas que ainda não tinham essa opção. Uma escolha já salva é respeitada. Desative a criptografia para manter as cópias apenas na sessão. **Limpar histórico ao sair** restringe as gravações do cofre aos itens fixados, inclusive se o aplicativo for encerrado abruptamente.

Ao escolher **Atualizar e reiniciar**, o LuminaShot grava o histórico criptografado antes de executar o instalador. Se a gravação falhar, o app mantém a sessão aberta e informa o erro. Se houver itens que as suas preferências mantêm só na sessão, o app pede confirmação antes da instalação.

## Exposição confirmada e correções

| Caminho | Exposição na versão anterior | Proteção atual |
| --- | --- | --- |
| Histórico em disco | O JSON continha textos, links, imagens e miniaturas legíveis. | O cofre usa AES-256-GCM e gravações atômicas. No Windows, a DPAPI protege a chave aleatória de cada gravação. No Linux, cada gravação deriva uma chave da chave mestra guardada no chaveiro do sistema. Os arquivos temporários também contêm dados cifrados. |
| Atualizações da interface | Um evento repassava a lista completa para as janelas. | Eventos enviam sinais sem conteúdo. O Rust pesquisa os itens e entrega prévias à janela autorizada em primeiro plano. A imagem original só é entregue ao editor a pedido. |
| Integração com o Windows | Um item restaurado podia entrar no histórico nativo e na sincronização. | Textos e imagens restaurados recebem marcadores de exclusão antes do conteúdo, na mesma operação de clipboard. O monitor respeita esses marcadores e o sinal usado por alguns gerenciadores de senhas. |
| Colagem automática no Windows | O atalho de colagem podia ser enviado após perder o foco do destinatário. | A janela original, o processo, a sequência do clipboard e a liberação das teclas modificadoras são verificados antes do Ctrl+V. Se a verificação falha, a operação fica limitada à cópia. |

No Windows, o cofre fica em `%LOCALAPPDATA%\LuminaShot\clipboard\history.v1` e o JSON legado em `%APPDATA%\LuminaShot\clipboard_history.json`. No Linux, o cofre fica em `$XDG_DATA_HOME/luminashot/clipboard/history.v1`, com `~/.local/share` como base padrão. O JSON legado fica em `$XDG_CONFIG_HOME/luminashot/clipboard_history.json`, normalmente sob `~/.config`. O arquivo de opções guarda apenas preferências.

Em distribuições como Ubuntu e Zorin OS, o cofre usa um provedor do Secret Service, como o GNOME Keyring. Quando o chaveiro está bloqueado ou indisponível, novas cópias ficam na memória. O LuminaShot tenta carregar o cofre novamente e incorpora as cópias da sessão quando o chaveiro volta a ficar disponível. [Especificação do Secret Service](https://specifications.freedesktop.org/secret-service/latest-single/)

No Windows e no Linux, a migração remove o JSON antigo depois de ler e validar o cofre gravado. Se a versão anterior já estiver no modo de sessão, ative **Guardar histórico criptografado** para migrar. Se a migração falhar ou encontrar conteúdo legado que ainda precisa ser preservado, o LuminaShot mantém o JSON e exibe um aviso. No macOS, as novas cópias ficam na sessão e o legado em JSON permanece preservado. **Apagar histórico e itens fixados** remove o histórico do LuminaShot, inclusive o legado, quando o arquivo está acessível.

## Limites

- A DPAPI e o chaveiro do Linux protegem contra a exposição do arquivo em disco. Um processo malicioso executado na mesma conta pode acessar dados quando o chaveiro está desbloqueado ou o clipboard está ativo. Cópias antigas e backups do JSON precisam ser tratados separadamente. [DPAPI no Windows](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) · [Bloqueio de chaveiros no GNOME](https://help.gnome.org/seahorse/keyring-lock.html)
- Os marcadores do Windows valem para as cópias restauradas a partir do LuminaShot. A cópia original feita em outro aplicativo pode já ter entrado no histórico ou na sincronização do Windows. O gerenciador nativo oferece seus próprios controles em **Configurações → Sistema → Área de Transferência**. [Formatos de exclusão do Windows](https://learn.microsoft.com/pt-br/windows/win32/dataxchg/clipboard-formats) · [Controles do histórico nativo](https://support.microsoft.com/en-us/windows/apps/using-the-clipboard)
- A proteção de janela usa os mecanismos de captura do sistema onde disponíveis. O texto exibido, o clipboard ativo e a memória da sessão continuam sujeitos às permissões do sistema. A exclusão de arquivos também depende das políticas de backup e do disco. [Proteção de captura de janela no Windows](https://learn.microsoft.com/pt-br/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)
