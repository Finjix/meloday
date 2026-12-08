import { AppShell } from "@/components/AppShell";
import { Community } from "@/components/Community";

export default function CommunityPage() {
  return <AppShell page="/community" requireAuth={false}><Community /></AppShell>;
}
