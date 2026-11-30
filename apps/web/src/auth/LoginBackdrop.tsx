import { useEffect, useState } from 'react';
import { Globe2, Handshake, Headphones, MapPin, ShieldCheck } from 'lucide-react';
import dubai from '@/assets/images/login/dubai.webp';
import cappadocia from '@/assets/images/login/cappadocia.webp';
import dolomites from '@/assets/images/login/dolomites.webp';
import halongBay from '@/assets/images/login/halong-bay.webp';
import { cn } from '@/lib/utils';

/** Destination photos (Unsplash licence: free for commercial use, no attribution required), 2560 px WebP. */
const SLIDES = [
  { src: dubai, place: 'Dubai, United Arab Emirates', position: 'object-[50%_40%]' },
  { src: cappadocia, place: 'Cappadocia, Türkiye', position: 'object-[50%_45%]' },
  { src: dolomites, place: 'Lago di Braies, Italy', position: 'object-[50%_55%]' },
  { src: halongBay, place: 'Hạ Long Bay, Vietnam', position: 'object-[50%_50%]' },
];
const SLIDE_MS = 7000;

const TRUST = [
  { icon: ShieldCheck, label: 'Secure booking' },
  { icon: Headphones, label: '24/7 support' },
  { icon: Globe2, label: 'Worldwide destinations' },
  { icon: Handshake, label: 'Trusted service' },
];

const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Full-screen destination slideshow behind the sign-in card. Photos cross-fade every 7 s with a slow zoom;
 * each photo is only requested just before it is shown. With "reduce motion" on, the first photo stays.
 */
export function LoginBackdrop() {
  const [index, setIndex] = useState(0);
  // Slides whose image may load: the current one and the next (so it is ready when its turn comes).
  const [ready, setReady] = useState<Set<number>>(() => new Set([0, 1]));

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % SLIDES.length), SLIDE_MS);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    setReady((r) => (r.has((index + 1) % SLIDES.length) ? r : new Set([...r, (index + 1) % SLIDES.length])));
  }, [index]);

  const current = SLIDES[index];

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 select-none overflow-hidden">
      {SLIDES.map((s, i) =>
        ready.has(i) ? (
          <img
            key={s.src}
            src={s.src}
            alt=""
            decoding="async"
            className={cn(
              'absolute inset-0 h-full w-full object-cover transition-[opacity,transform] ease-out motion-reduce:transition-none',
              s.position,
              i === index ? 'scale-[1.06] opacity-100 duration-[1400ms,8000ms]' : 'scale-100 opacity-0 duration-[1400ms,0ms]',
            )}
          />
        ) : null,
      )}

      {/* Brand-blue wash: keeps each photo's colour, lifts contrast for the white card and the text */}
      <div className="absolute inset-0 bg-[linear-gradient(160deg,rgba(8,36,72,0.62)_0%,rgba(8,36,72,0.18)_45%,rgba(4,20,42,0.72)_100%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(3,14,30,0.45)_100%)]" />

      {/* Tagline (large screens, top-left) */}
      <div className="absolute left-10 top-10 hidden max-w-sm text-white xl:block">
        <p className="text-[2rem] font-extrabold leading-tight tracking-tight drop-shadow-[0_2px_12px_rgba(0,0,0,0.35)]">
          Your Trusted
          <br />
          <span className="text-sky-300">Travel Partner</span>
        </p>
        <p className="mt-3 text-sm leading-relaxed text-white/85">Discover the world with us. Book your next adventure easily and securely.</p>
        <span className="mt-4 block h-0.5 w-16 rounded-full bg-sky-300/80" />
      </div>

      {/* Where this photo was taken + progress dots (large screens, bottom-left) */}
      <div className="absolute bottom-6 left-10 hidden items-center gap-4 lg:flex">
        <span key={current.place} className="inline-flex items-center gap-1.5 rounded-full bg-black/30 px-3 py-1.5 text-xs font-medium text-white ring-1 ring-white/20 backdrop-blur-md motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-700">
          <MapPin className="size-3.5 text-sky-300" />
          {current.place}
        </span>
        <span className="flex gap-1.5">
          {SLIDES.map((s, i) => (
            <span key={s.src} className={cn('h-1.5 rounded-full transition-all duration-500', i === index ? 'w-6 bg-white' : 'w-1.5 bg-white/45')} />
          ))}
        </span>
      </div>

      {/* Trust strip (bottom centre on tablets; bottom right on large screens, beside the caption) */}
      <ul className="absolute inset-x-0 bottom-6 hidden items-center justify-center gap-8 text-white/90 md:flex lg:inset-x-auto lg:right-10">
        {TRUST.map(({ icon: Icon, label }) => (
          <li key={label} className="flex items-center gap-2 text-xs font-medium tracking-wide drop-shadow">
            <Icon className="size-4 text-sky-300" />
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}
export default LoginBackdrop;
