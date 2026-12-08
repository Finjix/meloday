import { apiError, ok, requireJsonObject } from "@/server/errors";
import { requireRequestUser, assertSameOrigin } from "@/server/auth";
import { getLatestActiveSession } from "@/server/repositories";
import { getSessionSnapshot, newSeededSession, newSession } from "@/server/session-service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = requireRequestUser(request);
    const session = getLatestActiveSession(user.id);
    return ok(session ? getSessionSnapshot(session.id, user.id) : null);
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = requireRequestUser(request);
    const body = requireJsonObject(request.body ? await request.json() : {});
    return ok(typeof body.seed === "string" ? await newSeededSession(user.id, body.seed, user.agentName, body.polish !== false) : newSession(user.id));
  } catch (error) {
    return apiError(error);
  }
}
