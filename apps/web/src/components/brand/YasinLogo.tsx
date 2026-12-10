import { cn } from '@/lib/utils';

interface YasinLogoProps {
  className?: string;
  variant?: 'light' | 'dark' | 'color';
  subtitle?: 'slogan' | 'system' | 'portal' | 'none';
  size?: 'sm' | 'md' | 'lg' | 'xl';
  iconOnly?: boolean;
}

export function YasinLogoIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('size-10 shrink-0', className)}
    >
      <defs>
        <linearGradient id="yasinGradient" x1="10%" y1="90%" x2="90%" y2="10%">
          <stop offset="0%" stopColor="#0B56A4" />
          <stop offset="50%" stopColor="#1769AA" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
        <linearGradient id="yasinGradientLight" x1="10%" y1="90%" x2="90%" y2="10%">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#FFFFFF" />
        </linearGradient>
      </defs>

      {/* Outer dynamic swoosh / flight path */}
      <path
        d="M 18,65 C 10,48 18,28 36,18 C 54,8 74,15 82,28 C 84,31 82,34 78,33 C 71,31 56,26 42,32 C 28,38 23,52 24,64 C 24,67 21,68 18,65 Z"
        fill="url(#yasinGradient)"
      />

      {/* Inner lower accent trail */}
      <path
        d="M 28,75 C 22,71 18,65 19,58 C 22,66 28,71 36,73 C 44,75 52,73 59,68 C 55,73 47,77 38,77 C 34,77 31,76 28,75 Z"
        fill="#38BDF8"
      />

      {/* Sleek Ascending Passenger Jet Icon */}
      <path
        d="M 44,58 L 52,48 L 38,40 L 45,35 L 68,44 L 84,24 C 86,21 89,22 89,25 L 87,35 L 94,39 C 96,40 96,42 94,44 L 79,53 L 73,76 L 67,77 L 66,61 L 55,67 L 54,74 L 48,76 L 49,67 L 44,58 Z"
        fill="currentColor"
        className="text-[#1769AA] group-hover:text-sky-500 transition-colors"
      />
    </svg>
  );
}

export function YasinLogo({
  className,
  variant = 'color',
  subtitle = 'system',
  size = 'md',
  iconOnly = false,
}: YasinLogoProps) {
  const isLight = variant === 'light';

  const sizeClasses = {
    sm: { icon: 'size-7', text: 'text-sm', sub: 'text-[9px]' },
    md: { icon: 'size-9', text: 'text-base font-bold', sub: 'text-[11px]' },
    lg: { icon: 'size-11', text: 'text-xl font-extrabold', sub: 'text-xs' },
    xl: { icon: 'size-14', text: 'text-2xl font-black', sub: 'text-sm' },
  }[size];

  return (
    <div className={cn('flex items-center gap-2.5 select-none', className)}>
      <div className={cn(sizeClasses.icon, 'relative shrink-0 flex items-center justify-center')}>
        <svg
          viewBox="0 0 100 100"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-full h-full"
        >
          <path
            d="M 18,65 C 10,48 18,28 36,18 C 54,8 74,15 82,28 C 84,31 82,34 78,33 C 71,31 56,26 42,32 C 28,38 23,52 24,64 C 24,67 21,68 18,65 Z"
            fill={isLight ? '#38BDF8' : '#1769AA'}
          />
          <path
            d="M 28,75 C 22,71 18,65 19,58 C 22,66 28,71 36,73 C 44,75 52,73 59,68 C 55,73 47,77 38,77 C 34,77 31,76 28,75 Z"
            fill={isLight ? '#93C5FD' : '#0284C7'}
          />
          {/* Airplane */}
          <path
            d="M 46,56 L 53,47 L 39,40 L 45,35 L 68,44 L 84,24 C 86,21 89,22 89,25 L 87,35 L 94,39 C 96,40 96,42 94,44 L 79,53 L 73,76 L 67,77 L 66,61 L 55,67 L 54,74 L 48,76 L 49,67 L 46,56 Z"
            fill={isLight ? '#FFFFFF' : '#0B56A4'}
          />
        </svg>
      </div>

      {!iconOnly && (
        <div className="flex flex-col leading-tight">
          <div
            className={cn(
              sizeClasses.text,
              'tracking-tight font-extrabold flex items-center gap-1',
              isLight ? 'text-white' : 'text-[#102A43]',
            )}
          >
            <span>YASIN</span>
            <span className={isLight ? 'text-sky-300' : 'text-[#1769AA]'}>TRAVEL</span>
          </div>

          {subtitle === 'slogan' && (
            <span
              className={cn(
                sizeClasses.sub,
                'font-medium tracking-wide mt-0.5',
                isLight ? 'text-sky-200/90' : 'text-slate-500',
              )}
            >
              Explore • Book • Travel
            </span>
          )}

          {subtitle === 'system' && (
            <span
              className={cn(
                sizeClasses.sub,
                'font-medium tracking-tight mt-0.5',
                isLight ? 'text-slate-300' : 'text-slate-500',
              )}
            >
              Travel Agency Management System
            </span>
          )}

          {subtitle === 'portal' && (
            <span
              className={cn(
                sizeClasses.sub,
                'font-semibold uppercase tracking-wider mt-0.5',
                isLight ? 'text-sky-300' : 'text-[#1769AA]',
              )}
            >
              Customer Portal
            </span>
          )}
        </div>
      )}
    </div>
  );
}
export default YasinLogo;
