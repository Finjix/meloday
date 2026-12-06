import type { ReactNode } from "react";
import Image from "next/image";

const icons = {
  diary: <>
    <path d="M5.5 4.5H17a2 2 0 0 1 2 2V20H7a2.5 2.5 0 0 1-2.5-2.5V5.5a1 1 0 0 1 1-1Z" className="icon-tint" />
    <path d="M8 4.5V15m-3.5 2.5A2.5 2.5 0 0 1 7 15h12M11 8h4.5M11 11h3" />
  </>,
  profile: <>
    <circle cx="12" cy="7.6" r="3.2" className="icon-tint" />
    <path d="M5 19a6.9 6.9 0 0 1 14 0v.6H5Z" className="icon-tint" />
  </>,
  breeze: <path d="M3 8h10.5a2 2 0 1 0-2-2M3 12h15a2 2 0 1 1-2 2M3 16h7.5a2 2 0 1 1-2 2" />,
  bolt: <path d="m13.5 3-8 11H11l-.5 7 8-11H13Z" />,
  music: <>
    <path d="M9 17V6l10-2v11M9 9l10-2" />
    <ellipse cx="6.4" cy="17.9" rx="2.6" ry="1.9" />
    <ellipse cx="16.4" cy="15.9" rx="2.6" ry="1.9" />
  </>,
  /* Flat solid note: the writing companion's mark. No strokes, so it stays
     crisp at avatar size (23px) where an outlined note turns to mush. */
  note: <>
    <ellipse cx="9.1" cy="17.4" rx="3.7" ry="2.8" transform="rotate(-20 9.1 17.4)" className="icon-fill" />
    <path d="M11.9 17.1V5.6c0-.7.6-1.2 1.3-1 3 .8 5.2 3.3 5.3 6.4.02.6-.4 1.1-1 1.1-.5 0-.95-.35-1.05-.85-.5-1.7-1.75-3-3.35-3.55V17.1Z" className="icon-fill" />
  </>,
  chat: <path d="M19.5 11.5a7.5 7.5 0 0 1-7.5 7.5 8 8 0 0 1-2.9-.55L4.5 20l1.5-4.1a7.5 7.5 0 1 1 13.5-4.4ZM9 11.5h6" />,
  selected: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12 2.25 2.25L15.5 9.5" /></>,
  photo: <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="3" className="icon-tint" />
    <circle cx="8.4" cy="9.3" r="1.35" className="icon-fill" />
    <path d="m4 16.8 4.4-3.1 2.7 1.8 4.5-4.2 4.4 3.8" />
  </>,
  mic: <>
    <rect x="9" y="3" width="6" height="11.5" rx="3" className="icon-tint" />
    <path d="M6 11v.5a6 6 0 0 0 12 0V11m-6 6.5V21m-3 0h6M12.5 7H15m-2.5 3H15" />
  </>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2.7" className="icon-fill" />,
  newDiary: <>
    <path d="M13 20H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3" className="icon-tint" />
    <path d="M8 8h6m-6 4h4m5 1v8m-4-4h8" />
  </>,
  send: <>
    <path d="M4 11.5 19 5a.7.7 0 0 1 .9.9l-6.5 15-2.2-7.2Z" className="icon-tint" />
    <path d="m11.2 13.7 4.6-4.6" />
  </>,
  arrowRight: <path d="M4.5 12h14m-5-5 5 5-5 5" />,
  arrowLeft: <path d="M19.5 12h-14m5 5-5-5 5-5" />,
  next: <path d="m9.5 6 6 6-6 6" />,
  previous: <path d="m14.5 6-6 6 6 6" />,
  close: <path d="m6.8 6.8 10.4 10.4m0-10.4L6.8 17.2" />,
  play: <path d="M8 6.6c0-.9 1-1.5 1.8-1l8 5.4a1.2 1.2 0 0 1 0 2l-8 5.4c-.8.5-1.8-.1-1.8-1Z" className="icon-fill" />,
  pause: <><rect x="7.1" y="5.5" width="3.4" height="13" rx="1.3" className="icon-fill" /><rect x="13.5" y="5.5" width="3.4" height="13" rx="1.3" className="icon-fill" /></>,
  disc: <>
    <circle cx="12" cy="12" r="8.65" className="icon-tint" />
    <circle cx="12" cy="12" r="2.15" />
    <path d="M6.6 11A5.5 5.5 0 0 1 11 6.6m6.4 6.4a5.5 5.5 0 0 1-4.4 4.4" />
  </>,
  search: <><circle cx="10.8" cy="10.8" r="5.7" className="icon-tint" /><path d="m15.1 15.1 4.4 4.4" /></>,
  calendar: <>
    <rect x="4" y="5.5" width="16" height="15" rx="2.7" className="icon-tint" />
    <path d="M8 3.6v4m8-4v4M4 10h16" />
    <rect x="9.5" y="13" width="4.5" height="4" rx="1" className="icon-fill" />
  </>,
  trash: <><path d="m6 7 .8 11a2 2 0 0 0 2 2h6.4a2 2 0 0 0 2-2L18 7Z" className="icon-tint" /><path d="M4.5 7h15M9.3 7V5.5A1.5 1.5 0 0 1 10.8 4h2.4a1.5 1.5 0 0 1 1.5 1.5V7m-4.5 4v5m3.6-5v5" /></>,
  edit: <><path d="m5 19 1-4.8L15.4 5a2.6 2.6 0 0 1 3.6 3.7L9.8 18Z" className="icon-tint" /><path d="m13.8 6.7 3.5 3.5" /></>,
  share: <><path d="M8 10H5.5a1 1 0 0 0-1 1v7a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-7a1 1 0 0 0-1-1H16" className="icon-tint" /><path d="M12 15V4m-3.5 3.5L12 4l3.5 3.5" /></>,
  circle: <>
    <circle cx="12" cy="12" r="8.6" className="icon-tint" />
    <circle cx="12" cy="8.4" r="1.5" className="icon-fill" />
    <circle cx="15.2" cy="14" r="1.5" className="icon-fill" />
    <circle cx="8.8" cy="14" r="1.5" className="icon-fill" />
  </>,
  lock: <><rect x="5" y="10" width="14" height="10" rx="2.6" className="icon-tint" /><path d="M8.2 10V7.8a3.8 3.8 0 1 1 7.6 0V10M12 14.4v2" /></>,
  history: <><path d="M4.6 11a7.7 7.7 0 1 1 1.75 6.2M4.6 6.7V11H9m3-3v4l2.8 1.7" /></>,
  check: <path d="m5.5 12 4.1 4.2 8.9-9" />,
  settings: <>
    <path d="M5.5 4v4m0 4v8m6.5-16v9m0 4v3m6.5-16v3m0 4v9" />
    <circle cx="5.5" cy="10" r="2" className="icon-tint" />
    <circle cx="12" cy="15" r="2" className="icon-tint" />
    <circle cx="18.5" cy="9" r="2" className="icon-tint" />
  </>,
  logout: <><path d="M10.5 4.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 19.5h4.5" className="icon-tint" /><path d="M9.5 12h10m-4-4 4 4-4 4" /></>,
  expand: <path d="M4.5 9V6A1.5 1.5 0 0 1 6 4.5h3m6 0h3A1.5 1.5 0 0 1 19.5 6v3m0 6v3a1.5 1.5 0 0 1-1.5 1.5h-3m-6 0H6A1.5 1.5 0 0 1 4.5 18v-3" />,
  download: <><path d="M5 15.5v2.8c0 .9.8 1.7 1.7 1.7h10.6c.9 0 1.7-.8 1.7-1.7v-2.8" className="icon-tint" /><path d="M12 4v11m-3.5-3.5L12 15l3.5-3.5" /></>,
} satisfies Record<string, ReactNode>;

export function AppIcon({ name, className }: { name: keyof typeof icons; className?: string }) {
  return (
    <svg className={["app-icon", className].filter(Boolean).join(" ")} width="24" height="24" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {icons[name]}
    </svg>
  );
}

export function BrandMark() {
  return <Image className="studio-brand" src="/meloday-wordmark.webp" alt="Meloday" width={142} height={39} unoptimized />;
}
