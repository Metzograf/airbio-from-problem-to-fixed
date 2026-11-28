import fs from "node:fs";
import path from "node:path";
import {
  findCaseIdWithConversation,
  loadGuestCaseBundle,
  loadUnitWithInheritance,
  type KnowledgeEntry,
} from "@/lib/data";
import { DemoChatApp } from "@/components/demo/DemoChatApp";

export const dynamic = "force-dynamic";

function countAiEligibleKnowledge(): number {
  const fullPath = path.join(process.cwd(), "data", "knowledge.json");
  const raw = JSON.parse(fs.readFileSync(fullPath, "utf8")) as KnowledgeEntry[];
  return raw.filter((e) => e.status === "published" && e.aiEligible).length;
}

interface DemoPageProps {
  searchParams: Promise<{ demo?: string; pre?: string; case?: string }>;
}

export default async function DemoPage({ searchParams }: DemoPageProps) {
  const params = await searchParams;
  const showQuickPrompts =
    params.demo !== undefined || params.pre !== undefined;
  // Unknown ?case= values fall back to S01: loadGuestCaseBundle throws
  // CaseNotFoundError for unknown ids, which would crash the page.
  const caseId = findCaseIdWithConversation(params.case ?? "") ?? "S01";

  const unit = loadUnitWithInheritance();
  const knowledgeCount = countAiEligibleKnowledge();
  const bundle = loadGuestCaseBundle(caseId);

  const quickPrompts = bundle.allGuestMessagesFromEmpty.map((m, idx) => ({
    id: m.id,
    step: idx + 1,
    time: m.at.slice(11, 16),
    text: m.text,
  }));

  return (
    <DemoChatApp
      propertyLabel={unit.inherited.propertyName || unit.profile.name}
      knowledgeCount={knowledgeCount}
      showQuickPrompts={showQuickPrompts}
      quickPrompts={quickPrompts}
    />
  );
}
