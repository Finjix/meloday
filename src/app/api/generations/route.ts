import { requireRequestUser } from "@/server/auth";
import { apiError, ok } from "@/server/errors";
import { listUnfinishedGenerations } from "@/server/repositories";

export const runtime = "nodejs";

export function GET(request: Request) {
  try { return ok(listUnfinishedGenerations(requireRequestUser(request).id)); }
  catch (error) { return apiError(error); }
}
