import { apiError, HttpError, ok, requireJsonObject } from "@/server/errors";
import { assertSameOrigin, requireRequestUser } from "@/server/auth";
import { publishDiaryEntry } from "@/server/repositories";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  try {
    assertSameOrigin(request);
    const user = requireRequestUser(request);
    const { id } = await context.params;
    const { confirmed, updatedAt, displayName, avatarAssetId } = requireJsonObject(await request.json());
    if (confirmed !== true || typeof updatedAt !== "string" || typeof displayName !== "string" ||
        (avatarAssetId !== null && typeof avatarAssetId !== "string")) {
      throw new HttpError(400, "SHARE_CONFIRMATION_REQUIRED", "请先查看公开范围并确认分享。");
    }
    const entry = publishDiaryEntry(id, user.id, { updatedAt, displayName, avatarAssetId });
    if (!entry) throw new HttpError(404, "DIARY_NOT_FOUND", "找不到这一页。");
    return ok(entry);
  } catch (error) {
    return apiError(error);
  }
}
