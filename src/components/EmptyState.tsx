import { AppIcon } from "./AppIcon";

export function EmptyState({ title, text, icon }: { title: string; text: string; icon: "diary" | "share" | "circle" }) {
  return <div className="empty-state"><span className="empty-spark"><AppIcon name={icon} /></span><h2>{title}</h2><p>{text}</p></div>;
}
