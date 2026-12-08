import { draftEditSchema, parseOrThrow } from "@/lib/schemas";
import { apiError, ok, requireJsonObject } from "@/server/errors";
import { assertSameOrigin, requireRequestUser } from "@/server/auth";
import { editSessionBody, endSession, getSessionSnapshot } from "@/server/session-service";
import { removeOrphanedMedia } from "@/server/media";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const user = requireRequestUser(request);
    const { id } = await context.params;
    const session = getSessionSnapshot(id, user.id);
    if (!session) return ok(null);
    return ok(session);
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    assertSameOrigin(request);
    const user = requireRequestUser(request);
    const { id } = await context.params;
    endSession(id, user.id);
    await removeOrphanedMedia();
    return ok({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    assertSameOrigin(request);
    const user = requireRequestUser(request);
    const { id } = await context.params;
    const edit = parseOrThrow(draftEditSchema, requireJsonObject(await request.json()));
    return ok(editSessionBody(id, user.id, edit.base, edit.body, edit.baseRevision));
  } catch (error) {
    return apiError(error);
  }
}
