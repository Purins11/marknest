// Marknest: practice mode's bar.
import { CloseIcon } from '../toolbar/icons';
import './practice.css';

export interface PracticeBarProps {
  /** How many text boxes and covers are covered, of how many. */
  hidden: number;
  total: number;
  onShowAll: () => void;
  onHideAll: () => void;
  onStop: () => void;
}

/**
 * Practice mode's small bar (Marknest; lib/practice.ts), at the top left of the reading column, in focus mode
 * too: that practice is on, how many answers are covered, Show all, Hide all, and × to stop.
 */
export function PracticeBar({ hidden, total, onShowAll, onHideAll, onStop }: PracticeBarProps) {
  const count = total === 0 ? 'Nothing to hide' : `${hidden} of ${total} hidden`;
  return (
    <div className="practice-bar" role="group" aria-label="Practice">
      <span className="practice-name">Practice</span>
      <span className="practice-count" aria-live="polite">
        {count}
      </span>
      <button type="button" className="practice-btn" disabled={hidden === 0} onClick={onShowAll}>
        Show all
      </button>
      <button type="button" className="practice-btn" disabled={hidden === total} onClick={onHideAll}>
        Hide all
      </button>
      <button type="button" className="practice-btn practice-stop" aria-label="Stop practice" title="Stop practice" onClick={onStop}>
        <CloseIcon />
      </button>
    </div>
  );
}
