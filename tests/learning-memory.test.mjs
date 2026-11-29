import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();

// Build a self-contained ESM bundle in memory for TypeScript modules that import "@/lib/*"
function createTranspiledModuleCache() {
  const cache = new Map();

  function loadModuleSyncToDataUrl(relPath) {
    if (cache.has(relPath)) return cache.get(relPath);
    const fullPath = path.join(ROOT, relPath);
    let source = fs.readFileSync(fullPath, "utf8");

    // Rewrite @/lib/* imports to in-memory data URLs recursively
    source = source.replace(
      /from\s+["']@\/lib\/([a-zA-Z0-9_-]+)["']/g,
      (_match, subName) => {
        const depUrl = loadModuleSyncToDataUrl(`lib/${subName}.ts`);
        return `from "${depUrl}"`;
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

const loadTs = createTranspiledModuleCache();

async function loadLearning() {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const learning = await loadTs("lib/learning-memory.ts");
  learning.resetLearningStoreToBootstrap();
  return learning;
}

const JOBS = JSON.parse(
  fs.readFileSync(path.join(ROOT, "data", "cleaning_and_repairs.json"), "utf8")
);

/** Invented facts that must never appear in learned memory content. */
const INVENTED = [
  /second heater/i,
  /second portable/i,
  /2nd heater/i,
  /pre-held/i,
  /backup (flat|apartment)/i,
  /warm (flat|apartment)/i,
  /no extra cost/i,
  /16:00\s*(–|-|to|and)\s*16:30/i,
  /17:30/,
  /14:30/,
  /zweiter heizl/i,
  /ersatzwohnung/i,
  /\bIhr(e|em|en)?\b|\bSie\b/,
];

function heatingTicket(overrides = {}) {
  return {
    id: "t-k",
    track: "repair",
    team: "Property Management",
    owner: "Sophie Wendt",
    title: "Call Haustechnik Kowalczyk weekend emergency service",
    detail: "Original detail",
    status: "queued",
    dueLabel: "TODAY",
    rule: "HOW_WE_WORK 7.2",
    guestMilestoneEffect: "Technician arranged",
    ...overrides,
  };
}

test("Bootstrap: only data-backed facts, exact job sources, no guest replies", async () => {
  const learning = await loadLearning();
  const entries = learning.listLearnedEntries();
  assert.equal(entries.length, 4);

  for (const e of entries) {
    assert.equal(e.origin, "historical_bootstrap");
    assert.equal(e.status, "approved");
    const m = /^cleaning_and_repairs #(\d+)$/.exec(e.sourceCitation);
    assert.ok(m, `bootstrap source must be exact: ${e.sourceCitation}`);
    assert.ok(
      JOBS.some((j) => j.jobId === Number(m[1])),
      `cited job ${m[1]} must exist in data/`
    );
    for (const rel of e.relatedSources ?? []) {
      const jm = /^cleaning_and_repairs #(\d+)$/.exec(rel);
      if (jm) assert.ok(JOBS.some((j) => j.jobId === Number(jm[1])));
    }
    assert.equal(e.autoReply, undefined, "no learned guest reply templates");
    assert.equal(e.kind === "auto_reply_rule", false);
    const text = JSON.stringify(e);
    for (const re of INVENTED) {
      assert.doesNotMatch(text, re, `${e.id} must not contain ${re}`);
    }
    assert.doesNotMatch(text, /Neukoelln2020|4471#|8124#|Kanal-7419/);
  }

  const loft = entries.find((e) => e.id === "mem-boot-loft31-f28");
  assert.ok(loft);
  assert.doesNotMatch(loft.title + loft.summary, /heater for roof|backup|hold/i);
  assert.match(loft.summary, /one electric heater/);

  // Router fact for Kanalblick Work and Stay matches its job notes
  const kb12 = learning.retrieveLearnedMemories({
    unitName: "Kanalblick Work and Stay",
    messageText: "The internet is down and there is no Vodafone Station here",
  });
  assert.equal(kb12.hierarchy.unitId, "unt-467bd4d4d64f");
  assert.equal(kb12.bestAutoReply, null, "learned memory never answers a guest");
  const router = kb12.matched.find((e) => e.id === "mem-boot-kb12-fritzbox");
  assert.ok(router);
  assert.match(router.summary, /FRITZ!Box 5590 Fiber/);
  assert.match(router.summary, /KB12-5G/);
  assert.equal(router.sourceCitation, "cleaning_and_repairs #31906841");

  // Washing machine fact for Kanalblick Loft
  const kbLoft = learning.retrieveLearnedMemories({
    unitName: "Kanalblick Loft",
    messageText: "Does the apartment have a washing machine?",
  });
  assert.ok(kbLoft.matched.some((e) => e.id === "mem-boot-kbloft-washer"));
  assert.equal(kbLoft.bestAutoReply, null);

  // Scope isolation: the Kanalblick 1.2 router note does not leak to Kanalblick Loft
  const kbLoftWifi = learning.retrieveLearnedMemories({
    unitName: "Kanalblick Loft",
    messageText: "What is the wifi router?",
  });
  assert.equal(
    kbLoftWifi.matched.some((e) => e.id === "mem-boot-kb12-fritzbox"),
    false
  );
});

test("Department update: proposed until approved, building scope, Vienna isolated, never auto-approved", async () => {
  const learning = await loadLearning();

  const proposed = learning.learnFromOperationalUpdate({
    caseId: "CASE-04",
    unitName: "Lindenhof Balcony 21",
    scope: "building",
    patternId: "building_utility_outage",
    guestMessagesText: "Shower is ice cold and radiators are cold too",
    internalNote:
      "Central heating maintenance in the front building, HV Brandl says back on Monday. Haustechnik Kowalczyk quoted 180 EUR.",
    approvedGuestReply:
      "The heating in the building is being worked on. We will share the time once it is confirmed.",
    autoApprove: true,
  });

  assert.ok(proposed);
  assert.equal(proposed.scopeType, "building");
  assert.equal(proposed.resourceId, "bld-c4dd6b9eba2c");
  assert.equal(proposed.status, "proposed", "autoApprove is ignored");
  assert.equal(proposed.kind, "asset_fact");
  assert.equal(proposed.autoReply, undefined);
  assert.ok(learning.isLearnedSourceCitation(proposed.sourceCitation));
  assert.doesNotMatch(proposed.sourceCitation, /HOW_WE_WORK/);
  assert.match(proposed.sourceCitation, /^Learned operator note · case CASE-04$/);
  assert.doesNotMatch(proposed.title, /until Monday|mobile|heater/i);
  // Wording suggestion for the team is stripped of costs and partner names
  assert.ok(proposed.operatorSuggestion);
  assert.doesNotMatch(proposed.operatorSuggestion, /Kowalczyk|EUR|Brandl/);

  const query = {
    unitName: "Lindenhof Studio 11",
    messageText: "It is very cold in here and the radiators and shower have no hot water",
  };
  assert.equal(
    learning.retrieveLearnedMemories(query).matched.some((e) => e.id === proposed.id),
    false,
    "proposed notes are not used"
  );

  learning.setLearnedEntryStatus(proposed.id, "approved");
  const approved = learning.listLearnedEntries().find((e) => e.id === proposed.id);
  assert.equal(approved.status, "approved");
  assert.ok(approved.approvedAt);

  // Sibling flat in the same front building gets the approved note (operator context only)
  const studio11 = learning.retrieveLearnedMemories({ ...query, recordHit: true });
  assert.ok(studio11.matched.some((e) => e.id === proposed.id));
  assert.equal(studio11.bestAutoReply, null);

  // Vienna never receives Lindenhof building memory
  const vienna = learning.retrieveLearnedMemories({
    ...query,
    unitName: "Hofgarten Family 7",
  });
  assert.equal(vienna.matched.some((e) => e.id === proposed.id), false);

  // An approved note is not overwritten by a later unreviewed update
  const again = learning.learnFromOperationalUpdate({
    caseId: "CASE-05",
    unitName: "Lindenhof Balcony 21",
    scope: "building",
    patternId: "building_utility_outage",
    guestMessagesText: "cold",
    internalNote: "Central heating maintenance note from another case.",
  });
  assert.equal(again.id, proposed.id);
  assert.equal(again.learnedFromCaseId, "CASE-04");
});

test("Ticket learning: operator edits are proposed, apply only after approval, learned tickets stay internal", async () => {
  const learning = await loadLearning();
  const base = {
    caseId: "CASE-L1",
    unitName: "Lindenhof Loft 31",
    scope: "unit",
    patternId: "heating_unit_failure",
    messageContext: "Boiler shows F.28 again after reset, flat is cold",
  };

  const edited = learning.learnFromTicketEdit({
    ...base,
    beforeTicket: heatingTicket({ id: "t-w", title: "On-call check at Lindenhof Loft 31: warmth until the repair", track: "bridge" }),
    patch: { team: "Central Ops", owner: "Felix Brandt", dueLabel: "IN 20 MIN" },
  });
  assert.equal(edited.status, "proposed");
  assert.equal(edited.kind, "ticket_pattern");
  assert.ok(learning.isLearnedSourceCitation(edited.sourceCitation));

  const added = learning.learnFromTicketAddition({
    ...base,
    addedTicket: {
      title: "Bring extra winter duvet for roof bedroom",
      detail: "Extra blanket from storage.",
      track: "bridge",
      team: "Property Management",
      owner: "Sophie Wendt",
      dueLabel: "TODAY",
    },
  });
  assert.equal(added.id, edited.id);
  assert.equal(added.status, "proposed");

  const tickets = [
    heatingTicket({ id: "t-w", title: "On-call check at Lindenhof Loft 31: warmth until the repair", track: "bridge", guestVisible: true, guestText: "Warmth check" }),
  ];
  const args = {
    tickets,
    unitName: "Lindenhof Loft 31",
    patternId: "heating_unit_failure",
    messageText: "Boiler F.28 cold",
  };

  // Not approved yet: nothing changes
  const before = learning.applyLearnedTicketPatterns(args);
  assert.equal(before.tickets.length, 1);
  assert.equal(before.tickets[0].team, "Property Management");

  learning.setLearnedEntryStatus(edited.id, "approved");
  const after = learning.applyLearnedTicketPatterns(args);
  const warmth = after.tickets.find((t) => t.id === "t-w");
  assert.equal(warmth.team, "Central Ops");
  assert.equal(warmth.owner, "Felix Brandt");
  assert.equal(warmth.dueLabel, "IN 20 MIN");
  assert.equal(warmth.guestText, "Warmth check", "guest-facing fields untouched");
  assert.equal(warmth.guestVisible, true);
  assert.match(warmth.adaptedReason, /Learned/);

  const duvet = after.tickets.find((t) => /winter duvet/i.test(t.title));
  assert.ok(duvet, "approved learned ticket is added");
  assert.equal(duvet.guestVisible, false, "learned tickets are never guest-visible");
  assert.equal(duvet.internalOnly, true);
  assert.equal(duvet.guestText, undefined);
  assert.equal(duvet.dueOffsetMin, undefined);
  assert.doesNotMatch(duvet.guestMilestoneEffect, /duvet/i);
  assert.ok(after.appliedEntries.some((e) => e.id === edited.id));

  // A further edit sends the whole learned plan back to "proposed"
  const deleted = learning.learnFromTicketDeletion({
    ...base,
    deletedTicket: heatingTicket({ id: "t-o", title: "Call the owner before the repair" }),
  });
  assert.equal(deleted.status, "proposed");
  assert.equal(deleted.approvedAt, undefined);
  const paused = learning.applyLearnedTicketPatterns(args);
  assert.equal(paused.tickets.some((t) => /winter duvet/i.test(t.title)), false);
});

test("Bootstrap ticket patterns append data-backed detail and can be paused", async () => {
  const learning = await loadLearning();
  const args = {
    tickets: [heatingTicket()],
    unitId: "unt-a80ad179fd0b",
    unitName: "Lindenhof Loft 31",
    patternId: "heating_unit_failure",
    messageText: "Boiler F.28 cold",
  };
  const active = learning.applyLearnedTicketPatterns(args);
  assert.match(active.tickets[0].detail, /^Original detail /);
  assert.match(active.tickets[0].detail, /Learned from #31360996/);
  assert.match(active.tickets[0].adaptedReason, /cleaning_and_repairs #31360996/);

  learning.setLearnedEntryStatus("mem-boot-loft31-f28", "proposed");
  const paused = learning.applyLearnedTicketPatterns(args);
  assert.equal(paused.tickets[0].detail, "Original detail");
});

test("Unit resolution is strict: exact id or name, no substrings, no free-text switching", async () => {
  const learning = await loadLearning();

  assert.equal(learning.resolveUnitStrict({ unitName: "Loft 31" }), null);
  assert.equal(learning.resolveUnitStrict({ unitName: "Lindenhof" }), null);
  assert.equal(learning.resolveUnitStrict({ unitName: "Kanalblick" }), null);
  assert.equal(
    learning.resolveUnitStrict({ unitName: "  lindenhof   loft 31 " }).unitId,
    "unt-a80ad179fd0b"
  );
  assert.equal(
    learning.resolveUnitStrict({ unitId: "unt-467bd4d4d64f" }).unit.profile.name,
    "Kanalblick Work and Stay"
  );

  const fallback = learning.resolveUnitByHint({
    unitName: "Some other flat",
    messageText: "I am in Kanalblick Loft actually",
  });
  assert.equal(fallback.matched, false);

  const viaText = learning.resolveUnitByHint({
    unitName: "Lindenhof Loft 31",
    messageText: "my friend stays in Hofgarten Family 7 and Kanalblick Loft",
  });
  assert.equal(viaText.unitId, "unt-a80ad179fd0b", "message text never picks a unit");
  assert.equal(viaText.matched, true);

  // Unknown unit: no memory is read or written
  const unknown = learning.retrieveLearnedMemories({
    unitName: "Kanalblick",
    messageText: "wifi router internet down washing machine boiler F.28",
  });
  assert.equal(unknown.matched.length, 0);
  assert.equal(
    learning.createManualLearnedFact({
      unitName: "Loft",
      scopeType: "unit",
      title: "x note",
      summary: "something",
    }),
    null
  );
  assert.equal(
    learning.learnFromOperationalUpdate({
      caseId: "C",
      unitName: "Loft",
      scope: "unit",
      patternId: "general_triage",
      guestMessagesText: "",
      internalNote: "A long enough internal note.",
    }),
    null
  );
  assert.deepEqual(learning.listLearnedEntries({ unitName: "Loft" }), []);
  assert.equal(learning.clearLearnedEntries({ unitName: "Loft" }), 0);
});

test("Manual notes: proposed, secrets redacted, edits need re-approval, prompt block is labelled", async () => {
  const learning = await loadLearning();

  const note = learning.createManualLearnedFact({
    unitName: "Lindenhof Studio 11",
    scopeType: "unit",
    title: "Courtyard gate winter latch",
    summary:
      "Pull the courtyard gate slightly inward while entering the PIN 2580. Door code 4471# changes, call +49 30 1234 5678 or ops@arbio.example.",
    replyEn: "Please pull the courtyard gate slightly inward.",
    handover: false,
  });
  assert.ok(note);
  assert.equal(note.status, "proposed");
  assert.equal(note.kind, "asset_fact");
  assert.equal(note.autoReply, undefined);
  assert.equal(note.operatorSuggestion, "Please pull the courtyard gate slightly inward.");
  assert.doesNotMatch(note.summary, /2580|4471#|\+49|ops@arbio/);
  assert.match(note.sourceCitation, /^Learned operator note · manual entry$/);

  const query = { unitName: "Lindenhof Studio 11", messageText: "courtyard gate latch" };
  assert.equal(learning.retrieveLearnedMemories(query).matched.length, 0);

  learning.setLearnedEntryStatus(note.id, "approved");
  const hit = learning.retrieveLearnedMemories(query);
  assert.ok(hit.matched.some((e) => e.id === note.id));
  assert.equal(hit.bestAutoReply, null);

  const block = learning.formatLearnedContextForPrompt(hit.matched);
  assert.match(block, /not rules/);
  assert.match(block, /never quote these notes to a guest/);
  assert.match(block, /Learned operator note · manual entry, not a HOW_WE_WORK rule/);

  const edited = learning.updateLearnedEntryContent(note.id, {
    title: "Courtyard gate latch!",
    summary: "Pull the gate inward.",
  });
  assert.equal(edited.status, "proposed");
  assert.equal(edited.title, "Courtyard gate latch");
  assert.equal(learning.retrieveLearnedMemories(query).matched.length, 0);

  assert.equal(learning.deleteLearnedEntry(note.id), true);
  assert.equal(learning.listLearnedEntries().find((e) => e.id === note.id), undefined);
});

test("Bootstrap entries can be edited (back to proposed), deleted, cleared per unit or globally, and restored", async () => {
  const learning = await loadLearning();
  const initialCount = learning.listLearnedEntries().length;
  assert.equal(initialCount, 4);

  const updated = learning.updateLearnedEntryContent("mem-boot-kb12-fritzbox", {
    title: "Updated FRITZ!Box 5590 note",
    summary: "Router is on the top shelf of the hallway cupboard.",
  });
  assert.ok(updated);
  assert.equal(updated.title, "Updated FRITZ!Box 5590 note");
  assert.equal(updated.status, "proposed");
  assert.equal(
    updated.sourceCitation,
    "cleaning_and_repairs #31906841 · edited by operator"
  );

  assert.equal(learning.deleteLearnedEntry("mem-boot-kb12-fritzbox"), true);
  assert.equal(learning.listLearnedEntries().length, initialCount - 1);

  const removedUnit = learning.clearLearnedEntries({ unitName: "Lindenhof Loft 31" });
  assert.ok(removedUnit >= 1);
  assert.equal(learning.listLearnedEntries({ unitName: "Lindenhof Loft 31" }).length, 0);
  assert.ok(learning.listLearnedEntries().length >= 1, "Other units keep their entries");

  const removedAll = learning.clearLearnedEntries();
  assert.ok(removedAll >= 1);
  assert.equal(learning.listLearnedEntries().length, 0);

  learning.resetLearningStoreToBootstrap();
  assert.equal(learning.listLearnedEntries().length, initialCount);
});

test("Persisted version-1 stores (auto-approved replies) are discarded and rebuilt", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbio-learning-"));
  const file = path.join(dir, "learning-memory.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      bootstrapped: true,
      events: [],
      entries: [
        {
          id: "mem-ops-old",
          kind: "auto_reply_rule",
          status: "approved",
          scopeType: "unit",
          resourceId: "unt-a80ad179fd0b",
          scopeLabel: "Lindenhof Loft 31",
          title: "old",
          summary: "zweiter Heizlüfter sowie eine warme Ersatzwohnung",
          keywords: ["heizung"],
          sourceCitation: "LEARNED:OLD",
          origin: "human_decision",
          autoReply: { replyEn: "x", replyDe: "y", handover: true, skipWizard: true },
          hitCount: 0,
          createdAt: "2026-11-28T10:00:00Z",
          updatedAt: "2026-11-28T10:00:00Z",
        },
      ],
    }),
    "utf8"
  );
  const prevPath = process.env.ARBIO_LEARNING_STORE_PATH;
  const prevMem = process.env.ARBIO_LEARNING_IN_MEMORY;
  process.env.ARBIO_LEARNING_STORE_PATH = file;
  process.env.ARBIO_LEARNING_IN_MEMORY = "0";
  delete globalThis.__arbioLearningMemoryStore__;
  try {
    const learning = await loadTs("lib/learning-memory.ts");
    const entries = learning.listLearnedEntries();
    assert.equal(entries.some((e) => e.id === "mem-ops-old"), false);
    assert.equal(entries.length, 4);
    const onDisk = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(onDisk.version, 2);
  } finally {
    if (prevPath === undefined) delete process.env.ARBIO_LEARNING_STORE_PATH;
    else process.env.ARBIO_LEARNING_STORE_PATH = prevPath;
    process.env.ARBIO_LEARNING_IN_MEMORY = prevMem ?? "1";
    delete globalThis.__arbioLearningMemoryStore__;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Operator auth: rejects missing and spoofed credentials, accepts session token and secret, expires, fails closed in production", async () => {
  const auth = await loadTs("lib/operator-auth.ts");
  const env = { node: process.env.NODE_ENV, token: process.env.ARBIO_OPERATOR_TOKEN };
  const origWarn = console.warn;
  console.warn = () => {};
  const req = (headers = {}) =>
    new Request("http://localhost/api/learning", { method: "POST", headers });

  try {
    // Development without a secret: open via issued token, never via static header
    delete process.env.ARBIO_OPERATOR_TOKEN;
    process.env.NODE_ENV = "test";
    assert.equal(auth.getOperatorAuthMode(), "dev-open");
    assert.equal(auth.isAuthorizedOperatorRequest(req()), false);
    assert.equal(auth.isAuthorizedOperatorRequest(req({ "x-arbio-operator": "1" })), false);
    assert.equal(
      auth.isAuthorizedOperatorRequest(
        req({ "x-arbio-operator-token": auth.issueServerOperatorToken() })
      ),
      true
    );
    assert.equal(
      auth.isAuthorizedOperatorRequest(
        req({ cookie: `${auth.OPERATOR_SESSION_COOKIE}=${auth.issueServerOperatorToken()}` })
      ),
      true
    );

    // Placeholder values count as not configured
    process.env.ARBIO_OPERATOR_TOKEN = "your_operator_token_here";
    assert.equal(auth.isOperatorSecretConfigured(), false);

    // Configured secret
    process.env.ARBIO_OPERATOR_TOKEN = "s3cret-operator-token-for-tests";
    assert.equal(auth.getOperatorAuthMode(), "configured");
    assert.equal(
      auth.isAuthorizedOperatorRequest(req({ authorization: "Bearer s3cret-operator-token-for-tests" })),
      true
    );
    assert.equal(auth.isAuthorizedOperatorRequest(req({ authorization: "Bearer wrong" })), false);
    assert.equal(auth.verifyRawOperatorSecret("s3cret-operator-token-for-tests"), true);

    // Expiry: valid in its window and the next, not later
    const w = auth.OPERATOR_SESSION_WINDOW_MS;
    const t0 = 1000 * w;
    const token = auth.issueServerOperatorToken(t0);
    assert.equal(auth.verifyOperatorSessionToken(token, t0 + 1000), true);
    assert.equal(auth.verifyOperatorSessionToken(token, t0 + w + 1000), true);
    assert.equal(auth.verifyOperatorSessionToken(token, t0 + 2 * w + 1000), false);
    assert.equal(auth.verifyOperatorSessionToken("", t0), false);

    // Production without a secret: fail closed, even with a minted token
    delete process.env.ARBIO_OPERATOR_TOKEN;
    process.env.NODE_ENV = "production";
    assert.equal(auth.getOperatorAuthMode(), "unavailable");
    const minted = auth.issueServerOperatorToken();
    assert.equal(auth.verifyOperatorSessionToken(minted), false);
    assert.equal(
      auth.isAuthorizedOperatorRequest(req({ "x-arbio-operator-token": minted })),
      false
    );

    // Production with a secret works
    process.env.ARBIO_OPERATOR_TOKEN = "s3cret-operator-token-for-tests";
    assert.equal(
      auth.isAuthorizedOperatorRequest(
        req({ "x-arbio-operator-token": auth.issueServerOperatorToken() })
      ),
      true
    );
  } finally {
    console.warn = origWarn;
    if (env.node === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = env.node;
    if (env.token === undefined) delete process.env.ARBIO_OPERATOR_TOKEN;
    else process.env.ARBIO_OPERATOR_TOKEN = env.token;
  }
});

test("Tavily: operator opt-in only, personal data stripped from queries", async () => {
  const tavily = await loadTs("lib/tavily-search.ts");
  const prevKey = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "tvly-test-key-123";
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(
      JSON.stringify({
        answer: "Check the ignition.",
        results: [{ title: "Manual", url: "https://example.com/m", content: "Reset once." }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    const scrubbed = tavily.scrubPersonalDataForSearch(
      "Anna Zielińska (anna.z@example.com, +48 601 234 567) says the boiler shows F.28, door code 4471#, wifi Neukoelln2020, booking rsv-3eeb36b503f1. My name is Tom Hartley."
    );
    for (const leaked of ["Anna", "Zielińska", "anna.z@", "+48", "601 234", "4471", "Neukoelln2020", "rsv-3eeb", "Tom", "Hartley"]) {
      assert.equal(scrubbed.includes(leaked), false, `query must not contain ${leaked}: ${scrubbed}`);
    }
    assert.match(scrubbed, /boiler shows F\.28/);

    // Guest path: no opt-in, no network call
    const guest = await tavily.searchTavilyForGuestSupport({
      message: "The washing machine is broken",
      unitCity: "Berlin",
      fetchImpl,
    });
    assert.equal(guest.used, false);
    const noOptIn = await tavily.searchTavilyForOperator({
      operatorOptIn: false,
      text: "Vaillant F.28 after reset",
      fetchImpl,
    });
    assert.equal(noOptIn.used, false);
    assert.equal(calls.length, 0);

    // Operator opt-in: one call, scrubbed query, labelled result
    const op = await tavily.searchTavilyForOperator({
      operatorOptIn: true,
      text: "Anna Zielińska reports Vaillant boiler error F.28 after reset",
      unitTechSummary: "Vaillant ecoTEC, installed 2009",
      fetchImpl,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.query.includes("Anna"), false);
    assert.equal(calls[0].body.query.includes("Zielińska"), false);
    assert.equal(op.used, true);
    assert.equal(op.label, "Web search (unverified)");
    assert.equal(tavily.WEB_SEARCH_LABEL, "Web search (unverified)");
    assert.match(tavily.formatTavilyContextForPrompt(op), /^Web search \(unverified\):/);
  } finally {
    if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = prevKey;
  }
});
