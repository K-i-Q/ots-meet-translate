# Agente 1 — Devices, Seleção Automática e Validação de Grafo

Você é o Agente 1 no projeto `<repo-root>`.

Você não está sozinho no codebase. Outros agentes podem editar arquivos diferentes em paralelo. Não reverta alterações de outros agentes. Trabalhe apenas no seu escopo e ajuste sua implementação para coexistir com mudanças dos demais.

## Leia primeiro

Leia integralmente:

- `docs/audio-routing-loopback-plan.md`
- `docs/audio-routing-loopback-spike-result.md`, se existir

Se o resultado do spike não existir, não assuma capacidades do Loopback. Nesse caso, implemente regras de validação conservadoras e documente que a decisão Arquitetura A/B depende do Agente 0.

## Contexto geral

O app faz tradução bidirecional no Google Meet:

- PT local -> OpenAI Realtime -> EN -> device virtual do Meet como microfone.
- EN remoto -> device virtual de captura -> OpenAI Realtime -> PT -> headset/fone local.

O problema atual é vazamento de PT para a pessoa remota. O plano identifica como risco crítico qualquer rota `return PT -> selectedOutputId`, porque `selectedOutputId` representa o device que alimenta o microfone do Meet.

V1 deve ter isolamento total:

- Sem monitor cruzado.
- Sem PT em `selectedOutputId`.
- Sem PT em `OTS Meet Mic`.
- Sem PT em BlackHole ou equivalente usado como microfone do Meet.
- Sem `System Default`.
- Sem `Multi-Output`/`Aggregate`.
- Sem captura global do app como fonte segura.

## Seu objetivo

Endurecer a camada de devices e validação de grafo em:

- `src/renderer/lib/audio-devices.ts`
- `src/renderer/lib/__tests__/audio-devices.test.ts`

Você é responsável por garantir que os quatro papéis críticos sejam distintos e seguros:

1. `localMicId`: microfone físico/local.
2. `outboundOutputId`: saída EN para o Meet, preferencialmente `OTS Meet Mic`.
3. `incomingInputId`: captura do speaker do Meet, preferencialmente `OTS Meet Speaker Capture`.
4. `incomingOutputId`: playback PT local, headset/fone físico.

## Regras obrigatórias de validação

Bloquear start se:

- qualquer device crítico estiver vazio, ausente ou `default`;
- `Portuguese playback` for virtual;
- `Portuguese playback` for `BlackHole`;
- `Portuguese playback` for `OTS Meet Mic`;
- `Portuguese playback` for `OTS Meet Speaker Capture`;
- `Portuguese playback` for `Microsoft Teams Audio Device`;
- `Portuguese playback` for `Multi-Output`, `Aggregate` ou `Dispositivo com Saída Múltipla`;
- `Translated output` não for `OTS Meet Mic` ou virtual output dedicado equivalente;
- `Meet speaker capture` não for `OTS Meet Speaker Capture` ou loopback dedicado equivalente;
- `Microphone` não for físico/local;
- `incomingInputId` for igual a `localMicId`;
- `outboundOutputId` for igual a `incomingOutputId`;
- `incomingInputId` for igual a `incomingOutputId`;
- `outboundOutputId` e `incomingInputId` apontarem para o mesmo device nomeado;
- `OTS Meet Mic` for usado como capture;
- `OTS Meet Speaker Capture` for usado como translated output;
- qualquer role usar `System Default`;
- qualquer role crítica usar `Multi-Output`/`Aggregate`;
- qualquer rota de retorno PT puder usar o device do Meet como microfone.

Emitir warnings para:

- `Microsoft Teams Audio Device` selecionado em qualquer papel crítico;
- BlackHole usado como alternativa legacy em vez de `OTS Meet Mic`;
- Loopback não detectado;
- headset/fone com label ambíguo;
- configuração marcada como captura global do app.

## Seleção automática esperada

Atualizar seleção automática para:

- preferir `OTS Meet Mic` antes de BlackHole em outbound output;
- preferir `OTS Meet Speaker Capture` antes de Microsoft Teams Audio em incoming capture;
- nunca escolher `System Default` para role crítica;
- nunca escolher `Microsoft Teams Audio Device` como playback PT;
- nunca escolher BlackHole como playback PT;
- nunca escolher `OTS Meet Mic` ou `OTS Meet Speaker Capture` como playback PT;
- preferir headset/fone físico para playback PT;
- preferir headset/microfone físico para local mic.

## Arquitetura A/B

Se o spike indicar Arquitetura A:

- `OTS Meet Mic` deve ser aceito como `audiooutput` para outbound output.
- `OTS Meet Speaker Capture` deve ser aceito como `audioinput` para incoming capture.

Se o spike indicar Arquitetura B:

- aceite um virtual output dedicado equivalente ao `OTS Meet Mic`, mas mantenha as mesmas regras de isolamento.
- `OTS Meet Speaker Capture` continua sendo captura dedicada do speaker do Meet.
- não aceite captura global do app como segura.

## Entregáveis

Implementar:

- padrões/regexes explícitos para `OTS Meet Mic`;
- padrões/regexes explícitos para `OTS Meet Speaker Capture`;
- validação de roles invertidas;
- bloqueio de PT em device do Meet;
- warnings de legacy/experimental;
- seleção automática compatível com Loopback;
- testes unitários.

## Testes mínimos

Atualize/adicione testes cobrindo:

- grafo válido com `OTS Meet Mic`, `OTS Meet Speaker Capture`, local mic físico e headset físico;
- bloqueia default em qualquer role;
- bloqueia playback PT virtual;
- bloqueia playback PT `BlackHole`;
- bloqueia playback PT `OTS Meet Mic`;
- bloqueia playback PT `OTS Meet Speaker Capture`;
- bloqueia playback PT `Microsoft Teams Audio Device`;
- bloqueia `Multi-Output`/`Aggregate`;
- bloqueia roles duplicadas;
- bloqueia `OTS Meet Mic` como capture;
- bloqueia `OTS Meet Speaker Capture` como translated output;
- seleciona `OTS Meet Mic` antes de BlackHole;
- seleciona `OTS Meet Speaker Capture` antes de Microsoft Teams Audio;
- marca Microsoft Teams Audio como legacy/experimental;
- capability check bloqueia quando `OTS Meet Mic` não aparece como `audiooutput`, se essa lógica ficar neste módulo;
- capability check bloqueia quando `OTS Meet Speaker Capture` não aparece como `audioinput`, se essa lógica ficar neste módulo.

## Não faça

- Não altere `App.tsx` salvo se for inevitável para ajustar tipos exportados. Se precisar, combine com o escopo do Agente 2.
- Não implemente UI de diagnóstico.
- Não altere README.
- Não adicione monitores.
- Não reintroduza fallback para `System Default`.

## Finalização

Rode os testes relevantes:

- `pnpm test -- src/renderer/lib/__tests__/audio-devices.test.ts`, se o runner suportar filtro;
- ou `pnpm test`, se necessário.

Na resposta final, liste:

- arquivos alterados;
- regras implementadas;
- testes executados;
- qualquer dependência do resultado do Agente 0;
- riscos restantes.
