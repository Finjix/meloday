import { assertSameOrigin, requireRequestUser } from "@/server/auth";
import { apiError, ok } from "@/server/errors";
import { retryGeneration } from "@/server/generation";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = requireRequestUser(request);
    return ok(await retryGeneration((await context.params).id, user.id));
  } catch (error) { return apiError(error); }
}
