# Plano de Roteamento de Áudio com Loopback — ots-meet-translate

## 1. Resumo do problema

O vazamento atual acontece no canal de retorno: a tradução em português gerada a partir da fala em inglês da pessoa remota está chegando ao outro lado do Google Meet. Isso indica que o áudio PT está entrando, direta ou indiretamente, no dispositivo usado pelo Meet como microfone, em vez de tocar apenas no headset/fone local.

Esse comportamento parece ser um problema de rota de áudio, não de tradução. Os dois fluxos OpenAI Realtime podem gerar o áudio correto, mas, se o sink de saída, o loopback de captura ou o monitor local estiverem ligados ao device errado, o conteúdo traduzido vaza para o Meet mesmo com a tradução funcionando.

Risco crítico já identificado: o monitor cruzado que toca o retorno PT em `selectedOutputId` é uma provável causa direta de vazamento. Como `selectedOutputId` representa o device usado pelo Meet como microfone (`OTS Meet Mic`, BlackHole ou equivalente), qualquer áudio PT roteado, monitorado ou duplicado para esse sink pode ser ouvido pela pessoa remota. Na primeira versão com Loopback, esse monitor deve ser removido/desativado completamente, não transformado em opção de UI.

O `Microsoft Teams Audio Device` não é uma base confiável para esta arquitetura porque ele não foi criado como roteador dedicado entre Google Meet, Electron e o sistema. Ele pode aparecer como input/output virtual, mas o comportamento depende do driver, do app que o criou, de permissões, de fallback do sistema e de como o Chrome resolve devices. Isso torna difícil garantir isolamento real.

Loopback, da Rogue Amoeba, ou uma ferramenta equivalente de roteamento profissional, resolve melhor porque permite criar dispositivos virtuais nomeados, dedicados e previsíveis. A arquitetura passa a ter dois canais explícitos:

- `OTS Meet Mic`: somente áudio traduzido EN que deve entrar no Meet como microfone.
- `OTS Meet Speaker Capture`: somente áudio original que sai do Meet e deve ser capturado pelo app para tradução PT.

Com isso, o app deixa de depender de um device genérico de terceiros e passa a validar um grafo de áudio com papéis claros.

## 2. Arquitetura alvo

### Outbound PT -> EN

Fluxo:

1. Usuário fala em português no microfone físico/headset.
2. O app captura esse microfone físico.
3. O app envia o áudio PT para OpenAI Realtime.
4. OpenAI Realtime retorna áudio em inglês.
5. O app toca o inglês no device virtual `OTS Meet Mic`.
6. O Google Meet usa `OTS Meet Mic` como microfone.
7. A pessoa remota escuta o inglês.

Diagrama:

```text
[Usuário fala PT]
        |
        v
[Microfone físico/headset]
        |
        v
[ots-meet-translate capture]
        |
        v
[OpenAI Realtime PT -> EN]
        |
        v
[AudioElement outbound com sinkId = OTS Meet Mic]
        |
        v
[Loopback: OTS Meet Mic]
        |
        v
[Google Meet Microphone]
        |
        v
[Pessoa remota escuta EN]
```

### Return EN -> PT

Fluxo:

1. Pessoa remota fala em inglês no Google Meet.
2. O Google Meet toca o áudio dela no device virtual `OTS Meet Speaker Capture`.
3. O app captura `OTS Meet Speaker Capture` como input.
4. O app envia o áudio EN para OpenAI Realtime.
5. OpenAI Realtime retorna áudio em português.
6. O app toca o português apenas no headset/fone local do usuário.
7. O usuário local escuta português.

Diagrama:

```text
[Pessoa remota fala EN]
        |
        v
[Google Meet Speaker = OTS Meet Speaker Capture]
        |
        v
[Loopback: OTS Meet Speaker Capture]
        |
        v
[ots-meet-translate capture]
        |
        v
[OpenAI Realtime EN -> PT]
        |
        v
[AudioElement return com sinkId = headset/fone físico]
        |
        v
[Usuário local escuta PT]
```

V1 deve priorizar isolamento total. O inglês original do Meet não deve ser monitorado no headset local e nenhum áudio PT de retorno pode ser enviado para `selectedOutputId`, `OTS Meet Mic`, BlackHole ou qualquer device usado pelo Meet como microfone. Monitoramentos adicionais ficam fora da primeira versão e devem ser tratados apenas como recurso futuro depois que o isolamento estiver provado.

### Arquitetura A — Loopback direto via `setSinkId` e `getUserMedia`

Esta é a arquitetura preferencial se o macOS/Electron/Chromium expuserem os devices do Loopback nos tipos corretos:

- `OTS Meet Mic` aparece em `navigator.mediaDevices.enumerateDevices()` como `audiooutput`.
- O app usa `setSinkId(OTS Meet Mic)` para tocar EN no device virtual.
- Google Meet usa `OTS Meet Mic` como microfone.
- `OTS Meet Speaker Capture` aparece como `audioinput`.
- O app usa `getUserMedia({ deviceId: OTS Meet Speaker Capture })` para capturar o speaker do Meet.
- O retorno PT toca somente no headset/fone físico via `setSinkId(headset)`.

Diagrama:

