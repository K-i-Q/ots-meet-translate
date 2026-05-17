import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachTranslatedAudioStream,
  playOutputTestTone,
  routeAudioOutput,
  stopMediaStream,
  supportsOutputRouting,
} from "../audio-routing";

describe("audio routing helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects setSinkId support", () => {
    const audio = { setSinkId: vi.fn() } as unknown as HTMLAudioElement;

    expect(supportsOutputRouting(audio)).toBe(true);
  });

  it("returns a warning when setSinkId is unavailable", async () => {
    const audio = {} as HTMLAudioElement;

    const result = await routeAudioOutput(audio, "blackhole");

    expect(result.ok).toBe(false);
    expect(result.warning).toContain("output device routing is not available");
  });

  it("routes to the selected output device", async () => {
    const audio = {
      sinkId: "",
      setSinkId: vi.fn(),
    } as unknown as HTMLAudioElement & { sinkId: string };
    audio.setSinkId = vi.fn().mockImplementation(async (sinkId: string) => {
      audio.sinkId = sinkId;
    });

    const result = await routeAudioOutput(audio, "blackhole");

    expect(result.ok).toBe(true);
    expect(audio.setSinkId).toHaveBeenCalledWith("blackhole");
    expect(result.appliedSinkId).toBe("blackhole");
  });

  it("requires an explicit output device instead of routing to the default output implicitly", async () => {
    const setSinkId = vi.fn().mockResolvedValue(undefined);
    const pause = vi.fn();
    const audio = { autoplay: true, pause, setSinkId } as unknown as HTMLAudioElement;

    const result = await routeAudioOutput(audio, "");

    expect(result.ok).toBe(false);
    expect(result.warning).toContain("no virtual Meet microphone output is selected");
    expect(setSinkId).not.toHaveBeenCalled();
    expect(pause).toHaveBeenCalledTimes(1);
    expect(audio.autoplay).toBe(false);
  });

  it("stops playback when output routing fails", async () => {
    const setSinkId = vi.fn().mockRejectedValue(new Error("denied"));
    const pause = vi.fn();
    const audio = { autoplay: true, pause, setSinkId, srcObject: {} } as unknown as HTMLAudioElement;

    const result = await routeAudioOutput(audio, "blackhole");

    expect(result.ok).toBe(false);
    expect(result.warning).toContain("could not be routed");
    expect(result.warning).toContain("denied");
    expect(pause).toHaveBeenCalledTimes(1);
    expect(audio.autoplay).toBe(false);
    expect(audio.srcObject).toBeNull();
  });

  it("stops playback when the applied sink differs from the requested sink", async () => {
    const pause = vi.fn();
    const audio = {
      autoplay: true,
      pause,
      sinkId: "default",
      setSinkId: vi.fn().mockResolvedValue(undefined),
      srcObject: {},
    } as unknown as HTMLAudioElement & { sinkId: string };

    const result = await routeAudioOutput(audio, "blackhole");

    expect(result.ok).toBe(false);
    expect(result.warning).toContain("Requested sink blackhole");
    expect(pause).toHaveBeenCalledTimes(1);
    expect(audio.srcObject).toBeNull();
  });

  it("does not attach or play a stream when setSinkId is unavailable", async () => {
    const play = vi.fn().mockResolvedValue(undefined);
    const setAttribute = vi.fn();
    const stream = {} as MediaStream;
    const audio = {
      autoplay: true,
      pause: vi.fn(),
      play,
      setAttribute,
      srcObject: null,
    } as unknown as HTMLAudioElement;

    const result = await attachTranslatedAudioStream(audio, stream, "blackhole");

    expect(result.ok).toBe(false);
    expect(audio.srcObject).toBeNull();
    expect(setAttribute).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });

  it("does not attach or play a stream when setSinkId rejects", async () => {
    const setSinkId = vi.fn().mockRejectedValue(new Error("device gone"));
    const play = vi.fn().mockResolvedValue(undefined);
    const setAttribute = vi.fn();
    const stream = {} as MediaStream;
    const audio = {
      autoplay: true,
      pause: vi.fn(),
      play,
      setAttribute,
      setSinkId,
      srcObject: null,
    } as unknown as HTMLAudioElement;

    const result = await attachTranslatedAudioStream(audio, stream, "blackhole");

    expect(result.ok).toBe(false);
    expect(audio.srcObject).toBeNull();
    expect(setAttribute).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });

  it("routes output before attaching and playing a stream", async () => {
    const calls: string[] = [];
    const stream = {} as MediaStream;
    const audio = {
      sinkId: "",
      set srcObject(value: MediaStream | null) {
        calls.push(value ? "attach" : "detach");
      },
      get srcObject() {
        return null;
      },
      setSinkId: vi.fn(),
      play: vi.fn().mockImplementation(async () => {
        calls.push("play");
      }),
      pause: vi.fn(),
      setAttribute: vi.fn(),
    } as unknown as HTMLAudioElement;
    const audioWithSink = audio as HTMLAudioElement & { sinkId: string };
    audioWithSink.setSinkId = vi.fn().mockImplementation(async (sinkId: string) => {
      audioWithSink.sinkId = sinkId;
      calls.push("route");
    });

    const result = await attachTranslatedAudioStream(audio, stream, "blackhole");

    expect(result.ok).toBe(true);
    expect(calls).toEqual(["route", "attach", "play"]);
  });

  it("uses direction-specific routing warnings", async () => {
    const audio = { pause: vi.fn() } as unknown as HTMLAudioElement;

    const result = await routeAudioOutput(audio, "", { direction: "return-en-pt" });

    expect(result.ok).toBe(false);
    expect(result.warning).toContain("no local speaker or headphone output is selected");
  });

  it("does not build or play a test tone when routing fails", async () => {
    const audio = { pause: vi.fn() } as unknown as HTMLAudioElement;
    const Audio = vi.fn(() => audio);
    const AudioContext = vi.fn();
    vi.stubGlobal("Audio", Audio);
    vi.stubGlobal("AudioContext", AudioContext);

    const result = await playOutputTestTone("blackhole", 900, { direction: "return-en-pt" });

    expect(result.ok).toBe(false);
    expect(result.warning).toContain("output device routing is not available");
    expect(Audio).toHaveBeenCalledTimes(1);
    expect(AudioContext).not.toHaveBeenCalled();
  });

  it("stops every track in a media stream", () => {
    const stop = vi.fn();
    const stream = {
      getTracks: () => [{ stop }, { stop }],
    } as unknown as MediaStream;

    stopMediaStream(stream);

    expect(stop).toHaveBeenCalledTimes(2);
  });
});
