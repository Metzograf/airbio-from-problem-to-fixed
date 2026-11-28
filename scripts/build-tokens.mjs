#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const designPath = path.join(rootDir, "DESIGN.md");
const outputPath = path.join(rootDir, "app", "tokens.generated.css");

function extractCssFromDesign(markdown) {
  // Locate the "## 8. Code" section
  const sectionMatch = markdown.match(/^##\s+8\.\s+Code[^\n]*\n([\s\S]*?)(?=^##\s+\d+\.|\Z)/m);
  if (!sectionMatch) {
    // Fallback: slice from "## 8. Code" to EOF
    const idx = markdown.search(/^##\s+8\.\s+Code/m);
    if (idx === -1) {
      throw new Error('Could not find "## 8. Code" section in DESIGN.md');
    }
    return extractBlocks(markdown.slice(idx));
  }
  return extractBlocks(sectionMatch[1]);
}

function extractBlocks(sectionText) {
  const regex = /```css\s*\n([\s\S]*?)```/g;
  const blocks = [];
  let match;
  while ((match = regex.exec(sectionText)) !== null) {
    blocks.push(match[1].trim());
  }
  if (blocks.length === 0) {
    throw new Error('No fenced ```css blocks found under "## 8. Code" in DESIGN.md');
  }

  // Hoist @import statements (excluding Google Fonts @import, since fonts load via next/font)
  // so that CSS @import ordering rules are always valid for Tailwind v4 / LightningCSS.
  const imports = [];
  const bodies = blocks.map((block) => {
    const lines = block.split("\n");
    const kept = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("@import ")) {
        if (!trimmed.includes("fonts.googleapis.com")) {
          imports.push(trimmed);
        }
      } else {
        kept.push(line);
      }
    }
    return kept.join("\n").trim();
  });

  const header = [
    "/*",
    " * GENERATED FILE — DO NOT EDIT DIRECTLY.",
    " * Source: DESIGN.md (section 8. Code)",
    " * Regenerate with: npm run tokens",
    " */",
  ].join("\n");

  const parts = [header];
  if (imports.length > 0) {
    parts.push(imports.join("\n"));
  }
  parts.push(...bodies.filter(Boolean));
  return parts.join("\n\n") + "\n";
}

function buildTokens() {
  const markdown = fs.readFileSync(designPath, "utf8");
  const css = extractCssFromDesign(markdown);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, css, "utf8");
  const ts = new Date().toLocaleTimeString("en-GB", { hour12: false });
  console.log(`[tokens ${ts}] Generated app/tokens.generated.css from DESIGN.md`);
}

buildTokens();

if (process.argv.includes("--watch")) {
  console.log("[tokens] Watching DESIGN.md for changes...");
  let debounceTimer = null;
  fs.watch(designPath, () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      try {
        buildTokens();
      } catch (err) {
        console.error("[tokens] Error rebuilding tokens:", err.message);
      }
    }, 100);
  });
}