```text
[App outbound EN] --setSinkId--> [OTS Meet Mic audiooutput] --> [Meet microphone]
[Meet speaker] --> [OTS Meet Speaker Capture audioinput] --getUserMedia--> [App return EN->PT]
[App return PT] --setSinkId--> [Headset físico]
```

Essa arquitetura depende de o Loopback aparecer como output para o app. O spike técnico obrigatório deve confirmar isso antes da implementação.

### Arquitetura B — Virtual output dedicado + Loopback capturando Chrome/Meet

Se `OTS Meet Mic` ou equivalente não aparecer como `audiooutput`, o app não poderá enviar áudio diretamente para esse device com `setSinkId`. Nesse caso, a alternativa é usar um virtual output dedicado para o áudio EN ao Meet e usar o Loopback apenas para capturar o áudio do Chrome/Meet.

Fluxo provável:

- Criar ou usar um output virtual dedicado que apareça como `audiooutput` para o Electron.
- O app toca EN nesse output dedicado.
- Esse output alimenta o microfone virtual selecionado no Meet.
- O Loopback cria `OTS Meet Speaker Capture` para capturar somente o áudio do Chrome/Meet.
- O app captura `OTS Meet Speaker Capture` como `audioinput`.
- O app toca PT somente no headset/fone físico.

Restrições:

- O output dedicado para EN ao Meet não pode receber PT.
- O Loopback não pode capturar o app inteiro como fonte única se isso incluir outbound EN e return PT juntos.
- Qualquer rota baseada em captura global do app deve ser bloqueada ou marcada como insegura até prova contrária.

### Spike técnico obrigatório antes da implementação

Antes de implementar a migração, executar um spike técnico e registrar o resultado neste plano ou em um documento derivado. O spike deve listar `navigator.mediaDevices.enumerateDevices()` dentro do ambiente real do app Electron e confirmar:

1. Se `OTS Meet Mic` aparece como `audiooutput`.
2. Se `OTS Meet Speaker Capture` aparece como `audioinput`.
3. Se `OTS Meet Mic` pode ser usado por `HTMLAudioElement.setSinkId(...)`.
4. Se `OTS Meet Speaker Capture` pode ser usado por `navigator.mediaDevices.getUserMedia(...)`.
5. Se os IDs/labels permanecem estáveis após reiniciar app, Chrome e chamada do Meet.
6. Se algum device aparece apenas como `audioinput`, apenas como `audiooutput` ou com label ambíguo.

Modelo de registro do spike:

```text
Data:
macOS:
Electron/Chromium:
Loopback:

Device label                  kind          role esperado                resultado
OTS Meet Mic                  audiooutput   setSinkId outbound EN        confirmado/negado
OTS Meet Speaker Capture      audioinput    getUserMedia return EN       confirmado/negado
Headset/fone físico           audiooutput   Portuguese playback          confirmado/negado
Headset/mic físico            audioinput    Local microphone             confirmado/negado

Conclusão:
- Arquitetura A viável: sim/não
- Arquitetura B necessária: sim/não
- Bloqueios:
- Observações:
```

Nenhuma implementação deve começar antes desse resultado, porque a estratégia depende de como o Loopback realmente aparece para Electron/Chromium.

## 3. Configuração esperada no macOS / Loopback

### `OTS Meet Mic`

Tipo: dispositivo virtual de saída/entrada criado no Loopback para funcionar como microfone do Google Meet.

Fontes:

- Deve receber somente o áudio produzido pelo `ots-meet-translate` no fluxo outbound PT -> EN.
- Não deve incluir microfone físico como fonte direta.
- Não deve incluir áudio do sistema, Chrome, Google Meet ou headset como fonte direta.
- Não deve usar o app Electron inteiro como fonte única no Loopback se isso capturar simultaneamente outbound EN e return PT.

Monitoramento:

- Por padrão, não precisa ser monitorado no headset local.
- Na V1, não implementar monitoramento cruzado. Primeiro provar isolamento total.

Destino esperado:

- Google Meet `Microphone`.

Cuidados:

- Não misturar o microfone físico neste device, senão a pessoa remota pode ouvir português original.
- Não ligar `OTS Meet Speaker Capture` dentro de `OTS Meet Mic`, senão o retorno pode virar feedback.
- Não usar `Multi-Output` ou `Aggregate Device` para duplicar áudio entre headset e Meet.
- Não capturar a saída global do `ots-meet-translate` como fonte deste device. Se o app inteiro for capturado, o áudio PT do retorno pode entrar no microfone do Meet.

### `OTS Meet Speaker Capture`

Tipo: dispositivo virtual dedicado para receber o speaker do Google Meet e expor esse áudio como input capturável pelo app.

Fontes:

- Deve receber somente o áudio que o Google Meet toca como speaker.
- Não deve receber saída traduzida PT do app.
- Não deve receber saída traduzida EN do outbound.

Monitoramento:

- Recomendação padrão: não monitorar o áudio EN original no headset.
- O usuário local deve ouvir a tradução PT gerada pelo app, não o inglês original.
- Na V1, o monitoramento do EN original fica fora de escopo e deve permanecer desativado.

Destino esperado:

- App `Meet speaker capture`.

Cuidados:

- Se o device for monitorado diretamente para o headset e o app também tocar PT no headset, o usuário ouvirá EN original e PT traduzido simultaneamente.
- Se o device for ligado ao `OTS Meet Mic`, o áudio remoto pode voltar para a reunião.
- Se o device capturar o app inteiro, ele pode misturar EN outbound e PT return. Isso torna o diagnóstico ambíguo e pode vazar PT para o Meet.

