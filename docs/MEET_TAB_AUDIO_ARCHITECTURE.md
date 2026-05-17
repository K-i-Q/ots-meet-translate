# Meet Tab Audio Architecture

## Objetivo

A nova arquitetura separa os dois sentidos da chamada em canais independentes:

- Fluxo A, outbound: microfone real -> OpenAI Realtime PT->EN -> BlackHole/Meet mic.
- Fluxo B, return: áudio da aba Google Meet -> extensão Chrome -> app Electron -> OpenAI Realtime EN->PT -> fone local.

O contrato compartilhado da bridge está em `src/shared/meet-tab-audio.ts`.

## Por que elimina o loop

O loop anterior acontecia porque o retorno PT podia ser roteado para um dispositivo virtual usado pelo Google Meet como microfone. Quando isso acontecia, a pessoa remota recebia a tradução em português do próprio áudio dela.

Na nova estratégia, o áudio de retorno não nasce de um device virtual de speaker e não volta para BlackHole, `OTS Meet Mic` ou qualquer saída usada como microfone do Meet. A extensão captura somente o áudio da aba do Google Meet e entrega esse áudio ao app por uma bridge local. O app traduz EN->PT e toca o resultado somente no fone/headset físico local.

Regra de isolamento:

```text
return PT -> somente fone local
return PT -> nunca BlackHole / OTS Meet Mic / Meet microphone
```

## Endpoints locais

Os endpoints abaixo são o contrato de integração atual:

- `POST http://127.0.0.1:45432/api/realtime/session`
  - endpoint existente para criar sessões efêmeras do OpenAI Realtime.
- `ws://127.0.0.1:45433/meet-tab-audio`
  - WebSocket local principal entre extensão Chrome e app Electron.
  - mensagens tipadas por `MeetTabAudioBridgeMessage`.
- `ws://127.0.0.1:45433/api/meet-tab-audio/ws`
  - caminho WebSocket legado aceito pelo app para compatibilidade.
- `GET http://127.0.0.1:45433/meet-tab-audio/health`
  - health check do bridge local.
- `POST http://127.0.0.1:45433/meet-tab-audio`
  - compatibilidade temporária com chunks JSON/base64 via HTTP POST.

Os caminhos e URLs estão exportados em `src/shared/meet-tab-audio.ts`.

## Fluxo A: outbound PT->EN

Responsabilidade: manter o caminho atual de ida para o Google Meet.

```text
[microfone físico]
        |
        v
[app Electron capture]
        |
        v
[OpenAI Realtime PT->EN]
        |
        v
[BlackHole / OTS Meet Mic]
        |
        v
[Google Meet microphone]
```

Restrições:

- A entrada é somente o microfone físico local.
- A saída traduzida EN pode ir ao device virtual selecionado como microfone do Meet.
- Esse fluxo não recebe áudio da aba do Meet.
- Esse fluxo não toca o retorno PT.

## Fluxo B: return EN->PT

Responsabilidade: traduzir a fala remota para o usuário local sem entrar no microfone do Meet.

```text
[aba Google Meet]
        |
        v
[extensão Chrome captura áudio da aba]
        |
        v
[WebSocket local meet-tab-audio]
        |
        v
[app Electron]
        |
        v
[OpenAI Realtime EN->PT]
        |
        v
[fone/headset físico local]
```

Restrições:

- A fonte é somente a aba do Google Meet capturada pela extensão.
- O áudio capturado deve informar sample rate, número de canais, layout e encoding no handshake e nos chunks.
- O destino do PT traduzido é somente o fone/headset físico local.
- Não há monitor do retorno PT para BlackHole, `OTS Meet Mic`, speaker capture virtual ou default output.

## Responsabilidades por módulo

Extensão Chrome:

- Capturar áudio da aba ativa do Google Meet.
- Abrir `ws://127.0.0.1:45433/meet-tab-audio`.
- Enviar handshake com metadados de aba, sample rate, canais e formatos suportados.
- Enviar chunks sequenciais de áudio usando `meet-tab-audio.chunk`.
- Reportar status, fim de captura e erros de permissão.
- Parar captura ao receber controle `stop`.

Main process Electron:

- Hospedar a bridge local WebSocket/HTTP em `127.0.0.1:45433`.
- Validar versão de protocolo, origem, handshake e formato de áudio.
- Rejeitar formatos incompatíveis antes de iniciar OpenAI Realtime.
- Encaminhar estado e chunks do fluxo B ao renderer via IPC.
- Nunca rotear saída PT para o device usado como microfone do Meet.

Renderer/app audio:

- Manter o Fluxo A isolado no device virtual do Meet mic.
- Converter chunks PCM S16LE da aba Meet em `MediaStream` local para entrada do Realtime EN->PT.
- Tocar o Fluxo B somente no fone/headset físico local.
- Validar o sink do retorno, sem depender de `Microsoft Teams Audio Device` ou outro loopback como fonte principal.
- Exibir estados de conexão, captura, tradução, playback e erro vindos da bridge.

OpenAI Realtime:

- Usar sessões independentes por direção.
- Fluxo A: source Portuguese, target English.
- Fluxo B: source English, target Portuguese.

Diagnóstico:

- Registrar `sessionId`, `streamId`, sequência de chunks, sample rate, canais, chunks perdidos e estado da bridge.
- Alertar quando qualquer rota tente enviar return PT para BlackHole, `OTS Meet Mic`, speaker capture virtual ou output padrão.

## Contrato de mensagens

O contrato em `meet-tab-audio.ts` define:

- `MeetTabAudioHandshakeRequestMessage`
- `MeetTabAudioHandshakeAcceptedMessage`
- `MeetTabAudioHandshakeRejectedMessage`
- `MeetTabAudioControlMessage`
- `MeetTabAudioControlAckMessage`
- `MeetTabAudioChunkMessage`
- `MeetTabAudioStatusMessage`
- `MeetTabAudioErrorMessage`
- `MeetTabAudioHeartbeatMessage`

O fluxo normal da bridge é:

```text
extension -> app: handshake.request
app -> extension: handshake.accepted
extension -> app: chunk*
extension/app -> peer: status | heartbeat | error
app -> extension: control stop (opcional)
extension -> app: control.ack
```

Cada chunk precisa carregar:

- `streamId`
- `sequence`
- `capturedAt`
- `durationMs`
- `format.sampleRate`
- `format.channelCount`
- `format.channelLayout`
- `format.encoding`
- `payload.byteLength`
- `payload.data` em base64 ou `payload.binaryFrameId` quando o áudio vier em frame binário separado.

## Pontos de integração esperados

- Servidor local deve importar constantes e tipos de `src/shared/meet-tab-audio.ts`.
- Extensão deve usar o mesmo contrato para serializar mensagens.
- Pipeline EN->PT aceita stream/chunks vindos da bridge, não de device virtual.
- Validação de roteamento deve bloquear qualquer tentativa de tocar return PT no dispositivo do Meet mic.
- UI reflete se a extensão está conectada, aguardando ou com erro.
