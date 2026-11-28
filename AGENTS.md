# AGENTS.md — Arbio Case Roadmap

Project rules for AI agents and human contributors working on this repository.

## Design Contract & Tokens
- `DESIGN.md` is the single source of truth for colors, typography, spacing, radii, and component contracts.
- Whenever `DESIGN.md` changes, re-run `npm run tokens` (which regenerates `app/tokens.generated.css`) and update any affected components in `components/ui/`.
- Never edit `app/tokens.generated.css` directly.
- Use only semantic CSS tokens and Tailwind v4 theme utilities mapped from `DESIGN.md`. Never hardcode raw hex color values inside components.
- Light mode only. No drop shadows. Use surface hierarchy (`bg-bg-raised`, `bg-bg-secondary`, `bg-bg-soft`, `bg-bg-tint`) and hairline dividers (`divider-subtle`) instead.

## Data Integrity
- Never modify any file in `data/`.
- Never invent facts, times, contacts, rules, or operational details that are not present in `data/`, `HOW_WE_WORK.md`, `SITUATIONS.md`, or `ARBIO_README.md`.
- Every rule cited by the interpretation API must reference its exact source (e.g., `HOW_WE_WORK 7.2` or the knowledge entry title).

## Security & Git
- Never commit secrets, API keys, or `.env.local` files to git.
- Keep `.env.example` updated with required variable names and placeholder values only.

## Language & Copy
- All UI copy is in English.
- Follow the Arbio tone: calm, concise, concrete, no exclamation marks, no emojis in the UI.
- Team UI labels use monospace uppercase (`font-mono uppercase`), maximum three words.
