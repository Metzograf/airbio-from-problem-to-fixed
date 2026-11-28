export const TARGET_SAMPLE_RATE = 24000;
export const MAX_RECORDING_SECONDS = 60;

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i];
    sumSquares += value * value;
  }
  const rms = Math.sqrt(sumSquares / samples.length);
  return Math.min(1, rms * 3.2);
}

export function downsampleTo24kHz(
  samples: Float32Array,
  inputSampleRate: number
): Float32Array {
  if (
    inputSampleRate <= 0 ||
    inputSampleRate === TARGET_SAMPLE_RATE ||
    samples.length === 0
  ) {
    return samples;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.round(samples.length / ratio));
  const result = new Float32Array(outputLength);

  if (ratio < 1) {
    for (let outIdx = 0; outIdx < outputLength; outIdx += 1) {
      const srcPos = outIdx * ratio;
      const left = Math.min(samples.length - 1, Math.floor(srcPos));
      const right = Math.min(samples.length - 1, left + 1);
      const frac = srcPos - left;
      result[outIdx] = samples[left] * (1 - frac) + samples[right] * frac;
    }
    return result;
  }

  let outputOffset = 0;
  let inputOffset = 0;

  while (outputOffset < outputLength) {
    const nextInputOffset = Math.min(
      samples.length,
      Math.round((outputOffset + 1) * ratio)
    );
    let sum = 0;
    let count = 0;
    for (let i = inputOffset; i < nextInputOffset; i += 1) {
      sum += samples[i];
      count += 1;
    }
    result[outputOffset] =
      count > 0
        ? sum / count
        : samples[Math.min(samples.length - 1, inputOffset)];
    outputOffset += 1;
    inputOffset = nextInputOffset;
  }

  return result;
}

function writeAsciiString(view: DataView, offset: number, value: string): void {
  for (let i = 0; i < value.length; i += 1) {
    view.setUint8(offset + i, value.charCodeAt(i));
  }
}

export function encodePcmToWav(
  samples: Float32Array,
  sampleRate: number = TARGET_SAMPLE_RATE
): Blob {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAsciiString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAsciiString(view, 8, "WAVE");
  writeAsciiString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAsciiString(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(offset, Math.round(int16), true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export interface WavRecorderSession {
  stop: () => Promise<Blob>;
  cancel: () => Promise<void>;
}

export interface StartWavRecorderOptions {
  audioContext: AudioContext;
  onLevel?: (level: number) => void;
  onElapsedSeconds?: (seconds: number) => void;
  onAutoStop?: (blob: Blob) => void;
  maxSeconds?: number;
}

export function createSynchronouslyResumedAudioContext(): AudioContext {
  const AudioContextCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;

  if (!AudioContextCtor) {
    throw new Error("AUDIO_UNSUPPORTED");
  }

  const ctx = new AudioContextCtor();
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  return ctx;
}

export async function startWavRecorder(
  options: StartWavRecorderOptions
): Promise<WavRecorderSession> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    throw new Error("MIC_UNAVAILABLE");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
    },
  });

  const ctx = options.audioContext;
  if (ctx.state === "suspended") {
    await ctx.resume();
  }

  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const muteGain = ctx.createGain();
  muteGain.gain.value = 0;

  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  let stopped = false;
  const startedAt = Date.now();
  const maxSeconds = options.maxSeconds ?? MAX_RECORDING_SECONDS;

  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (stopped) return;
    const channelData = event.inputBuffer.getChannelData(0);
    const copy = new Float32Array(channelData.length);
    copy.set(channelData);
    chunks.push(copy);
    totalSamples += copy.length;
    options.onLevel?.(computeRms(copy));
  };

  source.connect(processor);
  processor.connect(muteGain);
  muteGain.connect(ctx.destination);

  const timerId = window.setInterval(() => {
    if (stopped) return;
    const elapsed = Math.floor((Date.now() - startedAt) / 1000);
    options.onElapsedSeconds?.(elapsed);
    if (elapsed >= maxSeconds) {
      void stopInternal()
        .then((blob) => {
          options.onAutoStop?.(blob);
        })
        .catch(() => {});
    }
  }, 250);

  async function teardown(): Promise<void> {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timerId);
    processor.onaudioprocess = null;
    try {
      source.disconnect();
      processor.disconnect();
      muteGain.disconnect();
    } catch {
      // ignore disconnect errors during teardown
    }
    for (const track of stream.getTracks()) {
      track.stop();
    }
    if (ctx.state !== "closed") {
      try {
        await ctx.close();
      } catch {
        // ignore close errors
      }
    }
  }

  async function stopInternal(): Promise<Blob> {
    const inputRate = ctx.sampleRate || 48000;
    await teardown();
    const merged = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    const resampled = downsampleTo24kHz(merged, inputRate);
    return encodePcmToWav(resampled, TARGET_SAMPLE_RATE);
  }

  return {
    stop: stopInternal,
    cancel: teardown,
  };
}
