import { AppShell } from "@/components/AppShell";
import { HomeApp } from "@/components/HomeApp";
import { Welcome } from "@/components/Welcome";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ session?: string | string[] }> }) {
  const { session } = await searchParams;
  return <AppShell title="今天" guestContent={session ? undefined : <Welcome />}><HomeApp /></AppShell>;
}
