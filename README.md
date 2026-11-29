# Arbio Case Roadmap

Hackathon demo for the Arbio track at **Big Berlin Hack 2026** ("From Guest Problem to Fixed").

Arbio Case Roadmap takes a guest conversation from first message to fixed: an automatic reply answers what the data can answer, hands over to the team when it cannot, and turns the handover into a case with parallel tickets ("Bridge before Repair") and a 5-step **Guest Roadmap** that updates when new events arrive. Every plan, reply and rule citation is grounded in `data/`, `HOW_WE_WORK.md`, `SITUATIONS.md` and `ARBIO_README.md`. S01 (heating stops on a cold Saturday) is the fully scripted case; S04 and S09 have their own plans, all other situations get a safe triage plan.

## Views

Two modes: **predefined** (one of the 14 situations from `data/`, no API key needed) and **live sessions** (a real guest chat that the team follows in `/company`).

| Route | What it does |
|---|---|
| `/guest?case=S01` | Predefined guest chat simulator for any of the 14 situations. Auto-reply (`/api/auto-reply`), handover, operational event replay, Guest Roadmap. |
| `/company?case=S01` (or `?pre=1`) | Predefined team inbox for that case: tickets per team, owners and due times, the Gemini case interpretation with sources, and a guest draft that is only sent after an agent approves it. |
| `/guest` | Starts a new live session and redirects to `/guest/<sessionId>`. |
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
   - `GEMINI_MODEL`: model id. When unset, `lib/gemini-model.ts` uses `gemini-3.8-flash`; a set value always wins (retired 1.5 and 2.0 ids fall back to the default).
   - `USE_FIXTURE`: `1` skips Gemini. `/api/interpret` returns the checked S01 fixture for S01 and `available: false` for other cases; `/api/auto-reply`, `/api/demo/chat` and `/api/live-cases/refine` use their fixture and rule-based fallbacks.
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
- **Guest safety:** a deterministic guard runs before fixtures and the model (safety, compensation, request for a human; English, German, French, Spanish, Italian). Guest-facing prompts contain no internal notes, owner details, codes, learned notes or web search results, conversation text is passed as delimited untrusted data, and every model reply is checked for access codes, internal names and phone numbers before it is sent.
- **Guest drafts:** `lib/guest-safe-draft.ts` never copies team text to the guest. It uses fixed sentences, takes a time only when the reply has exactly one unambiguous, non-negated time, and removes times that are already past. Every guest-facing update in `/company` is a draft until a team member approves it, and a draft can only be approved after the plan was dispatched to the teams (the server answers 409 otherwise); direct team messages are always possible.
- **Safety reports:** gas, smoke, fire, sparks, water from the ceiling and similar reports (English, German, French, Spanish, Italian) get the 112 line first, mark the live case urgent and switch it to an emergency plan built from HOW_WE_WORK 11 (first message within 5 minutes, on-call property management, updates every 30 minutes). The guest card shows the 112 line at once; the emergency tickets wait for dispatch.
- **Shifts:** ticket owners follow the Saturday roster in `data/people.json` by Berlin time (Guest Communication Lena 07–15, Tomás 15–23, Marek night phone; Central Ops Felix 09–17, otherwise carried by Guest Communication).
- **Refine:** `/api/live-cases/refine` returns a proposal only. Owners come from the Saturday roster (Guest Experience works Mon to Fri only, so it is never assigned on Saturday), guest-facing ticket fields are never changed, new tickets are internal, and a model proposal that adds a time, amount or promise not already in the case is replaced by the rule-based result.
- **Tests:** `tests/` cover the design contract (no hex colors, no shadows, no emojis or exclamation marks in UI chrome), that `data/` is unchanged, that no access secret appears in guest copy, keyword recall and false positives, the draft builder, learned memory and operator auth, and that facts mirrored in `lib/playbooks.ts` match `data/`.

## Known limitations

- Case state lives in memory: a client store for `/guest?case=` and `/company?case=`, and a server-side map of live sessions for `/guest/<sessionId>` and `/company`. On serverless hosting with several instances the live sync is not reliable, and a full reload clears the client store.
- Live voice transcription (`/api/demo/transcribe/stream`) keeps the upstream stream in process memory. On serverless hosting a chunk can reach another instance; the client then falls back to the one-shot `/api/demo/transcribe`.
- Learned memory is a local JSON file (see above), not a shared database.
- Only S01, S04 and S09 have event timelines; events are replayed by clicking. An event that answers a scripted guest message waits until that message was sent (predefined mode), and an event that depends on an earlier one waits for it (both modes). The data has no "technician came" step, so the conditional 16:45 event is gated on the 11:40 offer only.
- Event drafts carry the scenario's clock times; a time that is already past on the case clock is removed from guest drafts and shown as "CONFIRMING TIME".
- Live sessions use the Loft 31 unit data.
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