### Alerta técnico sobre fontes globais no Loopback

Não usar o Electron/app inteiro como fonte única no Loopback sem isolamento por sink/device. Essa configuração pode capturar simultaneamente:

- outbound EN que deve ir para o Meet;
- return PT que deve ir apenas para o headset;
- tons de teste;
- monitores locais;
- outros elementos de áudio do app.

Se essa captura global alimentar `OTS Meet Mic` ou qualquer device usado como microfone do Meet, o PT de retorno pode vazar para a pessoa remota. A arquitetura deve separar por device/sink e papel de rota, não por captura global do app.

## 4. Configuração esperada no Google Meet

Configuração final:

- Microphone: `OTS Meet Mic`
- Speaker: `OTS Meet Speaker Capture`

Alertas:

- Não usar o microfone físico/headset como microfone do Meet neste modo. O Meet deve receber apenas a tradução EN enviada pelo app.
- Não usar headset/fone como speaker do Meet neste modo. O app precisa capturar o speaker do Meet por `OTS Meet Speaker Capture`.
- Não ativar compartilhamento de áudio da tela/aba durante o modo bidirecional.
- Não usar `Dispositivo com Saída Múltipla`, `Multi-Output` ou `Aggregate Device`.
- Depois de trocar devices no Meet, validar se o Chrome realmente manteve a seleção. O Meet pode voltar para default depois de reconnect, reload ou troca de permissão.

## 5. Configuração esperada no app

Configuração final:

- `Microphone`: headset/microfone físico explícito.
- `Translated output`: `OTS Meet Mic`.
- `Meet speaker capture`: `OTS Meet Speaker Capture`.
- `Portuguese playback`: headset/fone físico explícito.

Regras:

- Nenhum dos quatro campos críticos pode usar `System Default`.
- `Portuguese playback` nunca pode ser virtual.
- `Translated output` e `Meet speaker capture` devem ser devices virtuais dedicados e diferentes.
- O app deve bloquear start se a configuração estiver insegura.

## 6. Mudanças necessárias no código

### `src/renderer/App.tsx`

O que existe hoje:

- Mantém quatro estados de device: `selectedInputId`, `selectedOutputId`, `incomingInputId` e `incomingOutputId`.
- Usa `selectedOutputId` para outbound PT -> EN.
- Usa `incomingInputId` para capturar o speaker do Meet no retorno.
- Usa `incomingOutputId` para tocar PT local.
- Já calcula `graphValidation` com `validateDirectionalDeviceGraph(...)`.
- Já chama `logDirectionalDeviceGraph(...)` antes do start dos fluxos.
- Já tem dois elementos principais de áudio: outbound e return.
- Também existem monitores de baixo volume:
  - outbound EN monitorado no `incomingOutputId`;
  - return PT monitorado no `selectedOutputId`.
- O monitor `return PT -> selectedOutputId` é risco crítico e provável causa de vazamento, porque `selectedOutputId` é o device que alimenta o microfone do Meet.

O que precisa mudar:

- Remover/desativar completamente o monitor de return PT para `selectedOutputId`, porque isso manda português para o device que entra no Meet como microfone.
- Bloquear qualquer rota que envie return PT para `selectedOutputId`, `OTS Meet Mic`, BlackHole ou qualquer device usado pelo Meet como microfone.
- Não transformar esse monitor em recurso opcional nesta etapa.
- Remover da V1 qualquer monitor cruzado que duplique áudio entre o device do Meet e o headset. A primeira versão deve ter apenas as duas rotas principais isoladas.
- Renomear labels de UI para refletir Loopback:
  - `Translated output` -> `Meet microphone output (OTS Meet Mic)`;
  - `Meet speaker capture` -> `Meet speaker capture (OTS Meet Speaker Capture)`;
  - `Portuguese playback` -> `Local Portuguese playback`.
- Ajustar textos que ainda sugerem BlackHole como principal para priorizar Loopback/`OTS Meet Mic`.
- Mostrar status de segurança da rota baseado nos quatro papéis.
- Bloquear `Start` e `Start return` quando a validação de Loopback falhar.
- Registrar monitoramento do áudio original do Meet e monitoramento da própria tradução apenas como recursos futuros, fora da V1.

Risco:

- Alto se mexer no roteamento durante os dois fluxos conectados, porque qualquer fallback pode tocar no default.
- Médio para UI/labels, desde que os IDs selecionados não sejam alterados silenciosamente.
- Crítico se qualquer áudio PT de retorno continuar sendo anexado a um elemento cujo sink seja `selectedOutputId`.

Ordem recomendada:

1. Remover completamente o monitor `return PT -> selectedOutputId`.
2. Garantir que return PT só possa usar `incomingOutputId`.
3. Ajustar validação para nomes `OTS Meet Mic` e `OTS Meet Speaker Capture`.
4. Ajustar UI/status.
5. Adicionar diagnóstico.
6. Só discutir monitores opcionais em uma versão futura, depois do isolamento comprovado.

### `src/renderer/lib/audio-routing.ts`

O que existe hoje:

