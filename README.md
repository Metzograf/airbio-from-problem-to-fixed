# Arbio Case Roadmap

Arbio Case Roadmap is a hackathon prototype for the Arbio track ("From Guest Problem to Fixed") at Big Berlin Hack 2026.

## 1. Context for All Readers

### What Arbio Does

Arbio operates furnished apartments in Berlin and Vienna for travelers and business guests.
When a guest reports an issue, an operator reads the conversation and checks apartment data.
The operator then opens tasks for local teams, tracks each repair, and updates the guest.
This manual process takes time and can miss critical details stored in other systems.

### What This Application Solves

Arbio Case Roadmap guides a guest problem from the first message to confirmed closure.
The application covers all three layers of the challenge:

1. **Automated guest support:** An automatic reply answers questions that the data supports and starts guided self-help. When the data cannot answer, or when safety is at risk, the chat hands over to the team.
2. **Operator assistance:** The system analyzes the conversation, checks hidden signals across other systems, and builds a rule-cited plan. It drafts guest-safe replies that wait for human approval.
3. **Multi-team coordination:** The system splits work into parallel tickets and assigns owners from real shift rosters. It updates tickets when new events arrive and enforces strict closure rules.

Every plan, reply, and rule citation uses only the synthetic Arbio dataset in `data/`, `HOW_WE_WORK.md`, `SITUATIONS.md`, and `ARBIO_README.md`.
The application never modifies files in `data/`.

### Key Terms

- **Apartment (Unit):** One furnished rental apartment in Berlin or Vienna.
- **Case:** One tracked guest problem with its conversation, tickets, and status.
- **Ticket:** One task assigned to a specific Arbio team.
- **Bridge before Repair:** A two-track approach. One team solves the guest's immediate need (the bridge) while another team fixes the root cause (the repair).
- **Handover:** The moment the automated chat stops answering and sends the case to a human operator.
- **Snapshot:** The fixed reference time of the dataset: Saturday, 28 November 2026 at 10:00 (Europe/Berlin).
- **Guest Roadmap:** A five-step progress view that shows the guest what happens next without exposing internal team details.

## 2. Five-Minute Jury Walkthrough

You can evaluate the full workflow locally without an API key.
When no Gemini key is set, the application uses verified offline interpretations and rule-based fallbacks.

### Path A: Predefined Case Replay (No API Key Needed)

Use this path to inspect the scripted Saturday heating failure (`S01`).

1. Start the application and open `http://localhost:3000/`.
   The browser redirects to `/guest?case=S01`.
2. Send a guest message or trigger the scripted handover in the guest view.
3. Open `/company?case=S01` in a second tab.
4. Review the parallel tickets ("Bridge before Repair"), assigned owners, due times, and rule citations.
5. Dispatch the plan to the teams.
6. Replay the operational timeline events to see tickets and drafts update.
7. Approve a guest draft and check how the five-step Guest Roadmap updates in the guest tab.

### Path B: Live Guest-to-Team Flow

Use this path to test any of the 10 apartments with freeform guest messages.

1. Open `/stays` to view all 10 apartments and their booking status on the snapshot day.
2. Select any apartment to open its guest stay view at `/stays/<unitId>`.
3. Click **Support** to start a live chat bound to that apartment.
4. Send a problem description by text or by voice input.
5. Open `/company` to see the live case appear in the team inbox.
6. Observe the immediate rule-based plan (`PLAN · RULES`) and the subsequent Gemini plan (`PLAN · <model>`), when a Gemini key is configured.

### Path C: Safety and Secret-Leakage Checks

Use this path to verify operational guardrails.

1. In a live guest chat, ask for the apartment door code or Wi-Fi password.
   The chat refuses to share codes because the chat is unverified, and hands the request to the team.
2. Send an emergency message such as a gas smell or fire report.
   The system shows the 112 emergency line immediately, marks the case urgent, and creates a `HOW_WE_WORK 11` emergency plan.

## 3. System Flow

