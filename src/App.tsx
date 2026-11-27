import React from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LayoutShell } from './components/LayoutShell';
import { AuthModal } from './components/AuthModal';
import { HomePage } from './pages/HomePage';
import { ProductListingPage } from './pages/ProductListingPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { WishlistPage } from './pages/WishlistPage';
import { MaterialCalculatorPage } from './pages/MaterialCalculatorPage';
import { PdfCataloguePage } from './pages/PdfCataloguePage';
import { InstantQuotationPage } from './pages/InstantQuotationPage';
import { DesignCombinationsPage } from './pages/DesignCombinationsPage';
import { MyProjectsPage } from './pages/MyProjectsPage';
import { ProfilePage } from './pages/ProfilePage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';

function AppRouter() {
  const { currentPage } = useApp();

  switch (currentPage) {
    case 'products':
      return <ProductListingPage />;
    case 'product-detail':
      return <ProductDetailPage />;
    case 'wishlist':
      return <WishlistPage />;
    case 'calculator':
      return <MaterialCalculatorPage />;
    case 'catalogue-pdf':
      return <PdfCataloguePage />;
    case 'quotation':
      return <InstantQuotationPage />;
    case 'combinations':
      return <DesignCombinationsPage />;
    case 'projects':
      return <MyProjectsPage />;
    case 'profile':
      return <ProfilePage />;
    case 'admin':
      return <AdminDashboardPage />;
    case 'home':
    default:
      return <HomePage />;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <LayoutShell>
          <AppRouter />
        </LayoutShell>
        <AuthModal />
      </AppProvider>
    </ErrorBoundary>
  );
}
