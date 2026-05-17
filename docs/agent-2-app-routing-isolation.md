# Agente 2 — Isolamento de Roteamento no App e Remoção do Vazamento PT

Você é o Agente 2 no projeto `<repo-root>`.

Você não está sozinho no codebase. Outros agentes podem editar outros módulos em paralelo. Não reverta alterações de outros agentes. Seu escopo principal é o roteamento dentro do app React/Electron.

## Leia primeiro

Leia integralmente:

- `docs/audio-routing-loopback-plan.md`
- `docs/audio-routing-loopback-spike-result.md`, se existir

Se houver dúvida, siga o plano completo. A prioridade da V1 é isolamento total.

## Contexto geral

O app tem dois fluxos OpenAI Realtime:

### Outbound PT -> EN

```text
microfone físico -> app -> OpenAI Realtime -> EN -> OTS Meet Mic -> Google Meet microphone
```

### Return EN -> PT

```text
Google Meet speaker -> OTS Meet Speaker Capture -> app -> OpenAI Realtime -> PT -> headset/fone físico
```

O problema atual é que o PT de retorno está vazando para a pessoa remota. O plano identifica como risco crítico o monitor que toca `return PT` em `selectedOutputId`. Como `selectedOutputId` é usado para alimentar o microfone do Meet, esse monitor precisa ser removido completamente na V1.

## Seu objetivo

Alterar `src/renderer/App.tsx` para garantir que:

- outbound EN vá apenas para o device do Meet microphone (`selectedOutputId`);
- return PT vá apenas para o headset/fone físico (`incomingOutputId`);
- nenhum return PT seja tocado, monitorado ou duplicado em `selectedOutputId`;
- nenhum return PT seja enviado para `OTS Meet Mic`, BlackHole ou equivalente do Meet microphone;
- não exista monitor cruzado na V1;
- o app bloqueie start se a validação de grafo não estiver segura;
- os textos da UI não prometam monitoramento opcional na V1.

## Arquivos sob sua responsabilidade

Principal:

- `src/renderer/App.tsx`

Possíveis, se necessário:

- `src/renderer/lib/status-copy.ts`
- `src/renderer/components/StatusPanel.tsx`
- testes relacionados ao comportamento de App, se existirem ou forem adicionados.

Evite editar `audio-devices.ts` e `audio-routing.ts` salvo se precisar consumir APIs novas dos Agentes 1 e 3.

## Mudanças obrigatórias

### 1. Remover monitor `return PT -> selectedOutputId`

No estado atual, existe monitor de baixo volume que envia o retorno PT para `selectedOutputId`.

Remover completamente:

- refs relacionadas a esse monitor, se ficarem sem uso;
- `<audio>` dedicado a esse monitor, se existir;
- chamadas de `routeAudioOutput(...)` ou `attachTranslatedAudioStream(...)` para esse monitor;
- qualquer volume baixo que envie return PT para device do Meet.

Não apenas esconder por flag. Não deixar opção desligada. Na V1 o monitor não deve existir.

### 2. Garantir rota única do return PT

`return-en-pt` deve ter apenas este destino:

```text
incomingOutputId -> headset/fone físico validado
```

Se `incomingOutputId` for virtual, default, BlackHole, `OTS Meet Mic`, `OTS Meet Speaker Capture`, Microsoft Teams Audio, Multi-Output ou Aggregate, o app deve bloquear.

### 3. Garantir rota outbound

`outbound-pt-en` deve continuar indo para:

```text
selectedOutputId -> OTS Meet Mic ou virtual output dedicado
```

Não misturar retorno PT com essa rota.

### 4. Remover monitores cruzados da V1

Remover também qualquer monitor cruzado que duplique outbound EN para o headset, se ele complicar isolamento ou UI. A primeira versão deve ter somente:

- outbound principal;
- return principal.

Monitoramento da própria tradução ou áudio original do Meet fica para versão futura.

### 5. Bloqueios antes do start

Antes de iniciar `Start` e `Start return`, o app deve:

- usar `validateDirectionalDeviceGraph(...)`;
- bloquear se `graphValidation.valid === false`;
- exibir mensagem clara;
- não capturar microfone nem conectar OpenAI se o grafo estiver inseguro.

Se o Agente 1 expuser validações adicionais de capability check, integre-as aqui.

### 6. Textos de UI

Atualizar textos para deixar claro:

- Google Meet Microphone deve ser `OTS Meet Mic`;
- Google Meet Speaker deve ser `OTS Meet Speaker Capture`;
- Portuguese playback deve ser headset/fone físico;
- Microsoft Teams Audio é legacy/experimental;
- V1 não monitora áudio original do Meet;
- V1 não monitora a própria tradução.

## Regras de segurança

É erro crítico se qualquer um destes acontecer:

- `return-en-pt` chama `attachTranslatedAudioStream` com `selectedOutputId`;
- `return-en-pt` chama `routeAudioOutput` com `selectedOutputId`;
- um `<audio>` de retorno PT usa sink do Meet;
- PT de retorno é duplicado para BlackHole;
- PT de retorno é duplicado para `OTS Meet Mic`;
- o app usa `System Default` como fallback;
- o app toca áudio mesmo após falha de `setSinkId`.

## Testes e verificação

Rode:

- `pnpm typecheck`;
- `pnpm test`;
- se possível, `pnpm build`.

Além disso, busque no código:

- `selectedOutputId` dentro do bloco de retorno;
- `incomingMonitor`;
- `outboundMonitor`;
- `SPEAKER_SIDE_TRANSLATION_MONITOR_VOLUME`;
- `return-en-pt`.

Confirme que nenhum caminho PT de retorno aponta para o device do Meet.

## Não faça

- Não implemente o diagnóstico completo se isso for escopo do Agente 3.
- Não altere README.
- Não reintroduza TTS fallback.
- Não adicione `Monitor original Meet audio`.
- Não adicione monitor de baixo volume da própria tradução.
- Não trate `Microsoft Teams Audio Device` como solução principal.

## Finalização

Na resposta final, liste:

- arquivos alterados;
- todos os monitores removidos;
- como o return PT agora é roteado;
- comandos executados;
- qualquer teste que falhou ou não pôde ser rodado;
- dependências do Agente 1 ou Agente 3.
