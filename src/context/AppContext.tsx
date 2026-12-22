import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { DocumentSnapshot } from 'firebase/firestore';
import { CatalogueRepository, StoreSnapshot } from '../services/repository';
import {
  AdminRegistryEntry,
  AdminSection,
  AdminSettings,
  AppPage,
  AuditLog,
  Banner,
  Brand,
  CalculatorMode,
  CartItem,
  CatalogueDocument,
  Category,
  Collection,
  CustomerRecord,
  DesignCombination,
  EnquiryRecord,
  Language,
  MigrationResult,
  OrderEnquiry,
  Product,
  Quotation,
  QuotationItem,
  SavedProject,
  StaffRegistryEntry,
  Subcategory,
  UserProfile,
  UserRole,
} from '../types';
import { DEFAULT_FILTERS, ProductFilterState } from '../utils/catalogueEngine';
import {
  FERROLI_BRAND,
  FERROLI_CATALOGUE_DOC,
  FERROLI_COLLECTION,
  FERROLI_WALLPAPER_PRODUCTS,
} from '../data/ferroliWallpapers';
import { auth, ConnectionHealth, testFirestoreConnection } from '../firebase/config';
import {
  logoutUser,
  registerWithEmail,
  resendVerificationEmail,
  resolveUserIdentity,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  updateOwnUserProfile,
} from '../firebase/authService';
import {
  AuditActor,
  bulkAdjustPricesInFirestore,
  createEnquiryInFirestore,
  createOrderInFirestore,
  createProductInFirestore,
  createQuotationInFirestore,
  deleteBannerInFirestore,
  deleteBrandInFirestore,
  deleteCatalogueDocInFirestore,
  deleteCategoryInFirestore,
  deleteCollectionInFirestore,
  deleteProductPermanentlyInFirestore,
  deleteProjectInFirestore,
  deleteSubcategoryInFirestore,
  fetchAllProductsForAdmin,
  fetchAllUsersForAdmin,
  fetchAuditLogs,
  fetchBannersFromFirestore,
  fetchBrandsFromFirestore,
  fetchCataloguesFromFirestore,
  fetchCategoriesFromFirestore,
  fetchCollectionsFromFirestore,
  fetchEnquiriesFromFirestore,
  fetchOrdersFromFirestore,
  fetchPublicAppSettings,
  fetchPublishedProductsByCategory,
  fetchPublishedProductsPage,
  fetchQuotationsFromFirestore,
  fetchRoleRegistries,
  fetchSubcategoriesFromFirestore,
  fetchUserProjects,
  fetchUserRecentlyViewed,
  fetchUserWishlist,
  grantStaffRole,
  grantSuperAdminRole,
  recordUserRecentlyViewed,
  revokeStaffRole,
  revokeSuperAdminRole,
  saveBannerInFirestore,
  saveBrandInFirestore,
  saveCatalogueDocInFirestore,
  saveCategoryInFirestore,
  saveCollectionInFirestore,
  saveProjectInFirestore,
  savePublicAppSettings,
  saveSubcategoryInFirestore,
  setUserWishlistItem,
  softArchiveProductInFirestore,
  updateEnquiryStatusInFirestore,
  updateOrderStatusInFirestore,
  updateProductInFirestore,
  updateQuotationStatusInFirestore,
} from '../firebase/firestoreService';
import {
  migrateSampleCatalogueToFirestore,
  SEED_BANNERS,
  SEED_CATALOGUES,
} from '../firebase/migration';
import { extractFriendlyErrorMessage } from '../firebase/errorHandler';

interface ToastMessage {
  id: number;
  text: string;
}

interface AppContextValue {
  // Firebase Auth & RBAC State
  authUser: User | null;
  userProfile: UserProfile | null;
  userRole: UserRole;
  assignedCategories: string[];
  authLoading: boolean;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerCustomerAccount: (params: {
    displayName: string;
    email: string;
    password: string;
    phone?: string;
    city?: string;
    customerType?: UserProfile['customerType'];
  }) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  resendEmailVerification: () => Promise<void>;
  logout: () => Promise<void>;
  updateProfileDetails: (
    updates: Partial<Pick<UserProfile, 'displayName' | 'phone' | 'city' | 'customerType' | 'preferredLanguage'>>
  ) => Promise<void>;

  // Firestore Backend State
  connectionHealth: ConnectionHealth | null;
  catalogueSource: 'firestore' | 'seed-preview';
  loadingCatalogue: boolean;
  hasMoreFirestoreProducts: boolean;
  loadingMoreProducts: boolean;
  loadMoreFirestoreProducts: () => Promise<void>;
  refreshCatalogueFromFirestore: () => Promise<void>;
  runSampleCatalogueMigration: (onStatus?: (msg: string) => void) => Promise<MigrationResult>;

  // Navigation
  currentPage: AppPage;
  activeProductId: string | null;
  adminSection: AdminSection;
  activeCalculatorMode: CalculatorMode;
  setActiveCalculatorMode: (mode: CalculatorMode) => void;
  openCalculatorMode: (mode: CalculatorMode) => void;
  navigate: (
    page: AppPage,
    options?: {
      categoryId?: string;
      productId?: string;
      query?: string;
      collection?: string;
      room?: string;
      styleTag?: string;
      calculatorMode?: CalculatorMode;
    }
  ) => void;
  setAdminSection: (section: AdminSection) => void;

  // Language & Location
  language: Language;
  toggleLanguage: () => void;
  setLanguage: (lang: Language) => void;
  selectedLocation: string;
  setSelectedLocation: (city: string) => void;

  // Data collections
  products: Product[];
  categories: Category[];
  subcategories: Subcategory[];
  brands: Brand[];
  collections: Collection[];
  banners: Banner[];
  catalogues: CatalogueDocument[];
  combinations: DesignCombination[];
  wishlistIds: string[];
  recentlyViewedIds: string[];
  cart: CartItem[];
  quotations: Quotation[];
  projects: SavedProject[];
  customers: CustomerRecord[];
  orders: OrderEnquiry[];
  syncOrder14:(o:OrderEnquiry)=>void;
  enquiries: EnquiryRecord[];
  adminRegistry: AdminRegistryEntry[];
  staffRegistry: StaffRegistryEntry[];
  auditLogs: AuditLog[];
  settings: AdminSettings;

  // Filters & search
  filters: ProductFilterState;
  setFilters: React.Dispatch<React.SetStateAction<ProductFilterState>>;
  resetFilters: (keepCategory?: boolean) => void;

  // Overlays & cross-tool handoffs
  quickPreviewProduct: Product | null;
  setQuickPreviewProduct: (p: Product | null) => void;
  isBagOpen: boolean;
  setIsBagOpen: (open: boolean) => void;
  isMenuOpen: boolean;
  setIsMenuOpen: (open: boolean) => void;
  preselectedToolProductId: string | null;
  draftQuoteItems: QuotationItem[];
  setDraftQuoteItems: React.Dispatch<React.SetStateAction<QuotationItem[]>>;
  openProductInCalculator: (productId: string) => void;
  addProductToQuotationDraft: (product: Product, qty?: number, selectedColor?: string) => void;
  addBatchToQuotationDraft: (items: QuotationItem[]) => void;