- `routeAudioOutput(...)` verifica suporte a `setSinkId`.
- Aplica `setSinkId`.
- Lê `audioElement.sinkId`.
- Falha fechado se o sink aplicado difere do solicitado.
- `attachTranslatedAudioStream(...)` só anexa `srcObject` depois da rota.
- Existem bases de diagnóstico: `playDiagnosticToneToSink(...)`, `measureInputLevel(...)` e `runBasicRouteDiagnostic(...)`.

O que precisa mudar:

- Confirmar que todos os fluxos novos usam `attachTranslatedAudioStream(...)` e nunca setam `srcObject` antes de validar sink.
- Adicionar logs com nomes canônicos de rota:
  - `outbound-pt-en`;
  - `return-en-pt`.
- Não criar rotas de monitor na V1.
- Se algum código legado tentar rotear `return-en-pt` para o sink do Meet, falhar fechado e registrar erro.
- Garantir que tons de diagnóstico também falhem fechado se `setSinkId` divergir.
- Expor resultado de diagnóstico com labels dos devices, não só IDs.

Risco:

- Baixo, porque a validação de `sinkId` já existe.
- Médio se algum browser/Electron reportar `sinkId` vazio mesmo após sucesso; nesse caso o app deve bloquear, não tocar em default.

Ordem recomendada:

1. Manter fail-closed como regra.
2. Expandir logs.
3. Integrar diagnóstico na UI.

### `src/renderer/lib/audio-devices.ts`

O que existe hoje:

- Lista input/output devices.
- Converte `MediaDeviceInfo` para `AudioDeviceOption`.
- Escolhe microfone local, saída outbound, input de retorno e output local.
- Detecta padrões como BlackHole, Microsoft Teams Audio, virtual, Multi-Output/Aggregate.
- `validateDirectionalDeviceGraph(...)` bloqueia default, playback PT virtual, local mic virtual e papéis incompatíveis.
- Ainda aceita Microsoft Teams Audio como captura dedicada com warning.

O que precisa mudar:

- Adicionar padrões explícitos para:
  - `OTS Meet Mic`;
  - `OTS Meet Speaker Capture`;
  - nomes equivalentes configuráveis.
- Fazer a seleção automática preferir `OTS Meet Mic` antes de BlackHole.
- Fazer a seleção automática preferir `OTS Meet Speaker Capture` antes de Microsoft Teams Audio.
- Rebaixar `Microsoft Teams Audio Device` para legacy/experimental, com warning forte ou bloqueio dependendo do modo.
- Bloquear `OTS Meet Mic` como `Meet speaker capture`.
- Bloquear `OTS Meet Speaker Capture` como `Translated output`.
- Bloquear qualquer device cujo label indique `Multi-Output`, `Aggregate`, `Dispositivo com Saída Múltipla` ou `System Default`.
- Separar regras por modo:
  - modo recomendado Loopback;
  - modo legacy experimental.

Risco:

- Médio: regexes agressivas podem bloquear devices legítimos se o usuário nomear diferente.
- Mitigação: permitir equivalentes dedicados, mas exigir que sejam virtuais, não default e não duplicados.

Ordem recomendada:

1. Criar padrões canônicos.
2. Ajustar seleção automática.
3. Ajustar validação de grafo.
4. Atualizar testes.

### Componentes de UI relacionados à seleção de devices

O que existe hoje:

- A UI de seleção está majoritariamente dentro de `App.tsx`.
- Existem painéis de status para outbound e return.
- O teste atual é focado em output.

O que precisa mudar:

- Tornar os quatro papéis mais explícitos na tela.
- Exibir preset recomendado:
  - Meet microphone: `OTS Meet Mic`;
  - Meet speaker: `OTS Meet Speaker Capture`.
- Adicionar botão `Validate audio routes` ou `Route diagnostic`.
- Mostrar erros por papel, não apenas mensagem concatenada.
- Alertar quando `Microsoft Teams Audio Device` estiver selecionado.
- Alertar quando Loopback não for detectado.

Risco:

- Baixo para UI.
- Médio se a UI permitir start parcial sem validar o grafo completo.

### Testes existentes

O que existe hoje:

- `audio-devices.test.ts` cobre validação de grafo, bloqueios de default, virtual, BlackHole, Microsoft Teams Audio, Multi-Output/Aggregate e seleção automática.
- `audio-routing.test.ts` cobre suporte a `setSinkId`, falha de `setSinkId`, divergência entre sink solicitado/aplicado e attach/play seguro.

O que precisa mudar:

- Adicionar testes específicos para `OTS Meet Mic` e `OTS Meet Speaker Capture`.
- Testar que `OTS Meet Mic` é aceito apenas como `Translated output`.
- Testar que `OTS Meet Speaker Capture` é aceito apenas como `Meet speaker capture`.
- Testar que nenhuma rota PT de retorno pode usar `selectedOutputId`, `OTS Meet Mic`, BlackHole ou device usado pelo Meet como microfone.
- Testar que `Microsoft Teams Audio Device` fica legacy/experimental.
- Testar que nomes invertidos são bloqueados.

## 7. Validação de grafo de áudio

Função planejada:

```ts
validateDirectionalDeviceGraph({
  localMicId,
  outboundOutputId,
  incomingInputId,
  incomingOutputId,
  devices,
  mode: "loopback-recommended" | "legacy-experimental",
});
```

Papéis:

