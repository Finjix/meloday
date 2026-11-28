import { RecoverForm } from "@/components/RecoverForm";
import { safeReturnPath } from "@/lib/return-path";

export default async function RecoverPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  const path = safeReturnPath(typeof next === "string" ? next : null);
  return <RecoverForm loginHref={path === "/" ? "/login" : `/login?next=${encodeURIComponent(path)}`} />;
}
