# Agente 4 — Consolidador Final, Integração, Testes e Validação Real

Você é o Agente 4 no projeto `<repo-root>`.

Você é o consolidador final. Só rode depois que os Agentes 0, 1, 2 e 3 terminarem. Sua função é integrar, revisar, resolver conflitos, validar o comportamento final e garantir que o app esteja coerente com o plano.

## Leia primeiro

Leia integralmente:

- `docs/audio-routing-loopback-plan.md`
- `docs/audio-routing-loopback-spike-result.md`
- relatório/final dos Agentes 1, 2 e 3, se disponível no contexto

Se houver conflito entre implementações, o plano completo manda. A prioridade máxima da V1 é isolamento total.

## Contexto geral

O app `ots-meet-translate` deve fazer:

```text
Usuário fala PT -> app -> OpenAI -> EN -> OTS Meet Mic -> pessoa remota
Pessoa remota fala EN -> OTS Meet Speaker Capture -> app -> OpenAI -> PT -> headset local
```

O bug que precisa estar eliminado:

- PT de retorno sendo ouvido pela pessoa remota.

Causa crítica provável:

- monitor `return PT -> selectedOutputId`, onde `selectedOutputId` é o device do Meet microphone.

Regra de ouro:

- nenhum áudio PT pode ser roteado, monitorado ou duplicado para `selectedOutputId`, `OTS Meet Mic`, BlackHole ou qualquer device usado pelo Meet como microfone.

## Seu objetivo

Consolidar as mudanças feitas pelos agentes anteriores e validar:

- spike/capability check foi documentado;
- arquitetura A ou B foi escolhida;
- validação de grafo está correta;
- `setSinkId` falha fechado;
- monitor PT para device do Meet foi removido;
- UI comunica configuração segura;
- diagnóstico básico funciona;
- testes passam;
- build passa;
- README/documentação está coerente, se a implementação já chegou nessa etapa.

## Checklist de revisão obrigatória

### 1. Resultado do spike

Confirmar:

- `docs/audio-routing-loopback-spike-result.md` existe;
- indica Arquitetura A ou B;
- lista devices de `enumerateDevices()`;
- confirma ou nega `OTS Meet Mic` como `audiooutput`;
- confirma ou nega `OTS Meet Speaker Capture` como `audioinput`;
- registra `setSinkId`;
- registra `getUserMedia`;
- registra risco de captura global do app.

Se o spike não existir, não tratar a implementação como validada. Marcar bloqueio.

### 2. Validação de devices

Revisar `src/renderer/lib/audio-devices.ts` e testes.

Confirmar bloqueios:

- default;
- virtual como Portuguese playback;
- BlackHole como Portuguese playback;
- `OTS Meet Mic` como Portuguese playback;
- `OTS Meet Speaker Capture` como Portuguese playback;
- Microsoft Teams Audio como Portuguese playback;
- Multi-Output/Aggregate;
- roles duplicadas;
- roles invertidas;
- local mic virtual;
- incoming capture físico/default;
- captura global do app marcada como insegura, se implementada.

### 3. Roteamento no App

Revisar `src/renderer/App.tsx`.

Buscar explicitamente por:

- `selectedOutputId`;
- `incomingOutputId`;
- `incomingMonitor`;
- `outboundMonitor`;
- `SPEAKER_SIDE_TRANSLATION_MONITOR_VOLUME`;
- `return-en-pt`;
- `attachTranslatedAudioStream`;
- `routeAudioOutput`.

Confirmar:

- outbound EN usa `selectedOutputId`;
- return PT usa apenas `incomingOutputId`;
- return PT nunca usa `selectedOutputId`;
- não existe `<audio>` escondido tocando PT no device do Meet;
- não existe monitor cruzado na V1;
- start é bloqueado com grafo inválido;
- erro é exibido claramente.

### 4. `setSinkId` e fail-closed

Revisar `src/renderer/lib/audio-routing.ts`.

Confirmar:

