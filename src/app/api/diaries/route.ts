import { apiError, HttpError, ok } from "@/server/errors";
import { requireRequestUser } from "@/server/auth";
import { getCapacity, getDiaryEntries } from "@/server/repositories";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = requireRequestUser(request);
    const limitParam = new URL(request.url).searchParams.get("limit");
    const limit = limitParam === null ? undefined : Number(limitParam);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 30)) {
      throw new HttpError(400, "INVALID_LIMIT", "日记数量上限必须在 1 到 30 之间。");
    }
    return ok({ entries: getDiaryEntries(user.id, limit), capacity: getCapacity(user.id) });
  } catch (error) {
    return apiError(error);
  }
}
