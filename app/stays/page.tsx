import Image from "next/image";
import Link from "next/link";
import { listStays, type StaySummary } from "@/lib/stays";
import { Badge } from "@/components/ui";
import { StayStatusBadge } from "@/components/stays/StayStatusBadge";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Choose an apartment · Arbio",
};

function factsLine(stay: StaySummary): string {
  return [
    stay.areaM2 ? `${stay.areaM2} m²` : null,
    stay.bedrooms ? `${stay.bedrooms} ${stay.bedrooms === 1 ? "bedroom" : "bedrooms"}` : null,
    stay.maxOccupancy ? `up to ${stay.maxOccupancy} guests` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function StayCard({ stay }: { stay: StaySummary }) {
  return (
    <li>
      <Link
        href={`/stays/${stay.unitId}`}
        className="group flex h-full flex-col overflow-hidden rounded-card bg-bg-raised transition-colors duration-[var(--duration)] hover:bg-bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--divider-strong)]"
      >
        <div className="relative aspect-[3/2] w-full bg-bg-soft">
          {stay.photo ? (
            <Image
              src={stay.photo}
              alt={`${stay.name}, ${stay.headline}`}
              fill
              sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
              className="object-cover"
            />
          ) : null}
          <div className="absolute left-3 top-3">
            <Badge variant="overlay">{stay.unitType.toUpperCase()}</Badge>
          </div>
        </div>
        <div className="flex flex-1 flex-col gap-3 p-5">
          <div className="flex flex-col gap-1.5">
            <span className="font-mono text-label-s uppercase text-fg-muted">
              {stay.propertyName} · {stay.cityName}
            </span>
            <h2 className="font-display text-h3 font-normal text-fg">{stay.name}</h2>
            <p className="text-sm leading-[21px] text-fg-subtle">{stay.headline}</p>
          </div>
          <p className="text-xs leading-4 text-fg-muted">{factsLine(stay)}</p>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-3">
            <span className="text-sm leading-[21px] text-fg">
              {stay.guestFirstName ? `${stay.guestFirstName} · ${stay.stayDatesLabel}` : "No booking"}
            </span>
            <StayStatusBadge status={stay.status} />
          </div>
        </div>
      </Link>
    </li>
  );
}

/**
 * Apartment list: the start of the live guest flow. Pick an apartment, open
 * the stay as the guest who has it booked on the snapshot day, then Support.
 */
export default function StaysPage() {
  const stays = listStays();
  const cities = [...new Set(stays.map((s) => s.cityName))];

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 pb-16 pt-[max(1.5rem,env(safe-area-inset-top))] sm:px-6">
      <header className="flex flex-col gap-6">
        <div className="flex items-center justify-between gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/arbio-logo.svg" alt="Arbio" className="h-6 w-auto" />
          <Link
            href="/company"
            className="font-mono text-label-m uppercase text-fg-muted transition-colors hover:text-fg"
          >
            Team inbox
          </Link>
        </div>
        <div className="flex max-w-2xl flex-col gap-3">
          <span className="font-mono text-label-m uppercase text-fg-muted">Your stay</span>
          <h1 className="font-display text-h1 font-normal text-fg text-balance">
            Choose an apartment
          </h1>
          <p className="text-base leading-6 text-fg-subtle">
            Open an apartment as the guest who has it booked on Saturday 28 November. From
            your stay you can reach Support, and the team sees your request in the team inbox.
          </p>
        </div>
      </header>

      {cities.map((city) => {
        const inCity = stays.filter((s) => s.cityName === city);
        return (
          <section key={city} aria-labelledby={`city-${city}`} className="flex flex-col gap-4">
            <h2
              id={`city-${city}`}
              className="flex items-baseline gap-2 font-mono text-label-m uppercase text-fg"
            >
              {city}
              <span className="text-fg-muted">{inCity.length}</span>
            </h2>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {inCity.map((stay) => (
                <StayCard key={stay.unitId} stay={stay} />
              ))}
            </ul>
          </section>
        );
      })}

      <footer className="border-t border-divider pt-4 text-xs leading-4 text-fg-muted">
        Photos are illustrations generated from each listing description. Apartments, guests and
        bookings are the invented Arbio data pack.
      </footer>
    </main>
  );
}
