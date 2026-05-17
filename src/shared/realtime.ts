export const LOCAL_REALTIME_API_HOST = "127.0.0.1";
export const LOCAL_REALTIME_API_PORT = 45432;
export const LOCAL_REALTIME_SESSION_PATH = "/api/realtime/session";
export const LOCAL_REALTIME_SESSION_ENDPOINT = `http://${LOCAL_REALTIME_API_HOST}:${LOCAL_REALTIME_API_PORT}${LOCAL_REALTIME_SESSION_PATH}`;
export const OPENAI_REALTIME_CLIENT_SECRETS_URL =
  "https://api.openai.com/v1/realtime/translations/client_secrets";
export const OPENAI_REALTIME_TRANSLATIONS_URL =
  "https://api.openai.com/v1/realtime/translations/calls";

export const DEFAULT_REALTIME_MODEL = "gpt-realtime-translate";
export const DEFAULT_REALTIME_TRANSCRIPTION_MODEL = "gpt-realtime-whisper";
export const DEFAULT_REALTIME_SECRET_TTL_SECONDS = 600;
export const DEFAULT_REALTIME_VOICE = "marin";
export const DEFAULT_SOURCE_LANGUAGE = "Portuguese";
export const DEFAULT_TARGET_LANGUAGE = "English";
export const DEFAULT_REALTIME_NOISE_REDUCTION_TYPE = "near_field";

export const DEFAULT_TRANSLATION_INSTRUCTIONS =
  "Translate the user's Portuguese speech directly and naturally into English. " +
  "Only speak the English translation. Do not explain, summarize, answer, or repeat the Portuguese.";

export interface RealtimeSessionRequest {
  voice?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  instructions?: string;
  transcriptionModel?: string;
}

export interface RealtimeSessionResponse {
  clientSecret: string;
  expiresAt: number;
  model: string;
}

export interface RealtimeNoiseReductionConfig {
  type: typeof DEFAULT_REALTIME_NOISE_REDUCTION_TYPE;
}

export interface RealtimeTranslationAudioConfig {
  output: {
    language: string;
  };
}

export interface RealtimeSessionConfig {
  model: string;
  audio: RealtimeTranslationAudioConfig;
}

export interface OpenAIRealtimeClientSecretRequest {
  expires_after: {
    anchor: "created_at";
    seconds: number;
  };
  session: RealtimeSessionConfig;
}

export interface RealtimeSessionUpdateEvent {
  type: "session.update";
  session: {
    audio: RealtimeTranslationAudioConfig;
  };
}

export function buildTranslationInstructions(request: RealtimeSessionRequest = {}): string {
  if (request.instructions?.trim()) {
    return request.instructions.trim();
  }

  const sourceLanguage = request.sourceLanguage?.trim() || DEFAULT_SOURCE_LANGUAGE;
  const targetLanguage = request.targetLanguage?.trim() || DEFAULT_TARGET_LANGUAGE;

  if (sourceLanguage === DEFAULT_SOURCE_LANGUAGE && targetLanguage === DEFAULT_TARGET_LANGUAGE) {
    return DEFAULT_TRANSLATION_INSTRUCTIONS;
  }

  return (
    `Translate the user's ${sourceLanguage} speech directly and naturally into ${targetLanguage}. ` +
    `Only speak the ${targetLanguage} translation. Do not explain, summarize, answer, or repeat the ${sourceLanguage}.`
  );
}

export function buildRealtimeSessionConfig(
  model: string,
  request: RealtimeSessionRequest = {},
): RealtimeSessionConfig {
  return {
    model,
    audio: buildRealtimeTranslationAudioConfig(request),
  };
}

export function buildRealtimeSessionUpdateEvent(
  request: RealtimeSessionRequest = {},
): RealtimeSessionUpdateEvent {
  return {
    type: "session.update",
    session: {
      audio: buildRealtimeTranslationAudioConfig(request),
    },
  };
}

export function buildRealtimeTranslationAudioConfig(
  request: RealtimeSessionRequest = {},
): RealtimeTranslationAudioConfig {
  return {
    output: {
      language: toLanguageCode(request.targetLanguage, "en"),
    },
  };
}

function toLanguageCode(language: string | undefined, fallback: string): string {
  const normalized = language?.trim().toLowerCase();
  if (normalized && /^[a-z]{2}$/.test(normalized)) {
    return normalized;
  }

  const languageCodes: Record<string, string> = {
    chinese: "zh",
    english: "en",
    french: "fr",
    german: "de",
    hindi: "hi",
    indonesian: "id",
    italian: "it",
    japanese: "ja",
    korean: "ko",
    portuguese: "pt",
    russian: "ru",
    spanish: "es",
    vietnamese: "vi",
  };

  return (normalized && languageCodes[normalized]) || fallback;
}