  // User actions
  toggleWishlist: (productId: string) => void;
  isWishlisted: (productId: string) => boolean;
  addToCart: (productId: string, quantity?: number, selectedColor?: string) => void;
  updateCartQty: (productId: string, selectedColor: string, delta: number) => void;
  removeFromCart: (productId: string, selectedColor: string) => void;
  clearCart: () => void;
  submitBagEnquiry: (customerName: string, customerPhone: string) => OrderEnquiry;
  submitProductEnquiry: (params: {
    customerName: string;
    customerPhone: string;
    productId?: string;
    productName?: string;
    message: string;
  }) => Promise<EnquiryRecord | null>;

  // Tool & Admin persistence actions
  saveProject: (project: Omit<SavedProject, 'id' | 'createdAt'>) => SavedProject;
  deleteProject: (id: string) => void;
  syncQuote138: (q: Quotation) => void;
  saveQuotation: (quotation: Omit<Quotation, 'id' | 'quoteNumber' | 'createdAt'>) => Quotation;
  updateQuotationStatus: (id: string, status: Quotation['status']) => void;
  addProduct: (product: Omit<Product, 'id' | 'createdAt'>) => Product;
  upsertProductInState: (product: Product) => void;
  updateProduct: (product: Product) => void;
  archiveProduct: (id: string, archived: boolean) => void;
  deleteProduct: (id: string) => void;
  bulkAddProducts: (items: Omit<Product, 'id' | 'createdAt'>[]) => number;
  bulkAdjustPrices: (categoryId: string, percentDelta: number) => void;
  addCategory: (cat: Omit<Category, 'id'>) => void;
  deleteCategory: (id: string) => void;
  addSubcategory: (categoryId: string, name: string) => void;
  deleteSubcategory: (id: string) => void;
  addBrand: (brand: Omit<Brand, 'id'>) => void;
  deleteBrand: (id: string) => void;
  addCollection: (col: Omit<Collection, 'id'>) => void;
  deleteCollection: (id: string) => void;
  saveBanner: (banner: Banner) => Promise<void>;
  deleteBanner: (id: string) => Promise<void>;
  saveCatalogueDoc: (docItem: CatalogueDocument) => Promise<void>;
  deleteCatalogueDoc: (id: string) => Promise<void>;
  addCustomer: (cust: Omit<CustomerRecord, 'id' | 'lastActive'>) => void;
  updateOrderStatus: (id: string, status: OrderEnquiry['status']) => void;
  updateEnquiryStatus: (id: string, status: EnquiryRecord['status']) => void;
  updateSettings: (next: AdminSettings) => void;
  addStaffMember: (target: {
    uid: string;
    email: string;
    displayName?: string;
    assignedCategories: string[];
  }) => Promise<void>;
  removeStaffMember: (uid: string, email: string) => Promise<void>;
  addSuperAdmin: (target: { uid: string; email: string; displayName?: string }) => Promise<void>;
  removeSuperAdmin: (uid: string, email: string) => Promise<void>;
  refreshAdminOps: () => Promise<void>;
  resetDemoData: () => void;

