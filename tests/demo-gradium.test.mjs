import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

async function loadTsModule(relativePath) {
  const fullPath = path.join(process.cwd(), relativePath);
  const source = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const encoded = Buffer.from(outputText, "utf8").toString("base64");
  return import(`data:text/javascript;base64,${encoded}`);
}

function createFakeWavBytes(payloadBytes = 128) {
  const bytes = new Uint8Array(44 + payloadBytes);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  return bytes;
}

test("Gradium STT: valid WAV against mocked 200 OK NDJSON returns concatenated transcript", async () => {
  const gradium = await loadTsModule("lib/demo-gradium.ts");

  let capturedUrl = "";
  let capturedInit = null;

  const mockFetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    const ndjson = [
      JSON.stringify({ type: "text", text: "Hallo, meine Heizung", start_s: 0.2 }),
      JSON.stringify({ type: "end_text", stop_s: 1.1 }),
      JSON.stringify({ type: "text", text: "zeigt F.28 an.", start_s: 1.2 }),
      JSON.stringify({ type: "end_text", stop_s: 2.0 }),
    ].join("\n");

    return new Response(ndjson, {
      status: 200,
      headers: { "Content-Type": "application/x-ndjson" },
    });
  };

  const result = await gradium.transcribeWithGradium({
    apiKey: "gd_test_live_key_12345",
    audioBytes: createFakeWavBytes(256),
    contentType: "audio/wav",
    language: "any",
    region: "eu",
    fetchImpl: mockFetch,
  });

  assert.equal(result.text, "Hallo, meine Heizung zeigt F.28 an.");
  assert.equal(result.empty, false);
  assert.equal(result.language, "any");
  assert.ok(
    capturedUrl.startsWith("https://eu.api.gradium.ai/api/speech/asr?json_config="),
    `Unexpected endpoint URL: ${capturedUrl}`
  );
  assert.equal(capturedInit.method, "POST");
  assert.equal(capturedInit.headers["x-api-key"], "gd_test_live_key_12345");
  assert.equal(capturedInit.headers["Content-Type"], "audio/wav");
});

test("Gradium STT: missing or placeholder API key returns 503 MISSING_API_KEY without calling upstream", async () => {
  const gradium = await loadTsModule("lib/demo-gradium.ts");
  let fetchCalled = false;

  const mockFetch = async () => {
    fetchCalled = true;
    return new Response("", { status: 200 });
  };

  for (const key of [undefined, "", "   ", "your_gradium_api_key_here"]) {
    await assert.rejects(
      () =>
        gradium.transcribeWithGradium({
          apiKey: key,
          audioBytes: createFakeWavBytes(64),
          contentType: "audio/wav",
          fetchImpl: mockFetch,
        }),
      (err) => {
        assert.equal(err.status, 503);
        assert.equal(err.code, "MISSING_API_KEY");
        return true;
      }
    );
  }

  assert.equal(fetchCalled, false, "Upstream fetch must not be called when API key is missing");
});

test("Gradium STT: in-stream error on HTTP 200 NDJSON is caught as structured error", async () => {
  const gradium = await loadTsModule("lib/demo-gradium.ts");

  const mockFetch = async () => {
    const ndjson = [
      JSON.stringify({ type: "text", text: "partial" }),
      JSON.stringify({ type: "error", message: "Stream decoding failed" }),
    ].join("\n");
    return new Response(ndjson, {
      status: 200,
      headers: { "Content-Type": "application/x-ndjson" },
    });
  };

  await assert.rejects(
    () =>
      gradium.transcribeWithGradium({
        apiKey: "gd_test_key",
        audioBytes: createFakeWavBytes(64),
        contentType: "audio/wav",
        fetchImpl: mockFetch,
      }),
    (err) => {
      assert.equal(err.status, 502);
      assert.equal(err.code, "UPSTREAM_ERROR");
      assert.match(err.message, /Stream decoding failed/);
      return true;
    }
  );
});

test("Gradium STT: HTTP 500 plain-text 1008 revoked key and HTTP 403 region mismatch return structured errors", async () => {
  const gradium = await loadTsModule("lib/demo-gradium.ts");

  await assert.rejects(
    () =>
      gradium.transcribeWithGradium({
        apiKey: "gd_revoked_key",
        audioBytes: createFakeWavBytes(64),
        contentType: "audio/wav",
        fetchImpl: async () =>
          new Response("error from server 1008: API key is revoked or expired", {
            status: 500,
            headers: { "Content-Type": "text/plain" },
          }),
      }),
    (err) => {
      assert.equal(err.status, 401);
      assert.equal(err.code, "INVALID_API_KEY");
      return true;
    }
  );

  await assert.rejects(
    () =>
      gradium.transcribeWithGradium({
        apiKey: "gd_valid_key",
        audioBytes: createFakeWavBytes(64),
        contentType: "audio/wav",
        fetchImpl: async () =>
          new Response("This request must be sent to the eu region endpoint.", {
            status: 403,
            headers: { "Content-Type": "text/plain" },
          }),
      }),
    (err) => {
      assert.equal(err.status, 403);
      assert.equal(err.code, "REGION_MISMATCH");
      return true;
    }
  );
});

test("Gradium STT: invalid or empty audio returns 400 INVALID_AUDIO", async () => {
  const gradium = await loadTsModule("lib/demo-gradium.ts");

  await assert.rejects(
    () =>
      gradium.transcribeWithGradium({
        apiKey: "gd_valid_key",
        audioBytes: new Uint8Array(10),
        contentType: "audio/wav",
        fetchImpl: async () => new Response("", { status: 200 }),
      }),
    (err) => {
      assert.equal(err.status, 400);
      assert.equal(err.code, "INVALID_AUDIO");
      return true;
    }
  );
});

test("Gradium STT: corrupt non-RIFF WAV payload (>=44 bytes) rejects with 400 INVALID_AUDIO without calling upstream", async () => {
  const gradium = await loadTsModule("lib/demo-gradium.ts");
  let fetchCalled = false;

  const corruptBytes = new TextEncoder().encode("X".repeat(80));

  await assert.rejects(
    () =>
      gradium.transcribeWithGradium({
        apiKey: "gd_valid_key",
        audioBytes: corruptBytes,
        contentType: "audio/wav",
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response("", { status: 200 });
        },
      }),
    (err) => {
      assert.equal(err.status, 400);
      assert.equal(err.code, "INVALID_AUDIO");
      return true;
    }
  );

  assert.equal(fetchCalled, false, "Upstream fetch must not be called for corrupt WAV header");
});

test("Audio WAV resampler: 16 kHz Bluetooth HFP upsamples cleanly to 24 kHz with zero dropouts", async () => {
  const audioWav = await loadTsModule("lib/audio-wav.ts");

  const input16k = new Float32Array(1600).fill(0.5);
  const resampled16k = audioWav.downsampleTo24kHz(input16k, 16000);
  assert.equal(resampled16k.length, 2400);
  for (let i = 0; i < resampled16k.length; i += 1) {
    assert.ok(
      Math.abs(resampled16k[i] - 0.5) < 1e-6,
      `Expected ~0.5 at index ${i}, got ${resampled16k[i]}`
    );
  }

  const input48k = new Float32Array(48000).fill(0.25);
  const resampled48k = audioWav.downsampleTo24kHz(input48k, 48000);
  assert.equal(resampled48k.length, 24000);
  assert.ok(Math.abs(resampled48k[0] - 0.25) < 1e-6);
});
