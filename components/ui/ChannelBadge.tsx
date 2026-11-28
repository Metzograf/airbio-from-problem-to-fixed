import { Badge } from "./Badge";

const CHANNEL_MAP: Record<string, string> = {
  airbnbOfficial: "AIRBNB",
  bookingcom: "BOOKING.COM",
  expedia: "EXPEDIA",
  homeaway: "VRBO",
  direct: "DIRECT",
  phone: "PHONE",
};

export interface ChannelBadgeProps {
  channel: string;
  className?: string;
}

export function ChannelBadge({ channel, className = "" }: ChannelBadgeProps) {
  const label = CHANNEL_MAP[channel] ?? channel.toUpperCase();
  return (
    <Badge variant="neutral" className={className}>
      {label}
    </Badge>
  );
}
