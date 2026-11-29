import { listCasesWithConversations, loadGuestCaseBundle } from "@/lib/data";
import { AppShell } from "@/components/AppShell";
import { CompanyCaseWorkspace } from "@/components/CompanyCaseWorkspace";
import { CompanyInboxWorkspace } from "@/components/CompanyInboxWorkspace";
import { resolveOperatorAccess } from "./operator-access";
import { loadDataSignalsForUnit } from "@/lib/data-signals";

export const dynamic = "force-dynamic";

interface CompanyPageProps {
  searchParams: Promise<{ case?: string; pre?: string; demo?: string }>;
}

/**
 * `/company?case=Sxx` (or `?pre=1`) opens the predefined team inbox for a
 * situation from data/. Bare `/company` is the live multi-session inbox fed
 * by `/guest/<sessionId>`, behind operator access.
 */
export default async function CompanyPage({ searchParams }: CompanyPageProps) {
  const params = await searchParams;
  const isPredefined =
    params.pre !== undefined ||
    params.demo !== undefined ||
    params.case !== undefined;

  if (!isPredefined) {
    const access = await resolveOperatorAccess();
    return (
      <CompanyInboxWorkspace
        operatorToken={access.operatorToken}
        requiresOperatorUnlock={access.requiresOperatorUnlock}
        operatorAccessUnavailable={access.operatorAccessUnavailable}
      />
    );
  }

  const cases = listCasesWithConversations();
  const requested = params.case?.trim().toUpperCase() || "S01";
  const selectedCase = cases.find((c) => c.id === requested) ?? cases[0];
  const bundle = loadGuestCaseBundle(selectedCase.id);

  return (
    <AppShell cases={cases} selectedCaseId={bundle.caseId}>
      <CompanyCaseWorkspace
        key={bundle.caseId}
        cases={cases}
        selectedCaseId={bundle.caseId}
        caseTitle={bundle.title}
        whatIsGoingOn={bundle.whatIsGoingOn}
        guestName={bundle.reservation.guest.fullName}
        guestFirstName={bundle.reservation.guest.firstName}
        unitName={bundle.unit.profile.name}
        cityName={bundle.unit.inherited.cityName}
        channelName={bundle.reservation.channelName}
        initialPredefinedMessages={bundle.initialMessages}
        startClockIso={bundle.startClockIso}
        dataSignals={loadDataSignalsForUnit(bundle.unit.resourceId)}
      />
    </AppShell>
  );
}