1. `localMicId`: microfone físico/local.
2. `outboundOutputId`: saída EN para o Meet, idealmente `OTS Meet Mic`.
3. `incomingInputId`: captura do speaker do Meet, idealmente `OTS Meet Speaker Capture`.
4. `incomingOutputId`: playback PT local, headset/fone físico.

Regras de bloqueio:

- Nenhum device crítico pode ser `default`, vazio ou ausente.
- `Portuguese playback` não pode ser virtual.
- `Portuguese playback` não pode ser `BlackHole`, `OTS Meet Mic`, `OTS Meet Speaker Capture`, `Microsoft Teams Audio`, `Multi-Output` ou `Aggregate`.
- `Translated output` deve ser `OTS Meet Mic` ou device virtual dedicado equivalente.
- `Meet speaker capture` deve ser `OTS Meet Speaker Capture` ou loopback dedicado equivalente.
- `Microphone` deve ser físico/local.
- `return-en-pt` só pode tocar em `incomingOutputId` quando esse device for headset/fone físico validado.
- `return-en-pt` não pode tocar, monitorar ou duplicar áudio para `selectedOutputId`.
- Nenhuma rota PT pode usar o device selecionado no Google Meet como microfone.
- `incomingInputId` não pode ser igual a `localMicId`.
- `outboundOutputId` não pode ser igual a `incomingOutputId`.
- `incomingInputId` não pode ser igual a `incomingOutputId`.
- `outboundOutputId` não pode apontar para o mesmo device nomeado do `incomingInputId`.
- Não permitir `Dispositivo com Saída Múltipla`, `Multi-Output` ou `Aggregate Device`.
- Não permitir `System Default`.
- Bloquear roles invertidas:
  - `OTS Meet Mic` como capture;
  - `OTS Meet Speaker Capture` como output para Meet.

Warnings:

- `Microsoft Teams Audio Device` selecionado em qualquer papel crítico.
- BlackHole usado como alternativa legacy em vez de `OTS Meet Mic`.
- Loopback não detectado.
- Headset sem label claro ou device externo ambíguo.
- Captura global do app configurada no Loopback.

Resultado:

```ts
{
  valid: boolean;
  errors: string[];
  warnings: string[];
  roles: {
    localMic: DeviceDescription | null;
    outboundOutput: DeviceDescription | null;
    incomingInput: DeviceDescription | null;
    incomingOutput: DeviceDescription | null;
  };
}
```

## 8. Validação real de `setSinkId`

Alteração planejada em `audio-routing.ts`:

1. Receber `requestedSinkId`.
2. Chamar `audioElement.setSinkId(requestedSinkId)`.
3. Ler `audioElement.sinkId`.
4. Validar que `audioElement.sinkId === requestedSinkId`.
5. Só depois anexar `srcObject`.
6. Só depois chamar `play()`.

Se não bater:

- pausar áudio;
- limpar `srcObject`;
- desligar autoplay;
- não chamar `play()`;
- retornar erro;
- logar falha estruturada;
- bloquear status de rota.

Log mínimo:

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

Essa validação já existe em parte no estado atual e deve ser mantida como regra central da arquitetura Loopback.

Regra adicional da V1:

- `direction: "return-en-pt"` nunca pode ser roteado para o mesmo sink de `outbound-pt-en`.
- `direction: "return-en-pt"` nunca pode ser roteado para `OTS Meet Mic`, BlackHole ou equivalente do Meet microphone.
- Se o sink solicitado para retorno PT for virtual ou estiver marcado como Meet microphone, a função de orquestração deve bloquear antes de chamar `attachTranslatedAudioStream(...)`.

## 9. Modo diagnóstico de rota

Botão planejado: `Route diagnostic` ou `Validate audio routes`.

### Teste 1 — Portuguese playback isolation

Objetivo: garantir que PT local não entra no Meet.

Fluxo:

1. Tocar tom curto no `Portuguese playback`.
2. Medir se o input correspondente a `OTS Meet Mic` recebe sinal, se esse input for exposto ao Electron.
3. Se receber sinal acima do threshold, marcar vazamento.
4. Bloquear start.

Automatizável:

- Tocar tom em sink com `setSinkId`.
- Medir input via `getUserMedia` e `AnalyserNode`.

Limite:

- Pode haver ruído ambiente se o headset vazar fisicamente para o microfone. Threshold e instrução manual serão necessários.
- Se `OTS Meet Mic` aparecer apenas como `audiooutput`, a checagem de vazamento deve usar meter do Loopback ou confirmação manual guiada.

### Teste 2 — Translated output to Meet

Objetivo: garantir que EN vai ao Meet e não ao headset por engano.

Fluxo:

1. Tocar tom curto em `OTS Meet Mic`.
2. Confirmar nível no input correspondente, se exposto pelo sistema.
3. Confirmar que o headset local não toca o tom.

Automatizável:

- Tocar no sink.
- Medir input virtual se ele aparecer como input capturável.

Manual:

- Confirmar que o usuário não ouviu o tom no headset.

### Teste 3 — Meet speaker capture

Objetivo: garantir que o app captura a pessoa remota.

Fluxo:

1. Orientar usuário ou participante remoto a falar/tocar áudio no Meet.
2. Medir nível em `OTS Meet Speaker Capture`.
3. Confirmar que `incomingInputLevel` sobe.
4. Confirmar que a tradução PT sai no headset.

