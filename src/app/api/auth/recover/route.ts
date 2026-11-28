import { parseOrThrow, recoverySchema } from "@/lib/schemas";
import { resetUsingRecoveryCode } from "@/server/account-recovery";
import { assertSameOrigin, requestClientKey } from "@/server/auth";
import { apiError, ok } from "@/server/errors";
import { enforceRateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    enforceRateLimit("recovery", requestClientKey(request), { limit: 8, windowMs: 15 * 60_000 });
    const { username, code, password } = parseOrThrow(recoverySchema, await request.json());
    await resetUsingRecoveryCode(username, code, password);
    return ok({ ok: true });
  } catch (error) { return apiError(error); }
}
