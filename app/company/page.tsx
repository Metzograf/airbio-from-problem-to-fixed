import { listCasesWithConversations, loadGuestCaseBundle } from "@/lib/data";
import { AppShell } from "@/components/AppShell";
import { CompanyInboxWorkspace } from "@/components/CompanyInboxWorkspace";

interface CompanyPageProps {
  searchParams: Promise<{ case?: string; pre?: string; demo?: string }>;
}

export default async function CompanyPage({ searchParams }: CompanyPageProps) {
  const params = await searchParams;
  const cases = listCasesWithConversations();
  // A requested case always refers to the predefined data set, so `case` alone
  // also opens predefined mode. Bare /company is the live view fed by /demo.
  const isPredefined =
    params.pre !== undefined ||
    params.demo !== undefined ||
    params.case !== undefined;

  const requested = params.case?.trim().toUpperCase() || "S01";
  const selectedCase = cases.find((c) => c.id === requested) ?? cases[0];
  const bundle = loadGuestCaseBundle(selectedCase.id);

  return (
    <AppShell cases={cases} selectedCaseId={bundle.caseId}>
      <CompanyInboxWorkspace
        mode={isPredefined ? "predefined" : "live"}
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
      />
    </AppShell>
  );
}