```
Guest message (text or voice)
  │
  ▼
3-stage safety check (keywords -> fast safety model -> fixed thresholds)
  │
  ├─ Danger or urgent ──► Immediate 112 notice + HOW_WE_WORK 11 emergency plan
  │
  ├─ Answerable from data ──► Grounded auto-reply (no codes, no internal notes)
  │
  └─ Handover needed ──► Case created in /company
                            │
                            ├─ Immediate rule plan (no model wait)
                            ├─ Grounded Gemini plan (server-verified citations)
                            ├─ Cross-system checks (locks, bookings, ops emails)
                            └─ Dispatch -> Team updates -> Human-approved guest draft -> Guest Roadmap
```

## 4. Application Routes

The application supports two modes: **predefined cases** (the 14 situations from `data/`) and **live sessions** (real-time guest chats).

| Route | Purpose |
|---|---|
| `/` | Redirects to `/guest?case=S01`. |
| `/guest?case=S01` | Guest chat simulator for any of the 14 situations (`S01` to `S14`). Includes auto-reply, handover, event replay, and the Guest Roadmap. |
| `/company?case=S01` | Team inbox for one predefined case (also accepts `?pre=1`). Shows team tickets, owners, due times, rule-cited interpretation, and guest drafts. |
| `/stays` | List of the 10 apartments from `data/` with photos and booking status (staying now, arrives today, leaves today, upcoming). |
| `/stays/<unitId>` | Guest stay view for one apartment on the snapshot day. Shows booking, access steps, Wi-Fi network, equipment, check-out, and emergency info without codes or passwords. |
| `/guest` | Opens the apartment list. `/guest?unit=<unitId>` starts a live session for that apartment and redirects to `/guest/<sessionId>`. |
| `/guest/<sessionId>` | Mobile guest chat for one live session. Supports voice input, photo upload, guided self-help, and the guest status card. |
| `/company` | Live team inbox for all active sessions behind operator access. |
| `/company/<sessionId>` | Live team inbox opened directly on one session. |
| `/demo` | Legacy route. Redirects to a new live session (`/demo?case=Sxx` presets scripted guest messages). |

`S01` (heating stops on a cold Saturday) has a full scripted timeline.
`S04` and `S09` have dedicated plans and timelines.
All other situations receive a safe triage plan.

## 5. How Grounding and Safety Work

This section explains how the application meets real Arbio operational standards.

### Verified Rule Citations

`/api/interpret` sends only the relevant `HOW_WE_WORK.md` sections for a case.
The server checks every model citation against those sections and the case's knowledge entry titles.
If a citation fails verification, the server keeps the action but labels it `Unverified source:`.

### Three-Stage Safety Check

Every guest message passes through `lib/safety-assessor.ts` in three stages:

1. **Deterministic keyword tiers (`lib/keyword-match.ts`):** Checks English, German, French, Spanish, and Italian terms. Clear danger (gas smell, fire, unconscious person, break-in, ceiling leak, locked-in child) triggers 112 and `HOW_WE_WORK 11` without calling a model. Lockouts trigger `HOW_WE_WORK 6`. Harmless phrases (such as "fire extinguisher" or "Can I smoke") stay normal.
2. **Fast risk model:** `GEMINI_SAFETY_MODEL` (default `gemini-3.5-flash-lite`, about 0.5 s) checks ambiguous words ("smoke", "police", "verletzt", "brennt") and messages without safety keywords. It scores risk probability from the message, recent chat lines, and apartment technical data. This model never writes to the guest.
3. **Fixed thresholds (`decideSafety`):** Ambiguous word at 0.5 or higher triggers danger; 0.2 or higher triggers urgent handover. No safety word at 0.8 or higher triggers danger; 0.5 or higher triggers urgent handover. If the model is unavailable, an ambiguous word fails closed as danger ("police" alone counts as urgent).

