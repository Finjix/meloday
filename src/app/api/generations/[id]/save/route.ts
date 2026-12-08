import { apiError, HttpError, ok, requireJsonObject } from "@/server/errors";
import { assertSameOrigin, requireRequestUser } from "@/server/auth";
import { saveGeneration } from "@/server/generation";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  try {
    assertSameOrigin(request);
    const user = requireRequestUser(request);
    const { id } = await context.params;
    const { title } = requireJsonObject(request.body ? await request.json() : {});
    if (title !== undefined && (typeof title !== "string" || !title.trim() || title.trim().length > 100)) {
      throw new HttpError(400, "INVALID_TITLE", "标题需要 1 到 100 个字。");
    }
    return ok(saveGeneration(id, user.id, title?.trim()));
  } catch (error) {
    return apiError(error);
  }
}
