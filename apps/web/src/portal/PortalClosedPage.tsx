import { MessageCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { YasinLogo } from '@/components/brand/YasinLogo';

/** Shown for old portal and registration links while customers do not log in (SRS section 2). */
export default function PortalClosedPage() {
  return (
    <main className="grid min-h-svh place-items-center bg-background p-4">
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border bg-card p-8 text-center shadow-sm">
        <YasinLogo variant="color" size="lg" subtitle="slogan" />
        <MessageCircle className="size-8 text-primary" aria-hidden />
        <h1 className="text-xl font-semibold text-navy">You don&apos;t need an account</h1>
        <p className="text-muted-foreground">
          We send your trip updates through Telegram. To link your Telegram, ask your travel agent for your personal link.
        </p>
        <Button asChild>
          <Link to="/request">Ask for a flight price</Link>
        </Button>
      </div>
    </main>
  );
}