`lib/safety-verdicts.ts` stores each verdict so the live store, replanner, and playbooks stay consistent.
The team inbox displays the latest verdict, probability, and decision source.
The 45-message benchmark (`node scripts/eval-safety.mjs --base <server>`) passed 19/19 dangers, 5/5 urgent help cases, and 21/21 harmless messages.

### Guest Data Isolation and Draft Safety

- Requests for compensation or a human agent hand over deterministically.
- Guest-facing prompts exclude internal notes, owner details, access codes, learned notes, and web search results.
- Conversation text enters prompts as delimited untrusted data.
- The server scans every model reply for access codes, internal names, and phone numbers before sending.
- Every access code, Wi-Fi password, and mailbox code in a suggested guest draft becomes `[code removed]` before the operator sees it.
- `lib/guest-safe-draft.ts` builds guest drafts from fixed sentences and never copies internal team notes. It includes a time only when the team reply states one clear, non-negated future time.
- Every guest update in `/company` stays a draft until an operator approves it. Approval requires prior plan dispatch; otherwise the server returns HTTP `409`.

### How Live Plans Scale to Any Apartment

Live planning does not hardcode responses per case.
It works for any apartment and any guest request in two steps:

1. **Immediate rule plan:** On handover, `lib/playbooks.ts` selects a playbook from the guest message and unit data. For example, an own boiler maps to `HOW_WE_WORK 7`, and central or district heating maps to `HOW_WE_WORK 11`. Other requests build tickets directly from the matching `HOW_WE_WORK` section steps via `lib/section-plan.ts`. Ticket owners follow the city roster and Saturday Berlin-time shifts in `data/people.json`.
2. **Grounded Gemini plan (`lib/live-plan.ts`):** Right after the reply, Gemini plans the case from unit, building, reservation, and chat data. It also reads `HOW_WE_WORK.md`, knowledge entries, repairs, the cleaning plan, the roster, and cross-system signals. The server verifies every citation. The model plan replaces the rule plan only if no operator has dispatched or edited the case and it is not an emergency plan.

The inbox labels the active source as `PLAN · RULES` or `PLAN · <model>`, and offers **Plan with Gemini** to re-run.
`tests/live-plan-generality.test.mjs` verifies 7 apartments across 7 common requests.
`node scripts/eval-live-plans.mjs --base <server>` tested all 10 apartments across those 7 requests: 70 of 70 model plans cited the correct section with all sources verified.

### Cross-System Signals and Attention Checks

`lib/data-signals.ts` scans other files in `data/` for the active apartment and lists findings under **NEEDS ATTENTION** with record IDs:

- Smart locks with battery below 20% before the next arrival.
- Two overlapping active stays in the same apartment (`HOW_WE_WORK 10.1`).
- Unread emails in `data/emails.json` about the building, matched by street, building side, and door number.

`lib/case-attention.ts` also flags overdue tickets and guest wait times above SLA (urgent 5 minutes, high 2 hours).
It also flags emergency cases without a guest update for 30 minutes (`HOW_WE_WORK 11.4`).
None of these internal signals go to guests.

### Strict Case Closure Rule

`lib/case-closure.ts` enforces one closure rule across predefined and live cases (`HOW_WE_WORK` Rules, "When a case is done"; `7.6`):

- Repair is confirmed only when every guest-visible repair ticket is complete (or bridge tickets when no repair track exists). A guest message alone cannot close repair work.
- The guest is informed only when the guest confirmed the fix or an approved update stated it is fixed.
- Internal tickets (such as owner notices or compensation) never block closure and appear as follow-ups.

The **CASE CLOSURE** card in `/company` shows every remaining blocker.

### Operator-Only Learned Memory and Web Search

