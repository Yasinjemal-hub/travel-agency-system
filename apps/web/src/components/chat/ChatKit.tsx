import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { CreditCard, Hotel, LifeBuoy, MessageCircle, Plane, SendHorizontal, Stamp, Ticket, type LucideIcon } from 'lucide-react';
import { isoToEatParts } from '@/lib/format';
import { cn } from '@/lib/utils';

/* Shared look for the staff inbox and the customer portal chat. Presentation only: no data fetching here. */

export const TOPIC_ICONS: Record<string, LucideIcon> = {
  GENERAL_INQUIRY: MessageCircle,
  BOOKING: Ticket,
  PAYMENT: CreditCard,
  VISA: Stamp,
  FLIGHT: Plane,
  HOTEL: Hotel,
  SUPPORT: LifeBuoy,
};

/** Soft tinted tile behind a topic icon. */
const TOPIC_TILE: Record<string, string> = {
  GENERAL_INQUIRY: 'bg-sky-100 text-sky-700',
  BOOKING: 'bg-cyan-100 text-cyan-700',
  PAYMENT: 'bg-emerald-100 text-emerald-700',
  VISA: 'bg-violet-100 text-violet-700',
  FLIGHT: 'bg-indigo-100 text-indigo-700',
  HOTEL: 'bg-orange-100 text-orange-700',
  SUPPORT: 'bg-pink-100 text-pink-700',
};

export function TopicIcon({ topic, className }: { topic: string; className?: string }) {
  const Icon = TOPIC_ICONS[topic] ?? MessageCircle;
  return (
    <span className={cn('grid size-10 shrink-0 place-items-center rounded-2xl', TOPIC_TILE[topic] ?? TOPIC_TILE.GENERAL_INQUIRY, className)} aria-hidden>
      <Icon className="size-[1.15rem]" />
    </span>
  );
}

const AVATAR_TONES = ['from-sky-500 to-indigo-500', 'from-emerald-500 to-teal-500', 'from-orange-400 to-pink-500', 'from-violet-500 to-fuchsia-500', 'from-cyan-500 to-blue-600', 'from-amber-400 to-orange-500'];

export function initials(name: string | null | undefined) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '')).toUpperCase();
}

/** Gradient initials avatar; the colour is stable per name. */
export function ChatAvatar({ name, size = 'md', className, children }: { name: string | null | undefined; size?: 'sm' | 'md' | 'lg'; className?: string; children?: ReactNode }) {
  const key = name ?? '';
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return (
    <span
      aria-hidden
      className={cn(
        'relative grid shrink-0 place-items-center rounded-full bg-gradient-to-br font-semibold text-white shadow-sm',
        AVATAR_TONES[h % AVATAR_TONES.length],
        size === 'sm' ? 'size-7 text-[0.65rem]' : size === 'lg' ? 'size-12 text-base' : 'size-10 text-sm',
        className,
      )}
    >
      {children ?? initials(name)}
    </span>
  );
}

