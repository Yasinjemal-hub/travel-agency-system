import { ShieldX } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';

/** Shown when a role opens a page it may not use (the API would refuse the actions anyway). */
export default function Forbidden({ message = 'You do not have access to this page.' }: { message?: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
      <div className="grid size-14 place-items-center rounded-full bg-red-50 text-destructive">
        <ShieldX className="size-6" aria-hidden />
      </div>
      <h1 className="text-xl font-semibold text-navy">Not allowed</h1>
      <p className="text-muted-foreground">{message}</p>
      <Button asChild className="mt-2">
        <Link to="/customers">Back to customers</Link>
      </Button>
    </div>
  );
}
