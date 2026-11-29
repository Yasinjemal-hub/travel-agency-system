import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Result, Button, Spin } from 'antd';
import { Link } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import LoginPage from './auth/LoginPage';
import ChangePasswordPage from './auth/ChangePasswordPage';
import ProfilePage from './auth/ProfilePage';
import AppShell from './components/app/AppShell';
import CustomerListPage from './features/customers/CustomerListPage';
import CustomerFormPage from './features/customers/CustomerFormPage';
import CustomerDetailPage from './features/customers/CustomerDetailPage';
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
import SalesReportsPage from './features/reports/SalesReportsPage';
import PaymentReportsPage from './features/reports/PaymentReportsPage';
import RevenueReportsPage from './features/reports/RevenueReportsPage';
import AgentReportsPage from './features/reports/AgentReportsPage';
import AuditLogsPage from './features/audit/AuditLogsPage';
import PortalRoutes from './portal/PortalPages';
import RegisterTelegramPage from './portal/RegisterTelegramPage';

/** Design-system showcase, development builds only (tree-shaken from production). */
const ComponentsPage = import.meta.env.DEV ? lazy(() => import('./routes/dev/ComponentsPage')) : null;

function RequireAuth({ children }: { children: JSX.Element }) {
  const { status, user } = useAuth();
  const location = useLocation();
  if (status === 'loading') {
    return <Spin size="large" fullscreen tip="Loading…" />;
  }
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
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
      {/* Customer-facing: public registration link and the portal (own session, separate from staff) */}
      <Route path="/register/telegram/:token" element={<RegisterTelegramPage />} />
      <Route path="/portal/*" element={<PortalRoutes />} />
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
        <Route path="/inbox" element={<ConversationsInboxPage />} />
        <Route path="/inbox/:id" element={<ConversationsInboxPage />} />
        <Route
          path="*"
          element={
            <Result
              status="404"
              title="Page not found"
              extra={
                <Link to="/customers">
                  <Button type="primary">Back to customers</Button>
                </Link>
              }
            />
          }
        />
      </Route>
    </Routes>
  );
}
