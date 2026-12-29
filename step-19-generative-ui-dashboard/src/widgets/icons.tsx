type WidgetIconName = "cart" | "chart" | "plus" | "user" | "box" | "document";

export function WidgetIcon({ name, size = 20 }: { name: WidgetIconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === "cart" ? <>
        <path d="M3 4h2l2.2 11.1a2 2 0 0 0 2 1.6h8.5a2 2 0 0 0 1.9-1.4L22 8H6" />
        <circle cx="10" cy="20" r="1" /><circle cx="18" cy="20" r="1" />
      </> : null}
      {name === "chart" ? <>
        <path d="M4 20V12h4v8M10 20V7h4v13M16 20V3h4v17M3 20h19" />
      </> : null}
      {name === "plus" ? <path d="M12 5v14M5 12h14" /> : null}
      {name === "user" ? <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2" />
        <circle cx="9.5" cy="7" r="4" />
        <path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </> : null}
      {name === "box" ? <>
        <path d="m12 3 9 5-9 5-9-5 9-5Z" />
        <path d="M3 8v9l9 5 9-5V8M12 13v9" />
      </> : null}
      {name === "document" ? <>
        <path d="M7 3h7l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
        <path d="M14 3v6h5M9 13h6M9 17h6" />
      </> : null}
    </svg>
  );
}
