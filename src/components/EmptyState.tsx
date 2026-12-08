import { AppIcon } from "./AppIcon";

export function EmptyState({ title, icon }: { title: string; icon: "diary" | "circle" }) {
  return <div className="empty-state"><span className="empty-spark"><AppIcon name={icon} /></span><h2>{title}</h2></div>;
}
