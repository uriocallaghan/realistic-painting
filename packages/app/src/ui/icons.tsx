/* Line icons on a 24×24 grid; stroke and size come from the surrounding CSS. */
const I = ({ children, label }: { children: React.ReactNode; label: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" data-icon={label}>
    {children}
  </svg>
);

export const Icons = {
  undo: () => (
    <I label="undo">
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </I>
  ),
  redo: () => (
    <I label="redo">
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </I>
  ),
  menu: () => (
    <I label="menu">
      <path d="M5 8h14M5 16h14" />
    </I>
  ),
  export: () => (
    <I label="export">
      <path d="M12 15V4" />
      <path d="M8 8l4-4 4 4" />
      <path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
    </I>
  ),
  drop: () => (
    <I label="load">
      <path d="M12 3.5s6 6.3 6 10.7a6 6 0 0 1-12 0c0-4.4 6-10.7 6-10.7z" />
    </I>
  ),
  size: () => (
    <I label="size">
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="12" r="2.5" />
    </I>
  ),
  light: () => (
    <I label="light">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
    </I>
  ),
  /** Palettes: a painter's palette with its thumb hole. */
  palette: () => (
    <I label="palette">
      <path d="M12 3.5c-5 0-8.5 3.6-8.5 8.2 0 4.5 3.6 8.8 8.4 8.8 1.6 0 2.3-.9 2.3-2 0-1.4-1.2-1.9-1.2-3.1 0-1 .8-1.6 1.9-1.6h2.2c2.4 0 3.4-1.6 3.4-3.6 0-3.8-3.8-6.7-8.5-6.7z" />
      <circle cx="8" cy="11" r="1.1" />
      <circle cx="11" cy="7.5" r="1.1" />
      <circle cx="15.3" cy="8.2" r="1.1" />
    </I>
  ),
  /** Light & surface: a lamp raking over ridged paint. */
  surface: () => (
    <I label="surface">
      <circle cx="17" cy="6.5" r="2.5" />
      <path d="M17 1.8v1M21.7 6.5h-1M20.3 3.2l-.7.7" />
      <path d="M2.5 19.5c2-3.5 3.5-5 5-5s2.5 3 4.5 3 2.5-4.5 4.5-4.5 3 3.5 5 6.5" />
      <path d="M2.5 21.5h19" />
    </I>
  ),
  depth: () => (
    <I label="depth">
      <path d="M3 18l5-8 3.5 4.5L15 8l6 10z" />
    </I>
  ),
  gloss: () => (
    <I label="gloss">
      <path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z" />
      <path d="M19 16.5c.2 1.3.9 2 2.2 2.2-1.3.2-2 .9-2.2 2.2-.2-1.3-.9-2-2.2-2.2 1.3-.2 2-.9 2.2-2.2z" />
    </I>
  ),
  shadow: () => (
    <I label="shadow">
      <circle cx="9" cy="10" r="5" />
      <path d="M12.5 13.5L19 20M13.8 9.8L21 17M10 14.8l5.5 5.7" />
    </I>
  ),
  occlusion: () => (
    <I label="occlusion">
      <path d="M3 18c3 0 4-9 9-9s6 9 9 9" />
      <path d="M8.5 18c1-2.5 2-4 3.5-4s2.5 1.5 3.5 4" />
    </I>
  ),
  weave: () => (
    <I label="weave">
      <path d="M4 7h16M4 12h16M4 17h16M7 4v16M12 4v16M17 4v16" />
    </I>
  ),
  elevation: () => (
    <I label="elevation">
      <path d="M3 20h18" />
      <path d="M5 20A14 14 0 0 1 17 8" />
      <circle cx="18.5" cy="6.5" r="2" />
    </I>
  ),
  lookStudio: () => (
    <I label="look-studio">
      <circle cx="7" cy="6.5" r="2.2" />
      <path d="M8.6 8.2L13 13" />
      <path d="M3 20c2.5-3 4-4.5 6-4.5s3 2 5 2 3.5-3 7-3" />
    </I>
  ),
  lookRaking: () => (
    <I label="look-raking">
      <circle cx="3.8" cy="13" r="2" />
      <path d="M6 13.5l5 1.5" />
      <path d="M3 20c2-2.5 3.5-4 5.5-4s3 2 5 2 3.5-3.5 7.5-3.5" />
      <path d="M13.5 18.5l2.5-1.2" />
    </I>
  ),
  lookWindow: () => (
    <I label="look-window">
      <rect x="8" y="2.5" width="8" height="8" rx="1" />
      <path d="M12 2.5v8M8 6.5h8" />
      <path d="M3 20c2.5-2.5 4-3.5 6-3.5s3 1.5 5 1.5 3.5-2.5 7-2.5" />
    </I>
  ),
  lookVarnish: () => (
    <I label="look-varnish">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M7 15l8-8M10 16l6-6" />
    </I>
  ),
  lookFlat: () => (
    <I label="look-flat">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M3.5 12h17" />
    </I>
  ),
  dry: () => (
    <I label="dry">
      <path d="M12 3.5s6 6.3 6 10.7a6 6 0 0 1-12 0c0-4.4 6-10.7 6-10.7z" />
      <path d="M9.5 14.5l2 2 3.5-4" />
    </I>
  ),
  fit: () => (
    <I label="fit">
      <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
    </I>
  ),
  trash: () => (
    <I label="trash">
      <path d="M5 7h14M10 11v6M14 11v6M6.5 7l1 12.5h9l1-12.5M9 7V4.5h6V7" />
    </I>
  ),
  close: () => (
    <I label="close">
      <path d="M7 7l10 10M17 7L7 17" />
    </I>
  ),
  plus: () => (
    <I label="plus">
      <path d="M12 6v12M6 12h12" />
    </I>
  ),
  check: () => (
    <I label="check">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </I>
  ),
  /** The app mark: a single loaded flat brush stroke. */
  mark: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true" data-icon="mark">
      <path
        d="M4 15.5c2.5-3.6 5.6-6.3 9.4-7.8 2.2-.9 4.4-1.2 6.6-.9-1.6 1.4-2.6 3-3.4 4.8-1.3 3-4.4 5.3-8.4 5.6-1.6.1-3 0-4.2-1.7z"
        fill="currentColor"
      />
    </svg>
  ),
};
