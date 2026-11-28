# Arbio Case Roadmap

Hackathon demo for the Arbio track at **Big Berlin Hack 2026** ("From Guest Problem to Fixed").

Arbio Case Roadmap takes a guest conversation from first message to fixed: an automatic reply answers what the data can answer, hands over to the team when it cannot, and turns the handover into a case with parallel tickets ("Bridge before Repair") and a 5-step **Guest Roadmap** that updates when new events arrive. Every plan, reply and rule citation is grounded in `data/`, `HOW_WE_WORK.md`, `SITUATIONS.md` and `ARBIO_README.md`. S01 (heating stops on a cold Saturday) is the fully scripted case; S04 and S09 have their own plans, all other situations get a safe triage plan.

## Views

| Route | What it does |
|---|---|
| `/guest?case=S01` | Desktop guest chat simulator for any of the 14 situations. Auto-reply (`/api/auto-reply`), handover, operational event replay, Guest Roadmap. |
| `/company?pre=1&case=S01` | Team inbox for the case started in `/guest`: tickets per team, owners and due times, the Gemini case interpretation with sources, and a guest draft that is only sent after an agent approves it. |
| `/company` | Live mode: follows the single live case from `/demo` (polling `/api/live-cases`). |
| `/demo` | Mobile guest chat for Loft 31 with voice input (Gradium STT), photo upload and guided self-help steps. The chat is unverified, so it never shares access codes or wifi passwords and hands those requests to the team. |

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
   - `GEMINI_MODEL`: model id (defaults to `gemini-2.5-flash`).
   - `USE_FIXTURE`: `1` skips Gemini. `/api/interpret` returns the checked S01 fixture for S01 and `available: false` for other cases; `/api/auto-reply` and `/api/demo/chat` use their fixture and rule-based fallbacks.
   - `GRADIUM_API_KEY`, `GRADIUM_REGION`, `GRADIUM_STT_URL`: speech-to-text for `/demo`.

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

## How grounding is enforced

- **Citations:** `/api/interpret` sends only the HOW_WE_WORK sections relevant to the case and checks every rule citation server-side against those sections and the case's knowledge entry titles. Invalid citations are kept but marked `Unverified source:` so no needed action is hidden.
- **Guest safety:** a deterministic guard runs before fixtures and the model (safety, compensation, request for a human; English, German, French, Spanish, Italian). Guest-facing prompts contain no internal notes, owner details or codes, conversation text is passed as delimited untrusted data, and every model reply is checked for access codes, internal names and phone numbers before it is sent.
- **Guest drafts:** `lib/guest-safe-draft.ts` never copies team text to the guest. It uses fixed sentences and takes a time only when the reply has exactly one unambiguous, non-negated time.
- **Tests:** `tests/` cover the design contract (no hex colors, no shadows, no emojis or exclamation marks in UI chrome), that `data/` is unchanged, that no access secret appears in guest copy, keyword recall and false positives, the draft builder, and that facts mirrored in `lib/playbooks.ts` match `data/`.

## Known limitations

- Case state lives in memory (a client store for `/guest` and `/company?pre=1`, one global server-side case for `/demo`). On serverless hosting with several instances the live sync is not reliable, and a full reload clears the client store.
- Only S01, S04 and S09 have event timelines; events are replayed by clicking, and conditional events are applied as written.
- `/demo` is always bound to Loft 31.

## Design pipeline

- `DESIGN.md` is the single source of truth for colors, typography, spacing, radii and component contracts.
- `scripts/build-tokens.mjs` extracts the fenced CSS blocks under section `8. Code` in `DESIGN.md` into `app/tokens.generated.css` (imported by `app/globals.css`). Never edit the generated file.
- Components in `components/ui/` use only semantic tokens: light mode only, no drop shadows.

## Partner technologies

- **Google Gemini (`@ai-sdk/google`)** with the **Vercel AI SDK (`ai`)**: structured case interpretation and guest replies via `generateObject` against Zod schemas.
- **Gradium**: speech-to-text for the `/demo` guest chat.
- **Next.js (App Router, TypeScript) and Tailwind CSS v4**, `next/font` (Inter Tight, Inter, JetBrains Mono).
- **Zod**: validates model output and the fixtures.

## Attribution

The Arbio wordmark (`public/arbio-logo.svg`) belongs to Arbio and is used solely for the Arbio track at Big Berlin Hack 2026. All operational data in `data/` is synthetic hackathon data described in `ARBIO_README.md` and is never modified.
