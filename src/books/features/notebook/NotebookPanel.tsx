// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/notebook/NotebookPanel.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: a PDF highlight's part on the next page is in its text (fullQuote), and a PDF quote's lines
// are joined into paragraphs (displayQuote); import paths; the heading says Marknest, a back button where it covers the book (onBack), and a box's Copy image and Copy text; a Note's formulas are drawn
// (lib/MathText.tsx); in practice mode a text box is listed by its number, its text and name hidden while covered.
import { useContext, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { coarsePointer } from '../../lib/floating';
import { MathText } from '../../../lib/MathText';
import { boxCaptionOf, isImageBox } from '../../lib/boxes';
import { isTranslation, labelText, placeAt, thoughtLabel, thoughtWord } from '../../lib/labels';
import { boxOf, isBlankBox, parseLocation, sameSpot } from '../../model/location';
import { displayQuote, fullQuote } from '../../lib/quote';
import { COLORS, type Annotation, type Location, type Thought } from '../../model/types';
import { linkedFromText } from '../marginalia/backlinks';
import { useEditorOwner } from './editorOwners';
import { EntryMenu, type MenuItem } from './EntryMenu';
import { LabelField } from './LabelField';
import {
  buildNotebook,
  ENTRY_TYPES,
  linkForEntry,
  SHOW_ALL,
  type EntryType,
  type NotebookEntry,
  type NotebookFilter,
} from './notebookModel';
import { ThoughtEditor } from './ThoughtEditor';
import { ThoughtLabelView } from './ThoughtLabel';
import { NEW_THOUGHT_PLACEHOLDER, ThoughtSessionContext } from './thoughtSession';
import { thoughtMenuItems } from './thoughtMenu';
import { WritingSheetContext } from './sheetContext';
import { ExpandIcon } from './ExpandIcon';
import { quoteDrag } from './format';
import { ThoughtPreview } from './ThoughtPreview';
import { useInlineRename } from './useInlineRename';
import './notebook.css';
import { keyText } from '../../lib/keys';
import { answerName, hiddenAnswerName, type PracticeView } from '../../lib/practice';
import { TEXT_WORD } from '../../lib/textBoxes';

export interface NotebookPanelProps {
  annotations: Annotation[];
  thoughts: Thought[];
  currentLocation: Location | null;
  /** A thought that was just created and should receive keyboard focus. */
  focusThoughtId: string | null;
  onFocusHandled: () => void;
  onNavigate: (location: Location) => void;
  /** Resolves once the body is saved; rejects on failure so the editor retries. */
  onSaveThought: (id: string, body: string) => Promise<unknown>;
  onCopyLink: (url: string) => void;
  /** Marknest: a PDF box's picture to the clipboard. None: no Copy image. */
  onCopyBoxImage?: (annotation: Annotation) => void;
  /** Marknest: the text inside a PDF box to the clipboard (a box with text). None: no Copy text. */
  onCopyBoxText?: (annotation: Annotation) => void;
  onUnlinkThought: (thought: Thought, anchor: Annotation | null) => void;
  onDeleteThought: (thought: Thought) => void;
  onDeleteAnnotation: (annotation: Annotation) => void;
  /** A custom name for the thought; null restores the automatic label. */
  onRenameThought: (id: string, label: string | null) => void;
  /** Go to a thought where it is edited: scroll to its place and focus its margin note (Plan 4B). */
  onOpenThought?: (thought: Thought, location: Location) => void;
  /** The thought whose margin note has focus: marked here and kept in view. */
  activeThoughtId?: string | null;
  /** How many notes elsewhere (Obsidian: vault notes) link into the book; said in the header when any do. */
  linkedFrom?: number;
  /** Thoughts created moments ago: their entries pulse once, so the eye finds them. */
  fresh?: ReadonlySet<string>;
  /**
   * A PDF box shown as a picture: its image in the vault (a URL the page can load), or null while it has none
   * (it is named `p. N · Box` then). None (desktop): the caption only.
   */
  boxImage?: (a: Annotation) => { url: string; width: number } | null;
  /** Closes the notebook: its "Back to book" button, shown only where the notebook covers the page (notebook.css: a phone). */
  onBack?: () => void;
  /**
   * Practice mode (Marknest; lib/practice.ts): a text box is listed by its number, with no menu, no name and no
   * editor; its text only once it is shown on the page. Null or absent: as ever.
   */
  practice?: PracticeView | null;
  width: number;
}

type EntryActions = Pick<
  NotebookPanelProps,
  | 'onNavigate'
  | 'onSaveThought'
  | 'onCopyLink'
  | 'onUnlinkThought'
  | 'onDeleteThought'
  | 'onDeleteAnnotation'
  | 'onRenameThought'
  | 'onOpenThought'
  | 'boxImage'
  | 'onCopyBoxImage'
  | 'onCopyBoxText'
  | 'practice'
>;
type AnnotationEntryData = Extract<NotebookEntry, { kind: 'annotation' }>;
type ThoughtEntryData = Extract<NotebookEntry, { kind: 'thought' }>;

const TYPE_LABELS: Record<EntryType, string> = { highlight: 'Highlights', note: 'Notes', thought: 'Thoughts' };

const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

const toggled = <T,>(set: ReadonlySet<T>, v: T): Set<T> => {
  const next = new Set(set);
  if (next.has(v)) next.delete(v);
  else next.add(v);
  return next;
};

const entryKey = (e: NotebookEntry) => (e.kind === 'annotation' ? `a:${e.annotation.id}` : `t:${e.thought.id}`);

export function NotebookPanel(props: NotebookPanelProps) {
  const { annotations, thoughts, currentLocation, focusThoughtId, onFocusHandled, width, activeThoughtId = null, linkedFrom = 0, fresh } = props;
  const uid = useId();
  const [filter, setFilter] = useState<NotebookFilter>(SHOW_ALL);
  const groups = useMemo(() => buildNotebook(annotations, thoughts, filter), [annotations, thoughts, filter]);
  const showsThoughts = filter.types.has('thought');
  // Annotations on screen; a thought whose anchor is filtered out shows the anchor's quote instead.
  const shownAnnotations = useMemo(
    () => new Set(groups.flatMap((g) => g.entries.flatMap((e) => (e.kind === 'annotation' ? [e.annotation.id] : [])))),
    [groups],
  );

  // A thought that is about to be focused must not be filtered out.
  useEffect(() => {
    if (focusThoughtId && !showsThoughts) setFilter((f) => ({ ...f, types: toggled(f.types, 'thought') }));
  }, [focusThoughtId, showsThoughts]);

  // Editors focus themselves in their own effects, which run before this parent effect.
  useEffect(() => {
    if (focusThoughtId && showsThoughts && thoughts.some((t) => t.id === focusThoughtId)) onFocusHandled();
  }, [focusThoughtId, showsThoughts, thoughts, onFocusHandled]);

  const count = annotations.length + thoughts.length;
  const actions: EntryActions = props;

  return (
    <aside className="notebook" aria-label="Notebook" style={{ '--panel-width': `${width}px` } as CSSProperties}>
      <header className="notebook-bar">
        {props.onBack && (
          <button type="button" className="notebook-back" onClick={props.onBack}>
            <span aria-hidden="true">‹ </span>Back to book
          </button>
        )}
        <h2 className="notebook-title">Marknest</h2>
        <span className="notebook-count">{count === 1 ? '1 entry' : `${count} entries`}</span>
        {linkedFrom > 0 && (
          <span className="notebook-linked">
            <span aria-hidden="true">↩ </span>
            {linkedFromText(linkedFrom)}
          </span>
        )}
      </header>
      <div className="notebook-filters" role="group" aria-label="Filter entries">
        <span className="nb-chips">
          {ENTRY_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              className="nb-chip"
              aria-pressed={filter.types.has(t)}
              onClick={() => setFilter((f) => ({ ...f, types: toggled(f.types, t) }))}
            >
              {TYPE_LABELS[t]}
            </button>
          ))}
        </span>
        <span className="nb-swatches">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`nb-swatch nb-color-${c}`}
              aria-label={`Show ${c}`}
              aria-pressed={filter.colors.has(c)}
              onClick={() => setFilter((f) => ({ ...f, colors: toggled(f.colors, c) }))}
            />
          ))}
        </span>
      </div>
      <div className="notebook-scroll">
        {groups.length === 0 ? (
          <p className="notebook-empty">
            {count === 0
              ? coarsePointer(null)
                ? 'Highlights and thoughts for this book appear here. Select text and tap a colour or Thought, or tap + in the toolbar, to add one.'
                : keyText('Highlights and thoughts for this book appear here. Select text and press T, or press ⌘⇧M, to add a thought.')
              : 'Nothing matches these filters.'}
          </p>
        ) : (
          groups.map((g, i) => (
            <section key={g.key} className="nb-group" aria-labelledby={`${uid}-g${i}`}>
              <h3 id={`${uid}-g${i}`} className="nb-group-label">
                {g.label}
              </h3>
              <ul className="nb-entries">
                {g.entries.map((e) => {
                  const current = !!(e.location && currentLocation && sameSpot(e.location, currentLocation));
                  return e.kind === 'annotation' ? (
                    <AnnotationEntry key={entryKey(e)} entry={e} current={current} actions={actions} />
                  ) : (
                    <ThoughtEntry
                      key={entryKey(e)}
                      entry={e}
                      current={current}
                      focus={e.thought.id === focusThoughtId}
                      active={e.thought.id === activeThoughtId}
                      isNew={!!fresh?.has(e.thought.id)}
                      showAnchorQuote={!!e.anchor && !shownAnnotations.has(e.anchor.id)}
                      actions={actions}
                    />
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>
    </aside>
  );
}

function AnnotationEntry({ entry, current, actions }: { entry: AnnotationEntryData; current: boolean; actions: EntryActions }) {
  const { annotation: a, location } = entry;
  const kind = a.note ? 'note' : 'highlight';
  // An unanchored highlight has no entry location; its stored one still says which format it quotes.
  const asImage = isImageBox(a);
  const isBox = !!boxOf(parseLocation(a.location));
  const quote = asImage ? boxCaptionOf(a) : displayQuote(fullQuote(a), (location ?? parseLocation(a.location))?.kind, isBox);
  const shown = asImage ? <BoxPicture annotation={a} image={actions.boxImage?.(a) ?? null} /> : quote;
  const link = linkForEntry(entry);
  const items: MenuItem[] = [
    ...(link ? [{ label: 'Copy Link', onSelect: () => actions.onCopyLink(link) }] : []),
    ...(isBox && actions.onCopyBoxImage ? [{ label: 'Copy image', onSelect: () => actions.onCopyBoxImage?.(a) }] : []),
    ...(isBox && !isBlankBox(a) && actions.onCopyBoxText ? [{ label: 'Copy text', onSelect: () => actions.onCopyBoxText?.(a) }] : []),
    { label: a.note ? 'Delete Note' : 'Delete Highlight', onSelect: () => actions.onDeleteAnnotation(a), danger: true },
  ];
  // Dragged into a thought (or a note), it lands as a quote with a link back here.
  const drag = quoteDrag(quote, location && link ? { label: location.label, link } : null);
  return (
    <li className={cx('nb-entry nb-annotation', `nb-color-${a.color}`, current && 'is-current')}>
      {location ? (
        <button type="button" className="nb-quote" title={`Go to ${location.label}, or drag into a thought`} onClick={() => actions.onNavigate(location)} {...drag}>
          {shown}
        </button>
      ) : (
        <div className="nb-quote" {...drag}>
          {shown}
        </div>
      )}
      {a.note && (
        <p className="nb-note">
          <MathText text={a.note} />
        </p>
      )}
      <EntryMenu label={location ? `Actions for ${kind} on ${location.label}` : `Actions for unanchored ${kind}`} items={items} />
    </li>
  );
}

function ThoughtEntry({
  entry,
  current,
  focus,
  active,
  showAnchorQuote,
  actions,
  isNew = false,
}: {
  entry: ThoughtEntryData;
  current: boolean;
  focus: boolean;
  /** Created moments ago: it pulses once. */
  isNew?: boolean;
  /** Its margin note has focus. */
  active: boolean;
  showAnchorQuote: boolean;
  actions: EntryActions;
}) {
  const { thought, location, anchor } = entry;
  const link = linkForEntry(entry);
  const place = location ? placeAt(location, anchor) : null;
  const label = thoughtLabel(thought, place);
  // A saved translation is called one (fork), whatever its text became since.
  const word = thoughtWord(thought);
  const barRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  // Its margin note has focus: keep the entry in view here too.
  useEffect(() => {
    if (active) rowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);
  /** The thought's header: its "Go to thought" button, or a general thought's ⋯ button. */
  const entryHead = () => barRef.current?.querySelector<HTMLElement>('button.nb-thought-head, .nb-menu-btn');
  // After Enter or Escape, focus goes back to the thought's header.
  const { renaming, startRename, finishRename } = useInlineRename(thought, actions.onRenameThought, entryHead);
  const sheet = useContext(WritingSheetContext);
  const expand = sheet ? () => sheet.open(thought.id) : undefined;
  const items = thoughtMenuItems(thought, anchor, link, actions, startRename, expand);
  const editorLabel = location ? `${word} on ${location.label}` : `General ${word.toLowerCase()}`;
  // One editor per thought: while its margin note holds the editor, the notebook shows a preview.
  const owner = useEditorOwner(thought.id, 'notebook');
  const session = useContext(ThoughtSessionContext);
  // Practice mode (Marknest): a text box by its number only; its editor goes (what was written in it is saved).
  const answerNo = actions.practice?.number(thought.id) ?? null;
  if (actions.practice && answerNo !== null) {
    return <PracticeEntry thought={thought} location={location} number={answerNo} hidden={actions.practice.hidden(thought.id)} current={current} onNavigate={actions.onNavigate} />;
  }
  return (
    <li
      ref={rowRef}
      className={cx('nb-entry nb-thought', anchor && 'is-anchored', isTranslation(thought) && 'is-translation', current && 'is-current', active && 'is-active', isNew && 'is-pulse')}
      data-thought-id={thought.id}
    >
      <div className="nb-thought-bar" ref={barRef}>
        {renaming ? (
          <LabelField
            initial={thought.labelCustom?.trim() ?? ''}
            placeholder={labelText(thoughtLabel({ ...thought, labelCustom: null }, place)) || 'Name this thought'}
            onDone={finishRename}
          />
        ) : location ? (
          <button
            type="button"
            className="nb-thought-head"
            aria-label={`Go to ${word.toLowerCase()}: ${labelText(label) || location.label}`}
            title={labelText(label) || undefined}
            onClick={() => (actions.onOpenThought ? actions.onOpenThought(thought, location) : actions.onNavigate(location))}
          >
            {word}
            <ThoughtLabelView label={label} />
          </button>
        ) : (
          <span className="nb-thought-head" title={labelText(label) || undefined}>
            {word}
            <ThoughtLabelView label={label} />
          </span>
        )}
        {expand && (
          <button
            type="button"
            className="thought-expand"
            aria-label={`Open ${labelText(label) || 'thought'} in the writing sheet`}
            title={keyText('Writing sheet (⌘E)')}
            onClick={expand}
          >
            <ExpandIcon />
          </button>
        )}
        <EntryMenu
          label={location ? `Actions for thought on ${location.label}` : 'Actions for general thought'}
          items={items}
        />
      </div>
      {anchor && showAnchorQuote && (
        <p
          className={`nb-context nb-color-${anchor.color}`}
          {...quoteDrag(isImageBox(anchor) ? boxCaptionOf(anchor) : anchorQuote(anchor), location && link ? { label: location.label, link } : null)}
        >
          {isImageBox(anchor) ? <BoxPicture annotation={anchor} image={actions.boxImage?.(anchor) ?? null} /> : anchorQuote(anchor)}
        </p>
      )}
      {owner.editable ? (
        <div className="thought-editor-slot" onFocus={owner.onFocus} onBlur={owner.onBlur}>
          <ThoughtEditor
            initialBody={thought.body}
            label={editorLabel}
            autoFocus={focus}
            onSave={(body) => actions.onSaveThought(thought.id, body)}
            placeholder={session.isNew(thought.id) ? NEW_THOUGHT_PLACEHOLDER : undefined}
            // Esc hands focus back to the entry's name (the ⋯ button for a general thought), not the page.
            onEscape={() => session.finish({ id: thought.id, returnTo: entryHead() })}
            onFinish={() => session.finish()}
            onContent={() => session.wrote(thought.id)}
            readOnly={session.isRemoving(thought.id)}
            onExpand={expand}
          />
        </div>
      ) : owner.inSheet && expand ? (
        <ThoughtPreview body={thought.body} action="Open the writing sheet" onActivate={expand} />
      ) : (
        <ThoughtPreview
          body={thought.body}
          action="Write in the margin"
          onActivate={() => {
            if (location) actions.onOpenThought?.(thought, location);
          }}
        />
      )}
    </li>
  );
}

/**
 * A text box in practice mode (Marknest): `Text · Hidden answer 3`, which goes to the box, and its text only once
 * it is shown on the page. No menu, no name (a name may give the answer away), nothing to write in.
 */
function PracticeEntry({
  thought,
  location,
  number,
  hidden,
  current,
  onNavigate,
}: {
  thought: Thought;
  location: Location | null;
  number: number;
  hidden: boolean;
  current: boolean;
  onNavigate: (location: Location) => void;
}) {
  const name = hidden ? hiddenAnswerName(number) : answerName(number);
  const head = (
    <>
      {TEXT_WORD}
      <span className="thought-label">
        <span className="thought-label-custom">{name}</span>
      </span>
    </>
  );
  return (
    <li className={cx('nb-entry nb-thought is-practice', current && 'is-current')} data-thought-id={thought.id}>
      <div className="nb-thought-bar">
        {location ? (
          <button type="button" className="nb-thought-head" aria-label={`Go to ${name.toLowerCase()}`} title={name} onClick={() => onNavigate(location)}>
            {head}
          </button>
        ) : (
          <span className="nb-thought-head">{head}</span>
        )}
      </div>
      {!hidden && <p className="nb-practice-answer">{thought.body}</p>}
    </li>
  );
}

/** An image box in the list: its picture once the vault has it, else `p. N · Box`. */
function BoxPicture({ annotation, image }: { annotation: Annotation; image: { url: string; width: number } | null }) {
  const caption = boxCaptionOf(annotation);
  const [broken, setBroken] = useState<string | null>(null);
  if (!image || broken === image.url) return <span className="nb-box-caption">{caption}</span>;
  // As wide as the note shows it (an equation stays small), never wider than the entry.
  return (
    <img
      className="nb-box-img"
      src={image.url}
      alt={caption}
      style={{ width: image.width }}
      draggable={false}
      onError={() => setBroken(image.url)}
    />
  );
}

/** Marknest: a thought's highlight as its context line shows it, a PDF quote's lines joined (displayQuote). */
function anchorQuote(anchor: Annotation): string {
  const loc = parseLocation(anchor.location);
  return displayQuote(fullQuote(anchor), loc?.kind, !!boxOf(loc));
}
