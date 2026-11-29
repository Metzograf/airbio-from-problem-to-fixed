import { redirect } from "next/navigation";
import { listCasesWithConversations, loadGuestCaseBundle } from "@/lib/data";
import { AppShell } from "@/components/AppShell";
import { GuestChatWorkspace } from "@/components/GuestChatWorkspace";
import { createGuestSessionId } from "@/components/demo/guest-session-id";
import {
  bindLiveSessionUnit,
  persistLiveSessionBinding,
} from "@/lib/live-demo-store";
import { isKnownUnitId } from "@/lib/stays";

export const dynamic = "force-dynamic";

interface GuestPageProps {
  searchParams: Promise<{ case?: string; debug?: string; demo?: string; unit?: string }>;
}

/**
 * `/guest?case=Sxx` renders the predefined guest simulator for a situation
 * from data/. `/guest?unit=<unitId>` (Support on a stay view) starts a new
 * live session bound to that apartment. Bare `/guest` opens the apartment
 * list first; with `?debug=true` it starts a Loft 31 session for the
 * scripted debug panel.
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

  const wantDebug = params.debug === "true" || params.demo !== undefined;
  const unitId = params.unit?.trim() ?? "";
  if (!wantDebug && !isKnownUnitId(unitId)) {
    redirect("/stays");
  }

  const sessionId = createGuestSessionId();
  if (isKnownUnitId(unitId)) {
    bindLiveSessionUnit(sessionId, unitId);
    await persistLiveSessionBinding(sessionId);
  }
  redirect(
    wantDebug ? `/guest/${sessionId}?debug=true` : `/guest/${sessionId}`
  );
}
