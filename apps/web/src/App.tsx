import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Result, Button, Spin } from 'antd';
import { Link } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import LoginPage from './auth/LoginPage';
import ChangePasswordPage from './auth/ChangePasswordPage';
import AppLayout from './layout/AppLayout';
import CustomerListPage from './features/customers/CustomerListPage';
import CustomerFormPage from './features/customers/CustomerFormPage';
import CustomerDetailPage from './features/customers/CustomerDetailPage';
import ConversationsInboxPage from './features/conversations/ConversationsInboxPage';
import PortalRoutes from './portal/PortalPages';
import RegisterTelegramPage from './portal/RegisterTelegramPage';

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
      {/* Customer-facing: public registration link and the portal (own session, separate from staff) */}
      <Route path="/register/telegram/:token" element={<RegisterTelegramPage />} />
      <Route path="/portal/*" element={<PortalRoutes />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route path="/" element={<Navigate to="/customers" replace />} />
        <Route path="/change-password" element={<ChangePasswordPage />} />
        <Route path="/customers" element={<CustomerListPage />} />
        <Route path="/customers/new" element={<CustomerFormPage />} />
        <Route path="/customers/:id" element={<CustomerDetailPage />} />
        <Route path="/customers/:id/edit" element={<CustomerFormPage />} />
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
