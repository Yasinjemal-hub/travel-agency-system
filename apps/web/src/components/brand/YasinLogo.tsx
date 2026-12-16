import { BRAND } from '@/lib/brand';
import { cn } from '@/lib/utils';

interface YasinLogoProps {
  className?: string;
  /** `light` is for dark backgrounds. */
  variant?: 'light' | 'dark' | 'color';
  subtitle?: 'slogan' | 'system' | 'portal' | 'none';
  size?: 'sm' | 'md' | 'lg' | 'xl';
  iconOnly?: boolean;
}

// The mark: a crescent (a circle of radius 38 less an offset one of 33) and a symmetric aircraft, drawn nose up and turned 45°.
// public/favicon.svg uses the same two shapes.
const ORBIT = 'M83.91 51.41A38 38 0 1 1 48.59 16.09A33 33 0 1 0 83.91 51.41Z';
const AIRCRAFT = 'M0-38C3-38 5-33 5-27V-11L30 8V14L5 7L3.8 21L11.5 27V31.5L0 28L-11.5 31.5V27L-3.8 21L-5 7L-30 14V8L-5-11V-27C-5-33-3-38 0-38Z';

// The name as outlines (Inter 800 and 500, OFL), 28 units high, so it looks the same whatever fonts a device has.
const YASIN = 'M11.29 28L11.29 17.85L0.88 0L8.66 0L13.06 8.59Q13.7 9.83 14.21 11.09Q14.71 12.35 15.24 14.02L14.06 14.02Q14.54 12.33 15.02 11.07Q15.5 9.81 16.12 8.59L20.31 0L28.06 0L17.89 17.85L17.89 28ZM27.42 28L36.76 0L45.65 0L55.27 28L47.83 28L43.94 15.77Q43 12.7 42.13 9.26Q41.25 5.81 40.37 2.1L41.85 2.1Q41.01 5.83 40.22 9.27Q39.43 12.72 38.55 15.77L34.79 28ZM33.77 22.04L33.77 16.97L48.94 16.97L48.94 22.04ZM69.01 28.38Q65.52 28.38 62.92 27.32Q60.33 26.27 58.88 24.13Q57.44 21.99 57.38 18.75L63.75 18.75Q63.85 20.11 64.49 21.03Q65.14 21.95 66.28 22.41Q67.42 22.87 68.94 22.87Q70.31 22.87 71.31 22.49Q72.3 22.12 72.84 21.44Q73.37 20.77 73.37 19.86Q73.37 19.06 72.88 18.49Q72.38 17.93 71.38 17.5Q70.39 17.06 68.84 16.72L65.88 16.03Q62.25 15.2 60.18 13.32Q58.11 11.44 58.11 8.29Q58.11 5.69 59.52 3.74Q60.93 1.79 63.39 0.7Q65.84 -0.38 69.01 -0.38Q72.26 -0.38 74.65 0.72Q77.04 1.82 78.35 3.79Q79.67 5.75 79.71 8.34L73.34 8.34Q73.2 6.82 72.1 5.98Q70.99 5.13 68.99 5.13Q67.68 5.13 66.78 5.48Q65.88 5.83 65.42 6.44Q64.97 7.05 64.97 7.84Q64.97 8.7 65.48 9.29Q65.99 9.88 66.93 10.28Q67.87 10.67 69.11 10.96L71.53 11.52Q73.56 11.95 75.15 12.69Q76.74 13.44 77.84 14.47Q78.94 15.5 79.51 16.86Q80.08 18.21 80.08 19.88Q80.08 22.53 78.76 24.44Q77.43 26.35 74.96 27.36Q72.49 28.38 69.01 28.38ZM90.95 0L90.95 28L84.31 28L84.31 0ZM96.01 28L96.01 0L103.3 0L111.12 12.65Q111.87 13.91 112.59 15.25Q113.32 16.59 114.03 18.23Q114.74 19.86 115.48 21.99L114.86 21.99Q114.74 20.45 114.62 18.57Q114.5 16.69 114.41 14.91Q114.31 13.14 114.31 11.91L114.31 0L121.11 0L121.11 28L113.8 28L106.64 16.41Q105.69 14.81 104.91 13.38Q104.13 11.95 103.35 10.28Q102.57 8.61 101.51 6.35L102.28 6.35Q102.42 8.36 102.54 10.27Q102.66 12.18 102.74 13.77Q102.81 15.35 102.81 16.41L102.81 28Z';
const TRAVEL = 'M134.69 3.68L134.69 0L156.43 0L156.43 3.68L147.73 3.68L147.73 28L143.42 28L143.42 3.68ZM161.92 28L161.92 0L171.95 0Q175.19 0 177.35 1.12Q179.51 2.24 180.58 4.23Q181.65 6.22 181.65 8.79Q181.65 11.39 180.57 13.33Q179.49 15.28 177.33 16.35Q175.17 17.42 171.92 17.42L164.38 17.42L164.38 13.76L171.5 13.76Q173.57 13.76 174.84 13.16Q176.11 12.57 176.71 11.46Q177.31 10.35 177.31 8.79Q177.31 7.22 176.71 6.07Q176.11 4.92 174.83 4.29Q173.55 3.66 171.47 3.66L166.2 3.66L166.2 28ZM177.84 28L171.05 15.35L175.81 15.35L182.7 28ZM185.41 28L195.37 0L200.64 0L210.78 28L206.14 28L200.69 12.42Q200.05 10.52 199.29 7.95Q198.53 5.37 197.53 1.77L198.4 1.77Q197.44 5.41 196.68 8.01Q195.92 10.62 195.34 12.42L190.06 28ZM190.81 20.61L190.81 17.04L205.37 17.04L205.37 20.61ZM220.77 28L210.64 0L215.26 0L220.71 15.58Q221.31 17.38 222.09 19.99Q222.87 22.61 223.87 26.16L222.98 26.16Q223.96 22.53 224.72 19.96Q225.48 17.38 226.07 15.58L231.37 0L236.01 0L226.01 28ZM240.77 28L240.77 0L258.39 0L258.39 3.68L245.05 3.68L245.05 12.03L257.43 12.03L257.43 15.69L245.05 15.69L245.05 24.32L258.51 24.32L258.51 28ZM264.67 28L264.67 0L268.96 0L268.96 24.32L281.64 24.32L281.64 28Z';

