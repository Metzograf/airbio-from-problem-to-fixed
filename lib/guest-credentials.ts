import fs from "node:fs";
import path from "node:path";
import {
  loadActiveReservationForUnit,
  type Reservation,
  type ResolvedUnit,
} from "@/lib/data";

export interface AccessCredentialItem {
  kind: "wifi" | "lock";
  /** Short monospace uppercase label (max 3 words). */
  label: string;
  /** The password or lock code from data/. */
  value: string;
  /** Network name (SSID) or door / lock names. */
  subtitle?: string;
  /** Optional router location or code status ("Active" / "Scheduled"). */
  detail?: string;
}

interface SmartLockDevice {
  resourceId: string;
  name: string;
  type?: string;
  deviceKind?: string;
}

interface SmartLockAccessCode {
  resourceId: string;
  smartLockResourceId: string;
  reservationResourceId: string;
  code: string;
  validFrom?: string;
  validUntil?: string;
  status?: string;
}

interface SmartLocksPack {
  devices?: SmartLockDevice[];
  accessCodes?: SmartLockAccessCode[];
}

let cachedSmartLocks: SmartLocksPack | null = null;

function readSmartLocks(): SmartLocksPack {
  if (cachedSmartLocks) return cachedSmartLocks;
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), "data", "smart_locks.json"),
      "utf8"
    );
    cachedSmartLocks = JSON.parse(raw) as SmartLocksPack;
    return cachedSmartLocks;
  } catch {
    return {};
  }
}

export interface UnitCredentialsBundle {
  wifi: AccessCredentialItem | null;
  locks: AccessCredentialItem[];
  all: AccessCredentialItem[];
}

/**
 * Loads the verified guest's Wi-Fi password and smart-lock access codes for a
 * unit from data/units.json and data/smart_locks.json. Never invents values.
 */
export function loadUnitAccessCredentials(
  unit: ResolvedUnit,
  reservation?: Reservation | null
): UnitCredentialsBundle {
  const wifiDetails = unit.profile.wifiDetails;
  const wifi: AccessCredentialItem | null =
    wifiDetails?.ssid && wifiDetails?.password
      ? {
          kind: "wifi",
          label: "WIFI PASSWORD",
          value: wifiDetails.password,
          subtitle: wifiDetails.ssid,
          detail: wifiDetails.routerLocation ?? undefined,
        }
      : null;

  const rsv =
    reservation !== undefined
      ? reservation
      : loadActiveReservationForUnit(unit.resourceId);

  const locks: AccessCredentialItem[] = [];
  if (rsv) {
    const pack = readSmartLocks();
    const deviceById = new Map(
      (pack.devices ?? []).map((d) => [d.resourceId, d])
    );
    const matching = (pack.accessCodes ?? []).filter(
      (c) =>
        c.reservationResourceId === rsv.resourceId &&
        c.status !== "expired" &&
        typeof c.code === "string" &&
        c.code.trim().length > 0
    );

    // Group identical PIN codes across gate / building door / apartment door.
    const grouped = new Map<
      string,
      { code: string; doors: string[]; status: string }
    >();
    for (const entry of matching) {
      const code = entry.code.trim();
      const doorName =
        deviceById.get(entry.smartLockResourceId)?.name ?? "Smart lock";
      const status =
        entry.status === "active"
          ? "Active"
          : entry.status === "scheduled"
            ? "Scheduled"
            : "";
      const existing = grouped.get(code);
      if (existing) {
        if (!existing.doors.includes(doorName)) existing.doors.push(doorName);
      } else {
        grouped.set(code, { code, doors: [doorName], status });
      }
    }

    for (const item of grouped.values()) {
      locks.push({
        kind: "lock",
        label: "DOOR CODE",
        value: item.code,
        subtitle: item.doors.join(" · "),
        detail: item.status || undefined,
      });
    }
  }

  return {
    wifi,
    locks,
    all: [...(wifi ? [wifi] : []), ...locks],
  };
}