- `setSinkId` é chamado antes de anexar stream;
- `audioElement.sinkId` é lido após `setSinkId`;
- divergência entre solicitado/aplicado falha fechado;
- `srcObject` é limpo em falha;
- `play()` não roda em sink inválido;
- logs têm direction, requested sink e applied sink.

### 5. Diagnóstico e UI

Confirmar:

- existe botão ou rotina de validação de rotas;
- capability check aparece em UI/logs;
- aviso sobre Loopback aparece;
- aviso contra Microsoft Teams Audio aparece;
- aviso contra System Default aparece;
- aviso contra Multi-Output/Aggregate aparece;
- aviso contra captura global do app aparece;
- não existe opção `Monitor original Meet audio` na V1;
- não existe monitor da própria tradução na V1.

### 6. Documentação

Se o README tiver sido alterado, confirmar que ele não recomenda:

- `Microsoft Teams Audio Device` como arquitetura principal;
- `System Default`;
- `Multi-Output`;
- `Aggregate`;
- captura global do app Electron;
- compartilhamento de áudio de tela/aba durante modo bidirecional.

Confirmar que documenta:

- Meet Microphone: `OTS Meet Mic`;
- Meet Speaker: `OTS Meet Speaker Capture`;
- App Microphone: headset/mic físico;
- App Translated output: `OTS Meet Mic`;
- App Meet speaker capture: `OTS Meet Speaker Capture`;
- App Portuguese playback: headset/fone físico;
- Arquitetura A/B;
- spike/capability check;
- diagnóstico de rota.

## Testes obrigatórios

Rodar:

```sh
pnpm test
pnpm typecheck
pnpm build
```

Se algum comando falhar, investigar e corrigir dentro do escopo. Não ignore falhas.

Além disso, rodar buscas:

```sh
rg -n "return-en-pt|selectedOutputId|incomingMonitor|outboundMonitor|SPEAKER_SIDE_TRANSLATION_MONITOR_VOLUME|Monitor original|System default|Microsoft Teams Audio" src README.md docs
```

Usar os resultados para confirmar que não há rota perigosa restante.

## Validação manual recomendada

Se houver ambiente com Loopback configurado:

1. Abrir app.
2. Selecionar:
   - Microphone: headset/mic físico;
   - Translated output: `OTS Meet Mic`;
   - Meet speaker capture: `OTS Meet Speaker Capture`;
   - Portuguese playback: headset/fone físico.
3. No Google Meet:
   - Microphone: `OTS Meet Mic`;
   - Speaker: `OTS Meet Speaker Capture`.
4. Rodar `Validate audio routes`.
5. Iniciar outbound e return.
6. Falar PT local e confirmar que remoto escuta EN.
7. Remoto fala EN e confirmar que local escuta PT.
8. Confirmar que remoto não escuta PT.
9. Confirmar que local não escuta EN original por padrão.

Se não houver Loopback configurado, documente que o teste manual real não pôde ser feito.

## Critérios de aceite finais

Só considere concluído se:

- app bloqueia rota insegura;
- app não aceita `System Default`;
- app não aceita Portuguese playback virtual;
- app valida sink real;
- app reconhece `OTS Meet Mic`/equivalente;
- app reconhece `OTS Meet Speaker Capture`/equivalente;
- app prova capabilities antes de permitir Arquitetura A;
- return PT só toca no headset/fone físico;
- nenhum PT entra no microfone do Meet;
- captura global do app é bloqueada ou marcada insegura;
- testes passam;
- build passa.

## Não faça

- Não reverta trabalho dos outros agentes sem entender.
- Não aceite workaround que reintroduza PT no Meet.
- Não use `Microsoft Teams Audio Device` como solução principal.
- Não crie monitor de áudio na V1.
- Não pule testes.

## Finalização

Na resposta final, entregue:

- resumo das integrações;
- arquivos relevantes revisados;
- bugs corrigidos durante consolidação;
- resultado de `pnpm test`, `pnpm typecheck`, `pnpm build`;
- status do teste manual;
- riscos restantes;
- próximos passos recomendados.
