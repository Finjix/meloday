import { assertSameOrigin, requireRequestUser } from "@/server/auth";
import { apiError, HttpError, ok, requireJsonObject } from "@/server/errors";
import { beginQuickGeneration } from "@/server/generation";
import { getSessionSnapshot } from "@/server/session-service";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = requireRequestUser(request);
    const body = requireJsonObject(await request.json());
    const preset = body.preset;
    if (preset !== "relax" && preset !== "move") throw new HttpError(400, "INVALID_MUSIC_PRESET", "请选择有效的音乐类型。");
    const job = await beginQuickGeneration(user.id, preset);
    return ok({ session: getSessionSnapshot(job.sessionId, user.id)!, job });
  } catch (error) {
    return apiError(error);
  }
}
