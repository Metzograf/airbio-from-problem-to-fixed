import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { NextResponse } from "next/server";
import { isGuestSessionId } from "@/components/demo/guest-session-id";
import {
  getLiveCaseBySessionId,
  toGuestSafeLiveCase,
} from "@/lib/live-demo-store";
import { toGuestStatusView } from "@/lib/guest-status-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let cachedTokens: Record<string, string> | null = null;

/**
 * Reads light-mode color tokens from app/tokens.generated.css so DESIGN.md
 * stays the single source of truth even for server-rendered PNG status cards.
 */
function loadGeneratedTokens(): Record<string, string> {
  if (cachedTokens) return cachedTokens;
  const css = fs.readFileSync(
    path.join(process.cwd(), "app", "tokens.generated.css"),
    "utf8"
  );
  const rootMatch = css.match(/:root\s*\{([\s\S]*?)\}/);
  const block = rootMatch ? rootMatch[1] : css;
  const raw: Record<string, string> = {};
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    raw[match[1]] = match[2].trim();
  }
  const resolve = (name: string, depth = 0): string => {
    if (depth > 4) return "";
    const val = raw[name] ?? "";
    const ref = val.match(/^var\((--[a-z0-9-]+)\)$/i);
    return ref ? resolve(ref[1], depth + 1) : val;
  };
  const resolved: Record<string, string> = {};
  for (const key of Object.keys(raw)) {
    resolved[key] = resolve(key);
  }
  cachedTokens = resolved;
  return resolved;
}

/**
 * Renders the guest-safe status card as a static PNG image for text+image
 * channels like Booking.com. Colors come directly from app/tokens.generated.css.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sessionId = searchParams.get("sessionId")?.trim() ?? "";

  if (!isGuestSessionId(sessionId)) {
    return NextResponse.json(
      { error: "Valid sessionId is required." },
      { status: 400 }
    );
  }

  const liveCase = getLiveCaseBySessionId(sessionId);
  const safeCase = toGuestSafeLiveCase(liveCase);
  if (!liveCase || !safeCase) {
    return NextResponse.json(
      { error: "No active case for this session." },
      { status: 404 }
    );
  }

  const t = loadGeneratedTokens();
  const cBg = t["--bg-default"];
  const cRaised = t["--bg-raised"];
  const cText = t["--text-default"];
  const cMuted = t["--text-muted"];
  const cDivider = t["--divider-subtle"];
  const cBrand = t["--color-brand"];
  const cUrgentBg = t["--status-urgent-bg"];
  const cUrgentFg = t["--status-urgent-fg"];
  const cHighBg = t["--status-high-bg"];
  const cHighFg = t["--status-high-fg"];
  const cDoneBg = t["--status-done-bg"];
  const cDoneFg = t["--status-done-fg"];

  const view = toGuestStatusView(safeCase);
  const isDone = view.step === 5;
  const isSafety = Boolean(view.safety);
  const isLate = view.badge.tone === "late";

  const badgeBg = isSafety
    ? cUrgentBg
    : isDone
      ? cDoneBg
      : isLate
        ? cHighBg
        : view.badge.tone === "active"
          ? cBrand
          : cBg;

  const badgeFg = isSafety
    ? cUrgentFg
    : isDone
      ? cDoneFg
      : isLate
        ? cHighFg
        : cText;

  const badgeDot = badgeFg;

  const showRightNow =
    Boolean(view.rightNow) &&
    !isDone &&
    view.rightNow?.trim().toLowerCase() !== view.headline.trim().toLowerCase();

  const height = isDone ? 280 : showRightNow ? 520 : 430;

  const response = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          backgroundColor: cBg,
          padding: "20px",
          fontFamily: "sans-serif",
          color: cText,
        }}
      >
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            backgroundColor: cRaised,
            borderRadius: "20px",
            border: `1px solid ${cDivider}`,
            padding: "24px 28px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "14px",
            }}
          >
            {/* Status pill + next update */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  backgroundColor: badgeBg,
                  color: badgeFg,
                  borderRadius: "8px",
                  padding: "6px 12px",
                  fontSize: "13px",
                  fontWeight: 600,
                  letterSpacing: "0.04em",
                  textTransform: "uppercase",
                }}
              >
                <div
                  style={{
                    width: "7px",
                    height: "7px",
                    borderRadius: "9999px",
                    backgroundColor: badgeDot,
                  }}
                />
                <span>{view.badge.text}</span>
              </div>

              <span
                style={{
                  fontSize: "12px",
                  color: cMuted,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                }}
              >
                {view.nextUpdateLabel}
              </span>
            </div>

            {/* Headline & subline */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "6px",
              }}
            >
              <div
                style={{
                  fontSize: "24px",
                  lineHeight: 1.22,
                  fontWeight: 500,
                  color: cText,
                }}
              >
                {view.headline}
              </div>
              <div
                style={{
                  fontSize: "15px",
                  lineHeight: 1.4,
                  color: "rgba(18, 18, 18, 0.62)",
                }}
              >
                {view.subline}
              </div>
            </div>

            {/* Right now highlight box */}
            {showRightNow && view.rightNow ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                  backgroundColor: isSafety ? cUrgentBg : cBrand,
                  color: isSafety ? cUrgentFg : cText,
                  borderRadius: "12px",
                  padding: "14px 16px",
                }}
              >
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    letterSpacing: "0.05em",
                    textTransform: "uppercase",
                  }}
                >
                  RIGHT NOW
                </span>
                <span
                  style={{
                    fontSize: "14px",
                    lineHeight: 1.4,
                    color: cText,
                  }}
                >
                  {view.rightNow}
                </span>
              </div>
            ) : null}

            {/* 5-step timeline */}
            {!isDone ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                  marginTop: "2px",
                }}
              >
                {view.timeline.map((row) => {
                  const rowDone = row.state === "done";
                  const rowActive =
                    row.state === "active" || row.state === "late";
                  const rowLate = row.state === "late";

                  return (
                    <div
                      key={row.label}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "12px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "12px",
                        }}
                      >
                        <div
                          style={{
                            width: "12px",
                            height: "12px",
                            borderRadius: "9999px",
                            backgroundColor: rowDone
                              ? cDoneFg
                              : rowActive
                                ? cBrand
                                : "transparent",
                            border: rowDone
                              ? `2px solid ${cDoneFg}`
                              : rowActive
                                ? `2px solid ${cText}`
                                : `2px solid ${cMuted}`,
                          }}
                        />
                        <span
                          style={{
                            fontSize: "15px",
                            fontWeight: rowActive ? 600 : 400,
                            color: rowActive
                              ? cText
                              : rowDone
                                ? "rgba(18, 18, 18, 0.72)"
                                : cMuted,
                          }}
                        >
                          {row.label}
                        </span>
                      </div>

                      {row.right ? (
                        <span
                          style={{
                            fontSize: "12px",
                            textTransform: "uppercase",
                            color: rowLate ? cHighFg : cMuted,
                            letterSpacing: "0.03em",
                          }}
                        >
                          {row.right}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Footer */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              borderTop: `1px solid ${cDivider}`,
              paddingTop: "12px",
              marginTop: "12px",
              fontSize: "12px",
              color: cMuted,
            }}
          >
            <span style={{ textTransform: "uppercase", letterSpacing: "0.04em" }}>
              ARBIO · STAY STATUS
            </span>
            <span>{liveCase.unitName}</span>
          </div>
        </div>
      </div>
    ),
    {
      width: 720,
      height,
    }
  );

  response.headers.set("Cache-Control", "no-store, max-age=0");
  return response;
}
