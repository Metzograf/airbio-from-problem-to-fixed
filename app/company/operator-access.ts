import { cookies } from "next/headers";
import {
  getOperatorAuthMode,
  issueServerOperatorToken,
  OPERATOR_SESSION_COOKIE,
  verifyOperatorSessionToken,
} from "@/lib/operator-auth";

export interface OperatorAccess {
  /**
   * Session token handed to the client. Only set in "dev-open" mode (local
   * demo without ARBIO_OPERATOR_TOKEN; lib/operator-auth logs a warning). With
   * a configured secret the HttpOnly session cookie authorizes requests, so
   * the token never goes into the page.
   */
  operatorToken?: string;
  /** True when the operator must enter the token first. */
  requiresOperatorUnlock: boolean;
  /** Production without ARBIO_OPERATOR_TOKEN: fail closed, nothing unlocks. */
  operatorAccessUnavailable: boolean;
}

/** Operator access for the live `/company` views (see lib/operator-auth). */
export async function resolveOperatorAccess(): Promise<OperatorAccess> {
  const mode = getOperatorAuthMode();

  if (mode === "unavailable") {
    return { requiresOperatorUnlock: true, operatorAccessUnavailable: true };
  }

  if (mode === "dev-open") {
    return {
      operatorToken: issueServerOperatorToken(),
      requiresOperatorUnlock: false,
      operatorAccessUnavailable: false,
    };
  }

  const cookieStore = await cookies();
  const existing = cookieStore.get(OPERATOR_SESSION_COOKIE)?.value ?? "";
  return {
    requiresOperatorUnlock: !verifyOperatorSessionToken(existing),
    operatorAccessUnavailable: false,
  };
}
