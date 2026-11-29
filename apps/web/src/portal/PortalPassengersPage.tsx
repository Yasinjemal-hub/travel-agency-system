import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { 
  Users, 
  Search, 
  ShieldCheck, 
  Calendar, 
  Globe, 
  UserCheck, 
  Plane, 
  Clock, 
  Sparkles 
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { portalFetch } from './portalApi';
import { PortalPassenger } from './portalTypes';
import { formatCalendarDate } from '@/lib/format';
import { EmptyState, ErrorState } from '@/components/app/States';

export default function PortalPassengersPage() {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedType, setSelectedType] = useState<string>('ALL');

  const { data: passengers, isLoading, error, refetch } = useQuery<PortalPassenger[]>({
    queryKey: ['portal', 'passengers'],
    queryFn: () => portalFetch<PortalPassenger[]>('/portal/passengers'),
  });

  const filteredPassengers = useMemo(() => {
    if (!passengers) return [];
    return passengers.filter((p) => {
      const matchSearch =
        p.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.nationality && p.nationality.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (p.lastBookingReference && p.lastBookingReference.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (p.passportMasked && p.passportMasked.toLowerCase().includes(searchTerm.toLowerCase()));

      const matchType =
        selectedType === 'ALL' ||
        p.passengerType.toUpperCase() === selectedType.toUpperCase();

      return matchSearch && matchType;
    });
  }, [passengers, searchTerm, selectedType]);

  const adultCount = passengers?.filter((p) => p.passengerType.toUpperCase() === 'ADULT').length || 0;
  const childCount = passengers?.filter((p) => p.passengerType.toUpperCase() === 'CHILD').length || 0;
  const infantCount = passengers?.filter((p) => p.passengerType.toUpperCase() === 'INFANT').length || 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#102A43]">Saved Passengers</h1>
          <p className="text-sm text-slate-500">
            Manage frequent traveler profiles for expedited flight bookings and ticketing.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-800 py-1 px-3">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            AES-256 Encrypted & Masked
          </Badge>
        </div>
      </div>

      {/* Info notice */}
      <div className="flex items-start gap-3 rounded-xl border border-sky-100 bg-gradient-to-r from-sky-50 to-blue-50/50 p-4 text-sm text-sky-900 shadow-sm">
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#1769AA]" />
        <div className="flex-1">
          <p className="font-semibold text-slate-800">Auto-saved Passenger Records</p>
          <p className="text-xs text-slate-600 mt-0.5">
            Traveler profiles are safely synchronized whenever you book a flight with your travel agent. Passport numbers are permanently masked for your privacy and security.
          </p>
        </div>
      </div>

      {/* Controls: Search and Filter Tabs */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Search traveler, nationality, passport..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9 bg-white border-slate-200 focus-visible:ring-[#1769AA]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 shadow-sm">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelectedType('ALL')}
            className={`text-xs px-3 h-8 ${selectedType === 'ALL' ? 'bg-[#102A43] text-white hover:bg-[#102A43]/90' : 'text-slate-600 hover:text-slate-900'}`}
          >
            All ({passengers?.length || 0})
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelectedType('ADULT')}
            className={`text-xs px-3 h-8 ${selectedType === 'ADULT' ? 'bg-[#102A43] text-white hover:bg-[#102A43]/90' : 'text-slate-600 hover:text-slate-900'}`}
          >
            Adults ({adultCount})
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelectedType('CHILD')}
            className={`text-xs px-3 h-8 ${selectedType === 'CHILD' ? 'bg-[#102A43] text-white hover:bg-[#102A43]/90' : 'text-slate-600 hover:text-slate-900'}`}
          >
            Children ({childCount})
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelectedType('INFANT')}
            className={`text-xs px-3 h-8 ${selectedType === 'INFANT' ? 'bg-[#102A43] text-white hover:bg-[#102A43]/90' : 'text-slate-600 hover:text-slate-900'}`}
          >
            Infants ({infantCount})
          </Button>
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-48 w-full rounded-xl bg-slate-200" />
          ))}
        </div>
      ) : error ? (
        <ErrorState title="Unable to load passenger records" error={error} onRetry={() => refetch()} />
      ) : filteredPassengers.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-sm">
          <EmptyState
            icon={<Users className="h-10 w-10 text-slate-400" />}
            title={searchTerm ? 'No matching travelers found' : 'No saved passengers yet'}
            description={
              searchTerm
                ? 'Try adjusting your search criteria or traveler type filters.'
                : 'Passengers added to your flights will automatically appear here for convenient future travel.'
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredPassengers.map((p) => {
            const isAdult = p.passengerType.toUpperCase() === 'ADULT';
            return (
              <div
                key={p.id}
                className="group relative flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-all hover:border-[#1769AA]/40 hover:shadow-md"
              >
                <div>
                  {/* Top Bar: Type badge and gender */}
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      className={`text-[11px] font-semibold tracking-wide uppercase ${
                        isAdult
                          ? 'bg-blue-50 text-[#1769AA] border-blue-200'
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                      }`}
                      variant="outline"
                    >
                      {p.passengerType}
                    </Badge>

                    {p.gender && (
                      <span className="text-xs text-slate-400 font-medium capitalize">
                        {p.gender.toLowerCase()}
                      </span>
                    )}
                  </div>

                  {/* Traveler Name */}
                  <div className="mt-3 flex items-start gap-2.5">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-slate-100 text-[#102A43] group-hover:bg-[#1769AA]/10 group-hover:text-[#1769AA] transition-colors">
                      <UserCheck className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h2 className="font-semibold text-slate-900 truncate text-base">
                        {p.fullName}
                      </h2>
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                        <Globe className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{p.nationality || 'Nationality not set'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Traveler Attributes */}
                  <div className="mt-4 space-y-2 rounded-lg bg-slate-50/70 p-3 text-xs text-slate-600">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1 text-slate-400">
                        <Calendar className="h-3.5 w-3.5" /> Date of Birth:
                      </span>
                      <span className="font-medium text-slate-800">
                        {p.dateOfBirth ? formatCalendarDate(p.dateOfBirth) : '—'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1 text-slate-400">
                        <ShieldCheck className="h-3.5 w-3.5" /> Passport:
                      </span>
                      <span className="font-mono font-medium text-slate-800">
                        {p.passportMasked || '••••••••'}
                      </span>
                    </div>

                    {p.passportExpiryDate && (
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1 text-slate-400">
                          <Clock className="h-3.5 w-3.5" /> Expires:
                        </span>
                        <span className="font-medium text-slate-800">
                          {formatCalendarDate(p.passportExpiryDate)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer: Last Booking */}
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span className="text-slate-400">Last traveled:</span>
                  {p.lastBookingReference ? (
                    <Link
                      to="/portal/bookings"
                      className="font-medium text-[#1769AA] hover:underline flex items-center gap-1"
                    >
                      <Plane className="h-3 w-3" />
                      {p.lastBookingReference}
                    </Link>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
