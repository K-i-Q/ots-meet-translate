# Agente 0 — Spike Técnico de Loopback e Capabilities

Você é o Agente 0 no projeto `<repo-root>`.

Você não está sozinho no codebase. Outros agentes podem trabalhar depois de você ou em paralelo após o seu resultado. Não reverta alterações feitas por outros agentes. Seu trabalho é bloqueante: os agentes de implementação devem ler seu resultado antes de alterar o roteamento.

## Leia primeiro

Leia o plano completo antes de fazer qualquer coisa:

- `docs/audio-routing-loopback-plan.md`

Se tiver dúvida sobre prioridade, siga o plano completo. A regra principal da V1 é isolamento total: nenhum áudio PT de retorno pode ser roteado, monitorado ou duplicado para `selectedOutputId`, `OTS Meet Mic`, BlackHole ou qualquer device usado pelo Google Meet como microfone.

## Contexto geral

O app `ots-meet-translate` é um Electron/React que faz tradução bidirecional no Google Meet usando OpenAI Realtime.

Fluxo esperado de ida:

1. Usuário local fala português.
2. App captura o microfone físico/headset.
3. App envia PT para OpenAI Realtime.
4. OpenAI retorna EN.
5. App toca EN em um device virtual usado pelo Google Meet como microfone.
6. Pessoa remota escuta EN.

Fluxo esperado de retorno:

1. Pessoa remota fala inglês no Google Meet.
2. Meet toca esse áudio em um device virtual de captura.
3. App captura esse device.
4. App envia EN para OpenAI Realtime.
5. OpenAI retorna PT.
6. App toca PT apenas no headset/fone físico local.

Problema atual:

- O áudio PT do retorno está vazando para a pessoa remota.
- O plano identifica como risco crítico o monitor `return PT -> selectedOutputId`.
- `selectedOutputId` alimenta o microfone do Meet, então qualquer PT enviado para ele pode vazar.
- `Microsoft Teams Audio Device` não deve ser tratado como arquitetura principal.

Arquitetura recomendada:

- `OTS Meet Mic`: device virtual dedicado para receber EN do app e ser usado como microfone do Google Meet.
- `OTS Meet Speaker Capture`: device virtual dedicado para receber o speaker do Google Meet e ser capturado pelo app.
- Headset/fone físico: único destino do PT de retorno.

## Objetivo deste agente

Executar e documentar o spike técnico obrigatório antes da implementação.

Você precisa descobrir como os devices aparecem no ambiente real do Electron/Chromium:

- se `OTS Meet Mic` aparece como `audiooutput`;
- se `OTS Meet Speaker Capture` aparece como `audioinput`;
- se `OTS Meet Mic` pode ser usado com `HTMLAudioElement.setSinkId(...)`;
- se `OTS Meet Speaker Capture` pode ser usado com `navigator.mediaDevices.getUserMedia(...)`;
- se os labels e IDs permanecem utilizáveis depois de refresh/restart;
- se a implementação deve seguir Arquitetura A ou Arquitetura B.

## Arquiteturas a decidir

### Arquitetura A

Use esta se o spike confirmar:

- `OTS Meet Mic` aparece como `audiooutput`;
- `OTS Meet Mic` aceita `setSinkId`;
- `OTS Meet Speaker Capture` aparece como `audioinput`;
- `OTS Meet Speaker Capture` aceita `getUserMedia`.

Fluxo:

```text
App EN --setSinkId--> OTS Meet Mic --> Google Meet microphone
Google Meet speaker --> OTS Meet Speaker Capture --getUserMedia--> App EN->PT
App PT --setSinkId--> headset/fone físico
```

### Arquitetura B

Use esta se `OTS Meet Mic` não aparecer como `audiooutput` utilizável pelo Electron.

Fluxo:

```text
App EN --setSinkId--> virtual output dedicado --> device usado pelo Meet como mic
Google Meet/Chrome audio --> Loopback OTS Meet Speaker Capture --> App EN->PT
App PT --setSinkId--> headset/fone físico
```

Importante: Arquitetura B não pode usar captura global do app Electron como fonte única se isso misturar outbound EN e return PT.

## Escopo permitido

Você pode:

- rodar o app localmente se necessário;
- adicionar scripts temporários somente se forem claramente removidos ao final;
- usar console do app, DevTools ou logs;
- criar documentação do resultado do spike.

Evite alterar código de produção. Se precisar adicionar um helper temporário para listar devices dentro do app, deixe claro, remova no fim ou documente exatamente o que ficou.

## Arquivo de saída obrigatório

Crie ou atualize:

- `docs/audio-routing-loopback-spike-result.md`

Esse arquivo deve conter:

```text
# Resultado do Spike Técnico de Loopback

Data:
macOS:
Electron/Chromium:
Loopback:

## Devices encontrados

| Label | Kind | Device ID resumido | Group ID resumido | Papel esperado | Resultado |

## Testes executados

### enumerateDevices()
- resultado:

### setSinkId em OTS Meet Mic
- passou/falhou:
- requestedSinkId:
- appliedSinkId:
- erro:

### getUserMedia em OTS Meet Speaker Capture
- passou/falhou:
- level detectado:
- erro:

### Estabilidade de labels/IDs
- resultado:

### Risco de captura global do app
- Loopback captura app inteiro? sim/não/desconhecido
- seguro para V1? sim/não

## Decisão

- Arquitetura A viável: sim/não
- Arquitetura B necessária: sim/não
- Bloqueios:
- Recomendações para os agentes de implementação:
```

## Validações obrigatórias

Antes de concluir, confirme:

- `navigator.mediaDevices.enumerateDevices()` foi listado no ambiente real do app.
- Você verificou os tipos `audioinput` e `audiooutput`.
- Você testou ou documentou por que não conseguiu testar `setSinkId`.
- Você testou ou documentou por que não conseguiu testar `getUserMedia`.
- Você registrou se `OTS Meet Mic` pode ser usado como sink.
- Você registrou se `OTS Meet Speaker Capture` pode ser usado como input.
- Você indicou Arquitetura A ou B.
- Você alertou se houver captura global do app no Loopback.

## Não faça

- Não implemente a refatoração principal.
- Não altere README.
- Não adicione monitor de áudio.
- Não crie fallback para `System Default`.
- Não aceite `Microsoft Teams Audio Device` como solução principal.
- Não deixe código temporário sem explicar.

## Finalização

Na resposta final, liste:

- arquivo criado/alterado;
- devices encontrados;
- Arquitetura A ou B;
- bloqueios;
- comandos executados;
- qualquer teste que não pôde ser feito.