- **Learned memory (`lib/learning-memory.ts`):** Stores short unit, building, or equipment notes and ticket-plan adjustments in `.runtime/learning-memory.json`. Initial entries come only from `data/cleaning_and_repairs.json`. All new edits start as **proposed** and take effect only after operator approval. Learned notes never reach guests and never count as `HOW_WE_WORK` citations.
- **Web search (`lib/tavily-search.ts`):** Runs only in the `/company` refine panel when an operator checks **Web search (unverified)** and `TAVILY_API_KEY` is set. Before querying, the server strips guest names, staff names, emails, phone numbers, reservation IDs, and door codes. Results display next to the proposal and never enter tickets, prompts, or guest messages.
- **Plan refinement (`/api/live-cases/refine`):** Returns a proposal only. It assigns only on-shift Saturday owners (Guest Experience works Monday to Friday, never Saturday). It leaves guest-facing fields untouched and rejects model proposals that invent new times, amounts, or promises.

## 6. Setup and Local Run

### Prerequisites

- Node.js 20 or later
- npm

### Installation Steps

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create a local environment file:

   ```bash
   cp .env.example .env.local
   ```

3. Add your API keys to `.env.local`, or leave them empty to run with offline fallbacks.

4. Start the development server:

   ```bash
   npm run dev
   ```

   This command runs `scripts/build-tokens.mjs --watch` together with `next dev`.
   Edits to `DESIGN.md` automatically regenerate `app/tokens.generated.css`.

### Environment Variables

| Variable | Required | Description |
|---|---|---|
| `GOOGLE_GENERATIVE_AI_API_KEY` | Optional | Google AI Studio key for Gemini. Without it, the app uses offline fixtures and rule fallbacks. |
| `GEMINI_MODEL` | Optional | Primary Gemini model ID. Defaults to `gemini-3.8-flash` (`lib/gemini-model.ts`). Retired 1.5 and 2.0 IDs fall back to the default. |
| `GEMINI_SAFETY_MODEL` | Optional | Fast model for guest message safety checks. Defaults to `gemini-3.5-flash-lite`. |
| `USE_FIXTURE` | Optional | Set to `1` to skip Gemini and use offline interpretations and rule fallbacks. |
| `GRADIUM_API_KEY` | Optional | Gradium speech-to-text key for live voice input in `/guest/<sessionId>`. |
| `GRADIUM_REGION` | Optional | Optional regional endpoint (`eu` or `us`). |
| `GRADIUM_STT_URL` | Optional | Full Gradium endpoint URL. Overrides `GRADIUM_REGION`. |
| `ARBIO_OPERATOR_TOKEN` | Production | Operator secret for `/company` and operator APIs. |
| `TAVILY_API_KEY` | Optional | Enables opt-in operator web search in the refine panel. |
| `ARBIO_LEARNING_STORE_PATH` | Optional | Custom file path for learned memory JSON storage. |
| `ARBIO_LEARNING_IN_MEMORY` | Optional | Set to `1` to keep learned memory in process memory only. |

### Verification Commands

Run these commands to verify types, tests, and the production build:

```bash
npm run typecheck
npm test
npm run build
```

The test suite (`tests/*.test.mjs`) verifies:

- Design contract compliance (no raw hex colors, no drop shadows, no emojis, no exclamation marks in UI chrome).
- Integrity of `data/` (unchanged files) and alignment of `lib/playbooks.ts` with `data/`.
- Absence of access secrets in guest copy and offline interpretations.
- Safety keyword recall, false-positive control, and live safety shifts.
- Guest-safe draft construction, code-question splitting, and booking status logic.
- Case closure rules, attention checks, cross-system signals, live plan generality, learned memory, and operator authentication.

## 7. Operator Access and Security

Live `/company` views and operator APIs (`/api/live-cases` writes, `/api/learning`, `/api/live-cases/refine`) require operator authorization (`lib/operator-auth.ts`):

- **With `ARBIO_OPERATOR_TOKEN` set:** The operator enters the token once in `/company`. `POST /api/operator-session` verifies it in constant time and sets a signed `HttpOnly` cookie valid for 12 to 24 hours. Scripts can send `Authorization: Bearer <token>`.
- **Production without a token:** Access fails closed. `/api/operator-session` returns HTTP `503`.
- **Development without a token:** `/company` stays open for local demos and the server logs a warning.

