import {
  attachTranslatedAudioStream,
  type AudioRouteDirection,
  type OutputRoutingOptions,
  type OutputRoutingResult,
} from "./audio-routing";
import { RealtimeWebRtcClient, type RealtimeWebRtcClientOptions } from "./realtime-client";
import type {
  RealtimeClientStatus,
  RealtimeConnectOptions,
  RealtimeConnection,
} from "./realtime-types";

export const OUTBOUND_TRANSLATION_DIRECTION: AudioRouteDirection = "outbound-pt-en";
export const RETURN_TRANSLATION_DIRECTION: AudioRouteDirection = "return-en-pt";

export type BidirectionalSourceKind = "local-microphone" | "meet-tab-audio";
export type BidirectionalSinkKind = "virtual-meet-mic" | "local-headphones";

export interface BidirectionalSourceEndpoint {
  kind: BidirectionalSourceKind;
  id: string;
  label?: string;
  stream: MediaStream;
}

export interface BidirectionalSinkEndpoint {
  kind: BidirectionalSinkKind;
  sinkId: string;
  label?: string;
  element: HTMLAudioElement;
}

export interface DirectionalTranslationLeg {
  source: BidirectionalSourceEndpoint;
  translatedOutput: BidirectionalSinkEndpoint;
  sourceLanguage: string;
  targetLanguage: string;
  voice?: string;
  instructions?: string;
}

export interface BidirectionalTranslationPlan {
  outbound: DirectionalTranslationLeg;
  return: DirectionalTranslationLeg;
}

export interface BidirectionalRouteValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface ReturnPlaybackSinkGuardInput {
  outboundMeetMicSinkId: string;
  returnPlaybackSinkId: string;
  returnPlaybackLabel?: string;
}

export interface BidirectionalTranslationConnections {
  outbound: RealtimeConnection;
  return: RealtimeConnection;
}

export interface RealtimeTranslationClient {
  connect(options: RealtimeConnectOptions): Promise<RealtimeConnection>;
  disconnect(): Promise<void>;
}

export type BidirectionalRealtimeClientFactory = (
  direction: AudioRouteDirection,
  options: RealtimeWebRtcClientOptions,
) => RealtimeTranslationClient;

export type RouteTranslatedAudio = (
  audioElement: HTMLAudioElement,
  stream: MediaStream,
  sinkId: string,
  options: OutputRoutingOptions,
) => Promise<OutputRoutingResult>;

export interface BidirectionalTranslationEngineOptions {
  createRealtimeClient?: BidirectionalRealtimeClientFactory;
  routeTranslatedAudio?: RouteTranslatedAudio;
  onStatusChange?: (direction: AudioRouteDirection, status: RealtimeClientStatus) => void;
  onError?: (direction: AudioRouteDirection, error: Error) => void;
  onEvent?: (direction: AudioRouteDirection, event: unknown) => void;
  onRemoteStream?: (direction: AudioRouteDirection, stream: MediaStream) => void;
  onRoutingResult?: (direction: AudioRouteDirection, result: OutputRoutingResult) => void;
}

const UNSAFE_RETURN_PLAYBACK_LABEL_PATTERN =
  /blackhole|ots meet mic|meet mic|virtual mic|virtual microphone|loopback|ots meet speaker capture|microsoft teams audio device|teams audio|multi-output|aggregate|dispositivo com saída múltipla/i;
const BUILT_IN_SPEAKER_LABEL_PATTERN = /alto-falantes|macbook.*speakers|speakers.*macbook|built-in/i;

export function validateReturnPlaybackSinkIsolation(
  input: ReturnPlaybackSinkGuardInput,
): BidirectionalRouteValidation {
  const errors: string[] = [];
  const outboundSinkId = normalizeEndpointId(input.outboundMeetMicSinkId);
  const returnSinkId = normalizeEndpointId(input.returnPlaybackSinkId);
  const returnLabel = input.returnPlaybackLabel?.trim() ?? "";

  if (!returnSinkId) {
    errors.push("Return playback sink must be selected explicitly.");
  }

  if (isDefaultDeviceId(returnSinkId)) {
    errors.push("Return playback cannot use the system default sink.");
  }

  if (outboundSinkId && returnSinkId && outboundSinkId === returnSinkId) {
    errors.push("Return playback cannot use the same sink as the virtual Meet microphone output.");
  }

  if (returnLabel && UNSAFE_RETURN_PLAYBACK_LABEL_PATTERN.test(returnLabel)) {
    errors.push("Return playback must use local headphones/headset, not a virtual Meet or loopback device.");
  }

  if (returnLabel && BUILT_IN_SPEAKER_LABEL_PATTERN.test(returnLabel)) {
    errors.push("Return playback must use local headphones/headset, not built-in speakers.");
  }

  return {
    valid: errors.length === 0,
    errors: uniqueMessages(errors),
    warnings: [],
  };
}

