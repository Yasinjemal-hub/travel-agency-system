import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Loader2, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Link } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import LoginPage from './auth/LoginPage';
import ChangePasswordPage from './auth/ChangePasswordPage';
import ProfilePage from './auth/ProfilePage';
import AppShell from './components/app/AppShell';
import CustomerListPage from './features/customers/CustomerListPage';
import CustomerFormPage from './features/customers/CustomerFormPage';
import CustomerDetailPage from './features/customers/CustomerDetailPage';
import TelegramContactsPage from './features/telegram-contacts/TelegramContactsPage';
import ConversationsInboxPage from './features/conversations/ConversationsInboxPage';
import InquiryListPage from './features/inquiries/InquiryListPage';
import InquiryFormPage from './features/inquiries/InquiryFormPage';
import InquiryDetailPage from './features/inquiries/InquiryDetailPage';
import SaleListPage from './features/sales/SaleListPage';
import SaleFormPage from './features/sales/SaleFormPage';
import SaleDetailPage from './features/sales/SaleDetailPage';
import SupportListPage from './features/support/SupportListPage';
import SupportFormPage from './features/support/SupportFormPage';
import SupportDetailPage from './features/support/SupportDetailPage';
import AnalyticsOverviewPage from './features/analytics/AnalyticsOverviewPage';
import FinancialAnalyticsPage from './features/analytics/FinancialAnalyticsPage';
import SalesPerformancePage from './features/analytics/SalesPerformancePage';
import CustomerReportsPage from './features/reports/CustomerReportsPage';
import InquiryReportsPage from './features/reports/InquiryReportsPage';
import MessagesPage from './features/messages/MessagesPage';
import StandardReportPage from './features/reports/StandardReportPage';
import SalesReportsPage from './features/reports/SalesReportsPage';
import PaymentReportsPage from './features/reports/PaymentReportsPage';
import RevenueReportsPage from './features/reports/RevenueReportsPage';
import AgentReportsPage from './features/reports/AgentReportsPage';
import AuditLogsPage from './features/audit/AuditLogsPage';
import StaffListPage from './features/staff/StaffListPage';
import StaffFormPage from './features/staff/StaffFormPage';
import StaffDetailPage from './features/staff/StaffDetailPage';
import DestinationListPage from './features/destinations/DestinationListPage';
import TemplatesPage from './features/admin/TemplatesPage';
import SettingsPage from './features/admin/SettingsPage';
import PortalRoutes from './portal/PortalPages';
import RegisterTelegramPage from './portal/RegisterTelegramPage';
import PortalClosedPage from './portal/PortalClosedPage';
import PublicInquiryPage from './website/PublicInquiryPage';
import TrackInquiryPage from './website/TrackInquiryPage';
import { PORTAL_ENABLED } from './lib/portal';

/** Design-system showcase, development builds only (tree-shaken from production). */
const ComponentsPage = import.meta.env.DEV ? lazy(() => import('./routes/dev/ComponentsPage')) : null;

function RequireAuth({ children }: { children: JSX.Element }) {
  const { status, user } = useAuth();
  const location = useLocation();
  if (status === 'loading') {
    return (
      <div role="status" aria-busy="true" className="fixed inset-0 grid place-items-center bg-background">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
          <span className="text-sm">Loading…</span>
        </div>
      </div>
    );
  }
  if (status === 'anonymous') {
    return <Navigate to="/login?tab=staff" replace state={{ from: location.pathname + location.search }} />;
  }
  // A temporary password must be replaced before anything else is usable (SRS USR-02).
  if (user?.mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      {ComponentsPage && (
        <Route path="/dev/components" element={<Suspense fallback={null}><ComponentsPage /></Suspense>} />
      )}
      {/* Website pages without an account (CR-001) */}
      <Route path="/request" element={<PublicInquiryPage />} />
      <Route path="/request/status" element={<TrackInquiryPage />} />
      {/* Customer-facing: registration link and portal (own session, separate from staff). Closed by default: customers never log in (SRS section 2) */}
      <Route path="/register/telegram/:token" element={PORTAL_ENABLED ? <RegisterTelegramPage /> : <PortalClosedPage />} />
      <Route path="/portal/*" element={PORTAL_ENABLED ? <PortalRoutes /> : <PortalClosedPage />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route path="/" element={<Navigate to="/analytics" replace />} />
        <Route path="/analytics" element={<AnalyticsOverviewPage />} />
        <Route path="/analytics/overview" element={<Navigate to="/analytics" replace />} />
        <Route path="/analytics/financial" element={<FinancialAnalyticsPage />} />
        <Route path="/analytics/sales-performance" element={<SalesPerformancePage />} />
        <Route path="/reports/customers" element={<CustomerReportsPage />} />
        <Route path="/reports/inquiries" element={<InquiryReportsPage />} />
        <Route path="/reports/sales" element={<SalesReportsPage />} />
        <Route path="/reports/payments" element={<PaymentReportsPage />} />
        <Route path="/reports/revenue" element={<RevenueReportsPage />} />
        <Route path="/reports/agents" element={<AgentReportsPage />} />
        <Route path="/reports/:reportKey" element={<StandardReportPage />} />
        <Route path="/messages" element={<MessagesPage />} />
        <Route path="/system/audit-logs" element={<AuditLogsPage />} />
        <Route path="/audit-logs" element={<Navigate to="/system/audit-logs" replace />} />
        <Route path="/change-password" element={<ChangePasswordPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/customers" element={<CustomerListPage />} />
        <Route path="/customers/new" element={<CustomerFormPage />} />
        <Route path="/customers/:id" element={<CustomerDetailPage />} />
        <Route path="/customers/:id/edit" element={<CustomerFormPage />} />
        <Route path="/inquiries" element={<InquiryListPage />} />
        <Route path="/inquiries/new" element={<InquiryFormPage />} />
        <Route path="/inquiries/:id" element={<InquiryDetailPage />} />
        <Route path="/inquiries/:id/edit" element={<InquiryFormPage />} />
        <Route path="/sales" element={<SaleListPage />} />
        <Route path="/sales/new" element={<SaleFormPage />} />
        <Route path="/sales/:id" element={<SaleDetailPage />} />
        <Route path="/support" element={<SupportListPage />} />
        <Route path="/support/new" element={<SupportFormPage />} />
        <Route path="/support/:id" element={<SupportDetailPage />} />
        <Route path="/telegram-contacts" element={<TelegramContactsPage />} />
        <Route path="/inbox" element={<ConversationsInboxPage />} />
        <Route path="/inbox/:id" element={<ConversationsInboxPage />} />
        <Route path="/staff" element={<StaffListPage />} />
        <Route path="/staff/new" element={<StaffFormPage />} />
        <Route path="/staff/:id" element={<StaffDetailPage />} />
        <Route path="/staff/:id/edit" element={<StaffFormPage />} />
        <Route path="/destinations" element={<DestinationListPage />} />
        <Route path="/admin/templates" element={<TemplatesPage />} />
        <Route path="/admin/settings" element={<SettingsPage />} />
        <Route
          path="*"
          element={
            <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
              <div className="grid size-14 place-items-center rounded-full bg-muted text-muted-foreground">
                <SearchX className="size-6" aria-hidden />
              </div>
              <h1 className="text-xl font-semibold text-navy">Page not found</h1>
              <p className="text-muted-foreground">The address may be mistyped, or the page has moved.</p>
              <Button asChild className="mt-2">
                <Link to="/customers">Back to customers</Link>
              </Button>
            </div>
          }
        />
      </Route>
    </Routes>
  );
}