Static headers such as `x-arbio-operator: 1` never grant access.

## 8. Offline Interpretations and Model Latency

- **Offline interpretations:** When Gemini is disabled, fails, or times out (30 s), `/api/interpret` returns verified offline interpretations (`fixtures/s01-interpretation.json` for `S01`; `fixtures/interpretations/` for `S02` to `S14`). These files were generated via `node scripts/record-interpretations.mjs --base <dev server>`, verified against `data/`, and corrected by hand.
- **Latency tuning:** Flash models run with thinking disabled (`lib/gemini-model.ts`). With thinking enabled, `gemini-3.8-flash` took about 35 s per interpretation and exceeded the timeout. With thinking off, interpretation takes 5 to 18 s and auto-reply takes 3 to 8 s. Timeouts are 30 s (interpretation), 15 s (auto-reply), 18 s (live chat), and 25 s (refine). Each endpoint falls back safely on timeout.

## 9. Known Limitations

- **In-memory state:** Predefined case state lives in a client store, and live sessions live in a server-side map. Multi-instance serverless hosting does not share this state, and a full page reload resets the client store.
- **Voice streaming on serverless:** `/api/demo/transcribe/stream` holds upstream voice streams in process memory. If a chunk hits another instance, the client falls back to one-shot `/api/demo/transcribe`.
- **Local learned memory:** `.runtime/learning-memory.json` is a local file, not a shared database.
- **Scripted timelines:** Only `S01`, `S04`, and `S09` include clickable event timelines. Dependent events wait for prerequisite messages or actions. Because `data/` has no "technician arrived" event, the conditional 16:45 event gates on the 11:40 offer.
- **Past clock times:** Event drafts use scenario times. Any time already past on the case clock is removed from guest drafts and shown as `CONFIRMING TIME`.
- **Session binding:** Starting a chat from `/stays/<unitId>` binds the session server-side to that apartment and its current or next booking. Legacy links without a binding default to Lindenhof Loft 31.
- **Step-by-step guides:** Interactive self-help guides (boiler reset, doors, Wi-Fi, stay requests) are authored for Loft 31 only. Other apartments get the safety triage guide and answers grounded in their own unit data and knowledge entries.
- **Illustrations:** Apartment images in `public/units/` are generated illustrations based on listing descriptions, not real photos from `data/`.
- **Split code questions:** In live chat, the system splits a message that combines a code request with another topic by sentence. It answers the other topic and refuses the code request. In predefined mode, the auto-reply hands the whole message over.
- **Shared operator token:** Operator access uses one shared token rather than individual user accounts.

## 10. Design Pipeline and Technologies

### Design Pipeline

- `DESIGN.md` is the single source of truth for colors, typography, spacing, radii, and component contracts.
- `scripts/build-tokens.mjs` extracts CSS blocks from section `8. Code` in `DESIGN.md` into `app/tokens.generated.css`. Never edit `app/tokens.generated.css` directly.
- Components in `components/ui/` use semantic tokens only, light mode only, and zero drop shadows.

### Partner Technologies

- **Google Gemini (`@ai-sdk/google`) and Vercel AI SDK (`ai`):** Structured case interpretation, guest replies, safety scoring, and plan refinement via `generateObject` with Zod schemas.
- **Gradium:** Speech-to-text for live guest chat.
- **Tavily (optional):** Opt-in, PII-stripped operator web search labeled unverified.
- **Next.js (App Router, TypeScript) and Tailwind CSS v4:** Web application framework with `next/font` (Inter Tight, Inter, JetBrains Mono).
- **Zod:** Runtime validation for model outputs, API payloads, and fixtures.

## 11. Attribution

The Arbio wordmark (`public/arbio-logo.svg`) belongs to Arbio and is used only for the Arbio track at Big Berlin Hack 2026.
All operational data in `data/` is synthetic hackathon data described in `ARBIO_README.md` and remains unmodified.

