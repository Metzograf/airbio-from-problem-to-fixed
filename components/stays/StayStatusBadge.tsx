import type { StayStatus } from "@/lib/stays";
import { Badge } from "@/components/ui";

/** Stay status as a badge: lime only for what happens today. */
export function StayStatusBadge({ status }: { status: StayStatus }) {
  if (status.kind === "arrives_today" || status.kind === "leaves_today") {
    return <Badge variant="brand">{status.label}</Badge>;
  }
  if (status.kind === "staying") {
    return <Badge variant="inverse">{status.label}</Badge>;
  }
  return <Badge variant="neutral">{status.label}</Badge>;
}
