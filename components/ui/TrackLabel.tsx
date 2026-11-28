import { Badge } from "./Badge";

export type TrackType = "bridge" | "repair";

export interface TrackLabelProps {
  track: TrackType;
  className?: string;
}

export function TrackLabel({ track, className = "" }: TrackLabelProps) {
  if (track === "bridge") {
    return (
      <Badge variant="brand" className={className}>
        BRIDGE
      </Badge>
    );
  }

  return (
    <Badge variant="neutral" className={className}>
      REPAIR
    </Badge>
  );
}
