# Arbio Case Roadmap

Hackathon demo for the Arbio track at **Big Berlin Hack 2026** ("From Guest Problem to Fixed").

Arbio Case Roadmap takes a guest conversation from first message to fixed: an automatic reply answers what the data can answer, hands over to the team when it cannot, and turns the handover into a case with parallel tickets ("Bridge before Repair") and a 5-step **Guest Roadmap** that updates when new events arrive. Every plan, reply and rule citation is grounded in `data/`, `HOW_WE_WORK.md`, `SITUATIONS.md` and `ARBIO_README.md`. S01 (heating stops on a cold Saturday) is the fully scripted case; S04 and S09 have their own plans, all other situations get a safe triage plan.

## Views

Two modes: **predefined** (one of the 14 situations from `data/`, no API key needed) and **live sessions** (a real guest chat that the team follows in `/company`).

| Route | What it does |
|---|---|
| `/guest?case=S01` | Predefined guest chat simulator for any of the 14 situations. Auto-reply (`/api/auto-reply`), handover, operational event replay, Guest Roadmap. |
| `/company?case=S01` (or `?pre=1`) | Predefined team inbox for that case: tickets per team, owners and due times, the Gemini case interpretation with sources, and a guest draft that is only sent after an agent approves it. |
| `/stays` | Apartment list: the 10 apartments from `data/` with photo, the current or next booking and its status (staying now, arrives today, leaves today, upcoming). |
| `/stays/<unitId>` | Stay view as the guest who has the apartment booked on the snapshot day: booking, apartment, how to get in, wifi network, equipment, check-out and emergency info. No access code or wifi password. **Support** starts a live chat bound to this apartment. |
| `/guest` | Opens the apartment list. `/guest?unit=<unitId>` starts a new live session bound to that apartment and redirects to `/guest/<sessionId>`. |
| `/guest/<sessionId>` | Mobile guest chat for one live session: voice input (Gradium STT, live stream with one-shot fallback), photo upload, guided self-help steps and the guest status card. The chat is unverified, so it never shares access codes or wifi passwords and hands those requests to the team. |
| `/company` | Live inbox for all sessions (polling `/api/live-cases`), behind operator access. |
| `/company/<sessionId>` | The same live inbox, opened on one session. |
| `/demo` | Old link. Redirects to a new live session (`/demo?case=Sxx` presets the scripted guest message panel). |

`/` redirects to `/guest?case=S01`.

## Setup

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment**

   ```bash
   cp .env.example .env.local
   ```

   - `GOOGLE_GENERATIVE_AI_API_KEY`: Google AI Studio API key for Gemini.
   - `GEMINI_SAFETY_MODEL` (optional): model for the safety check of each guest message, default `gemini-3.5-flash-lite`.
   - `GEMINI_MODEL`: model id. When unset, `lib/gemini-model.ts` uses `gemini-3.8-flash`; a set value always wins (retired 1.5 and 2.0 ids fall back to the default).
   - `USE_FIXTURE`: `1` skips Gemini. `/api/interpret` returns the offline interpretation of the case (see Offline interpretations); `/api/auto-reply`, `/api/demo/chat` and `/api/live-cases/refine` use their fixture and rule-based fallbacks.
   - `GRADIUM_API_KEY`, `GRADIUM_REGION`, `GRADIUM_STT_URL`: speech-to-text for the live guest chat.
   - `ARBIO_OPERATOR_TOKEN`: operator secret for `/company` and the operator APIs. Required in production (see Operator access).
   - `TAVILY_API_KEY` (optional): operator-side web search in the refine panel (see Web search).
   - `ARBIO_LEARNING_STORE_PATH`, `ARBIO_LEARNING_IN_MEMORY` (optional): where learned memory is kept (see Learned memory).

   Without a Gemini key the app still runs: the same fallbacks apply.

3. **Run locally**

   ```bash
   npm run dev
   ```

   This runs `scripts/build-tokens.mjs --watch` alongside `next dev`, so edits to `DESIGN.md` regenerate `app/tokens.generated.css`.

4. **Checks**

   ```bash
   npm run typecheck
   ```

   ```bash
   npm test
   ```

   ```bash
   npm run build
   ```