Automatizável:

- Medir nível do input.

Manual:

- A origem real precisa vir do Meet ou de um teste controlado no Chrome.

### Teste 4 — No default fallback

Objetivo: garantir que nenhum áudio tocou no default do sistema.

Fluxo:

1. Para cada `HTMLAudioElement`, registrar `requestedSinkId` e `appliedSinkId`.
2. Bloquear se `appliedSinkId` estiver vazio, `default` ou diferente do solicitado.
3. Exibir erro se o Electron não suportar `setSinkId`.

Automatizável:

- Totalmente dentro do app.

### Teste 5 — Device capability spike

Objetivo: provar que os devices Loopback aparecem nos tipos corretos antes de permitir start.

Fluxo:

1. Executar `navigator.mediaDevices.enumerateDevices()`.
2. Confirmar `OTS Meet Mic` como `audiooutput`.
3. Confirmar `OTS Meet Speaker Capture` como `audioinput`.
4. Testar `setSinkId` em `OTS Meet Mic` com tom curto e sink verificado.
5. Testar `getUserMedia` em `OTS Meet Speaker Capture` e leitura de nível.
6. Salvar/logar resultado de capability check.

Bloqueio:

- Se `OTS Meet Mic` não aparecer como `audiooutput`, Arquitetura A não pode iniciar.
- Se `OTS Meet Speaker Capture` não aparecer como `audioinput`, nenhum modo de retorno pode iniciar.
- Se algum device só aparecer via default ou label ambíguo, bloquear start até seleção explícita.

### Teste 6 — Global app capture unsafe

Objetivo: detectar ou pelo menos sinalizar configuração insegura no Loopback.

Fluxo:

1. Exibir checklist perguntando se o Loopback está capturando o app Electron inteiro.
2. Se sim, marcar configuração como insegura para V1.
3. Orientar separar por device/sink.

Automatização:

- Electron não consegue inspecionar diretamente a configuração interna do Loopback sem integração específica.
- V1 deve tratar esse ponto como confirmação obrigatória/checklist antes do start ou como documentação forte.

Resultado do diagnóstico:

```ts
{
  passed: boolean;
  checks: [
    { name: "Portuguese playback isolation", passed: boolean, level: number, error?: string },
    { name: "Translated output to Meet", passed: boolean, level: number, error?: string },
    { name: "Meet speaker capture", passed: boolean, level: number, error?: string },
    { name: "No default fallback", passed: boolean, error?: string },
    { name: "Loopback device capabilities", passed: boolean, error?: string },
    { name: "No global app capture", passed: boolean, error?: string }
  ]
}
```

## 10. Logs estruturados

Logs planejados antes do start:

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

Logs por direção:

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

Logs de diagnóstico:

- início/fim do diagnóstico;
- devices testados;
- níveis capturados;
- threshold usado;
- capability check de `enumerateDevices()`;
- confirmação de `OTS Meet Mic` como `audiooutput`;
- confirmação de `OTS Meet Speaker Capture` como `audioinput`;
- resultado de `setSinkId` em `OTS Meet Mic`;
- resultado de `getUserMedia` em `OTS Meet Speaker Capture`;
- confirmação/checklist de que o Loopback não está capturando o app inteiro como fonte única;
- checks aprovados/reprovados;
- motivo do bloqueio.

Logs de meters:

- `localMicLevel`;
- `outboundTranslatedLevel`;
- `meetSpeakerCaptureLevel`;
- `returnTranslatedLevel`.

Logs de bloqueio de start:

- role que falhou;
- regra violada;
- sugestão de correção.

## 11. UI/UX necessária

Ajustes de interface:

- Renomear campos para explicar papéis, não implementação:
  - `Your microphone`;
  - `Meet microphone output`;
  - `Meet speaker capture`;
  - `Your Portuguese playback`.
- Mostrar preset recomendado com os nomes Loopback:
  - `OTS Meet Mic`;
  - `OTS Meet Speaker Capture`.
- Exibir um status geral: `Audio route safe` / `Audio route unsafe`.
- Adicionar botão `Validate audio routes`.
- Mostrar mensagens de erro claras por papel:
  - `O microfone local não pode ser System Default.`
  - `A saída para o Meet deve ser OTS Meet Mic ou um device virtual dedicado.`
  - `A captura do Meet deve ser OTS Meet Speaker Capture ou um loopback dedicado.`
  - `Portuguese playback deve ser seu headset/fone físico.`
  - `Microsoft Teams Audio Device é experimental e não garante isolamento.`
  - `Dispositivo com Saída Múltipla não é permitido porque pode vazar áudio.`
- Mostrar aviso quando Loopback não for detectado.
- Mostrar aviso contra `System Default`.
- Mostrar aviso contra `Multi-Output`/`Aggregate`.
- Não adicionar `Monitor original Meet audio` na V1.
- Não adicionar monitor da própria tradução na V1.
- Registrar monitores apenas como recursos futuros, depois de diagnóstico e isolamento aprovados.
- Mostrar aviso/checklist contra capturar o app Electron inteiro no Loopback.

## 12. Estratégia de compatibilidade

Modo recomendado:

- Loopback com dois devices dedicados:
  - `OTS Meet Mic`;
  - `OTS Meet Speaker Capture`.
