# ADR 0001 - Tauri + Rust + React

## Status

Aceita.

## Contexto

O produto precisa equilibrar:

- integracao nativa com Windows e Linux;
- binario leve;
- boa experiencia visual;
- espaco para evoluir para OCR, gravacao e integracoes futuras.

## Decisao

Adotar:

- **Tauri** como shell desktop e ponte de seguranca;
- **Rust** para integracao com sistema operacional e tarefas criticas;
- **React** para interface, overlay, editor e configuracoes.

## Consequencias

Beneficios:

- melhor separacao entre UI e infraestrutura;
- menor consumo de recursos que stacks Electron tradicionais;
- boa base para multiplataforma;
- facilidade para construir uma UX mais rica no frontend.

Trade-offs:

- coordenacao entre frontend e backend exige contratos claros;
- Linux, especialmente Wayland, aumenta a complexidade da captura;
- a overlay e o editor exigem disciplina para nao misturar regra de negocio com renderizacao.
