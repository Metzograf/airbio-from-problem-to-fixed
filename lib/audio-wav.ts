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

export function encodePcm16Bytes(samples: Float32Array): Uint8Array {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  let offset = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(offset, Math.round(int16), true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

export function trimSilence(
  samples: Float32Array,
  sampleRate: number = TARGET_SAMPLE_RATE,
  threshold: number = 0.008
): Float32Array {
  if (samples.length === 0) return samples;
  const margin = Math.round(sampleRate * 0.12); // keep 120ms natural pad
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) {
    start += 1;
  }
  if (start >= samples.length) {
    // Pure silence: return a minimal 200ms slice so upstream returns empty quickly
    return samples.subarray(0, Math.min(samples.length, Math.round(sampleRate * 0.2)));
  }
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) {
    end -= 1;
  }
  const safeStart = Math.max(0, start - margin);
  const safeEnd = Math.min(samples.length, end + 1 + margin);
  return samples.subarray(safeStart, safeEnd);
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
  onPcmChunk?: (pcm16Bytes: Uint8Array) => void;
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
  let pendingStreamChunks: Float32Array[] = [];
  let pendingStreamSamples = 0;
  let totalSamples = 0;
  let stopped = false;
  const startedAt = Date.now();
  const maxSeconds = options.maxSeconds ?? MAX_RECORDING_SECONDS;
  const inputRate = ctx.sampleRate || 48000;
  // Emit a live PCM16 stream packet roughly every ~250ms of audio
  const streamBatchSamples = Math.max(2048, Math.round(inputRate * 0.25));

  function flushPendingStreamBatch(): void {
    if (!options.onPcmChunk || pendingStreamSamples === 0) return;
    const mergedBatch = new Float32Array(pendingStreamSamples);
    let offset = 0;
    for (const part of pendingStreamChunks) {
      mergedBatch.set(part, offset);
      offset += part.length;
    }
    pendingStreamChunks = [];
    pendingStreamSamples = 0;
    const resampledBatch = downsampleTo24kHz(mergedBatch, inputRate);
    options.onPcmChunk(encodePcm16Bytes(resampledBatch));
  }

  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (stopped) return;
    const channelData = event.inputBuffer.getChannelData(0);
    const copy = new Float32Array(channelData.length);
    copy.set(channelData);
    chunks.push(copy);
    totalSamples += copy.length;
    if (options.onPcmChunk) {
      pendingStreamChunks.push(copy);
      pendingStreamSamples += copy.length;
      if (pendingStreamSamples >= streamBatchSamples) {
        flushPendingStreamBatch();
      }
    }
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
    flushPendingStreamBatch();
    await teardown();
    const merged = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    const resampled = downsampleTo24kHz(merged, inputRate);
    const trimmed = trimSilence(resampled, TARGET_SAMPLE_RATE);
    return encodePcmToWav(trimmed, TARGET_SAMPLE_RATE);
  }

  return {
    stop: stopInternal,
    cancel: teardown,
  };
}
