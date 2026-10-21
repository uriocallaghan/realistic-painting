/* Hand-drawn line icons. 24×24 viewBox, 1.6 stroke. */
const I = ({ children, label }: { children: React.ReactNode; label: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" data-icon={label}>
    {children}
  </svg>
);

export const Icons = {
  undo: () => (
    <I label="undo">
      <path d="M9 7H4v5" />
      <path d="M4 12a8 8 0 1 1 2.5 5.8" />
    </I>
  ),
  redo: () => (
    <I label="redo">
      <path d="M15 7h5v5" />
      <path d="M20 12a8 8 0 1 0-2.5 5.8" />
    </I>
  ),
  menu: () => (
    <I label="menu">
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </I>
  ),
  export: () => (
    <I label="export">
      <path d="M12 4v11" />
      <path d="M8 8l4-4 4 4" />
      <path d="M5 14v5h14v-5" />
    </I>
  ),
  brush: () => (
    <I label="brush">
      <path d="M4 20c2-1 3-3 3-5l9-9a2 2 0 0 1 3 3l-9 9c-2 0-4 1-6 2z" />
      <path d="M14 8l2 2" />
    </I>
  ),
  drop: () => (
    <I label="load">
      <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />
    </I>
  ),
  light: () => (
    <I label="light">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
    </I>
  ),
  clean: () => (
    <I label="clean">
      <path d="M6 14l6-10 6 10a6 6 0 0 1-12 0z" />
      <path d="M9 15c1 1 5 1 6 0" />
    </I>
  ),
  fit: () => (
    <I label="fit">
      <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
    </I>
  ),
  trash: () => (
    <I label="trash">
      <path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </I>
  ),
  close: () => (
    <I label="close">
      <path d="M6 6l12 12M18 6L6 18" />
    </I>
  ),
};
