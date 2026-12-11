import React, { Suspense, lazy } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LayoutShell } from './components/LayoutShell';
import { AuthModal } from './components/AuthModal';
import { HomePage } from './pages/HomePage';

const ProductListingPage = lazy(() => import('./pages/ProductListingPage').then((m) => ({ default: m.ProductListingPage })));
const ProductDetailPage = lazy(() => import('./pages/ProductDetailPage').then((m) => ({ default: m.ProductDetailPage })));
const WishlistPage = lazy(() => import('./pages/WishlistPage').then((m) => ({ default: m.WishlistPage })));
const MaterialCalculatorPage = lazy(() => import('./pages/MaterialCalculatorPage').then((m) => ({ default: m.MaterialCalculatorPage })));
const PdfCataloguePage = lazy(() => import('./pages/PdfCataloguePage').then((m) => ({ default: m.PdfCataloguePage })));
const InstantQuotationPage = lazy(() => import('./pages/InstantQuotationPage').then((m) => ({ default: m.InstantQuotationPage })));
const DesignCombinationsPage = lazy(() => import('./pages/DesignCombinationsPage').then((m) => ({ default: m.DesignCombinationsPage })));
const MyProjectsPage = lazy(() => import('./pages/MyProjectsPage').then((m) => ({ default: m.MyProjectsPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })));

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
          <Suspense fallback={<div className="flex min-h-[50vh] items-center justify-center text-sm opacity-60">Loading…</div>}>
            <AppRouter />
          </Suspense>
        </LayoutShell>
        <AuthModal />
      </AppProvider>
    </ErrorBoundary>
  );
}
