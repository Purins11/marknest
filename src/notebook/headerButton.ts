// The notebook's button in a Markdown view's header (main.ts adds it to every note shown).

/** The notebook button's name, in a Markdown view's header. */
export const NOTEBOOK_BUTTON = 'Marknest notebook';

/**
 * The note's highlights and thoughts counted on its notebook button in the view's header (phones and tablets,
 * where the notebook is a drawer away): a small number on the icon, none at 0, and in the button's name.
 */
export function showNotebookCount(button: HTMLElement, count: number): void {
  let badge = button.querySelector<HTMLElement>(':scope > .mn-action-count');
  if (count > 0) {
    if (!badge) {
      badge = button.ownerDocument.createElement('span');
      badge.className = 'mn-action-count';
      badge.setAttribute('aria-hidden', 'true');
      button.appendChild(badge);
    }
    badge.textContent = String(count);
  } else {
    badge?.remove();
  }
  button.setAttribute('aria-label', count > 0 ? `${NOTEBOOK_BUTTON} (${count})` : NOTEBOOK_BUTTON);
}