## Operator access

The live `/company` views and the operator APIs (`/api/live-cases` writes, `/api/learning`, `/api/live-cases/refine`) need operator authorization (`lib/operator-auth.ts`).

- **`ARBIO_OPERATOR_TOKEN` set:** the operator enters the token once in `/company`. `POST /api/operator-session` checks it (constant-time) and sets an HttpOnly session cookie with a signed token that expires after 12 to 24 hours. Scripts may send the raw token as `Authorization: Bearer <token>`.
- **Production without a token:** fail closed. Nothing is authorized and `/api/operator-session` answers 503.
- **Development without a token:** `/company` is open for local demos, and the server logs a warning.

A static header such as `x-arbio-operator: 1` never grants access.

## Learned memory (operator side only)

`lib/learning-memory.ts` keeps short team notes for future cases, scoped to a unit, building or piece of equipment, plus learned changes to the default ticket plan. They are managed in the LEARNED MEMORY panel of `/company` through `/api/learning`.

- Starting entries come only from the repair history in `data/cleaning_and_repairs.json` and cite their source exactly (`cleaning_and_repairs #<jobId>`, plus related jobs and knowledge entry titles).
- Ticket edits, added or removed tickets, department updates and manual notes are stored as **proposed**. They only take effect after an operator approves them; editing an approved entry sets it back to proposed.
- Learned notes are never sent to guests and never put into guest prompts. They are context for team-facing views (interpretation, refine). A stored wording suggestion is shown to the team only.
- Tickets added by a learned plan are internal and never guest-visible.
- Learned notes cite `Learned operator note · case <id>`, which is a label and never counts as a HOW_WE_WORK citation.
- Units are matched by exact id or name only.

Storage is a JSON file at `.runtime/learning-memory.json` (gitignored) plus an in-process cache. That works for a local demo on one machine. On serverless hosting the file system is read-only or per instance, so learned notes are not shared between instances and can disappear on a cold start. `ARBIO_LEARNING_IN_MEMORY=1` keeps the store in memory only; `ARBIO_LEARNING_STORE_PATH` moves the file.

## Web search (operator side only)

`lib/tavily-search.ts` is used only from the refine panel in `/company`, and only when the operator ticks **Web search (unverified)** for that request (`webSearch: true`) and `TAVILY_API_KEY` is set. The result is shown next to the proposal with that label. It is never merged into tickets, never put into a prompt and never forwarded to a guest. Queries are stripped of personal data first: guest and staff names from `data/`, emails, phone numbers, reservation ids, door codes and other code-like tokens.

## How grounding is enforced

