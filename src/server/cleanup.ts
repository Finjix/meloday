import { deleteExpiredAuthSessions, deleteOldTransientSessions, markExpiredSessions } from "./repositories";
import { removeOrphanedMedia } from "./media";

export async function cleanupTransientData() {
  const expired = markExpiredSessions();
  const sessions = deleteOldTransientSessions();
  const auth = deleteExpiredAuthSessions();
  const media = await removeOrphanedMedia();
  return { expired, sessions, auth, media };
}
