import { AppShell } from "@/components/AppShell";
import { SharedDiaryDetail } from "@/components/SharedDiaryDetail";

export default async function SharedDiaryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AppShell page="/community" requireAuth={false} backLink={{ href: "/community", label: "返回圈子" }}><SharedDiaryDetail key={id} id={id} /></AppShell>;
}