  // Notifications
  toast: ToastMessage | null;
  showToast: (text: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const initial: StoreSnapshot = useMemo(() => CatalogueRepository.loadAll(), []);

  // Auth & RBAC state
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [userRole, setUserRole] = useState<UserRole>('customer');
  const [assignedCategories, setAssignedCategories] = useState<string[]>([]);
  const [authLoading, setAuthLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Firestore status & cursor pagination
  const [connectionHealth, setConnectionHealth] = useState<ConnectionHealth | null>(null);
  const [catalogueSource, setCatalogueSource] = useState<'firestore' | 'seed-preview'>('seed-preview');
  const [loadingCatalogue, setLoadingCatalogue] = useState(true);
  const [hasMoreFirestoreProducts, setHasMoreFirestoreProducts] = useState(false);
  const [loadingMoreProducts, setLoadingMoreProducts] = useState(false);
  const lastProductCursorRef = useRef<DocumentSnapshot | null>(null);

  // Navigation & Preferences
  const [currentPage, setCurrentPage] = useState<AppPage>('home');
  const [activeProductId, setActiveProductId] = useState<string | null>(null);
  const [adminSection, setAdminSection] = useState<AdminSection>('overview');
  const [activeCalculatorMode, setActiveCalculatorMode] = useState<CalculatorMode>('wallpaper');

  const [language, setLanguageState] = useState<Language>(initial.language);
  const [selectedLocation, setSelectedLocationState] = useState<string>(initial.selectedLocation);

  // Domain Collections
  const [products, setProducts] = useState<Product[]>(initial.products);
  const [categories, setCategories] = useState<Category[]>(initial.categories);
  const [subcategories, setSubcategories] = useState<Subcategory[]>(initial.subcategories);
  const [brands, setBrands] = useState<Brand[]>(initial.brands);
  const [collections, setCollections] = useState<Collection[]>(initial.collections);
  const [banners, setBanners] = useState<Banner[]>(SEED_BANNERS);
  const [catalogues, setCatalogues] = useState<CatalogueDocument[]>(SEED_CATALOGUES);
  const [combinations] = useState<DesignCombination[]>(initial.combinations);
  const [wishlistIds, setWishlistIds] = useState<string[]>(initial.wishlistIds);
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(initial.recentlyViewedIds);
  const [cart, setCart] = useState<CartItem[]>(initial.cart);
  const [quotations, setQuotations] = useState<Quotation[]>(initial.quotations);
  const [projects, setProjects] = useState<SavedProject[]>(initial.projects);
  const [customers, setCustomers] = useState<CustomerRecord[]>(initial.customers);
  const [orders, setOrders] = useState<OrderEnquiry[]>(initial.orders);
  const [enquiries, setEnquiries] = useState<EnquiryRecord[]>([]);
  const [adminRegistry, setAdminRegistry] = useState<AdminRegistryEntry[]>([]);
  const [staffRegistry, setStaffRegistry] = useState<StaffRegistryEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [settings, setSettings] = useState<AdminSettings>(initial.settings);

  const [filters, setFilters] = useState<ProductFilterState>(DEFAULT_FILTERS);
  const [quickPreviewProduct, setQuickPreviewProduct] = useState<Product | null>(null);
  const [isBagOpen, setIsBagOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [preselectedToolProductId, setPreselectedToolProductId] = useState<string | null>(null);
  const [draftQuoteItems, setDraftQuoteItems] = useState<QuotationItem[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((text: string) => {
    setToast({ id: Date.now(), text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const getAuditActor = useCallback((): AuditActor | null => {
    if (!authUser || (userRole !== 'super_admin' && userRole !== 'staff')) return null;
    return {
      uid: authUser.uid,
      email: authUser.email || 'admin@walldecor99.com',
      role: userRole,
    };
  }, [authUser, userRole]);

  // 1. Load Public Catalogue from Firestore on Boot
  const refreshCatalogueFromFirestore = useCallback(async () => {
    setLoadingCatalogue(true);
    try {
      const health = await testFirestoreConnection();
      setConnectionHealth(health);

      if (!health.reachable) {
        lastProductCursorRef.current = null;
        setHasMoreFirestoreProducts(false);
        setCatalogueSource('seed-preview');
        return;
      }

      const [prodPage, cats, subs, brs, cols, bans, catDocs, pubSettings] = await Promise.all([
        fetchPublishedProductsPage({ pageSize: 100 }).catch(() => ({
          items: [] as Product[],
          lastDoc: null,
          hasMore: false,
        })),
        fetchCategoriesFromFirestore().catch(() => [] as Category[]),
        fetchSubcategoriesFromFirestore().catch(() => [] as Subcategory[]),
        fetchBrandsFromFirestore().catch(() => [] as Brand[]),
        fetchCollectionsFromFirestore().catch(() => [] as Collection[]),
        fetchBannersFromFirestore(false).catch(() => [] as Banner[]),
        fetchCataloguesFromFirestore(false).catch(() => [] as CatalogueDocument[]),
        fetchPublicAppSettings().catch(() => null),
      ]);

      if (prodPage.items.length > 0) {
        const hasAnyFerroli = prodPage.items.some((p) => p.id.startsWith('prod-ferroli-'));
        setProducts(
          hasAnyFerroli ? prodPage.items : [...prodPage.items, ...FERROLI_WALLPAPER_PRODUCTS]
        );
        lastProductCursorRef.current = prodPage.lastDoc;
        setHasMoreFirestoreProducts(prodPage.hasMore);
        setCatalogueSource('firestore');
      } else {
        lastProductCursorRef.current = null;
        setHasMoreFirestoreProducts(false);
        setCatalogueSource('seed-preview');
      }

      if (cats.length > 0) setCategories(cats);
      if (subs.length > 0) setSubcategories(subs);
      if (brs.length > 0) {
        setBrands(brs.some((b) => b.id === FERROLI_BRAND.id) ? brs : [...brs, FERROLI_BRAND]);
      }
      if (cols.length > 0) {
        setCollections(
          cols.some((c) => c.id === FERROLI_COLLECTION.id) ? cols : [...cols, FERROLI_COLLECTION]
        );
      }
      if (bans.length > 0) setBanners(bans);
      if (catDocs.length > 0) {
        setCatalogues(
          catDocs.some((c) => c.id === FERROLI_CATALOGUE_DOC.id)
            ? catDocs
            : [FERROLI_CATALOGUE_DOC, ...catDocs]
        );
      }
      if (pubSettings) setSettings(pubSettings);
    } catch {
      // Keep local seed preview if Firestore is empty or offline
    } finally {
      setLoadingCatalogue(false);
    }
  }, []);

  useEffect(() => {
    void refreshCatalogueFromFirestore();
  }, [refreshCatalogueFromFirestore]);

  // Fetch category-specific published products from Firestore when browsing a category
  useEffect(() => {
    if (catalogueSource !== 'firestore') return;
    if (!filters.categoryId || filters.categoryId === 'all-products') return;
    let cancelled = false;
    void fetchPublishedProductsByCategory(filters.categoryId, 100)
      .then((catProds) => {
        if (cancelled || catProds.length === 0) return;
        setProducts((prev) => {
          const map = new Map(prev.map((p) => [p.id, p]));
          for (const item of catProds) map.set(item.id, item);
          return Array.from(map.values());
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [catalogueSource, filters.categoryId]);

  const loadMoreFirestoreProducts = useCallback(async () => {
    if (!hasMoreFirestoreProducts || loadingMoreProducts || !lastProductCursorRef.current) return;
    setLoadingMoreProducts(true);
    try {
      const next = await fetchPublishedProductsPage({
        pageSize: 48,
        cursor: lastProductCursorRef.current,
      });
      if (next.items.length > 0) {
        setProducts((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          const merged = [...prev];
          for (const item of next.items) {
            if (!seen.has(item.id)) merged.push(item);
          }
          return merged;
        });
      }
      lastProductCursorRef.current = next.lastDoc;
      setHasMoreFirestoreProducts(next.hasMore);
    } catch (err) {
      showToast(extractFriendlyErrorMessage(err));
    } finally {
      setLoadingMoreProducts(false);
    }
  }, [hasMoreFirestoreProducts, loadingMoreProducts, showToast]);

  // 2. Load Admin/Staff operational collections when elevated user signs in
  const refreshAdminOps = useCallback(async () => {
    if (!authUser || (userRole !== 'super_admin' && userRole !== 'staff')) return;
    try {
      const [allProds, qList, oList, eList] = await Promise.all([
        fetchAllProductsForAdmin(250).catch(() => []),
        fetchQuotationsFromFirestore(authUser.uid, userRole).catch(() => []),
        fetchOrdersFromFirestore(authUser.uid, userRole).catch(() => []),
        fetchEnquiriesFromFirestore(authUser.uid, userRole).catch(() => []),
      ]);
      if (allProds.length > 0) {
        setProducts(allProds);
        setCatalogueSource('firestore');
      }
      setQuotations(qList);
      setOrders(oList);
      setEnquiries(eList);

      if (userRole === 'super_admin') {
        const [usersList, roles, logs, allBanners, allCatalogues] = await Promise.all([
          fetchAllUsersForAdmin().catch(() => []),
          fetchRoleRegistries().catch(() => ({ admins: [], staff: [] })),
          fetchAuditLogs(60).catch(() => []),
          fetchBannersFromFirestore(true).catch(() => []),
          fetchCataloguesFromFirestore(true).catch(() => []),
        ]);
        if (usersList.length > 0) setCustomers(usersList);
        setAdminRegistry(roles.admins);
        setStaffRegistry(roles.staff);
        setAuditLogs(logs);
        if (allBanners.length > 0) setBanners(allBanners);
        if (allCatalogues.length > 0) setCatalogues(allCatalogues);
      }
    } catch (err) {
      showToast(extractFriendlyErrorMessage(err));
    }
  }, [authUser, userRole, showToast]);

  // 3. Firebase Authentication Listener & Cross-Device Customer Sync
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      if (!user) {
        setUserProfile(null);
        setUserRole('customer');
        setAssignedCategories([]);
        setAdminRegistry([]);
        setStaffRegistry([]);
        setAuditLogs([]);
        setQuotations([]);
        setOrders([]);
        setEnquiries([]);
        const localSnap = CatalogueRepository.loadAll();
        setWishlistIds(localSnap.wishlistIds);
        setProjects(localSnap.projects);
        setAuthLoading(false);
        void refreshCatalogueFromFirestore();
        return;
      }

      try {
        const identity = await resolveUserIdentity(user);
        setUserRole(identity.role);
        setAssignedCategories(identity.assignedCategories);
        setUserProfile(identity.profile);
        if (identity.profile?.city) {
          setSelectedLocationState(identity.profile.city);
        }

        // Sync user's private subcollections & records from Firestore
        const [cloudWishlist, cloudRecent, cloudProjects, cloudQuotes, cloudOrders, cloudEnquiries] =
          await Promise.all([
            fetchUserWishlist(user.uid).catch(() => null),
            fetchUserRecentlyViewed(user.uid).catch(() => null),
            fetchUserProjects(user.uid).catch(() => null),
            fetchQuotationsFromFirestore(user.uid, identity.role).catch(() => null),
            fetchOrdersFromFirestore(user.uid, identity.role).catch(() => null),
            fetchEnquiriesFromFirestore(user.uid, identity.role).catch(() => null),
          ]);

        if (cloudWishlist) {
          // Safely merge guest local wishlist picks with cloud wishlist without dropping either
          const localWishlist = CatalogueRepository.loadAll().wishlistIds;
          const mergedWishlist = Array.from(new Set([...cloudWishlist, ...localWishlist]));
          setWishlistIds(mergedWishlist);
          CatalogueRepository.saveWishlist(mergedWishlist);
          const missingInCloud = localWishlist.filter((id) => !cloudWishlist.includes(id));
          if (missingInCloud.length > 0) {
            void Promise.all(
              missingInCloud.map((pid) => setUserWishlistItem(user.uid, pid, true).catch(() => {}))
            );
          }
        }
        if (cloudRecent && cloudRecent.length > 0) setRecentlyViewedIds(cloudRecent);
        if (cloudProjects) setProjects(cloudProjects);
        if (cloudQuotes) setQuotations(cloudQuotes);
        if (cloudOrders) setOrders(cloudOrders);
        if (cloudEnquiries) setEnquiries(cloudEnquiries);

        if (identity.role === 'super_admin' || identity.role === 'staff') {
          const allProds = await fetchAllProductsForAdmin(250).catch(() => []);
          if (allProds.length > 0) {
            setProducts(allProds);
            setCatalogueSource('firestore');
          }
          if (identity.role === 'super_admin') {
            const [usersList, roles, logs, allBanners, allCatalogues] = await Promise.all([
              fetchAllUsersForAdmin().catch(() => []),
              fetchRoleRegistries().catch(() => ({ admins: [], staff: [] })),
              fetchAuditLogs(60).catch(() => []),
              fetchBannersFromFirestore(true).catch(() => []),
              fetchCataloguesFromFirestore(true).catch(() => []),
            ]);
            if (usersList.length > 0) setCustomers(usersList);
            setAdminRegistry(roles.admins);
            setStaffRegistry(roles.staff);
            setAuditLogs(logs);
            if (allBanners.length > 0) setBanners(allBanners);
            if (allCatalogues.length > 0) setCatalogues(allCatalogues);
          }
        }
      } catch (err) {
        console.warn('Auth sync warning:', err);
      } finally {
        setAuthLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // Auth action wrappers
  const loginWithGoogle = useCallback(async () => {
    await signInWithGoogle();
    showToast('Signed in with Google');
  }, [showToast]);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      await signInWithEmail(email, password);
      showToast('Signed in to WALLDECOR99');
    },
    [showToast]
  );

  const registerCustomerAccount = useCallback(
    async (params: {
      displayName: string;
      email: string;
      password: string;
      phone?: string;
      city?: string;
      customerType?: UserProfile['customerType'];
    }) => {
      await registerWithEmail(params);
      showToast('Account registered. Check your email for verification.');
    },
    [showToast]
  );

  const requestPasswordReset = useCallback(async (email: string) => {
    await sendPasswordReset(email);
  }, []);

  const resendEmailVerification = useCallback(async () => {
    await resendVerificationEmail();
    showToast('Verification email resent');
  }, [showToast]);

  const logout = useCallback(async () => {
    await logoutUser();
    setUserProfile(null);
    setUserRole('customer');
    setAssignedCategories([]);
    setAdminRegistry([]);
    setStaffRegistry([]);
    setAuditLogs([]);
    showToast('Signed out');
  }, [showToast]);

  const updateProfileDetails = useCallback(
    async (
      updates: Partial<Pick<UserProfile, 'displayName' | 'phone' | 'city' | 'customerType' | 'preferredLanguage'>>
    ) => {
      if (!authUser) return;
      await updateOwnUserProfile(authUser.uid, updates);
      setUserProfile((prev) => (prev ? { ...prev, ...updates } : prev));
      if (updates.city) {
        setSelectedLocationState(updates.city);
        CatalogueRepository.saveLocation(updates.city);
      }
      showToast('Profile synced to Cloud Firestore');
    },
    [authUser, showToast]
  );

  const runSampleCatalogueMigration = useCallback(
    async (onStatus?: (msg: string) => void): Promise<MigrationResult> => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') {
        throw new Error('Only a verified Super Admin can run the sample catalogue migration.');
      }
      const res = await migrateSampleCatalogueToFirestore(actor, onStatus);
      await refreshCatalogueFromFirestore();
      await refreshAdminOps();
      showToast(`Migrated ${res.productsSeeded} products & ${res.categoriesSeeded} categories to Firestore`);
      return res;
    },
    [getAuditActor, refreshAdminOps, refreshCatalogueFromFirestore, showToast]
  );

  // Language & Location
  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    CatalogueRepository.saveLanguage(lang);
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguageState((prev) => {
      const next: Language = prev === 'en' ? 'hi' : 'en';
      CatalogueRepository.saveLanguage(next);
      return next;
    });
  }, []);

  const setSelectedLocation = useCallback(
    (city: string) => {
      setSelectedLocationState(city);
      CatalogueRepository.saveLocation(city);
      showToast(`Delivery & installation set to ${city}`);
    },
    [showToast]
  );

  // Navigation
  const navigate = useCallback(
    (
      page: AppPage,
      options?: {
        categoryId?: string;
        productId?: string;
        query?: string;
        collection?: string;
        room?: string;
        styleTag?: string;
        calculatorMode?: CalculatorMode;
      }
    ) => {
      if (options?.productId) {
        setActiveProductId(options.productId);
        if (page === 'product-detail') {
          setRecentlyViewedIds((prev) => {
            const next = [options.productId!, ...prev.filter((id) => id !== options.productId)].slice(0, 12);
            CatalogueRepository.saveRecentlyViewed(next);
            return next;
          });
          if (authUser) {
            void recordUserRecentlyViewed(authUser.uid, options.productId).catch(() => {});
          }
        }
      }
      if (options?.calculatorMode) {
        setActiveCalculatorMode(options.calculatorMode);
      }
      if (page === 'products') {
        const hasSpecificFilter =
          options?.categoryId !== undefined ||
          options?.query !== undefined ||
          options?.collection !== undefined ||
          options?.room !== undefined ||
          options?.styleTag !== undefined;
        setFilters((prev) => ({
          ...DEFAULT_FILTERS,
          categoryId: options?.categoryId ?? (hasSpecificFilter ? 'all-products' : prev.categoryId ?? 'all-products'),
          query: options?.query !== undefined ? options.query : hasSpecificFilter ? '' : prev.query,
          collection: options?.collection ?? '',
          room: options?.room ?? '',
          styleTag: options?.styleTag ?? '',
          page: 1,
        }));
      }
      setCurrentPage(page);
      setIsMenuOpen(false);
      setQuickPreviewProduct(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [authUser]
  );

  const resetFilters = useCallback((keepCategory = false) => {
    setFilters((prev) => ({
      ...DEFAULT_FILTERS,
      categoryId: keepCategory ? prev.categoryId : 'all-products',
    }));
  }, []);

  // Wishlist (Cloud synced when authenticated)
  const toggleWishlist = useCallback(
    (productId: string) => {
      setWishlistIds((prev) => {
        const exists = prev.includes(productId);
        const next = exists ? prev.filter((id) => id !== productId) : [productId, ...prev];
        CatalogueRepository.saveWishlist(next);
        if (authUser) {
          void setUserWishlistItem(authUser.uid, productId, !exists).catch((err) => {
            showToast(extractFriendlyErrorMessage(err));
          });
          showToast(exists ? 'Removed from Wishlist (Cloud synced)' : 'Saved to Wishlist (Cloud synced)');
        } else {
          showToast(exists ? 'Removed from Wishlist' : 'Saved locally · Sign in to sync across devices');
        }
        return next;
      });
    },
    [authUser, showToast]
  );

  const isWishlisted = useCallback((productId: string) => wishlistIds.includes(productId), [wishlistIds]);

  // Cart & Bag Enquiry
  const addToCart = useCallback(
    (productId: string, quantity = 1, selectedColor?: string) => {
      const product = products.find((p) => p.id === productId);
      const color = selectedColor || product?.colors[0]?.name || 'Standard';
      setCart((prev) => {
        const idx = prev.findIndex((i) => i.productId === productId && i.selectedColor === color);
        let next: CartItem[];
        if (idx >= 0) {
          next = prev.map((item, i) => (i === idx ? { ...item, quantity: item.quantity + quantity } : item));
        } else {
          next = [...prev, { productId, quantity, selectedColor: color }];
        }
        CatalogueRepository.saveCart(next);
        return next;
      });
      showToast(product ? `Added ${product.code} to Bag` : 'Added to Shopping Bag');
    },
    [products, showToast]
  );

  const updateCartQty = useCallback((productId: string, selectedColor: string, delta: number) => {
    setCart((prev) => {
      const next = prev
        .map((item) =>
          item.productId === productId && item.selectedColor === selectedColor
            ? { ...item, quantity: item.quantity + delta }
            : item
        )
        .filter((item) => item.quantity > 0);
      CatalogueRepository.saveCart(next);
      return next;
    });
  }, []);

  const removeFromCart = useCallback((productId: string, selectedColor: string) => {
    setCart((prev) => {
      const next = prev.filter((item) => !(item.productId === productId && item.selectedColor === selectedColor));
      CatalogueRepository.saveCart(next);
      return next;
    });
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    CatalogueRepository.saveCart([]);
  }, []);

  const submitBagEnquiry = useCallback(
    (customerName: string, customerPhone: string) => {
      const summaryParts: string[] = [];
      let total = 0;
      for (const item of cart) {
        const prod = products.find((p) => p.id === item.productId);
        if (prod) {
          summaryParts.push(`${prod.name} (${item.quantity} ${prod.unit.replace('per ', '')})`);
          total += prod.price * item.quantity;
        }
      }
      const newOrder: OrderEnquiry = {
        id: `ord-${Date.now()}`,
        userId: authUser?.uid,
        reference: `ENQ-${Math.floor(1000 + Math.random() * 9000)}`,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        channel: 'Web Bag',
        itemsSummary: summaryParts.join(' · ') || 'Showroom Enquiry',
        totalValue: total,
        status: 'New Enquiry',
        createdAt: new Date().toISOString().slice(0, 10),
      };
      setOrders((prev) => {
        const next = [newOrder, ...prev];
        CatalogueRepository.saveOrders(next);
        return next;
      });
      if (authUser && authUser.emailVerified) {
        void createOrderInFirestore(authUser.uid, newOrder).catch((err) => {
          showToast(extractFriendlyErrorMessage(err));
        });
      }
      clearCart();
      showToast(
        authUser?.emailVerified
          ? `Order ${newOrder.reference} saved to Firestore`
          : `Enquiry ${newOrder.reference} logged locally (Sign in & verify email to sync)`
      );
      return newOrder;
    },
    [authUser, cart, clearCart, products, showToast]
  );

  const submitProductEnquiry = useCallback(
    async (params: {
      customerName: string;
      customerPhone: string;
      productId?: string;
      productName?: string;
      message: string;
    }): Promise<EnquiryRecord | null> => {
      if (!authUser || !authUser.emailVerified) {
        setAuthModalOpen(true);
        showToast('Please sign in with a verified account to submit a tracked enquiry');
        return null;
      }
      try {
        const created = await createEnquiryInFirestore(authUser.uid, {
          customerName: params.customerName,
          customerPhone: params.customerPhone,
          city: selectedLocation,
          productId: params.productId,
          productName: params.productName,
          message: params.message,
        });
        setEnquiries((prev) => [created, ...prev]);
        showToast('Product enquiry submitted to WALLDECOR99 concierge');
        return created;
      } catch (err) {
        showToast(extractFriendlyErrorMessage(err));
        return null;
      }
    },
    [authUser, selectedLocation, showToast]
  );

  // Tool handoffs
  const openProductInCalculator = useCallback(
    (productId: string) => {
      const prod = products.find((p) => p.id === productId);
      let mode: CalculatorMode = 'wallpaper';
      if (prod?.categoryId === 'customized-wallpaper') mode = 'custom-wallpaper';
      else if (prod?.categoryId === 'uv-marble-sheets') mode = 'uv-marble';
      else if (prod?.categoryId === 'wall-panels') {
        const hay = `${prod.name} ${prod.material} ${prod.subcategory}`.toLowerCase();
        mode = hay.includes('pvc') && !hay.includes('wpc') ? 'pvc-panels' : 'wpc-panels';
      } else if (prod?.categoryId === 'flooring') mode = 'flooring';
      else if (prod?.categoryId === 'blinds') mode = 'blinds';
      else if (prod?.categoryId === 'glass-film') mode = 'glass-film';
      else if (prod?.categoryId === 'ceiling-mouldings') mode = 'ceiling-panels';
      else if (prod?.categoryId === 'artificial-grass') mode = 'artificial-grass';
      else if (prod?.categoryId === 'green-walls') mode = 'green-wall';
      setActiveCalculatorMode(mode);
      setPreselectedToolProductId(productId);
      navigate('calculator', { calculatorMode: mode });
    },
    [navigate, products]
  );

  const openCalculatorMode = useCallback(
    (mode: CalculatorMode) => {
      const normalized = mode === 'wall-panels' ? 'wpc-panels' : mode;
      setActiveCalculatorMode(normalized);
      const matching = products.find((p) => {
        if (normalized === 'wallpaper') return p.categoryId === 'wallpaper';
        if (normalized === 'custom-wallpaper') return p.categoryId === 'customized-wallpaper';
        if (normalized === 'pvc-panels' || normalized === 'wpc-panels') return p.categoryId === 'wall-panels';
        if (normalized === 'uv-marble') return p.categoryId === 'uv-marble-sheets';
        if (normalized === 'flooring') return p.categoryId === 'flooring';
        if (normalized === 'blinds') return p.categoryId === 'blinds';
        if (normalized === 'glass-film') return p.categoryId === 'glass-film';
        if (normalized === 'ceiling-panels') return p.categoryId === 'ceiling-mouldings';
        if (normalized === 'artificial-grass') return p.categoryId === 'artificial-grass';
        if (normalized === 'green-wall') return p.categoryId === 'green-walls';
        return false;
      });
      if (matching) setPreselectedToolProductId(matching.id);
      navigate('calculator', { calculatorMode: normalized });
    },
    [navigate, products]
  );

  const addProductToQuotationDraft = useCallback(
    (product: Product, qty = 1, selectedColor?: string) => {
      setDraftQuoteItems((prev) => {
        const existing = prev.find((i) => i.productId === product.id);
        if (existing) {
          return prev.map((i) => (i.productId === product.id ? { ...i, quantity: i.quantity + qty } : i));
        }
        return [
          ...prev,
          {
            productId: product.id,
            productCode: product.code,
            productName: product.name,
            unit: product.unit,
            unitPrice: product.price,
            quantity: qty,
            selectedColor: selectedColor || product.colors[0]?.name,
          },
        ];
      });
      navigate('quotation');
      showToast(`Added ${product.code} to Quotation`);
    },
    [navigate, showToast]
  );

  const addBatchToQuotationDraft = useCallback(
    (items: QuotationItem[]) => {
      if (items.length === 0) return;
      setDraftQuoteItems((prev) => {
        const next = [...prev];
        for (const incoming of items) {
          const idx = next.findIndex((i) => i.productId === incoming.productId);
          if (idx >= 0) {
            next[idx] = { ...next[idx], quantity: incoming.quantity, unitPrice: incoming.unitPrice };
          } else {
            next.push(incoming);
          }
        }
        return next;
      });
      navigate('quotation');
      showToast(`Added ${items.length} item(s) to Instant Quotation`);
    },
    [navigate, showToast]
  );

  // Projects & Quotations (Cloud synced when authenticated + verified)
  const saveProject = useCallback(
    (project: Omit<SavedProject, 'id' | 'createdAt'>) => {
      const created: SavedProject = {
        ...project,
        id: `proj-${Date.now()}`,
        userId: authUser?.uid,
        createdAt: new Date().toISOString().slice(0, 10),
      };
      setProjects((prev) => {
        const next = [created, ...prev];
        CatalogueRepository.saveProjects(next);
        return next;
      });
      if (authUser && authUser.emailVerified) {
        void saveProjectInFirestore(authUser.uid, created).catch((err) => {
          showToast(extractFriendlyErrorMessage(err));
        });
        showToast('Project synced to your Cloud account');
      } else {
        showToast('Saved locally · Sign in to sync projects across devices');
      }
      return created;
    },
    [authUser, showToast]
  );

  const deleteProject = useCallback(
    (id: string) => {
      const target = projects.find((p) => p.id === id);
      setProjects((prev) => {
        const next = prev.filter((p) => p.id !== id);
        CatalogueRepository.saveProjects(next);
        return next;
      });
      if (target?.roomPhotoUrl && target.roomPhotoUrl.includes('firebasestorage')) {
        void import('../firebase/storageService').then(({ deleteStorageObjectByUrl }) =>
          deleteStorageObjectByUrl(target.roomPhotoUrl!)
        );
      }
      if (authUser && authUser.emailVerified) {
        void deleteProjectInFirestore(authUser.uid, id).catch((err) => {
          showToast(extractFriendlyErrorMessage(err));
        });
      }
      showToast('Project deleted');
    },
    [authUser, projects, showToast]
  );

  const saveQuotation = useCallback(
    (quotation: Omit<Quotation, 'id' | 'quoteNumber' | 'createdAt'>) => {
      const created: Quotation = {
        ...quotation,
        id: `qt-${Date.now()}`,
        userId: authUser?.uid,
        quoteNumber: `WD99-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
        createdAt: new Date().toISOString().slice(0, 10),
      };
      setQuotations((prev) => {
        const next = [created, ...prev];
        CatalogueRepository.saveQuotations(next);
        return next;
      });
      if (authUser && authUser.emailVerified) {
        void createQuotationInFirestore(authUser.uid, created).catch((err) => {
          showToast(extractFriendlyErrorMessage(err));
        });
        showToast(`Quotation ${created.quoteNumber} synced to Firestore`);
      } else {
        showToast(`Quotation ${created.quoteNumber} saved locally`);
      }
      return created;
    },
    [authUser, showToast]
  );

  const updateQuotationStatus = useCallback(
    (id: string, status: Quotation['status']) => {
      const actor = getAuditActor();
      if (!actor) {
        showToast('Admin or Staff sign-in required to update quotation status');
        return;
      }
      void updateQuotationStatusInFirestore(id, status, actor)
        .then(() => setQuotations(prev=>prev.map(q=>q.id===id?{...q,status}:q)))
        .catch(err=>showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  // Admin Product CRUD (Real Firestore writes + Audit Logging)
  const addProduct = useCallback(
    (product: Omit<Product, 'id' | 'createdAt'>) => {
      const actor = getAuditActor();
      const created: Product = {
        ...product,
        id: `prod-${product.code.toLowerCase().replace(/[^a-z0-9]+/g, '-') || Date.now()}`,
        published: product.published !== false,
        archived: Boolean(product.archived),
        createdAt: new Date().toISOString().slice(0, 10),
      };
      if (!actor) {
        showToast('Sign in as Super Admin or Staff to create products in Firestore');
        return created;
      }
      setProducts((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      void createProductInFirestore(product, actor)
        .then((saved) => {
          setProducts((prev) => [saved, ...prev.filter((p) => p.id !== created.id && p.id !== saved.id)]);
          setCatalogueSource('firestore');
          showToast(`Product ${saved.code} saved to Firestore`);
        })
        .catch((err) => {
          showToast(extractFriendlyErrorMessage(err));
        });
      return created;
    },
    [getAuditActor, showToast]
  );

  const upsertProductInState = useCallback((product: Product) => {
    setProducts((prev) => [product, ...prev.filter((p) => p.id !== product.id)]);
    setCatalogueSource('firestore');
  }, []);

  const updateProduct = useCallback(
    (product: Product) => {
      const actor = getAuditActor();
      if (!actor) {
        showToast('Admin or Staff sign-in required');
        return;
      }
      setProducts((prev) => prev.map((p) => (p.id === product.id ? product : p)));
      void updateProductInFirestore(product, actor)
        .then(() => showToast(`Product ${product.code} updated in Firestore`))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  const archiveProduct = useCallback(
    (id: string, archived: boolean) => {
      const actor = getAuditActor();
      if (!actor) {
        showToast('Admin or Staff sign-in required');
        return;
      }
      const target = products.find((p) => p.id === id);
      setProducts((prev) =>
        prev.map((p) => (p.id === id ? { ...p, archived, published: !archived } : p))
      );
      void softArchiveProductInFirestore(id, target?.code || id, archived, actor)
        .then(() => showToast(archived ? 'Product archived (hidden from customers)' : 'Product restored & published'))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, products, showToast]
  );

  const deleteProduct = useCallback(
    (id: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') {
        showToast('Super Admin permission required to permanently delete products');
        return;
      }
      const target = products.find((p) => p.id === id);
      setProducts((prev) => prev.filter((p) => p.id !== id));
      void deleteProductPermanentlyInFirestore(id, target?.code || id, actor)
        .then(() => showToast('Product deleted from Firestore'))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, products, showToast]
  );

  const bulkAddProducts = useCallback(
    (items: Omit<Product, 'id' | 'createdAt'>[]) => {
      const actor = getAuditActor();
      if (!actor) {
        showToast('Sign in as Super Admin or Staff to import products');
        return 0;
      }
      void Promise.all(items.map((item) => createProductInFirestore(item, actor)))
        .then((createdList) => {
          setProducts((prev) => [...createdList, ...prev]);
          setCatalogueSource('firestore');
          showToast(`Imported ${createdList.length} products into Firestore`);
        })
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
      return items.length;
    },
    [getAuditActor, showToast]
  );

  const bulkAdjustPrices = useCallback(
    (categoryId: string, percentDelta: number) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') {
        showToast('Super Admin permission required for bulk pricing');
        return;
      }
      const affected = products.filter(
        (p) => categoryId === 'all-products' || p.categoryId === categoryId
      );
      setProducts((prev) =>
        prev.map((p) => {
          if (categoryId !== 'all-products' && p.categoryId !== categoryId) return p;
          return { ...p, price: Math.max(10, Math.round(p.price * (1 + percentDelta / 100))) };
        })
      );
      void bulkAdjustPricesInFirestore(affected, percentDelta, actor)
        .then(() => showToast(`Prices updated in Firestore (${percentDelta > 0 ? '+' : ''}${percentDelta}%)`))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, products, showToast]
  );

  // Taxonomy & Editorial CRUD
  const addCategory = useCallback(
    (cat: Omit<Category, 'id'>) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') {
        showToast('Super Admin permission required');
        return;
      }
      const id = cat.slug || cat.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const full: Category = { ...cat, id };
      setCategories((prev) => [...prev, full]);
      void saveCategoryInFirestore(full, actor)
        .then(() => showToast(`Category "${cat.name}" saved to Firestore`))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  const deleteCategory = useCallback(
    (id: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      setCategories((prev) => prev.filter((c) => c.id !== id));
      void deleteCategoryInFirestore(id, actor)
        .then(() => showToast('Category deleted from Firestore'))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  const addSubcategory = useCallback(
    (categoryId: string, name: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      const sub: Subcategory = { id: `sub-${Date.now()}`, categoryId, name };
      setSubcategories((prev) => [...prev, sub]);
      void saveSubcategoryInFirestore(sub, actor)
        .then(() => showToast(`Subcategory "${name}" saved to Firestore`))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  const deleteSubcategory = useCallback(
    (id: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      setSubcategories((prev) => prev.filter((s) => s.id !== id));
      void deleteSubcategoryInFirestore(id, actor).catch((err) =>
        showToast(extractFriendlyErrorMessage(err))
      );
    },
    [getAuditActor, showToast]
  );

  const addBrand = useCallback(
    (brand: Omit<Brand, 'id'>) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      const full: Brand = { ...brand, id: `br-${Date.now()}` };
      setBrands((prev) => [...prev, full]);
      void saveBrandInFirestore(full, actor)
        .then(() => showToast(`Brand "${brand.name}" saved to Firestore`))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  const deleteBrand = useCallback(
    (id: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      setBrands((prev) => prev.filter((b) => b.id !== id));
      void deleteBrandInFirestore(id, actor).catch((err) =>
        showToast(extractFriendlyErrorMessage(err))
      );
    },
    [getAuditActor, showToast]
  );

  const addCollection = useCallback(
    (col: Omit<Collection, 'id'>) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      const full: Collection = { ...col, id: `col-${Date.now()}` };
      setCollections((prev) => [...prev, full]);
      void saveCollectionInFirestore(full, actor)
        .then(() => showToast(`Collection "${col.name}" saved to Firestore`))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  const deleteCollection = useCallback(
    (id: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      setCollections((prev) => prev.filter((c) => c.id !== id));
      void deleteCollectionInFirestore(id, actor).catch((err) =>
        showToast(extractFriendlyErrorMessage(err))
      );
    },
    [getAuditActor, showToast]
  );

  const saveBanner = useCallback(
    async (banner: Banner) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') {
        showToast('Super Admin permission required');
        return;
      }
      await saveBannerInFirestore(banner, actor);
      setBanners((prev) => {
        const exists = prev.some((b) => b.id === banner.id);
        return (exists ? prev.map((b) => (b.id === banner.id ? banner : b)) : [...prev, banner]).sort(
          (a, b) => a.sortOrder - b.sortOrder
        );
      });
      showToast(`Banner "${banner.headline}" saved to Firestore`);
    },
    [getAuditActor, showToast]
  );

  const deleteBanner = useCallback(
    async (id: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      await deleteBannerInFirestore(id, actor);
      setBanners((prev) => prev.filter((b) => b.id !== id));
      showToast('Banner deleted');
    },
    [getAuditActor, showToast]
  );

  const saveCatalogueDoc = useCallback(
    async (docItem: CatalogueDocument) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      await saveCatalogueDocInFirestore(docItem, actor);
      setCatalogues((prev) => {
        const exists = prev.some((c) => c.id === docItem.id);
        return exists ? prev.map((c) => (c.id === docItem.id ? docItem : c)) : [docItem, ...prev];
      });
      showToast(`Catalogue "${docItem.title}" saved to Firestore`);
    },
    [getAuditActor, showToast]
  );

  const deleteCatalogueDoc = useCallback(
    async (id: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      await deleteCatalogueDocInFirestore(id, actor);
      setCatalogues((prev) => prev.filter((c) => c.id !== id));
      showToast('Catalogue deleted');
    },
    [getAuditActor, showToast]
  );

  const addCustomer = useCallback(
    (cust: Omit<CustomerRecord, 'id' | 'lastActive'>) => {
      setCustomers((prev) => [
        { ...cust, id: `cust-${Date.now()}`, lastActive: new Date().toISOString().slice(0, 10) },
        ...prev,
      ]);
      showToast(`Customer ${cust.name} noted (customers register via Firebase Auth)`);
    },
    [showToast]
  );

  const updateOrderStatus = useCallback(
    (id: string, status: OrderEnquiry['status']) => {
      const actor = getAuditActor();
      if (!actor) return;
      void updateOrderStatusInFirestore(id, status, actor)
        .then(() => {setOrders(prev=>prev.map(o=>o.id===id?{...o,status}:o));showToast(`Order status updated to ${status}`)})
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  const updateEnquiryStatus = useCallback(
    (id: string, status: EnquiryRecord['status']) => {
      const actor = getAuditActor();
      if (!actor) return;
      setEnquiries((prev) => prev.map((e) => (e.id === id ? { ...e, status } : e)));
      void updateEnquiryStatusInFirestore(id, status, actor)
        .then(() => showToast(`Enquiry status updated to ${status}`))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  const updateSettings = useCallback(
    (next: AdminSettings) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') {
        showToast('Super Admin permission required to update global settings');
        return;
      }
      setSettings(next);
      CatalogueRepository.saveSettings(next);
      void savePublicAppSettings(next, actor)
        .then(() => showToast('Application settings saved to Firestore'))
        .catch((err) => showToast(extractFriendlyErrorMessage(err)));
    },
    [getAuditActor, showToast]
  );

  const addStaffMember = useCallback(
    async (target: { uid: string; email: string; displayName?: string; assignedCategories: string[] }) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') throw new Error('Super Admin only');
      await grantStaffRole(target, actor);
      await refreshAdminOps();
      showToast(`Staff access granted to ${target.email}`);
    },
    [getAuditActor, refreshAdminOps, showToast]
  );

  const removeStaffMember = useCallback(
    async (uid: string, email: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      await revokeStaffRole(uid, email, actor);
      setStaffRegistry((prev) => prev.filter((s) => s.uid !== uid));
      showToast(`Revoked Staff access for ${email}`);
    },
    [getAuditActor, showToast]
  );

  const addSuperAdmin = useCallback(
    async (target: { uid: string; email: string; displayName?: string }) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') throw new Error('Super Admin only');
      await grantSuperAdminRole(target, actor);
      await refreshAdminOps();
      showToast(`Super Admin role granted to ${target.email}`);
    },
    [getAuditActor, refreshAdminOps, showToast]
  );

  const removeSuperAdmin = useCallback(
    async (uid: string, email: string) => {
      const actor = getAuditActor();
      if (!actor || actor.role !== 'super_admin') return;
      await revokeSuperAdminRole(uid, email, actor);
      setAdminRegistry((prev) => prev.filter((a) => a.uid !== uid));
      showToast(`Revoked Super Admin role for ${email}`);
    },
    [getAuditActor, showToast]
  );

  const resetDemoData = useCallback(() => {
    const fresh = CatalogueRepository.resetAllToSample();
    if (catalogueSource !== 'firestore') {
      setProducts(fresh.products);
      setCategories(fresh.categories);
      setSubcategories(fresh.subcategories);
      setBrands(fresh.brands);
      setCollections(fresh.collections);
    }
    setCart(fresh.cart);
    setSelectedLocationState(fresh.selectedLocation);
    showToast('Local session cache reset (Firestore records untouched)');
  }, [catalogueSource, showToast]);

  const value: AppContextValue = {
    authUser,
    userProfile,
    userRole,
    assignedCategories,
    authLoading,
    authModalOpen,
    setAuthModalOpen,
    loginWithGoogle,
    loginWithEmail,
    registerCustomerAccount,
    requestPasswordReset,
    resendEmailVerification,
    logout,
    updateProfileDetails,
    connectionHealth,
    catalogueSource,
    loadingCatalogue,
    hasMoreFirestoreProducts,
    loadingMoreProducts,
    loadMoreFirestoreProducts,
    refreshCatalogueFromFirestore,
    runSampleCatalogueMigration,
    currentPage,
    activeProductId,
    adminSection,
    activeCalculatorMode,
    setActiveCalculatorMode,
    openCalculatorMode,
    navigate,
    setAdminSection,
    language,
    toggleLanguage,
    setLanguage,
    selectedLocation,
    setSelectedLocation,
    products,
    categories,
    subcategories,
    brands,
    collections,
    banners,
    catalogues,
    combinations,
    wishlistIds,
    recentlyViewedIds,
    cart,
    quotations,
    projects,
    customers,
    orders,
    syncOrder14:o=>setOrders(prev=>[o,...prev.filter(v=>v.id!==o.id)]),
    enquiries,
    adminRegistry,
    staffRegistry,
    auditLogs,
    settings,
    filters,
    setFilters,
    resetFilters,
    quickPreviewProduct,
    setQuickPreviewProduct,
    isBagOpen,
    setIsBagOpen,
    isMenuOpen,
    setIsMenuOpen,
    preselectedToolProductId,
    draftQuoteItems,
    setDraftQuoteItems,
    openProductInCalculator,
    addProductToQuotationDraft,
    addBatchToQuotationDraft,
    toggleWishlist,
    isWishlisted,
    addToCart,
    updateCartQty,
    removeFromCart,
    clearCart,
    submitBagEnquiry,
    submitProductEnquiry,
    saveProject,
    deleteProject,
    syncQuote138: q=>setQuotations(prev=>[q,...prev.filter(p=>p.id!==q.id)]),
    saveQuotation,
    updateQuotationStatus,
    addProduct,
    upsertProductInState,
    updateProduct,
    archiveProduct,
    deleteProduct,
    bulkAddProducts,
    bulkAdjustPrices,
    addCategory,
    deleteCategory,
    addSubcategory,
    deleteSubcategory,
    addBrand,
    deleteBrand,
    addCollection,
    deleteCollection,
    saveBanner,
    deleteBanner,
    saveCatalogueDoc,
    deleteCatalogueDoc,
    addCustomer,
    updateOrderStatus,
    updateEnquiryStatus,
    updateSettings,
    addStaffMember,
    removeStaffMember,
    addSuperAdmin,
    removeSuperAdmin,
    refreshAdminOps,
    resetDemoData,
    toast,
    showToast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
