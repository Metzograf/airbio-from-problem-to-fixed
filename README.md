# Arbio Case Roadmap

Hackathon demo for the Arbio track at **Big Berlin Hack 2026** — one screen, one real operational case (**S01: The heating stops on a cold Saturday**).

Arbio Case Roadmap turns an escalated guest conversation into a structured **Bridge before Repair** operations plan and a live 5-step **Guest Roadmap**, strictly grounded in Arbio's unit hierarchy, knowledge entries, repair history, Saturday duty roster, and `HOW_WE_WORK.md`.

## Setup

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment**

   Copy `.env.example` to `.env.local` and add your Google Gemini API key:

   ```bash
   cp .env.example .env.local
   ```

   Environment variables:
   - `GOOGLE_GENERATIVE_AI_API_KEY`: Google AI Studio API key for Gemini.
   - `GEMINI_MODEL`: Model ID (defaults to `gemini-2.5-flash`).
   - `USE_FIXTURE`: Set to `1` to return `fixtures/s01-interpretation.json` without calling Gemini.

3. **Generate design tokens from `DESIGN.md`**

   ```bash
   npm run tokens
   ```

4. **Run locally**

   ```bash
   npm run dev
   ```

   `npm run dev` runs `scripts/build-tokens.mjs --watch` alongside `next dev`, so edits to `DESIGN.md` automatically regenerate `app/tokens.generated.css`.

5. **Production build**

   ```bash
   npm run build
   ```

## Design Pipeline

- `DESIGN.md` is the single source of truth for colors, typography, spacing, radii, and component contracts.
- `scripts/build-tokens.mjs` extracts the fenced CSS blocks under section `8. Code` in `DESIGN.md` into `app/tokens.generated.css` (imported by `app/globals.css`).
- UI components in `components/ui/` (`Button`, `Badge`, `Card`, `Message`, `GuestRoadmap`, `TrackLabel`, `OwnerChip`, `TimelineItem`) use only semantic tokens from the contract — no raw hex values, light mode only, no drop shadows.

## Partner technologies

- **Google Gemini (`@ai-sdk/google`)**: Powers structured case interpretation via `generateObject` against a strict Zod schema, grounding every bridge and repair task in Arbio's operational rules and knowledge base.
- **Vercel AI SDK (`ai`)**: Provides type-safe structured output generation (`generateObject`) and provider abstraction.
- **Next.js (App Router, TypeScript) & Tailwind CSS v4**: Full-stack application framework with `next/font` (`Inter Tight`, `Inter`, `JetBrains Mono`) and `@theme inline` token mapping.
- **Zod**: Validates both live Gemini responses and the fallback fixture (`fixtures/s01-interpretation.json`).

## Attribution

The Arbio wordmark (`public/arbio-logo.svg`) belongs to Arbio and is used solely for the Arbio track at Big Berlin Hack 2026. All operational data in `data/` is synthetic hackathon data from `ARBIO_README.md` and is never modified.
