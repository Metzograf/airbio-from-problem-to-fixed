import { redirect } from "next/navigation";
import { listCasesWithConversations, loadGuestCaseBundle } from "@/lib/data";
import { AppShell } from "@/components/AppShell";
import { GuestChatWorkspace } from "@/components/GuestChatWorkspace";
import { createGuestSessionId } from "@/components/demo/guest-session-id";

export const dynamic = "force-dynamic";

interface GuestPageProps {
  searchParams: Promise<{ case?: string; debug?: string; demo?: string }>;
}

/**
 * `/guest?case=Sxx` renders the predefined guest simulator for a situation
 * from data/. Bare `/guest` starts a new live session (`/guest/<sessionId>`).
 */
export default async function GuestPage({ searchParams }: GuestPageProps) {
  const params = await searchParams;

  if (params.case !== undefined) {
    const cases = listCasesWithConversations();
    const requested = params.case.trim().toUpperCase() || "S01";
    const selectedCase = cases.find((c) => c.id === requested) ?? cases[0];
    const bundle = loadGuestCaseBundle(selectedCase.id);

    return (
      <AppShell cases={cases} selectedCaseId={bundle.caseId}>
        <GuestChatWorkspace key={bundle.caseId} bundle={bundle} />
      </AppShell>
    );
  }

  const sessionId = createGuestSessionId();
  const wantDebug = params.debug === "true" || params.demo !== undefined;
  redirect(
    wantDebug ? `/guest/${sessionId}?debug=true` : `/guest/${sessionId}`
  );
}