- **Citations:** `/api/interpret` sends only the HOW_WE_WORK sections relevant to the case and checks every rule citation server-side against those sections and the case's knowledge entry titles. Invalid citations are kept but marked `Unverified source:` so no needed action is hidden.
- **Guest languages and no model:** the chat answers in English, German, French, Spanish and Italian (the model's reply language and handover sentence; `lib/demo-wizards.ts` `detectReplyLanguage`). The fixed answers exist in English and German only, so French, Spanish and Italian guests skip them. When Gemini is not available (no key, `USE_FIXTURE=1`, error or timeout), the guest is told in their language that the request went straight to a person on the team, and the case is handed over. A danger report keeps the 112 line first, and a code or password question keeps the "no codes in this chat" sentence.
- **Safety check of every guest message** (`lib/safety-assessor.ts`), three steps:
  1. Deterministic keyword tiers (`lib/keyword-match.ts` `classifySafetyTier`, English, German, French, Spanish, Italian). Unambiguous danger (gas smell, "on fire", unconscious, break-in, water from the ceiling, a child locked in, ...) is final: 112 first and the HOW_WE_WORK 11 emergency plan, without asking the model. Locked out is the HOW_WE_WORK 6 handover. Unclear words ("smoke", "police", "verletzt", "brennt") and harmless phrases ("fire extinguisher", "Can I smoke", "Licht brennt") are separated.
  2. For unclear words, and for messages without any safety word, a small fast model (`GEMINI_SAFETY_MODEL`, default `gemini-3.5-flash-lite`, about 0.5 s) returns a risk probability with a category and a one-line summary, from the message, the last chat lines and the apartment's technical data. It never writes to the guest.
  3. Fixed thresholds decide (`decideSafety`): unclear word >= 0.5 danger, >= 0.2 urgent handover, else normal; no safety word >= 0.8 danger, >= 0.5 urgent. Without the model an unclear word counts as danger (fail closed; "police" alone as urgent), except a plain leak or drip with no ceiling, flood, burst pipe or electricity involved, which is a repair (HOW_WE_WORK 7).
  The verdict is registered per message (`lib/safety-verdicts.ts`), so the live store, replanner and playbooks follow it. The team inbox shows the latest check (verdict, probability, who decided). `node scripts/eval-safety.mjs --base <server>` runs 45 messages through the chat; last run: 19/19 dangers, 5/5 people needing help, 21/21 harmless messages left alone.
- **Guest safety (other guards):** compensation and a request for a human hand over deterministically. Guest-facing prompts contain no internal notes, owner details, codes, learned notes or web search results, conversation text is passed as delimited untrusted data, and every model reply is checked for access codes, internal names and phone numbers before it is sent.
- **Guest drafts:** `lib/guest-safe-draft.ts` never copies team text to the guest. It uses fixed sentences, takes a time only when the reply has exactly one unambiguous, non-negated time, and removes times that are already past. When a team cancels or moves a visit the guest was already told about ("cancel", "abgesagt", "nicht vor Montag"), the draft withdraws that time, and on approval the time is cleared from the ticket and the guest card. With Gemini, `lib/guest-draft-writer.ts` then rewrites the team's note in company language ("cleaner says ok for 12, not 13", "HV angerufen, rückruf?? evtl nachm.") into a short message in the guest's language, using a small fixed system prompt (`GUEST_DRAFT_SYSTEM_PROMPT`). The server checks every model draft: each clock time and day must be in the note (or be the time the guest was already told), "confirmed" only when the note confirms, no codes, names, phone numbers, emails, amounts, compensation or internal wording, no past times, no exclamation marks or emojis. A draft that fails, an error or a timeout (10 s) keeps the rule wording and shows why. The draft card says `AI WORDING` or `RULE WORDING`, can switch between both, and the text stays editable; nothing reaches the guest without approval. Drafts on internal tickets (compensation, owner) always keep the neutral rule line. Every guest-facing update in `/company` is a draft until a team member approves it, and a draft can only be approved after the plan was dispatched to the teams (the server answers 409 otherwise); direct team messages are always possible.
- **Safety reports:** gas, smoke, fire, sparks, water from the ceiling and similar reports (English, German, French, Spanish, Italian) get the 112 line first, mark the live case urgent and switch it to an emergency plan built from HOW_WE_WORK 11 (first message within 5 minutes, on-call property management, updates every 30 minutes). The guest card shows the 112 line at once; the emergency tickets wait for dispatch.
- **Shifts:** ticket owners follow the Saturday roster in `data/people.json` by Berlin time (Guest Communication Lena 07–15, Tomás 15–23, Marek night phone; Central Ops Felix 09–17, otherwise carried by Guest Communication).
- **Refine:** `/api/live-cases/refine` returns a proposal only. Owners come from the Saturday roster (Guest Experience works Mon to Fri only, so it is never assigned on Saturday), guest-facing ticket fields are never changed, new tickets are internal, and a model proposal that adds a time, amount or promise not already in the case is replaced by the rule-based result.
- **Cross-checks:** `lib/data-signals.ts` reads other systems in `data/` for the unit of a case: a smart lock below 20% battery before the next arrival, two overlapping live stays in the unit (HOW_WE_WORK 10.1), and unread emails in the ops mailbox about the building (matched by street, building side and door number). The team view lists them under NEEDS ATTENTION with their record id, and `/api/interpret` gets them together with the neighbouring stays and the cleaning plan of the unit. Nothing from here goes to a guest.
- **No codes in drafts:** every access code, wifi password and mailbox door code is replaced by `[code removed]` in a suggested guest draft before the team sees it.
- **Tests:** `tests/` cover the design contract (no hex colors, no shadows, no emojis or exclamation marks in UI chrome), that `data/` is unchanged, that no access secret appears in guest copy, keyword recall and false positives, the draft builder, learned memory and operator auth, that facts mirrored in `lib/playbooks.ts` match `data/`, the closure rule, the attention checks, the data cross-checks, the code-question split, and that every situation has an offline interpretation without secrets.

## How a live plan is made

Nothing is planned per case or per message. A live session works for any apartment and any request:

1. **Rule plan at once (no model).** When the chat hands over, the case gets a plan from the rules: the playbooks (heating, building outage, wifi, broken item, safety, relocation) choose by the guest's words and the unit's own data (`lib/playbooks.ts` `heatingTypeFromTechnical`: own boiler -> HOW_WE_WORK 7, central or district heating -> 11, other heating -> 7). Any other request gets its tickets straight from the steps of the HOW_WE_WORK section that fits (`lib/section-plan.ts`): each numbered step becomes a ticket, owned by the team it names, cited as `HOW_WE_WORK <section>.<step>`. Owners follow the roster of the unit's city and the time of day. A step that starts with "If" is conditional (`IF NEEDED`), Guest Experience steps are carried by Guest Communication while Guest Experience is off duty, and the guest sees each kind of step once.
   - **Several requests in one message** ("the heating is cold and the wifi keeps dropping", "the AC drips. Also, can I check out at 13:00?"): each part that fits another playbook or section adds that plan's tickets, titled `Further request (<plan>)`. The most severe request leads the guest card. In a safety emergency the other requests become one internal ticket to pick up after the emergency.
   - **Leaks:** a leak or drip alone (an AC unit, a dishwasher) is a repair (HOW_WE_WORK 7). Water from the ceiling, a flood, a burst pipe or water near electricity stays a danger report (HOW_WE_WORK 11).
   - **Wifi password or code questions** are not a wifi outage: no repair job and no compensation.
2. **Model plan right after (`lib/live-plan.ts`).** After the reply is sent, Gemini plans the case with the same grounding as `/api/interpret` (`lib/interpret-core.ts`): unit, building, reservation, the chat, every HOW_WE_WORK section, knowledge entries, repairs, cleaning plan, roster and the data cross-checks. Every step must cite its rule; the server checks each citation. The model plan replaces the rule plan only while nobody has touched it (not dispatched, not edited, not the emergency plan). If the model fails or is too slow, the rule plan stays. The team inbox shows `PLAN · RULES` or `PLAN · <model>`, and **Plan with Gemini** asks again.
3. **Acceptance.** `tests/live-plan-generality.test.mjs` checks the rule plan for 7 apartments x 7 common requests (each must cite the fitting section and the on-call person of the city). `node scripts/eval-live-plans.mjs --base <server>` runs the same requests through the real chat for all 10 apartments and checks the model plans; the last run: 70 of 70 cite the fitting section with every source verified.

## When a case is done

`lib/case-closure.ts` is the one closure rule for predefined cases and live sessions (HOW_WE_WORK Rules, "When a case is done"; 7.6):

- The fix counts as confirmed when every guest-visible repair ticket is done (cases without a repair track use their bridge tickets). The guest confirming does not close repair work; the team does.
- The guest counts as told when they confirmed, or when an approved update said it is fixed.
- Internal tickets (owner, compensation) never block or close a case. They are listed as follow-ups.

The CASE CLOSURE card in `/company` lists what still blocks closure. A case moves to Resolved only when the rule holds.

## Needs attention

`lib/case-attention.ts` flags, on the case clock (simulated in predefined mode, real time in live mode): tickets past their due time (every unconditional ticket gets one at dispatch, `dueOffsetForTicket` in `lib/live-demo-store.ts`: from its label such as AT ONCE 5 min, FEW MINUTES 10 min, WITHIN 2 H, else from "How fast" for the case severity, a later step twice that; `IF ...`, `AFTER FIX ...` and internal follow-ups get none), so a team that does not react shows up as overdue; a guest waiting for an answer longer than "How fast" allows for the severity (urgent 5 minutes, high 2 hours), and an emergency case without a guest update for 30 minutes (HOW_WE_WORK 11.4). The data cross-checks above appear in the same card.

## Offline interpretations

Every situation has an interpretation that is served when Gemini is off, fails or times out (`/api/interpret`, 30 s): S01 from the hand-checked `fixtures/s01-interpretation.json`, S02 to S14 from `fixtures/interpretations/`. Those were recorded with `node scripts/record-interpretations.mjs --base <dev server>` (Gemini output at the 10:00 snapshot whose citations all passed the server check), then fact-checked against `data/` and corrected by hand. Re-record and re-check them after changing the prompt or the data.

## Model latency

Flash models run with thinking off (`lib/gemini-model.ts`); with thinking on, 3.8 Flash took about 35 s per interpretation and every call ran past its timeout. Measured with thinking off: interpretation 5 to 18 s, auto-reply 3 to 8 s. Timeouts: interpretation 30 s, auto-reply 15 s, live chat 18 s, refine 25 s. Each falls back to the offline or rule-based path.

## Known limitations

- Case state lives in memory: a client store for `/guest?case=` and `/company?case=`, and a server-side map of live sessions for `/guest/<sessionId>` and `/company`. On serverless hosting with several instances the live sync is not reliable, and a full reload clears the client store.
- Live voice transcription (`/api/demo/transcribe/stream`) keeps the upstream stream in process memory. On serverless hosting a chunk can reach another instance; the client then falls back to the one-shot `/api/demo/transcribe`.
- Learned memory is a local JSON file (see above), not a shared database.
- Only S01, S04 and S09 have event timelines; events are replayed by clicking. An event that answers a scripted guest message waits until that message was sent (predefined mode), and an event that depends on an earlier one waits for it (both modes). The data has no "technician came" step, so the conditional 16:45 event is gated on the 11:40 offer only.
- Event drafts carry the scenario's clock times; a time that is already past on the case clock is removed from guest drafts and shown as "CONFIRMING TIME".
- On a changeover day (one guest leaves, the next arrives on the snapshot day) the apartment belongs to the leaving guest until their check-out time (Berlin clock), then to the arriving guest. Stay view and live chat use the same rule (`loadActiveReservationForUnit`).
- A live session is bound to the apartment it was started for (Support on a stay view) and to that apartment's current or next reservation. The binding is made once, server-side; the client cannot switch it. Sessions without a binding (old links, `?debug=true`) use Lindenhof Loft 31.
- The step-by-step guides in the live chat (boiler reset, doors, wifi, stay requests) are written for Loft 31 and only run there. Other apartments get the safety triage guide; everything else is answered from their own unit data and knowledge entries (Gemini, or the rule-based fallback), or handed to the team.
- Apartment photos in `public/units/` are illustrations generated from each listing description, not photos from `data/`.
- A guest message with a code question next to another concern is split by sentence: the other concern is answered, and the reply adds one sentence that codes are not shared in chat (live chat only; the predefined auto-reply hands such messages over).
- Operator access is a single shared token, not per-user accounts.

## Design pipeline

- `DESIGN.md` is the single source of truth for colors, typography, spacing, radii and component contracts.
- `scripts/build-tokens.mjs` extracts the fenced CSS blocks under section `8. Code` in `DESIGN.md` into `app/tokens.generated.css` (imported by `app/globals.css`). Never edit the generated file.
- Components in `components/ui/` use only semantic tokens: light mode only, no drop shadows.

## Partner technologies

- **Google Gemini (`@ai-sdk/google`)** with the **Vercel AI SDK (`ai`)**: structured case interpretation, guest replies and plan refinement via `generateObject` against Zod schemas.
- **Gradium**: speech-to-text for the live guest chat.
- **Tavily** (optional): operator-side web search, labelled unverified.
- **Next.js (App Router, TypeScript) and Tailwind CSS v4**, `next/font` (Inter Tight, Inter, JetBrains Mono).
- **Zod**: validates model output, request payloads and the fixtures.

## Attribution

The Arbio wordmark (`public/arbio-logo.svg`) belongs to Arbio and is used solely for the Arbio track at Big Berlin Hack 2026. All operational data in `data/` is synthetic hackathon data described in `ARBIO_README.md` and is never modified.