- Preferir Arquitetura A se o spike confirmar `OTS Meet Mic` como `audiooutput` e `OTS Meet Speaker Capture` como `audioinput`.

Modo alternativo:

- Arquitetura B com virtual output dedicado para EN ao Meet e Loopback dedicado para capturar Chrome/Meet.
- Só usar se o spike mostrar que Loopback não aparece como output utilizável por `setSinkId`.
- Não usar captura global do app como substituto, porque ela pode misturar EN outbound e PT return.

Modo legacy/experimental:

- BlackHole + outro loopback explícito.
- Só deve funcionar se passar validação completa.
- Não deve usar `System Default`.
- Não deve usar `Microsoft Teams Audio Device` como recomendação principal.

Microsoft Teams Audio Device:

- Descontinuar como arquitetura recomendada.
- Manter apenas como experimental com warning forte.
- Se houver vazamento, bloquear e orientar instalar/configurar Loopback.

Usuários sem Loopback:

- Mostrar orientação:
  - instalar Loopback ou ferramenta equivalente;
  - criar dois devices dedicados;
  - reiniciar Chrome/app;
  - liberar permissões de microfone no macOS;
  - executar spike/capability check dos devices;
  - rodar diagnóstico antes de iniciar tradução.

Compatibilidade futura:

- Captura nativa com ScreenCaptureKit/CoreAudio pode remover a necessidade de configurar Meet speaker em um loopback, mas é uma etapa maior e deve ser tratada como projeto separado.

## 13. Testes necessários

### Unitários

Adicionar ou atualizar testes para:

- validação aceita grafo correto:
  - local mic físico;
  - `OTS Meet Mic` como outbound output;
  - `OTS Meet Speaker Capture` como incoming capture;
  - headset físico como Portuguese playback.
- bloqueia default em qualquer role crítico.
- bloqueia Portuguese playback virtual.
- bloqueia Portuguese playback `BlackHole`.
- bloqueia Portuguese playback `OTS Meet Mic`.
- bloqueia Portuguese playback `OTS Meet Speaker Capture`.
- bloqueia Portuguese playback `Microsoft Teams Audio Device`.
- bloqueia `Multi-Output`/`Aggregate`.
- bloqueia roles duplicados.
- bloqueia `OTS Meet Mic` usado como capture.
- bloqueia `OTS Meet Speaker Capture` usado como translated output.
- seleciona automaticamente `OTS Meet Mic` antes de BlackHole.
- seleciona automaticamente `OTS Meet Speaker Capture` antes de Microsoft Teams Audio.
- marca Microsoft Teams Audio como legacy/experimental.
- valida `setSinkId` divergente.
- falha fechado quando `setSinkId` falha.
- não anexa `srcObject` antes de sink confirmado.
- nenhuma rota de retorno PT é criada para `selectedOutputId`.
- retorno PT só aceita `incomingOutputId` físico/local.
- capability check bloqueia quando `OTS Meet Mic` não aparece como `audiooutput`.
- capability check bloqueia quando `OTS Meet Speaker Capture` não aparece como `audioinput`.
- configuração marcada como captura global do app é bloqueada ou reportada como insegura.

### Manuais

Testes reais:

- Chamada real no Google Meet com outra pessoa ou segundo dispositivo.
- Google Meet:
  - Microphone: `OTS Meet Mic`;
  - Speaker: `OTS Meet Speaker Capture`.
- App:
  - Microphone: headset/mic físico;
  - Translated output: `OTS Meet Mic`;
  - Meet speaker capture: `OTS Meet Speaker Capture`;
  - Portuguese playback: headset/fone físico.
- Falar PT local e confirmar que a pessoa remota ouve apenas EN.
- Pessoa remota falar EN e confirmar que o usuário local ouve apenas PT.
- Confirmar que usuário local não ouve EN original por padrão.
- Confirmar que a pessoa remota não ouve PT de retorno.
- Confirmar que não existe monitor PT para `OTS Meet Mic`/BlackHole/device do Meet.
- Confirmar que o Loopback não usa o app inteiro como fonte única.
- Testar sem compartilhamento de áudio.
- Testar com headset conectado.
- Trocar device no Meet e voltar para validar se o app bloqueia configuração insegura.

## 14. README e documentação

Atualização futura do README:

- Explicar que Loopback é o modo recomendado.
- Mostrar como criar `OTS Meet Mic`.
- Mostrar como criar `OTS Meet Speaker Capture`.
- Listar configuração exata do Google Meet.
- Listar configuração exata do app.
- Explicar troubleshooting:
  - não sai áudio para pessoa remota;
  - usuário local não escuta PT;
  - pessoa remota escuta PT por engano;
  - levels não sobem;
  - Chrome voltou para default;
  - Electron não suporta `setSinkId`.
- Listar o que não usar:
  - `System Default`;
  - `Microsoft Teams Audio Device` como principal;
  - `Multi-Output`;
  - `Aggregate`;
  - captura global do app Electron como fonte do microfone do Meet;
  - compartilhamento de áudio de tela/aba.
- Explicar Arquitetura A e Arquitetura B.
- Documentar o spike obrigatório com `enumerateDevices()`.
- Documentar como rodar `Route diagnostic`.

Não editar o README nesta etapa.

## 15. Ordem de implementação recomendada

