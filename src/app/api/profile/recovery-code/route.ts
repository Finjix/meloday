import { parseOrThrow, recoverySetupSchema } from "@/lib/schemas";
import { issueRecoveryCode } from "@/server/account-recovery";
import { assertSameOrigin, requireRequestUser } from "@/server/auth";
import { apiError, ok } from "@/server/errors";
import { enforceRateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = requireRequestUser(request);
    enforceRateLimit("recovery-setup", user.id, { limit: 6, windowMs: 15 * 60_000 });
    const { password } = parseOrThrow(recoverySetupSchema, await request.json());
    return ok(await issueRecoveryCode(user.username, password));
  } catch (error) { return apiError(error); }
}
