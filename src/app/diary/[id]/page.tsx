import { AppShell } from "@/components/AppShell";
import { DiaryDetail } from "@/components/DiaryDetail";

export default async function DiaryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AppShell page="/diary"><DiaryDetail key={id} id={id} /></AppShell>;
}
