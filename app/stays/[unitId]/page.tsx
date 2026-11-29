import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadStay, type StayDetail } from "@/lib/stays";
import {
  AccessCredentialCard,
  AccessCredentialList,
  Badge,
  ChannelBadge,
  buttonClasses,
} from "@/components/ui";
import { StayStatusBadge } from "@/components/stays/StayStatusBadge";

export const dynamic = "force-dynamic";

interface StayPageProps {
  params: Promise<{ unitId: string }>;
}

export async function generateMetadata({ params }: StayPageProps) {
  const { unitId } = await params;
  const stay = loadStay(unitId);
  return { title: stay ? `${stay.name} · Your stay · Arbio` : "Your stay · Arbio" };
}

function Section({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-card bg-bg-raised p-5 md:p-6">
      <h2 className="font-mono text-label-m uppercase text-fg-muted">{label}</h2>
      {children}
    </section>
  );
}

function KeyFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="font-mono text-label-s uppercase text-fg-muted">{label}</span>
      <span className="text-sm leading-[21px] text-fg">{value}</span>
    </div>
  );
}

function supportHref(stay: StayDetail): string {
  return `/guest?unit=${encodeURIComponent(stay.unitId)}`;
}

/**
 * Stay view: what a guest sees for a booked apartment. Support opens the live
 * chat bound to this apartment and its current reservation. No access code
 * or wifi password is shown here: they are only in the check-in message.
 */
export default async function StayPage({ params }: StayPageProps) {
  const { unitId } = await params;
  const stay = loadStay(unitId);
  if (!stay) notFound();

  const greeting = stay.guestFirstName ? `Hi ${stay.guestFirstName}` : "Your stay";

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pb-32 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
      <nav className="flex items-center justify-between gap-3">
        <Link
          href="/stays"
          className="inline-flex min-h-11 items-center gap-2 font-mono text-label-m uppercase text-fg-muted transition-colors hover:text-fg"
        >
          <span aria-hidden="true">←</span> All apartments
        </Link>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/arbio-logo.svg" alt="Arbio" className="h-5 w-auto" />
      </nav>

      <div className="relative aspect-[3/2] w-full overflow-hidden rounded-card bg-bg-soft">
        {stay.photo ? (
          <Image
            src={stay.photo}
            alt={`${stay.name}, ${stay.headline}`}
            fill
            priority
            sizes="(min-width: 768px) 720px, 100vw"
            className="object-cover"
          />
        ) : null}
        <div className="absolute left-3 top-3">
          <Badge variant="overlay">{stay.unitType.toUpperCase()}</Badge>
        </div>
      </div>
      <p className="-mt-3 text-xs leading-4 text-fg-muted">
        Illustration generated from the listing description.
      </p>

      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <StayStatusBadge status={stay.status} />
          {stay.channelName ? <ChannelBadge channel={stay.channelName} /> : null}
        </div>
        <span className="font-mono text-label-m uppercase text-fg-muted">
          {greeting}
        </span>
        <h1 className="font-display text-h1 font-normal text-fg text-balance">{stay.name}</h1>
        <p className="text-base leading-6 text-fg-subtle">{stay.status.detail}</p>
      </header>

      <Section label="Your booking">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <KeyFact label="Dates" value={stay.stayDatesLabel ?? "No booking"} />
          <KeyFact label="Guests" value={stay.partySizeLabel ?? "Not listed"} />
          <KeyFact label="Check-in" value={stay.checkInTime ? `from ${stay.checkInTime}` : "Not listed"} />
          <KeyFact label="Check-out" value={`until ${stay.checkOutTime}`} />
        </div>
      </Section>

      <Section label="The apartment">
        <p className="text-base leading-6 text-fg">{stay.description}</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <KeyFact label="Address" value={stay.address} />
          {stay.locationInBuilding ? <KeyFact label="Where" value={stay.locationInBuilding} /> : null}
          {stay.rooms.length > 0 ? <KeyFact label="Rooms" value={stay.rooms.join(", ")} /> : null}
          {stay.beds.length > 0 ? <KeyFact label="Beds" value={stay.beds.join("; ")} /> : null}
        </div>
      </Section>

      {stay.checkInSteps.length > 0 || stay.lockCredentials.length > 0 ? (
        <Section label="How to get in">
          {stay.lockCredentials.length > 0 ? (
            <AccessCredentialList items={stay.lockCredentials} />
          ) : null}
          {stay.checkInSteps.length > 0 ? (
            <ol className="flex flex-col gap-3">
              {stay.checkInSteps.map((step, i) => (
                <li key={`${step.name}-${i}`} className="flex gap-3">
                  <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-bg font-mono text-label-s text-fg tabular-nums">
                    {i + 1}
                  </span>
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-medium leading-[21px] text-fg">{step.name}</span>
                    <span className="text-sm leading-[21px] text-fg-subtle">{step.text}</span>
                  </div>
                </li>
              ))}
            </ol>
          ) : null}
        </Section>
      ) : null}

      {stay.wifiNetwork ? (
        <Section label="Wifi">
          {stay.wifiCredential ? (
            <AccessCredentialCard item={stay.wifiCredential} />
          ) : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <KeyFact label="Network" value={stay.wifiNetwork} />
            {stay.routerLocation ? <KeyFact label="Router" value={stay.routerLocation} /> : null}
          </div>
        </Section>
      ) : null}

      {stay.equipment.length > 0 ? (
        <Section label="In the apartment">
          <ul className="flex flex-col divide-y divide-[var(--divider-subtle)]">
            {stay.equipment.map((item) => (
              <li key={item.name} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 first:pt-0 last:pb-0">
                <span className="text-sm leading-[21px] text-fg">{item.name}</span>
                <span className="text-sm leading-[21px] text-fg-subtle">
                  {[item.location, item.note].filter(Boolean).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {stay.checkOutInstructions.length > 0 || stay.trash ? (
        <Section label="Check-out">
          <ul className="flex flex-col gap-2">
            {stay.checkOutInstructions.map((i) => (
              <li key={i.name} className="text-sm leading-[21px] text-fg">
                <span className="text-fg-subtle">{i.name}: </span>
                {i.text}
              </li>
            ))}
            {stay.trash ? (
              <li className="text-sm leading-[21px] text-fg">
                <span className="text-fg-subtle">Bins: </span>
                {stay.trash}
              </li>
            ) : null}
          </ul>
        </Section>
      ) : null}

      {stay.emergency.length > 0 || stay.firstAid.length > 0 ? (
        <Section label="In an emergency">
          <ul className="flex flex-col gap-2">
            {[...stay.emergency, ...stay.firstAid].map((text) => (
              <li key={text} className="text-sm leading-[21px] text-fg">
                {text}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-divider bg-bg px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3">
          <p className="min-w-0 text-sm leading-[21px] text-fg-subtle">
            Something not right? We reply in this chat.
          </p>
          <Link
            href={supportHref(stay)}
            className={buttonClasses({ variant: "highlight", size: "md" })}
          >
            Support
          </Link>
        </div>
      </div>
    </main>
  );
}
