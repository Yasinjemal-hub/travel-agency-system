import { forwardRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** Password field with a show / hide toggle and an optional leading icon. */
export const PasswordInput = forwardRef<HTMLInputElement, ComponentProps<'input'> & { icon?: ReactNode }>(function PasswordInput({ className, icon, ...props }, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      {icon && <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground [&_svg]:size-4">{icon}</span>}
      <Input ref={ref} type={visible ? 'text' : 'password'} className={cn('pr-10', icon && 'pl-9', className)} {...props} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
});
