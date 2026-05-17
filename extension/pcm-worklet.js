class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const chunkMs = options.processorOptions?.chunkMs || 20;
    this.targetFrames = Math.max(128, Math.round((sampleRate * chunkMs) / 1000));
    this.buffer = new Int16Array(this.targetFrames);
    this.offset = 0;
    this.sumSquares = 0;
    this.chunkStartedAtAudioTimeSec = 0;
  }

  process(inputs, outputs) {
    for (const output of outputs) {
      for (const channel of output) {
        channel.fill(0);
      }
    }

    const input = inputs[0];
    if (!input || input.length === 0 || input[0].length === 0) {
      return true;
    }

    const frameCount = input[0].length;
    const channelCount = input.length;

    for (let frame = 0; frame < frameCount; frame += 1) {
      if (this.offset === 0) {
        this.chunkStartedAtAudioTimeSec = currentTime + frame / sampleRate;
      }

      let mixed = 0;
      for (let channel = 0; channel < channelCount; channel += 1) {
        mixed += input[channel][frame] || 0;
      }

      const sample = Math.max(-1, Math.min(1, mixed / channelCount));
      this.sumSquares += sample * sample;
      this.buffer[this.offset] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      this.offset += 1;

      if (this.offset >= this.targetFrames) {
        const pcm = this.buffer;
        this.port.postMessage(
          {
            type: "pcm",
            pcm: pcm.buffer,
            frames: pcm.length,
            sampleRate,
            channels: 1,
            durationMs: (pcm.length / sampleRate) * 1000,
            rms: Math.sqrt(this.sumSquares / pcm.length),
            audioTimeSec: this.chunkStartedAtAudioTimeSec,
          },
          [pcm.buffer],
        );

        this.buffer = new Int16Array(this.targetFrames);
        this.offset = 0;
        this.sumSquares = 0;
      }
    }

    return true;
  }
}

registerProcessor("pcm-capture-processor", PcmCaptureProcessor);
