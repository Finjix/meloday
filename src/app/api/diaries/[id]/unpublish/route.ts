import { apiError, HttpError, ok } from "@/server/errors";
import { assertSameOrigin, requireRequestUser } from "@/server/auth";
import { unpublishDiaryEntry } from "@/server/repositories";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  try {
    assertSameOrigin(request);
    const user = requireRequestUser(request);
    const { id } = await context.params;
    const entry = unpublishDiaryEntry(id, user.id);
    if (!entry) throw new HttpError(404, "DIARY_NOT_FOUND", "找不到这一页。");
    return ok(entry);
  } catch (error) {
    return apiError(error);
  }
}
