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

// The mark: an airplane climbing out of a circle. The circle is a crescent (radius 46 less an offset 40.5) that tapers to points
// either side of the nose. The airplane is drawn nose up, then turned 45°. The shapes never touch, so one colour works too.
// public/favicon.svg uses the same shapes.
const CIRCLE = 'M95.36 42.35A46 46 0 1 1 57.65 4.64A40.5 40.5 0 1 0 95.36 42.35Z';
const AIRPLANE = 'M0-50C3.2 -50 5.4 -42 5.4 -34L5.4 -18C5.4 -15.6 6.2 -13.8 8 -12.2L40 14.6C41.8 16.1 42.6 17.8 42.6 20L42.6 22.6L10 12C7.4 11.2 5.6 12.4 5.3 15L4.1 27C4 28.8 4.5 30 5.8 31L14 37.2C15 38 15.4 38.8 15.4 40L15.4 42.2L0 38L-15.4 42.2L-15.4 40C-15.4 38.8 -15 38 -14 37.2L-5.8 31C-4.5 30 -4 28.8 -4.1 27L-5.3 15C-5.6 12.4 -7.4 11.2 -10 12L-42.6 22.6L-42.6 20C-42.6 17.8 -41.8 16.1 -40 14.6L-8 -12.2C-6.2 -13.8 -5.4 -15.6 -5.4 -18L-5.4 -34C-5.4 -42 -3.2 -50 0 -50Z';
const AIRPLANE_POSITION = 'translate(57.07 42.93) rotate(45) scale(0.8)';

// The name as outlines (Outfit 600, OFL), 28 units high, so it looks the same whatever fonts a device has.
const NAME = 'M11.55 17.21L0.72 0L6.97 0L15.37 13.78L11.79 13.78L20.19 0L26.37 0L15.41 17.21ZM10.83 28L10.83 14.3L16.29 14.3L16.29 28ZM26.29 28L37.56 0L41.98 0L53.21 28L47.44 28L38.75 5.02L40.75 5.02L31.94 28ZM32.26 22.78L32.26 18.24L47.32 18.24L47.32 22.78ZM66.48 28.4Q63.09 28.4 60.68 27.24Q58.27 26.09 56.32 23.78L59.9 20.19Q61.14 21.83 62.77 22.72Q64.4 23.62 66.75 23.62Q68.86 23.62 70.12 22.78Q71.37 21.95 71.37 20.47Q71.37 19.2 70.66 18.4Q69.94 17.6 68.77 17.05Q67.59 16.49 66.18 16.03Q64.76 15.57 63.35 14.98Q61.93 14.38 60.76 13.48Q59.58 12.59 58.87 11.17Q58.15 9.76 58.15 7.61Q58.15 5.06 59.39 3.27Q60.62 1.47 62.77 0.52Q64.92 -0.44 67.63 -0.44Q70.5 -0.44 72.81 0.64Q75.12 1.71 76.59 3.43L73.01 7.01Q71.77 5.66 70.48 5.02Q69.18 4.38 67.55 4.38Q65.68 4.38 64.6 5.1Q63.53 5.82 63.53 7.17Q63.53 8.32 64.24 9.04Q64.96 9.76 66.14 10.28Q67.31 10.79 68.73 11.27Q70.14 11.75 71.55 12.35Q72.97 12.94 74.14 13.9Q75.32 14.86 76.03 16.35Q76.75 17.84 76.75 20.03Q76.75 23.94 74 26.17Q71.25 28.4 66.48 28.4ZM83.4 28L83.4 0L88.82 0L88.82 28ZM96.94 28L96.94 0L100.73 0L102.36 5.42L102.36 28ZM116.3 28L99.69 6.49L100.73 0L117.34 21.51ZM116.3 28L114.75 22.74L114.75 0L120.2 0L120.2 28ZM144.74 28L144.74 0.6L150.2 0.6L150.2 28ZM135.82 4.82L135.82 0L159.12 0L159.12 4.82ZM169.23 16.29L169.23 12.07L175.73 12.07Q177.72 12.07 178.81 11.05Q179.91 10.04 179.91 8.24Q179.91 6.61 178.81 5.52Q177.72 4.42 175.73 4.42L169.23 4.42L169.23 0L176.2 0Q178.91 0 180.96 1.06Q183.02 2.11 184.15 3.94Q185.29 5.78 185.29 8.17Q185.29 10.63 184.15 12.45Q183.02 14.26 180.94 15.27Q178.87 16.29 176.13 16.29ZM165.25 28L165.25 0L170.67 0L170.67 28ZM180.55 28L171.31 15.89L176.28 14.34L187.12 28ZM189.63 28L200.9 0L205.32 0L216.55 28L210.78 28L202.09 5.02L204.09 5.02L195.28 28ZM195.6 22.78L195.6 18.24L210.66 18.24L210.66 22.78ZM227.86 28L216.83 0L222.69 0L231.21 22.66L228.94 22.66L237.54 0L243.32 0L232.17 28ZM249.37 28L249.37 0L254.79 0L254.79 28ZM253.35 28L253.35 23.22L268.85 23.22L268.85 28ZM253.35 16.01L253.35 11.39L267.45 11.39L267.45 16.01ZM253.35 4.78L253.35 0L268.65 0L268.65 4.78ZM275.74 28L275.74 0L281.16 0L281.16 28ZM279.72 28L279.72 23.18L293.98 23.18L293.98 28Z';

const COLORS = {
  light: { circle: '#38BDF8', airplane: '#FFFFFF', name: '#FFFFFF', subtitle: 'text-slate-300' },
  color: { circle: '#1E9BE0', airplane: '#0B2D57', name: '#0B2D57', subtitle: 'text-slate-500' },
  dark: { circle: '#102A43', airplane: '#102A43', name: '#102A43', subtitle: 'text-slate-600' },
};

const SIZES = {
  sm: { icon: 'size-7', name: 'h-[11px]', sub: 'text-[10px]' },
  md: { icon: 'size-9', name: 'h-3.5', sub: 'text-[11px]' },
  lg: { icon: 'size-11', name: 'h-[19px]', sub: 'text-xs' },
  xl: { icon: 'size-14', name: 'h-[22px]', sub: 'text-sm' },
};

const SUBTITLES = { slogan: 'Explore, book, travel', system: 'Travel Agency Management System', portal: 'Customer portal', none: '' };

export function YasinLogo({ className, variant = 'color', subtitle = 'system', size = 'md', iconOnly = false }: YasinLogoProps) {
  const c = COLORS[variant];
  const s = SIZES[size];
  return (
    <div className={cn('flex items-center gap-2.5 select-none', className)}>
      <svg viewBox="2 2 96 96" className={cn(s.icon, 'shrink-0')} {...(iconOnly ? { role: 'img', 'aria-label': BRAND } : { 'aria-hidden': true })}>
        <path d={CIRCLE} fill={c.circle} />
        <path d={AIRPLANE} transform={AIRPLANE_POSITION} fill={c.airplane} />
      </svg>
      {!iconOnly && (
        <div className="flex flex-col items-start gap-1.5">
          <svg viewBox="0 -0.5 298 29" className={cn(s.name, 'w-auto')} role="img" aria-label={BRAND}>
            <path d={NAME} fill={c.name} />
          </svg>
          {subtitle !== 'none' && <span className={cn(s.sub, c.subtitle, 'leading-none font-medium')}>{SUBTITLES[subtitle]}</span>}
        </div>
      )}
    </div>
  );
}
export default YasinLogo;