export function validateBidirectionalTranslationPlan(
  plan: BidirectionalTranslationPlan,
): BidirectionalRouteValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const outboundSourceId = normalizeEndpointId(plan.outbound.source.id);
  const returnSourceId = normalizeEndpointId(plan.return.source.id);

  if (plan.outbound.source.kind !== "local-microphone") {
    errors.push("Outbound source must be the real local microphone.");
  }

  if (plan.outbound.translatedOutput.kind !== "virtual-meet-mic") {
    errors.push("Outbound translated output must be the virtual Meet microphone sink.");
  }

  if (plan.return.source.kind !== "meet-tab-audio") {
    errors.push("Return source must be captured Meet tab audio from the extension bridge.");
  }

  if (plan.return.translatedOutput.kind !== "local-headphones") {
    errors.push("Return translated output must be local headphones/headset playback.");
  }

  if (!plan.outbound.source.stream) {
    errors.push("Outbound source stream is required.");
  }

  if (!plan.return.source.stream) {
    errors.push("Return source stream is required.");
  }

  if (plan.outbound.source.stream === plan.return.source.stream) {
    errors.push("Outbound and return engines cannot share the same input MediaStream.");
  }

  if (outboundSourceId && returnSourceId && outboundSourceId === returnSourceId) {
    errors.push("Outbound and return engines cannot share the same source endpoint.");
  }

  if (plan.outbound.translatedOutput.element === plan.return.translatedOutput.element) {
    errors.push("Outbound and return translated playback cannot share the same audio element.");
  }

  const returnSinkValidation = validateReturnPlaybackSinkIsolation({
    outboundMeetMicSinkId: plan.outbound.translatedOutput.sinkId,
    returnPlaybackSinkId: plan.return.translatedOutput.sinkId,
    returnPlaybackLabel: plan.return.translatedOutput.label,
  });
  errors.push(...returnSinkValidation.errors);
  warnings.push(...returnSinkValidation.warnings);

  return {
    valid: errors.length === 0,
    errors: uniqueMessages(errors),
    warnings: uniqueMessages(warnings),
  };
}

export function assertSafeBidirectionalTranslationPlan(plan: BidirectionalTranslationPlan): void {
  const validation = validateBidirectionalTranslationPlan(plan);

  if (!validation.valid) {
    throw new Error(validation.errors.join(" "));
  }
}

export class BidirectionalTranslationEngine {
  private outboundClient: RealtimeTranslationClient | null = null;
  private returnClient: RealtimeTranslationClient | null = null;

  constructor(private readonly options: BidirectionalTranslationEngineOptions = {}) {}

  async start(plan: BidirectionalTranslationPlan): Promise<BidirectionalTranslationConnections> {
    assertSafeBidirectionalTranslationPlan(plan);
    await this.stop();

    const outboundClient = this.createClient(OUTBOUND_TRANSLATION_DIRECTION, plan.outbound);
    const returnClient = this.createClient(RETURN_TRANSLATION_DIRECTION, plan.return);
    this.outboundClient = outboundClient;
    this.returnClient = returnClient;

    try {
      const [outbound, returnConnection] = await Promise.all([
        outboundClient.connect(toRealtimeConnectOptions(plan.outbound)),
        returnClient.connect(toRealtimeConnectOptions(plan.return)),
      ]);

      return {
        outbound,
        return: returnConnection,
      };
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async stop(): Promise<void> {
    const clients = [this.outboundClient, this.returnClient].filter(
      (client): client is RealtimeTranslationClient => Boolean(client),
    );

    this.outboundClient = null;
    this.returnClient = null;
    await Promise.all(clients.map((client) => client.disconnect().catch(() => undefined)));
  }

  private createClient(
    direction: AudioRouteDirection,
    leg: DirectionalTranslationLeg,
  ): RealtimeTranslationClient {
    const createRealtimeClient = this.options.createRealtimeClient ?? defaultRealtimeClientFactory;

    return createRealtimeClient(direction, {
      onStatusChange: (status) => {
        this.options.onStatusChange?.(direction, status);
      },
      onError: (error) => {
        this.options.onError?.(direction, error);
      },
      onEvent: (event) => {
        this.options.onEvent?.(direction, event);
      },
      onRemoteStream: (stream) => {
        this.options.onRemoteStream?.(direction, stream);
        void this.routeRemoteStream(direction, leg, stream);
      },
    });
  }

  private async routeRemoteStream(
    direction: AudioRouteDirection,
    leg: DirectionalTranslationLeg,
    stream: MediaStream,
  ): Promise<void> {
    const routeTranslatedAudio = this.options.routeTranslatedAudio ?? attachTranslatedAudioStream;

    try {
      const result = await routeTranslatedAudio(
        leg.translatedOutput.element,
        stream,
        leg.translatedOutput.sinkId,
        {
          direction,
          deviceLabel: leg.translatedOutput.label,
        },
      );
      this.options.onRoutingResult?.(direction, result);
    } catch (error) {
      this.options.onError?.(direction, normalizeError(error));
    }
  }
}

function defaultRealtimeClientFactory(
  _direction: AudioRouteDirection,
  options: RealtimeWebRtcClientOptions,
): RealtimeTranslationClient {
  return new RealtimeWebRtcClient(options);
}

function toRealtimeConnectOptions(leg: DirectionalTranslationLeg): RealtimeConnectOptions {
  return {
    microphoneStream: leg.source.stream,
    sourceLanguage: leg.sourceLanguage,
    targetLanguage: leg.targetLanguage,
    voice: leg.voice,
    instructions: leg.instructions,
  };
}

function normalizeEndpointId(id: string): string {
  return id.trim();
}

function isDefaultDeviceId(id: string): boolean {
  return id === "default";
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function uniqueMessages(messages: string[]): string[] {
  return [...new Set(messages)];
}
