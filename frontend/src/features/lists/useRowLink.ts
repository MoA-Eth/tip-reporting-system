import type { MouseEvent } from 'react';
import { useNavigate } from 'react-router';

/** Clicks on these keep their own behaviour inside a clickable row. */
const INTERACTIVE = 'a, button, input, select, textarea, label, [role="button"], [role="link"]';

/**
 * A whole table row that opens a page when clicked, for the mouse. The row's own link (e.g. the
 * reference) stays the keyboard and screen reader route, so the row needs no tab stop or role.
 * Clicks on links and buttons inside the row, and selecting text, are left alone; Ctrl/⌘-click
 * opens a new tab.
 */
export function useRowLink() {
  const navigate = useNavigate();
  return (to: string) => ({
    onClick: (event: MouseEvent<HTMLTableRowElement>) => {
      if (event.target instanceof Element && event.target.closest(INTERACTIVE)) return;
      if (window.getSelection()?.toString()) return;
      if (event.ctrlKey || event.metaKey) {
        window.open(to, '_blank', 'noopener');
        return;
      }
      void navigate(to);
    },
    className: 'cursor-pointer',
  });
}