/** "14:05" for today, "Yesterday", or "12 Dec" (EAT calendar). */
export function relativeStamp(iso: string) {
  const { date, time } = isoToEatParts(iso);
  const today = isoToEatParts(new Date().toISOString()).date;
  const yesterday = isoToEatParts(new Date(Date.now() - 86_400_000).toISOString()).date;
  if (date === today) return time;
  if (date === yesterday) return 'Yesterday';
  return shortDate(date);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortDate(ymd: string, withYear = false) {
  const [y, m, d] = ymd.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? m}${withYear ? ` ${y}` : ''}`;
}

export function dayLabel(iso: string) {
  const { date } = isoToEatParts(iso);
  const today = isoToEatParts(new Date().toISOString()).date;
  const yesterday = isoToEatParts(new Date(Date.now() - 86_400_000).toISOString()).date;
  if (date === today) return 'Today';
  if (date === yesterday) return 'Yesterday';
  return shortDate(date, date.slice(0, 4) !== today.slice(0, 4));
}

export function DaySeparator({ label }: { label: string }) {
  return (
    <li role="separator" aria-label={label} className="sticky top-1 z-10 my-2 flex justify-center">
      <span className="rounded-full border border-white/60 bg-white/80 px-3 py-1 text-[0.7rem] font-semibold tracking-wide text-slate-500 uppercase shadow-sm backdrop-blur">{label}</span>
    </li>
  );
}

interface Groupable {
  senderType: string;
  createdAt: string;
  user?: { id: string } | null;
}

/** Per message: whether a day separator goes before it, and whether it starts / ends a run from the same sender. */
export function layoutMessages<T extends Groupable>(messages: T[]) {
  const same = (a: T | undefined, b: T | undefined) =>
    !!a &&
    !!b &&
    a.senderType === b.senderType &&
    (a.user?.id ?? null) === (b.user?.id ?? null) &&
    isoToEatParts(a.createdAt).date === isoToEatParts(b.createdAt).date &&
    Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()) < 5 * 60_000;
  return messages.map((m, i) => {
    const prev = messages[i - 1];
    const next = messages[i + 1];
    return {
      m,
      day: !prev || isoToEatParts(prev.createdAt).date !== isoToEatParts(m.createdAt).date ? dayLabel(m.createdAt) : null,
      first: !same(prev, m),
      last: !same(m, next),
    };
  });
}

/** Bubble shape: rounded, with the "tail" corner only on the last bubble of a run. */
export function bubbleClass(mine: boolean, first: boolean, last: boolean) {
  return cn(
    'max-w-[85%] px-4 py-2.5 text-[0.9rem] leading-relaxed break-words whitespace-pre-wrap sm:max-w-[72%] animate-in fade-in-0 slide-in-from-bottom-1 duration-200',
    'rounded-3xl',
    mine ? 'bg-gradient-to-br from-primary to-sky-600 text-white shadow-md shadow-sky-900/10' : 'border border-slate-200/80 bg-white text-slate-800 shadow-sm',
    mine ? [!first && 'rounded-tr-lg', !last && 'rounded-br-lg', last && 'rounded-br-md'] : [!first && 'rounded-tl-lg', !last && 'rounded-bl-lg', last && 'rounded-bl-md'],
  );
}

/** Subtle travel-themed backdrop for the message area (dotted flight path pattern). */
export const CHAT_BACKDROP =
  'bg-[radial-gradient(circle_at_1px_1px,rgb(148_163_184/0.18)_1px,transparent_0)] [background-size:22px_22px] bg-gradient-to-b from-slate-50 to-sky-50/40';

interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  pending: boolean;
  label: string;
  sendLabel: string;
  placeholder: string;
  maxLength?: number;
  footer?: ReactNode;
}

/**
 * Pill-shaped composer: grows with the text, Enter sends (Shift+Enter = new line; on touch screens Enter is a new line),
 * Ctrl/Cmd+Enter always sends. The round send button "takes off" when a message goes.
 */
export function Composer({ value, onChange, onSend, pending, label, sendLabel, placeholder, maxLength = 4000, footer }: ComposerProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [flights, setFlights] = useState(0);
  const coarse = useRef(false);
  useEffect(() => {
    coarse.current = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);

  const canSend = !!value.trim() && !pending;
  const fire = () => {
    if (!canSend) return;
    setFlights((n) => n + 1);
    onSend();
    ref.current?.focus();
  };

  return (
    <div className="border-t border-slate-200/70 bg-white/90 px-3 pt-3 pb-3 backdrop-blur sm:px-4">
      <div className="flex items-end gap-2 rounded-[1.6rem] border border-slate-200 bg-slate-50 p-1.5 pl-4 shadow-inner transition focus-within:border-sky-300 focus-within:bg-white focus-within:ring-4 focus-within:ring-sky-100">
        <textarea
          ref={ref}
          aria-label={label}
          rows={1}
          value={value}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="max-h-40 min-h-9 flex-1 resize-none bg-transparent py-2 text-[0.92rem] leading-6 outline-none placeholder:text-slate-400"
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            if (e.ctrlKey || e.metaKey || (!e.shiftKey && !coarse.current)) {
              e.preventDefault();
              fire();
            }
          }}
        />
        <button
          type="button"
          aria-label={sendLabel}
          title={`${sendLabel} (Enter)`}
          onClick={fire}
          disabled={!canSend}
          className={cn(
            'group relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-full text-white transition-all duration-200 outline-none',
            'bg-gradient-to-br from-sky-500 via-primary to-indigo-600 shadow-lg shadow-sky-500/30',
            'hover:scale-105 hover:shadow-xl hover:shadow-sky-500/40 focus-visible:ring-4 focus-visible:ring-sky-200 active:scale-95',
            'disabled:scale-100 disabled:cursor-not-allowed disabled:from-slate-300 disabled:via-slate-300 disabled:to-slate-400 disabled:shadow-none',
          )}
        >
          <span className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle_at_30%_25%,rgb(255_255_255/0.45),transparent_55%)]" />
          {/* The bubble already appears optimistically, so the plane stays (no spinner) and its take-off plays on click. */}
          <SendHorizontal
            key={flights}
            aria-hidden
            className={cn('relative size-5 -rotate-12 transition-[rotate,translate] duration-200 group-hover:translate-x-0.5 group-hover:-rotate-[20deg]', flights > 0 && 'animate-send-takeoff')}
          />
          {pending && <span className="sr-only">Sending…</span>}
        </button>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-3 px-2 text-[0.7rem] text-slate-400">
        <span className="min-w-0 truncate">{footer}</span>
        <span className="hidden shrink-0 sm:inline">
          <kbd className="font-sans font-semibold">Enter</kbd> to send · <kbd className="font-sans font-semibold">Shift+Enter</kbd> new line
        </span>
      </div>
    </div>
  );
}
