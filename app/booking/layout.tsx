import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "Booking.com Guest Chat · Arbio",
  description:
    "Simulated Booking.com guest messaging channel limited to plain text and generated status images.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function BookingLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