1. Executar o spike técnico obrigatório com `navigator.mediaDevices.enumerateDevices()`.
2. Registrar se a implementação seguirá Arquitetura A ou Arquitetura B.
3. Remover completamente qualquer monitor `return PT -> selectedOutputId`.
4. Ajustar validação de devices para reconhecer `OTS Meet Mic` e `OTS Meet Speaker Capture`.
5. Bloquear roles invertidos e remover dependência recomendada de `Microsoft Teams Audio Device`.
6. Bloquear captura global do app como fonte do microfone do Meet ou marcá-la como insegura.
7. Manter e reforçar validação real de `setSinkId`.
8. Expandir logs estruturados com labels e papéis de device.
9. Atualizar UI de erros e status de segurança.
10. Implementar diagnóstico básico de rota.
11. Ajustar seleção automática de devices.
12. Atualizar testes unitários.
13. Atualizar README e troubleshooting.
14. Fazer teste real no Google Meet com Loopback configurado.

## 16. Riscos e decisões pendentes

Riscos:

- Loopback é um app externo/pago.
- macOS pode exigir permissões de microfone/captura e reinício de apps.
- Usuário pode configurar o Google Meet errado.
- Chrome/Meet pode trocar device para default após reload.
- Compartilhamento de áudio de tela/aba pode quebrar isolamento.
- `setSinkId` depende do suporte do Electron/Chromium.
- Devices virtuais podem ter labels diferentes em português/inglês.
- Headset Bluetooth pode trocar profile de áudio e alterar qualidade/latência.
- Diagnóstico automático pode confundir vazamento físico do headset para o microfone com vazamento de rota.
- Loopback pode não expor `OTS Meet Mic` como `audiooutput`; nesse caso a Arquitetura A não é viável.
- Loopback pode expor labels diferentes dos nomes esperados.
- Captura global do app pode parecer funcionar no começo, mas misturar outbound EN e return PT no mesmo canal.
- Captura nativa futura com ScreenCaptureKit/CoreAudio exigirá implementação macOS específica.

Decisões pendentes:

- Exigir Loopback obrigatoriamente ou permitir fallback legacy.
- Fixar nomes `OTS Meet Mic` e `OTS Meet Speaker Capture` ou permitir aliases configuráveis.
- Suportar BlackHole 16ch como alternativa.
- Permitir monitoramento do áudio original EN apenas em versão futura.
- Permitir monitoramento da própria tradução com volume baixo apenas em versão futura.
- Definir comportamento quando `OTS Meet Mic` não aparecer como `audiooutput`.
- Definir como detectar/configurar Arquitetura B com segurança.
- Criar wizard de configuração dentro do app.
- Investir depois em captura nativa por ScreenCaptureKit/CoreAudio para reduzir configuração manual.

## 17. Critérios de aceite

O plano será considerado implementado quando:

- O app bloquear start com rota insegura.
- O app não aceitar `System Default` em nenhum device crítico.
- O app não aceitar `Portuguese playback` virtual.
- O app validar o sink real aplicado por `setSinkId`.
- O app orientar o usuário para Loopback/duas rotas dedicadas.
- O app reconhecer `OTS Meet Mic` como saída correta para o Meet.
- O app reconhecer `OTS Meet Speaker Capture` como captura correta do speaker do Meet.
- O app provar, via spike/capability check, que `OTS Meet Mic` aparece como `audiooutput` antes de permitir Arquitetura A.
- O app provar, via spike/capability check, que `OTS Meet Speaker Capture` aparece como `audioinput` antes de iniciar retorno.
- Com configuração correta, a pessoa remota ouvir apenas inglês.
- Com configuração correta, o usuário local ouvir apenas português.
- O inglês original do Meet não for ouvido localmente por padrão.
- Nenhum áudio PT entrar no microfone do Meet.
- Nenhum áudio PT ser roteado, monitorado ou duplicado para `selectedOutputId`, `OTS Meet Mic`, BlackHole ou qualquer device usado pelo Meet como microfone.
- Qualquer rota que capture o app inteiro ser bloqueada ou marcada como insegura antes do start.
- Diagnóstico básico conseguir apontar rota insegura antes do start.
- Testes unitários cobrirem validação de grafo e `setSinkId`.
- Teste manual no Google Meet confirmar isolamento de ida e volta.

## 18. Conclusão

Loopback é o caminho pragmático correto agora porque transforma o problema em duas rotas virtuais dedicadas, nomeadas e validáveis. Isso reduz ambiguidade, elimina a dependência do `Microsoft Teams Audio Device` como roteador improvisado e permite que o app bloqueie configurações inseguras antes de iniciar tradução.

A prioridade da V1 é isolamento total: remover o monitor `return PT -> selectedOutputId`, impedir qualquer rota PT para o device usado como microfone do Meet e executar o spike técnico para provar que os devices Loopback aparecem como `audiooutput`/`audioinput` nos papéis necessários. Sem essa prova, a implementação deve escolher a Arquitetura B ou bloquear o start.

ScreenCaptureKit/CoreAudio pode ser uma etapa futura para capturar áudio do Chrome/Meet de forma mais nativa, mas isso é um projeto maior. A prioridade imediata deve ser garantir isolamento real com Loopback, validação de grafo, validação de `setSinkId`, UI clara e diagnóstico de rota antes do start.

`Microsoft Teams Audio Device` deve ficar como legado/experimental, nunca como recomendação principal.
