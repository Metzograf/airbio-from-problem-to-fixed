import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = process.cwd();
const requireFromRoot = createRequire(path.join(ROOT, "package.json"));

function createTranspiledModuleCache() {
  const cache = new Map();

  function loadModuleSyncToDataUrl(relPath) {
    if (cache.has(relPath)) return cache.get(relPath);
    const fullPath = path.join(ROOT, relPath);
    let source = fs.readFileSync(fullPath, "utf8");

    source = source.replace(
      /from\s+["']([^"']+)["']/g,
      (fullMatch, spec) => {
        if (spec.startsWith("@/lib/")) {
          const subName = spec.slice("@/lib/".length);
          const depUrl = loadModuleSyncToDataUrl(`lib/${subName}.ts`);
          return `from "${depUrl}"`;
        }
        if (!spec.startsWith(".") && !spec.startsWith("node:") && !spec.startsWith("data:") && !spec.startsWith("file:")) {
          const resolved = pathToFileURL(requireFromRoot.resolve(spec)).href;
          return `from "${resolved}"`;
        }
        return fullMatch;
      }
    );

    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    });
    const url = `data:text/javascript;base64,${Buffer.from(
      outputText,
      "utf8"
    ).toString("base64")}`;
    cache.set(relPath, url);
    return url;
  }

  return async (relPath) => {
    const url = loadModuleSyncToDataUrl(relPath);
    return import(url);
  };
}

test("Case replanner: confirming technician slot ('Yes, 16:00 works') while backup flat is still Plan B does NOT complete relocation", async () => {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  const store = await loadTs("lib/live-demo-store.ts");
  const replanner = await loadTs("lib/case-replanner.ts");

  store.resetLiveCases();
  const c1 = store.recordDemoChatTurn({
    sessionId: "s-replan-slot",
    unitName: "Lindenhof Loft 31",
    userText: "Boiler F.28 returned after reset and apartment is 15 degrees.",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });

  const baseTickets = store.prepareBaseTicketsForCase(c1, "Yes, 16:00 works for entry");
  const backupBefore = baseTickets.find((t) => t.id === "tkt-bridge-backup");
  assert.ok(backupBefore);
  assert.equal(backupBefore.isPlanB, true);

  const res = await replanner.replanCaseOnGuestFollowUp({
    existingCase: c1,
    baseTickets,
    guestMessage: "Yes, 16:00 works for entry, we will be in the apartment.",
    detectedLanguage: "en",
  });

  assert.notEqual(
    res.markReadyToConfirm,
    true,
    "Confirming technician entry slot must not mark case ready to confirm move"
  );
  const backupAfter = res.updatedTickets.find((t) => t.id === "tkt-bridge-backup");
  assert.equal(backupAfter.isPlanB, true);
  assert.notEqual(backupAfter.status, "done");

  // Once the backup apartment IS actively offered (isPlanB: false), replying "Yes please" DOES accept the move
  const moveOffer = await replanner.replanCaseOnGuestFollowUp({
    existingCase: c1,
    baseTickets,
    guestMessage: "Spare part arrives Monday? Please move us to another apartment.",
    detectedLanguage: "en",
  });
  const offeredBackup = moveOffer.updatedTickets.find((t) => t.id === "tkt-bridge-backup");
  assert.equal(offeredBackup.isPlanB, false);

  const acceptMove = await replanner.replanCaseOnGuestFollowUp({
    existingCase: c1,
    baseTickets: moveOffer.updatedTickets,
    guestMessage: "Yes please",
    detectedLanguage: "en",
  });
  assert.equal(acceptMove.markReadyToConfirm, true);
});
