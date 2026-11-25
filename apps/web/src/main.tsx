import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import App from './App';
import { AuthProvider } from './auth/AuthProvider';
import { antdTheme } from './theme/tokens';
import './index.css';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      // Never retry auth/validation/not-found style failures.
      retry: (count, err) => {
        const status = (err as { status?: number }).status ?? 0;
        return (status === 0 || status >= 500) && count < 2;
      },
    },
  },
});

// Not wrapped in <StrictMode>: its dev-only double mount would call the one-time-use
// refresh token twice on page load and log the user out.
ReactDOM.createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ConfigProvider theme={antdTheme}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ConfigProvider>
  </QueryClientProvider>,
);
