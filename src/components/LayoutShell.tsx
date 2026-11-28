import React, { useMemo, useState } from 'react';
import {
  Blinds,
  BookOpen,
  Calculator,
  ChevronDown,
  FileText,
  FolderKanban,
  Grid2x2,
  Heart,
  Home,
  Layers,
  LayoutGrid,
  LogIn,
  MapPin,
  Menu,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Ruler,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { useApp } from '../context/AppContext';
import { t } from '../data/i18n';
import { SERVICE_LOCATIONS } from '../data/seedData';
import { AppPage, CalculatorMode } from '../types';
import { formatCurrency } from '../utils/materialCalculator';
import { ImageWithFallback } from './ImageWithFallback';
import { QuickPreviewModal } from './QuickPreviewModal';

interface LayoutShellProps {
  children: React.ReactNode;
}

export function LayoutShell({ children }: LayoutShellProps) {
  const {
    authUser,
    userProfile,
    userRole,
    setAuthModalOpen,
    currentPage,
    navigate,
    language,
    toggleLanguage,
    selectedLocation,
    setSelectedLocation,
    activeCalculatorMode,
    openCalculatorMode,
    wishlistIds,
    cart,
    products,
    categories,
    settings,
    isBagOpen,
    setIsBagOpen,
    isMenuOpen,
    setIsMenuOpen,
    updateCartQty,
    removeFromCart,
    submitBagEnquiry,
    setDraftQuoteItems,
    toast,
  } = useApp();

  const [enquiryName, setEnquiryName] = useState('');
  const [enquiryPhone, setEnquiryPhone] = useState('');
  const [enquiryError, setEnquiryError] = useState('');
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);

  const bagCount = useMemo(() => cart.reduce((sum, item) => sum + item.quantity, 0), [cart]);

  const bagDetails = useMemo(() => {
    return cart
      .map((item) => {
        const product = products.find((p) => p.id === item.productId);
        return product ? { ...item, product } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [cart, products]);

  const bagSubtotal = useMemo(
    () => bagDetails.reduce((sum, item) => sum + item.product.price * item.quantity, 0),
    [bagDetails]
  );

  const sidebarPrimaryNav: { id: AppPage; label: string; icon: React.ElementType }[] = [
    { id: 'home', label: t(language, 'navHome'), icon: Home },
    { id: 'products', label: t(language, 'navProducts'), icon: Grid2x2 },
    { id: 'calculator', label: 'Calculator', icon: Calculator },
    { id: 'catalogue-pdf', label: 'Catalogues', icon: BookOpen },
    { id: 'wishlist', label: language === 'hi' ? 'सहेजे गए' : 'Saved', icon: Heart },
    { id: 'profile', label: t(language, 'navProfile'), icon: User },
  ];

  const sidebarCalculatorsNav: { mode: CalculatorMode; label: string; icon: React.ElementType }[] = [
    { mode: 'wallpaper', label: 'Wallpaper Rolls', icon: Calculator },
    { mode: 'wpc-panels', label: 'WPC / PVC Panels', icon: LayoutGrid },
    { mode: 'uv-marble', label: 'UV Marble Sheets', icon: Layers },
    { mode: 'flooring', label: 'Flooring (Sq.ft / Box)', icon: Ruler },
    { mode: 'blinds', label: 'Window Blinds', icon: Blinds },
  ];

  const sidebarToolsNav: { id: AppPage; label: string; icon: React.ElementType }[] = [
    ...(FEATURE_FLAGS.advancedBilling
      ? [
          { id: 'quotation' as AppPage, label: t(language, 'toolQuotation'), icon: FileText },
          { id: 'combinations' as AppPage, label: t(language, 'toolCombinations'), icon: Layers },
          { id: 'projects' as AppPage, label: t(language, 'toolProjects'), icon: FolderKanban },
        ]
      : []),
  ];

  const handleBagSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!enquiryName.trim() || !enquiryPhone.trim()) {
      setEnquiryError('Please enter your name and phone number.');
      return;
    }
    setEnquiryError('');
    const created = submitBagEnquiry(enquiryName, enquiryPhone);
    setSubmittedRef(created.reference);
    setEnquiryName('');
    setEnquiryPhone('');
  };

  const handleConvertBagToQuotation = () => {
    setDraftQuoteItems(
      bagDetails.map((b) => ({
        productId: b.product.id,
        productCode: b.product.code,
        productName: b.product.name,
        unit: b.product.unit,
        unitPrice: b.product.price,
        quantity: b.quantity,
        selectedColor: b.selectedColor,
      }))
    );
    setIsBagOpen(false);
    navigate('quotation');
  };

  // Admin dashboard has its own dedicated workspace layout
  if (currentPage === 'admin') {
    return (
      <div className="min-h-screen bg-[#FAF8F2] text-[#292929]">
        {children}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-6 right-6 z-50 bg-[#292929] text-white text-xs font-medium px-4 py-3 rounded-xl shadow-lg"
          >
            {toast.text}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8F2] text-[#292929] flex">
      {/* Expandable / Collapsible Desktop Sidebar Navigation */}
      <aside
        aria-label="Primary navigation"
        className={`hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 bg-white border-r border-[#E8E2D8] z-30 no-print transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-64'
        }`}
      >
        <div
          className={`h-16 flex items-center border-b border-[#E8E2D8] ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-5'
          }`}
        >
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => navigate('home')}
              className="font-display text-lg font-bold tracking-tight text-[#292929] whitespace-nowrap cursor-pointer"
            >
              WALLDECOR<span className="text-[#C5A574]">99</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar navigation' : 'Collapse sidebar navigation'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[#292929]/65 hover:text-[#292929] hover:bg-[#FAF8F2] transition-colors cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4.5 h-4.5" />
            ) : (
              <PanelLeftClose className="w-4.5 h-4.5" />
            )}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          <nav className="space-y-1">
            {sidebarPrimaryNav.map((item) => {
              const Icon = item.icon;
              const active =
                currentPage === item.id ||
                (item.id === 'products' && currentPage === 'product-detail');
              return (
                <button
                  key={item.id}
                  type="button"
                  title={sidebarCollapsed ? item.label : undefined}
                  aria-label={item.label}
                  onClick={() =>
                    item.id === 'products'
                      ? navigate('products', { categoryId: 'all-products', query: '' })
                      : navigate(item.id)
                  }
                  className={`w-full flex items-center rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                    sidebarCollapsed ? 'justify-center py-2.5 px-2' : 'justify-between px-3 py-2.5'
                  } ${
                    active
                      ? 'bg-[#FAF8F2] text-[#292929] border border-[#E8E2D8]'
                      : 'text-[#292929]/68 hover:text-[#292929] hover:bg-[#FAF8F2]/60 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-3 whitespace-nowrap">
                    <Icon
                      className={`w-4.5 h-4.5 shrink-0 ${active ? 'text-[#C5A574]' : 'text-[#292929]/55'}`}
                      strokeWidth={active ? 2.1 : 1.75}
                    />
                    {!sidebarCollapsed && item.label}
                  </span>
                  {!sidebarCollapsed && item.id === 'wishlist' && wishlistIds.length > 0 && (
                    <span className="text-xs font-semibold text-[#8C6D3F] tabular-nums">
                      {wishlistIds.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {sidebarToolsNav.length > 0 && (
            <div>
              {!sidebarCollapsed && (
                <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#292929]/42">
                  {t(language, 'navTools')}
                </p>
              )}
              <nav className="space-y-1">
                {sidebarToolsNav.map((item) => {
                  const Icon = item.icon;
                  const active = currentPage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={sidebarCollapsed ? item.label : undefined}
                      aria-label={item.label}
                      onClick={() => navigate(item.id)}
                      className={`w-full flex items-center rounded-xl text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        sidebarCollapsed ? 'justify-center py-2.5 px-2' : 'gap-3 px-3 py-2'
                      } ${
                        active
                          ? 'bg-[#FAF8F2] text-[#292929] border border-[#E8E2D8]'
                          : 'text-[#292929]/68 hover:text-[#292929] hover:bg-[#FAF8F2]/60 border border-transparent'
                      }`}
                    >
                      <Icon
                        className={`w-4.5 h-4.5 shrink-0 ${
                          active ? 'text-[#C5A574]' : 'text-[#292929]/55'
                        }`}
                        strokeWidth={active ? 2.1 : 1.75}
                      />
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </nav>
            </div>
          )}

          <div>
            {!sidebarCollapsed && (
              <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#292929]/42">
                Calculators
              </p>
            )}
            <nav className="space-y-1">
              {sidebarCalculatorsNav.map((item) => {
                const Icon = item.icon;
                const active = currentPage === 'calculator' && activeCalculatorMode === item.mode;
                return (
                  <button
                    key={item.mode}
                    type="button"
                    title={sidebarCollapsed ? item.label : undefined}
                    aria-label={item.label}
                    onClick={() => openCalculatorMode(item.mode)}
                    className={`w-full flex items-center rounded-xl text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      sidebarCollapsed ? 'justify-center py-2.5 px-2' : 'gap-3 px-3 py-2'
                    } ${
                      active
                        ? 'bg-[#FAF8F2] text-[#292929] border border-[#E8E2D8]'
                        : 'text-[#292929]/68 hover:text-[#292929] hover:bg-[#FAF8F2]/60 border border-transparent'
                    }`}
                  >
                    <Icon
                      className={`w-4.5 h-4.5 shrink-0 ${
                        active ? 'text-[#C5A574]' : 'text-[#292929]/55'
                      }`}
                      strokeWidth={active ? 2.1 : 1.75}
                    />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="p-3 border-t border-[#E8E2D8]">
          <button
            type="button"
            title={sidebarCollapsed ? t(language, 'navAdmin') : undefined}
            aria-label={t(language, 'navAdmin')}
            onClick={() => navigate('admin')}
            className={`w-full flex items-center rounded-xl text-sm font-medium text-[#292929] bg-[#FAF8F2] border border-[#E8E2D8] hover:bg-[#EDE6DB] transition-colors cursor-pointer ${
              sidebarCollapsed ? 'justify-center py-2.5 px-2' : 'gap-3 px-3 py-2.5'
            }`}
          >
            <ShieldCheck className="w-4.5 h-4.5 text-[#8C6D3F] shrink-0" />
            {!sidebarCollapsed && <span>{t(language, 'navAdmin')}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-200 ${
          sidebarCollapsed ? 'lg:pl-[76px]' : 'lg:pl-64'
        }`}
      >
        {/* Top Header — WALLDECOR99 logo, location selector, EN/HI, wishlist, shopping bag */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-[#FAF8F2]/94 backdrop-blur-md border-b border-[#E8E2D8] px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 no-print">
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-h-[42px] min-w-[40px] -ml-1 flex items-center justify-center rounded-xl text-[#292929] hover:bg-[#EDE6DB]/60 transition-colors cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => navigate('home')}
              className={`${
                sidebarCollapsed ? 'lg:inline-flex' : 'lg:hidden'
              } font-display text-[15px] sm:text-lg font-bold tracking-tight text-[#292929] whitespace-nowrap cursor-pointer shrink-0`}
            >
              WALLDECOR<span className="text-[#C5A574]">99</span>
            </button>

            {/* Location Selector */}
            <div className="relative min-w-0">
              <button
                type="button"
                onClick={() => setLocationOpen((o) => !o)}
                aria-expanded={locationOpen}
                aria-label={`Select delivery location, currently ${selectedLocation}`}
                className="inline-flex items-center gap-1 sm:gap-1.5 h-8 sm:h-9 px-1.5 sm:px-3 rounded-xl bg-white border border-[#E8E2D8] hover:border-[#C5A574] text-[11px] sm:text-xs font-medium text-[#292929] transition-colors cursor-pointer max-w-[86px] min-[390px]:max-w-[106px] sm:max-w-none"
              >
                <MapPin className="w-3.5 h-3.5 text-[#C5A574] shrink-0" />
                <span className="truncate">{selectedLocation}</span>
                <ChevronDown className="w-3 h-3 text-[#292929]/50 shrink-0" />
              </button>

              {locationOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setLocationOpen(false)}
                    aria-hidden="true"
                  />
                  <div
                    role="listbox"
                    aria-label="Choose city"
                    className="absolute left-0 mt-1.5 w-48 bg-white rounded-2xl border border-[#E8E2D8] shadow-[0_12px_32px_rgba(41,41,41,0.10)] py-1.5 z-40"
                  >
                    <p className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#292929]/45">
                      Showroom & Delivery City
                    </p>
                    {SERVICE_LOCATIONS.map((city) => (
                      <button
                        key={city}
                        type="button"
                        onClick={() => {
                          setSelectedLocation(city);
                          setLocationOpen(false);
                        }}
                        className={`w-full text-left px-3 py-2 text-xs font-medium transition-colors cursor-pointer flex items-center justify-between ${
                          selectedLocation === city
                            ? 'bg-[#FAF8F2] text-[#8C6D3F] font-semibold'
                            : 'text-[#292929] hover:bg-[#FAF8F2]'
                        }`}
                      >
                        <span>{city}</span>
                        {selectedLocation === city && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#C5A574]" />
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Account / Sign In Trigger */}
            {authUser ? (
              <button
                type="button"
                onClick={() => navigate('profile')}
                aria-label="Open account profile"
                className="hidden md:inline-flex items-center gap-2 min-h-[38px] px-3 rounded-xl bg-white border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-medium text-[#292929] transition-colors cursor-pointer max-w-[160px]"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0" />
                <span className="truncate">
                  {userProfile?.displayName || authUser.displayName || 'Account'}
                </span>
                {userRole !== 'customer' && (
                  <span className="text-[10px] font-semibold uppercase text-[#8C6D3F] shrink-0">
                    {userRole === 'super_admin' ? 'Admin' : 'Staff'}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                aria-label="Sign in to WALLDECOR99"
                className="hidden sm:inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-white border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] transition-colors whitespace-nowrap cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 text-[#8C6D3F]" />
                <span>Sign In</span>
              </button>
            )}

            {/* EN / HI Language Switch (sm+ header; available in mobile drawer on narrow screens) */}
            <button
              type="button"
              onClick={toggleLanguage}
              aria-label={`Switch language to ${language === 'en' ? 'Hindi' : 'English'}`}
              className="hidden sm:inline-flex items-center min-h-[38px] px-3 rounded-xl bg-white border border-[#E8E2D8] text-xs font-semibold text-[#292929] hover:border-[#C5A574] transition-colors whitespace-nowrap cursor-pointer"
            >
              <span className={language === 'en' ? 'text-[#292929]' : 'text-[#292929]/45'}>EN</span>
              <span className="mx-1 text-[#292929]/30">/</span>
              <span className={language === 'hi' ? 'text-[#8C6D3F]' : 'text-[#292929]/45'}>हिं</span>
            </button>

            {/* Wishlist Header Icon */}
            <button
              type="button"
              onClick={() => navigate('wishlist')}
              aria-label={`Wishlist (${wishlistIds.length} items)`}
              className="relative min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl bg-white border border-[#E8E2D8] flex items-center justify-center text-[#292929] hover:border-[#C5A574] transition-colors cursor-pointer"
            >
              <Heart
                className={`w-4 h-4 sm:w-4.5 sm:h-4.5 ${
                  currentPage === 'wishlist' ? 'fill-[#C5A574] text-[#C5A574]' : ''
                }`}
              />
              {wishlistIds.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#C5A574] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                  {wishlistIds.length}
                </span>
              )}
            </button>

            {/* Shopping Bag Header Icon (shown when advanced billing or online payments are enabled) */}
            {(FEATURE_FLAGS.advancedBilling || FEATURE_FLAGS.onlinePayments) && (
              <button
                type="button"
                onClick={() => {
                  setSubmittedRef(null);
                  setIsBagOpen(true);
                }}
                aria-label={`Shopping bag (${bagCount} items)`}
                className="relative min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl bg-white border border-[#E8E2D8] flex items-center justify-center text-[#292929] hover:border-[#C5A574] transition-colors cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                {bagCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#292929] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                    {bagCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </header>

        {/* Main View Area */}
        <main className="flex-1 w-full max-w-[1320px] mx-auto px-3.5 sm:px-6 lg:px-8 pt-3.5 sm:pt-5 pb-24 lg:pb-12">
          {children}
        </main>

        {/* Quiet Footer */}
        <footer className="hidden lg:block border-t border-[#E8E2D8] px-8 py-6 text-xs text-[#292929]/55 no-print">
          <div className="max-w-[1320px] mx-auto flex flex-wrap items-center justify-between gap-4">
            <p>
              WALLDECOR99 · {t(language, 'tagline')} · Serving {selectedLocation} & Pan-India ·{' '}
              {t(language, 'sampleDataNotice')}
            </p>
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={() => navigate('catalogue-pdf')}
                className="hover:text-[#292929] transition-colors cursor-pointer"
              >
                Digital Catalogues
              </button>
              <button
                type="button"
                onClick={() => navigate('calculator')}
                className="hover:text-[#292929] transition-colors cursor-pointer"
              >
                Smart Material Calculator
              </button>
              {FEATURE_FLAGS.advancedBilling && (
                <button
                  type="button"
                  onClick={() => navigate('quotation')}
                  className="hover:text-[#292929] transition-colors cursor-pointer"
                >
                  {t(language, 'toolQuotation')}
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate('admin')}
                className="hover:text-[#292929] transition-colors cursor-pointer"
              >
                {t(language, 'navAdmin')}
              </button>
            </div>
          </div>
        </footer>
      </div>

      {/* Fixed 5-Tab Mobile Bottom Navigation Bar: Home, Products, Calculator, Catalogues, Saved */}
      {currentPage !== 'product-detail' && (
        <nav
          aria-label="Mobile bottom navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/96 backdrop-blur-md border-t border-[#E8E2D8] pb-safe no-print"
        >
          <div className="grid grid-cols-5 items-center h-[62px] max-w-lg mx-auto px-0.5">
            {[
              {
                id: 'home' as const,
                label: t(language, 'navHome'),
                icon: Home,
                active: currentPage === 'home',
                onClick: () => navigate('home'),
              },
              {
                id: 'products' as const,
                label: t(language, 'navProducts'),
                icon: Grid2x2,
                active: currentPage === 'products',
                onClick: () => navigate('products', { categoryId: 'all-products', query: '' }),
              },
              {
                id: 'calculator' as const,
                label: language === 'hi' ? 'कैलकुलेटर' : 'Calculator',
                icon: Calculator,
                active: currentPage === 'calculator',
                onClick: () => navigate('calculator'),
              },
              {
                id: 'catalogue-pdf' as const,
                label: language === 'hi' ? 'कैटलॉग' : 'Catalogues',
                icon: BookOpen,
                active: currentPage === 'catalogue-pdf',
                onClick: () => navigate('catalogue-pdf'),
              },
              {
                id: 'wishlist' as const,
                label: language === 'hi' ? 'सहेजे गए' : 'Saved',
                icon: Heart,
                active: currentPage === 'wishlist',
                onClick: () => navigate('wishlist'),
              },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={tab.onClick}
                  aria-current={tab.active ? 'page' : undefined}
                  className={`relative flex flex-col items-center justify-center min-h-[48px] gap-1 px-0.5 transition-colors cursor-pointer ${
                    tab.active ? 'text-[#C5A574]' : 'text-[#292929]/55'
                  }`}
                >
                  {tab.active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-0.5 rounded-full bg-[#C5A574]"
                    />
                  )}
                  <span className="relative">
                    <Icon
                      className={`w-[19px] h-[19px] ${
                        tab.id === 'wishlist' && tab.active ? 'fill-[#C5A574]' : ''
                      }`}
                      strokeWidth={tab.active ? 2.1 : 1.65}
                    />
                    {tab.id === 'wishlist' && wishlistIds.length > 0 && (
                      <span className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#C5A574] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                        {wishlistIds.length}
                      </span>
                    )}
                  </span>
                  <span
                    className={`text-[10px] leading-none truncate max-w-full ${
                      tab.active ? 'font-semibold text-[#8C6D3F]' : 'font-medium'
                    }`}
                  >
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Slide-Over Mobile Hamburger Menu Drawer */}
      {isMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#292929]/45 backdrop-blur-xs flex"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          onClick={() => setIsMenuOpen(false)}
        >
          <div
            className="w-[84%] max-w-xs bg-white h-full shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-5 flex items-center justify-between border-b border-[#E8E2D8] gap-2">
              <span className="font-display text-base font-bold text-[#292929]">
                WALLDECOR<span className="text-[#C5A574]">99</span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleLanguage}
                  aria-label={`Switch language to ${language === 'en' ? 'Hindi' : 'English'}`}
                  className="h-9 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs font-semibold text-[#292929] whitespace-nowrap cursor-pointer"
                >
                  <span className={language === 'en' ? 'text-[#292929]' : 'text-[#292929]/45'}>EN</span>
                  <span className="mx-1 text-[#292929]/30">/</span>
                  <span className={language === 'hi' ? 'text-[#8C6D3F]' : 'text-[#292929]/45'}>हिं</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="w-10 h-10 rounded-xl flex items-center justify-center text-[#292929]/70 hover:bg-[#FAF8F2] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Mobile Account / Sign In Card */}
              <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3">
                {authUser ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      navigate('profile');
                    }}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#292929] truncate">
                        {userProfile?.displayName || authUser.displayName || authUser.email}
                      </p>
                      <p className="text-[11px] text-[#292929]/55 truncate">
                        {userRole === 'super_admin'
                          ? 'Super Admin'
                          : userRole === 'staff'
                            ? 'Staff Account'
                            : 'Cloud-Synced Account'}
                      </p>
                    </div>
                    <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      setAuthModalOpen(true);
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-[#292929] text-white text-xs font-semibold hover:bg-[#3d3d3d] transition-colors cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5 text-[#C5A574]" />
                    Sign In / Create Account
                  </button>
                )}
              </div>

              {sidebarToolsNav.length > 0 && (
                <div>
                  <p className="px-2 mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#292929]/45">
                    {t(language, 'navTools')}
                  </p>
                  <div className="space-y-1">
                    {sidebarToolsNav.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => navigate(item.id)}
                          className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium text-[#292929] hover:bg-[#FAF8F2] transition-colors"
                        >
                          <Icon className="w-4 h-4 text-[#C5A574]" />
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <p className="px-2 mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#292929]/45">
                  Material Calculators
                </p>
                <div className="space-y-1">
                  {sidebarCalculatorsNav.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.mode}
                        type="button"
                        onClick={() => openCalculatorMode(item.mode)}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium text-[#292929] hover:bg-[#FAF8F2] transition-colors"
                      >
                        <Icon className="w-4 h-4 text-[#C5A574]" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="px-2 mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#292929]/45">
                  {t(language, 'categoriesTitle')}
                </p>
                <div className="space-y-1">
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => navigate('products', { categoryId: cat.id, query: '' })}
                      className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm text-[#292929]/80 hover:bg-[#FAF8F2] transition-colors text-left"
                    >
                      <img
                        src={cat.iconImage}
                        alt=""
                        className="w-7 h-7 rounded-lg object-cover bg-[#FAF8F2] shrink-0"
                      />
                      <span className="truncate">{language === 'hi' ? cat.nameHi : cat.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-[#EDE6DB]">
              <button
                type="button"
                onClick={() => navigate('admin')}
                className="w-full h-11 rounded-xl bg-[#292929] text-white text-sm font-medium inline-flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4 text-[#C5A574]" />
                {t(language, 'navAdmin')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slide-Over Shopping Bag / Enquiry Drawer */}
      {isBagOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#292929]/45 backdrop-blur-xs flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Shopping Bag"
          onClick={() => setIsBagOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white h-full shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-16 px-5 flex items-center justify-between border-b border-[#EDE6DB]">
              <div>
                <h2 className="font-display text-base font-semibold text-[#292929]">
                  {t(language, 'shoppingBag')}
                </h2>
                <p className="text-xs text-[#292929]/55 tabular-nums">{bagCount} items selected</p>
              </div>
              <button
                type="button"
                onClick={() => setIsBagOpen(false)}
                aria-label="Close shopping bag"
                className="w-10 h-10 rounded-xl flex items-center justify-center text-[#292929]/70 hover:bg-[#FAF8F2] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {submittedRef ? (
                <div className="bg-[#FAF8F2] rounded-2xl p-6 text-center space-y-3">
                  <p className="text-xs font-semibold text-[#8C6D3F] tabular-nums">
                    Reference {submittedRef}
                  </p>
                  <h3 className="font-display text-lg font-semibold text-[#292929]">
                    Enquiry Logged Successfully
                  </h3>
                  <p className="text-sm text-[#292929]/70">
                    {authUser?.emailVerified
                      ? 'Your order enquiry has been saved to Cloud Firestore and synced with Admin Studio → Orders & Enquiries.'
                      : 'Your selection has been recorded for this session. Sign in with a verified account to sync orders permanently across devices.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSubmittedRef(null);
                      setIsBagOpen(false);
                    }}
                    className="mt-2 px-5 py-2.5 rounded-xl bg-[#292929] text-white text-xs font-medium cursor-pointer"
                  >
                    Continue Browsing
                  </button>
                </div>
              ) : bagDetails.length === 0 ? (
                <div className="py-16 text-center space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-[#FAF8F2] flex items-center justify-center mx-auto">
                    <ShoppingBag className="w-6 h-6 text-[#8C6D3F]" />
                  </div>
                  <p className="text-sm text-[#292929]/65">{t(language, 'emptyBag')}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setIsBagOpen(false);
                      navigate('products', { categoryId: 'all-products', query: '' });
                    }}
                    className="px-5 py-2.5 rounded-xl bg-[#292929] text-white text-xs font-medium cursor-pointer"
                  >
                    {t(language, 'exploreCollections')}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {bagDetails.map((item) => (
                    <div
                      key={`${item.productId}-${item.selectedColor}`}
                      className="flex gap-3.5 pb-4 border-b border-[#EDE6DB]"
                    >
                      <div className="w-20 h-20 rounded-xl overflow-hidden bg-[#FAF8F2] shrink-0">
                        <ImageWithFallback
                          src={item.product.images[0]}
                          alt={item.product.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-medium text-[#8C6D3F] tabular-nums">
                          {item.product.code}
                        </p>
                        <p className="text-sm font-semibold text-[#292929] truncate">
                          {item.product.name}
                        </p>
                        <p className="text-xs text-[#292929]/55">{item.selectedColor}</p>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <div className="inline-flex items-center border border-[#292929]/12 rounded-lg">
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.productId, item.selectedColor, -1)}
                              aria-label={`Decrease quantity for ${item.product.name}`}
                              className="w-7 h-7 flex items-center justify-center text-[#292929] hover:bg-[#FAF8F2] cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="px-2.5 text-xs font-semibold tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.productId, item.selectedColor, 1)}
                              aria-label={`Increase quantity for ${item.product.name}`}
                              className="w-7 h-7 flex items-center justify-center text-[#292929] hover:bg-[#FAF8F2] cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-[#292929] tabular-nums">
                              {formatCurrency(
                                item.product.price * item.quantity,
                                settings.currencySymbol
                              )}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeFromCart(item.productId, item.selectedColor)}
                              aria-label={`Remove ${item.product.name} from bag`}
                              className="p-1 text-[#292929]/45 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}

                  <form onSubmit={handleBagSubmit} className="pt-2 space-y-3">
                    <p className="text-xs font-semibold text-[#292929]">
                      Request Showroom Order / Sample Dispatch
                    </p>
                    <div>
                      <label htmlFor="bag-name" className="block text-xs text-[#292929]/65 mb-1">
                        Full Name
                      </label>
                      <input
                        id="bag-name"
                        type="text"
                        value={enquiryName}
                        onChange={(e) => setEnquiryName(e.target.value)}
                        placeholder="e.g. Aarav Kapoor"
                        className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm focus:outline-none focus:border-[#C5A574]"
                      />
                    </div>
                    <div>
                      <label htmlFor="bag-phone" className="block text-xs text-[#292929]/65 mb-1">
                        WhatsApp / Phone Number
                      </label>
                      <input
                        id="bag-phone"
                        type="tel"
                        value={enquiryPhone}
                        onChange={(e) => setEnquiryPhone(e.target.value)}
                        placeholder="+91 98XXX XXXXX"
                        className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm focus:outline-none focus:border-[#C5A574]"
                      />
                    </div>
                    {enquiryError && <p className="text-xs text-red-600">{enquiryError}</p>}
                    <button
                      type="submit"
                      className="w-full h-11 rounded-xl bg-[#292929] text-white text-sm font-medium hover:bg-[#3D3D3D] transition-colors cursor-pointer"
                    >
                      {t(language, 'submitEnquiry')} ·{' '}
                      {formatCurrency(bagSubtotal, settings.currencySymbol)}
                    </button>
                  </form>
                </div>
              )}
            </div>

            {FEATURE_FLAGS.advancedBilling && bagDetails.length > 0 && !submittedRef && (
              <div className="p-4 border-t border-[#EDE6DB] bg-[#FAF8F2]">
                <button
                  type="button"
                  onClick={handleConvertBagToQuotation}
                  className="w-full h-10 rounded-xl bg-white border border-[#292929]/15 hover:border-[#C5A574] text-xs font-semibold text-[#292929] transition-colors cursor-pointer"
                >
                  Open Items in Instant Quotation Builder
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Quick Preview Modal */}
      <QuickPreviewModal />

      {/* Transient Feedback Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-50 bg-[#292929] text-white text-xs font-medium px-4 py-3 rounded-xl shadow-lg"
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
