import { redirect } from "next/navigation";
import { isGuestSessionId } from "@/components/demo/guest-session-id";
import {
  findCaseIdWithConversation,
  listCasesWithConversations,
  loadGuestCaseBundle,
  loadUnitWithInheritance,
} from "@/lib/data";
import {
  DemoChatApp,
  type DebugCaseOption,
} from "@/components/demo/DemoChatApp";

export const dynamic = "force-dynamic";

interface GuestSessionPageProps {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ debug?: string; demo?: string; debugCase?: string }>;
}

export default async function GuestSessionPage({
  params,
  searchParams,
}: GuestSessionPageProps) {
  const { sessionId } = await params;
  const query = await searchParams;
  const debugMode = query.debug === "true" || query.demo !== undefined;

  // Only `s-<uuid>` ids are sessions (the chat API rejects anything else).
  // Other ids start a fresh session instead of a chat that cannot send.
  if (!isGuestSessionId(sessionId)) {
    redirect(debugMode ? "/guest?debug=true" : "/guest");
  }
  const initialDebugCaseId = debugMode
    ? (findCaseIdWithConversation(query.debugCase ?? "") ?? undefined)
    : undefined;

  const unit = loadUnitWithInheritance();

  let debugCases: DebugCaseOption[] = [];
  if (debugMode) {
    const summaries = listCasesWithConversations();
    debugCases = summaries.map((summary) => {
      const bundle = loadGuestCaseBundle(summary.id);
      return {
        id: summary.id,
        title: summary.title,
        unitName: summary.unitName,
        messages: bundle.allGuestMessagesFromEmpty.map((m, idx) => ({
          id: m.id,
          step: idx + 1,
          time: m.at.slice(11, 16),
          text: m.text,
        })),
      };
    });
  }

  return (
    <DemoChatApp
      key={sessionId}
      initialSessionId={sessionId}
      propertyLabel={unit.inherited.propertyName || unit.profile.name}
      debugMode={debugMode}
      debugCases={debugCases}
      initialDebugCaseId={initialDebugCaseId}
    />
  );
}
