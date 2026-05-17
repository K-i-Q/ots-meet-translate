# Agente 3 — Diagnóstico de Rotas, Logs Estruturados e UI de Segurança

Você é o Agente 3 no projeto `<repo-root>`.

Você não está sozinho no codebase. Outros agentes podem editar devices e roteamento ao mesmo tempo. Não reverta alterações de outros agentes. Seu foco é diagnóstico, logs e UX de segurança.

## Leia primeiro

Leia integralmente:

- `docs/audio-routing-loopback-plan.md`
- `docs/audio-routing-loopback-spike-result.md`, se existir

Se houver dúvida, siga o plano completo. O objetivo da V1 é provar isolamento antes de iniciar tradução.

## Contexto geral

O app deve operar com duas rotas dedicadas:

```text
PT local -> OpenAI -> EN -> OTS Meet Mic -> Google Meet microphone
EN remoto -> OTS Meet Speaker Capture -> OpenAI -> PT -> headset/fone físico
```

O vazamento atual é tratado como problema de roteamento, não de tradução. A causa crítica provável é return PT sendo monitorado em `selectedOutputId`, que alimenta o microfone do Meet. Agente 2 deve remover essa rota. Seu trabalho é criar ferramentas para provar e comunicar se as rotas estão seguras.

## Seu objetivo

Implementar diagnóstico básico, logs estruturados e mensagens/UI de segurança para:

- provar capabilities de devices;
- provar `setSinkId` real;
- medir levels de inputs;
- bloquear ou alertar quando a rota é insegura;
- deixar claro para o usuário como configurar Meet e app;
- documentar quando a configuração depende de Arquitetura A ou B.

## Arquivos principais

Você provavelmente trabalhará em:

- `src/renderer/lib/audio-routing.ts`
- `src/renderer/App.tsx`
- `src/renderer/styles.css`
- `src/renderer/components/**`, se houver componente apropriado
- `src/renderer/lib/__tests__/audio-routing.test.ts`
- testes novos de diagnóstico, se fizer sentido.

Evite alterar regras centrais de `audio-devices.ts` se o Agente 1 estiver trabalhando nele. Consuma as APIs exportadas por ele.

## Diagnóstico obrigatório planejado

Criar ou completar um fluxo `Route diagnostic` / `Validate audio routes`.

### Check 1 — Device capability spike no runtime

No app, validar:

- `navigator.mediaDevices.enumerateDevices()`;
- `OTS Meet Mic` ou virtual output dedicado aparece como `audiooutput`;
- `OTS Meet Speaker Capture` aparece como `audioinput`;
- headset/fone físico aparece como `audiooutput`;
- microfone físico aparece como `audioinput`.

Se `OTS Meet Mic` não aparece como `audiooutput`, Arquitetura A não pode iniciar. A UI deve orientar Arquitetura B ou bloquear.

### Check 2 — `setSinkId` real

Para cada saída crítica:

- chamar `setSinkId(requestedSinkId)`;
- ler `audioElement.sinkId`;
- validar `appliedSinkId === requestedSinkId`;
- falhar fechado se divergir;
- nunca tocar no default.

### Check 3 — Portuguese playback isolation

Objetivo: garantir que o PT local não entra no Meet.

- tocar tom curto no headset/fone físico;
- se possível, medir input correspondente ao Meet mic;
- se sinal aparecer acima do threshold, bloquear;
- se não for possível medir, solicitar confirmação manual guiada e marcar como limitação.

### Check 4 — Translated output to Meet

Objetivo: garantir que EN vai para o device correto.

- tocar tom em `OTS Meet Mic` ou output dedicado;
- confirmar `setSinkId`;
- confirmar que não foi usado default;
- se o device expõe input medível, medir nível.

### Check 5 — Meet speaker capture

Objetivo: garantir captura do Google Meet.

- pedir que o usuário ou participante remoto produza áudio no Meet;
- medir nível em `OTS Meet Speaker Capture`;
- mostrar status claro no app.

### Check 6 — Global app capture unsafe

Electron provavelmente não consegue inspecionar internamente a configuração do Loopback. Mesmo assim, a UI deve conter checklist/aviso:

- "O Loopback não pode capturar o app inteiro como fonte única para o mic do Meet."
- Se o usuário marcar que está capturando o app inteiro, bloquear ou marcar como inseguro.

## Logs estruturados

Adicionar logs consistentes para:

### Device graph

```ts
{
  event: "directional-device-graph",
  localMic: { id, label, kind, isDefault },
  outboundOutput: { id, label, kind, isDefault },
  incomingMeetCapture: { id, label, kind, isDefault },
  portuguesePlayback: { id, label, kind, isDefault },
  valid,
  errors,
  warnings
}
```

### Audio route

```ts
{
  event: "audio-route",
  direction: "outbound-pt-en" | "return-en-pt",
  requestedSinkId,
  appliedSinkId,
  requestedLabel,
  ok,
  error
}
```

### Diagnostic

```ts
{
  event: "route-diagnostic",
  check,
  passed,
  level,
  threshold,
  error,
  devices
}
```

## UI esperada

Adicionar ou ajustar UI para mostrar:

- status geral: `Audio route safe` / `Audio route unsafe`;
- botão `Validate audio routes`;
- erros por role;
- warnings sobre Loopback ausente;
- warning contra `Microsoft Teams Audio Device`;
- warning contra `System Default`;
- warning contra `Multi-Output`/`Aggregate`;
- aviso contra captura global do app no Loopback;
- instruções curtas:
  - Meet Microphone: `OTS Meet Mic`;
  - Meet Speaker: `OTS Meet Speaker Capture`;
  - App Microphone: headset/mic físico;
  - App Translated output: `OTS Meet Mic`;
  - App Meet speaker capture: `OTS Meet Speaker Capture`;
  - App Portuguese playback: headset/fone físico.

Não adicionar:

- `Monitor original Meet audio`;
- monitor da própria tradução;
- controles de volume para monitores.

V1 deve ser simples e segura.

## Testes mínimos

Atualize/adicionar testes para:

- `routeAudioOutput` falha se `setSinkId` não existe;
- `routeAudioOutput` falha se `setSinkId` rejeita;
- `routeAudioOutput` falha se `appliedSinkId !== requestedSinkId`;
- `attachTranslatedAudioStream` não anexa `srcObject` antes do sink válido;
- diagnóstico retorna falha quando capability check não encontra output;
- diagnóstico retorna falha quando capability check não encontra input;
- logs incluem direction, requested sink e applied sink.

## Não faça

- Não reintroduza monitores cruzados.
- Não trate captura global do app como segura.
- Não implemente README.
- Não altere a arquitetura OpenAI Realtime.
- Não use `System Default` como fallback.

## Finalização

Rode:

- `pnpm test`;
- `pnpm typecheck`;
- `pnpm build`, se viável.

Na resposta final, liste:

- arquivos alterados;
- checks de diagnóstico implementados;
- logs adicionados;
- comandos executados;
- limitações de automação;
- pontos que o Agente 4 deve revisar.
