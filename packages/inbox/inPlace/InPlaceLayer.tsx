/**
 * In-place answers in a message (packages/core/inbox-in-place.ts): the spots the agent patched glow softly in the
 * accent, and a hover, focus or press shows the question that asked for it and the change, before and after. Words
 * the person asked about and the agent has not answered yet carry a quiet dashed underline. Drawn over the body (rects
 * from locate.ts), so the Viewer's own text and highlights are never touched.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { diffWords } from 'diff';
import type { InboxMessagePatch, InboxMessageWire } from '@plannotator/core/inbox-types';
import { changedPart, locate, type LocatedRect } from './locate';

const NO_PATCHES: readonly InboxMessagePatch[] = [];

interface Spot {
  key: string;
  kind: 'patch' | 'asked';
  rects: LocatedRect[];
  patch?: InboxMessagePatch;
  question?: string;
  quote?: string;
}

/** A patch made in the last few seconds arrived while the person looks: it glows once. */
const FRESH_MS = 8_000;

function freshPatches(patches: readonly InboxMessagePatch[], now: number): ReadonlySet<string> {
  return new Set(patches.filter((p) => now - Date.parse(p.at) < FRESH_MS).map((p) => p.id));
}

export function InPlaceLayer({ bodyRef, message, asks, original, agent, onToggleOriginal }: {
  bodyRef: RefObject<HTMLDivElement | null>;
  message: InboxMessageWire;
  asks: readonly InboxMessageWire[];
  /** The message is drawn as first sent: no marks, only the way back. */
  original: boolean;
  agent: string;
  onToggleOriginal: () => void;
}) {
  const patches = message.patches ?? NO_PATCHES;
  // Read once per mount: the body mounts afresh with each patch (MessageBody).
  const [fresh] = useState(() => freshPatches(patches, Date.now()));
  const [spots, setSpots] = useState<Spot[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  // Leaving a mark closes its card after a moment, so the pointer can cross the gap into the card.
  const closing = useRef<number | null>(null);
  const keepOpen = (key: string | null) => {
    if (closing.current !== null) window.clearTimeout(closing.current);
    closing.current = null;
    if (key !== null) setOpen(key);
  };
  const closeSoon = () => {
    if (pinned) return;
    keepOpen(null);
    closing.current = window.setTimeout(() => setOpen(null), 160);
  };
  useEffect(() => () => keepOpen(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const measure = useCallback(() => {
    const root = bodyRef.current;
    if (!root || original) return setSpots([]);
    const next: Spot[] = [];
    for (const patch of patches) {
      const part = changedPart(patch.find, patch.replace) || patch.replace;
      const rects = locate(root, part, patch.replace);
      if (rects.length > 0) next.push({ key: patch.id, kind: 'patch', rects, patch, question: patch.question ?? undefined, quote: patch.quote ?? undefined });
    }
    for (const ask of asks) {
      const quote = ask.in_place_ask?.quote ?? '';
      const rects = locate(root, quote);
      if (rects.length > 0) next.push({ key: ask.id, kind: 'asked', rects, question: ask.in_place_ask?.question, quote });
    }
    setSpots(next);
  }, [bodyRef, patches, asks, original]);

  // After the Viewer drew the body; again when it reflows (width, pictures loading, a late diagram).
  useLayoutEffect(() => {
    measure();
    const late = window.setTimeout(measure, 250);
    return () => window.clearTimeout(late);
  }, [measure, message.body]);
  useEffect(() => {
    const root = bodyRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(root);
    return () => observer.disconnect();
  }, [bodyRef, measure]);

  useEffect(() => {
    if (!pinned) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !(event.target as Element | null)?.closest?.('[data-in-place-layer]')) {
        setPinned(false);
        setOpen(null);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [pinned]);

  const shown = spots.find((s) => s.key === open) ?? null;
  const edited = patches.length > 0;
  if (!edited && asks.length === 0) return null;

  return (
    <>
      <div className="ib-inplace-layer" data-in-place-layer="">
        {spots.map((spot) =>
          spot.rects.map((r, i) => (
            <span
              key={`${spot.key}-${i}`}
              className={`ib-inplace-mark ib-inplace-${spot.kind}${spot.patch && fresh.has(spot.patch.id) ? ' ib-inplace-fresh' : ''}${open === spot.key ? ' ib-inplace-on' : ''}`}
              style={{ left: r.left - 2, top: r.top, width: r.width + 4, height: r.height }}
              data-in-place-mark={spot.kind}
              tabIndex={i === 0 ? 0 : -1}
              role={i === 0 ? 'button' : undefined}
              aria-label={i === 0 ? (spot.kind === 'patch' ? `Answered in place: ${spot.question ?? 'edited'}` : `Asked: ${spot.question ?? ''}`) : undefined}
              onMouseEnter={() => !pinned && keepOpen(spot.key)}
              onMouseLeave={closeSoon}
              onFocus={() => setOpen(spot.key)}
              onBlur={() => !pinned && setOpen(null)}
              onClick={() => {
                setOpen(spot.key);
                setPinned(true);
              }}
            />
          )),
        )}
        {shown && <SpotCard spot={shown} agent={agent} onOriginal={onToggleOriginal} onEnter={() => keepOpen(shown.key)} onLeave={closeSoon} />}
      </div>
      {(edited || original) && (
        <div className="ib-inplace-foot" data-in-place-foot="">
          <span className="ib-inplace-dot" aria-hidden="true" />
          {original ? (
            <span>Showing the message as first sent.</span>
          ) : (
            <span>
              {agent} answered {patches.length === 1 ? 'a question' : `${patches.length} questions`} in place
            </span>
          )}
          <button type="button" className="ib-inplace-link" onClick={onToggleOriginal} data-in-place-original="">
            {original ? 'Show current' : 'Show original'}
          </button>
        </div>
      )}
    </>
  );
}

function SpotCard({ spot, agent, onOriginal, onEnter, onLeave }: { spot: Spot; agent: string; onOriginal: () => void; onEnter: () => void; onLeave: () => void }) {
  const last = spot.rects[spot.rects.length - 1]!;
  const first = spot.rects[0]!;
  const style = { left: Math.max(0, Math.min(first.left, last.left)), top: last.top + last.height + 6 };
  return (
    <div className="ib-inplace-card" style={style} role="dialog" aria-label={spot.kind === 'patch' ? 'In-place answer' : 'In-place question'} data-in-place-card={spot.kind} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      {spot.question && (
        <div className="ib-inplace-q">
          <span className="ib-inplace-who">You asked</span>
          <p>{spot.question}</p>
        </div>
      )}
      {spot.kind === 'asked' && <div className="ib-inplace-wait">{agent} is answering in place…</div>}
      {spot.patch && (
        <>
          <div className="ib-inplace-diff" aria-label="The change">
            {diffWords(spot.patch.find, spot.patch.replace).map((part, i) =>
              part.added ? <ins key={i}>{part.value}</ins> : part.removed ? <del key={i}>{part.value}</del> : <span key={i}>{part.value}</span>,
            )}
          </div>
          <div className="ib-inplace-cardfoot">
            <span>{agent} · {new Date(spot.patch.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
            <button type="button" className="ib-inplace-link" onClick={onOriginal}>Show original</button>
          </div>
        </>
      )}
    </div>
  );
}