const COLORS = {
  light: { orbit: '#38BDF8', aircraft: '#FFFFFF', yasin: '#FFFFFF', travel: '#BAE6FD', subtitle: 'text-slate-300' },
  color: { orbit: '#1E88D2', aircraft: '#0B3A6B', yasin: '#0B3A6B', travel: '#1769AA', subtitle: 'text-slate-500' },
  dark: { orbit: '#102A43', aircraft: '#102A43', yasin: '#102A43', travel: '#102A43', subtitle: 'text-slate-600' },
};

const SIZES = {
  sm: { icon: 'size-7', name: 'h-2.5', sub: 'text-[10px]' },
  md: { icon: 'size-9', name: 'h-3', sub: 'text-[11px]' },
  lg: { icon: 'size-11', name: 'h-[15px]', sub: 'text-xs' },
  xl: { icon: 'size-14', name: 'h-[18px]', sub: 'text-sm' },
};

const SUBTITLES = { slogan: 'Explore, book, travel', system: 'Travel Agency Management System', portal: 'Customer portal', none: '' };

export function YasinLogo({ className, variant = 'color', subtitle = 'system', size = 'md', iconOnly = false }: YasinLogoProps) {
  const c = COLORS[variant];
  const s = SIZES[size];
  return (
    <div className={cn('flex items-center gap-2.5 select-none', className)}>
      <svg viewBox="4 8 88 88" className={cn(s.icon, 'shrink-0')} {...(iconOnly ? { role: 'img', 'aria-label': BRAND } : { 'aria-hidden': true })}>
        <path d={ORBIT} fill={c.orbit} />
        <path d={AIRCRAFT} transform="translate(57 43) rotate(45) scale(.95)" fill={c.aircraft} stroke={c.aircraft} strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      {!iconOnly && (
        <div className="flex flex-col items-start gap-1.5">
          <svg viewBox="0 -0.5 283 29" className={cn(s.name, 'w-auto')} role="img" aria-label={BRAND}>
            <path d={YASIN} fill={c.yasin} />
            <path d={TRAVEL} fill={c.travel} />
          </svg>
          {subtitle !== 'none' && <span className={cn(s.sub, c.subtitle, 'leading-none font-medium')}>{SUBTITLES[subtitle]}</span>}
        </div>
      )}
    </div>
  );
}
export default YasinLogo;
