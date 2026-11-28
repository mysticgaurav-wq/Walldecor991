import React, { useEffect, useState } from 'react';
import { Lock, Plus, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ASSETS } from '../../data/assets';
import { AvailabilityStatus, PriceUnit, Product, ProductCommercial, ProductMediaGallery } from '../../types';
import { fetchProductCommercial, saveProductCommercial } from '../../firebase/firestoreService';
import { allocateSkuBatchTransactional } from '../../firebase/catalogueImportService';
import { classifyStorageError, uploadProductImagePair } from '../../firebase/storageService';
import { extractFriendlyErrorMessage } from '../../firebase/errorHandler';
import { CATEGORY_ATTRIBUTE_TEMPLATES, EXTRA_PUBLIC_ATTRIBUTE_OPTIONS } from '../../utils/catalogueImportEngine';

interface ProductFormModalProps {
  open: boolean;
  editingProduct: Product | null;
  onClose: () => void;
}

const IMAGE_PRESETS = [
  { label: 'Wallpaper Studio', url: ASSETS.studio.wallpaper },
  { label: 'Marble & Fluted Panel', url: ASSETS.studio.marblePanel },
  { label: 'Balcony Green & Turf', url: ASSETS.studio.greenBalcony },
  { label: 'Living Room Showcase', url: ASSETS.hero.livingRoom },
  { label: 'Dining UV Marble', url: ASSETS.hero.diningMarble },
  { label: 'Bedroom Custom Mural', url: ASSETS.hero.bedroomMural },
];

export function ProductFormModal({ open, editingProduct, onClose }: ProductFormModalProps) {
  const {
    authUser,
    userRole,
    categories,
    subcategories,
    brands,
    collections,
    addProduct,
    updateProduct,
    showToast,
  } = useApp();

  const physicalCategories = categories.filter((c) => c.id !== 'all-products');
  const isSuperAdmin = userRole === 'super_admin';

  const [activeTab, setActiveTab] = useState<'details' | 'commercial'>('details');

  // Public catalogue fields
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [categoryId, setCategoryId] = useState('wallpaper');
  const [subcategory, setSubcategory] = useState('');
  const [brand, setBrand] = useState(brands[0]?.name ?? 'WALLDECOR99 Signature');
  const [collection, setCollection] = useState(collections[0]?.name ?? 'Heritage Botanicals 2026');
  const [catalogueName, setCatalogueName] = useState('');
  const [material, setMaterial] = useState('');
  const [design, setDesign] = useState('');
  const [texture, setTexture] = useState('');
  const [style, setStyle] = useState('');
  const [roomsInput, setRoomsInput] = useState('');
  const [price, setPrice] = useState<number>(2500);
  const [mrp, setMrp] = useState<number>(2900);
  const [unit, setUnit] = useState<PriceUnit>('per roll');
  const [coverageSqFt, setCoverageSqFt] = useState<number>(57);
  const [width, setWidth] = useState('');
  const [height, setHeight] = useState('');
  const [thickness, setThickness] = useState('');
  const [dimensions, setDimensions] = useState('');
  const [finish, setFinish] = useState('Matte Architectural');
  const [availability, setAvailability] = useState<AvailabilityStatus>('In Stock');
  const [featured, setFeatured] = useState(false);
  const [trending, setTrending] = useState(false);
  const [published, setPublished] = useState(true);
  const [archived, setArchived] = useState(false);
  const [colorName, setColorName] = useState('Warm Ivory');
  const [colorHex, setColorHex] = useState('#EDE6DB');
  const [description, setDescription] = useState('');
  const [installationInfo, setInstallationInfo] = useState('');
  const [imageUrl, setImageUrl] = useState<string>(ASSETS.studio.wallpaper);
  const [thumbnailUrl, setThumbnailUrl] = useState<string>('');
  const [supplierSku, setSupplierSku] = useState('');
  const [mediaGallery, setMediaGallery] = useState<ProductMediaGallery>({});
  const [attributes, setAttributes] = useState<Record<string, string | number | boolean>>({});
  const [customAttrKey, setCustomAttrKey] = useState('');
  const [customAttrVal, setCustomAttrVal] = useState('');
  const [generatingSku, setGeneratingSku] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadNotice, setUploadNotice] = useState('');
  const [error, setError] = useState('');

  // Confidential commercial fields (Super Admin ONLY — stored in /productCommercials/{productId})
  const [supplierName, setSupplierName] = useState('');
  const [supplierCode, setSupplierCode] = useState('');
  const [supplierContact, setSupplierContact] = useState('');
  const [purchasePrice, setPurchasePrice] = useState<number>(0);
  const [minOrderQty, setMinOrderQty] = useState<number>(1);
  const [internalNotes, setInternalNotes] = useState('');
  const [savingCommercial, setSavingCommercial] = useState(false);

  useEffect(() => {
    if (!open) return;
    setActiveTab('details');
    setUploadProgress(null);
    setUploadNotice('');
    setError('');

    if (editingProduct) {
      setCode(editingProduct.code);
      setName(editingProduct.name);
      setNameHi(editingProduct.nameHi);
      setCategoryId(editingProduct.categoryId);
      setSubcategory(editingProduct.subcategory);
      setBrand(editingProduct.brand);
      setCollection(editingProduct.collection);
      setCatalogueName(editingProduct.catalogueName ?? '');
      setMaterial(editingProduct.material);
      setDesign(editingProduct.design);
      setTexture(editingProduct.texture ?? editingProduct.finish);
      setStyle(editingProduct.style ?? editingProduct.styleTags?.[0] ?? '');
      setRoomsInput((editingProduct.rooms || []).join(', '));
      setPrice(editingProduct.price);
      setMrp(editingProduct.mrp ?? Math.round(editingProduct.price * 1.15));
      setUnit(editingProduct.unit);
      setCoverageSqFt(editingProduct.coverageSqFt);
      setWidth(editingProduct.width ?? '');
      setHeight(editingProduct.height ?? '');
      setThickness(editingProduct.thickness ?? '');
      setDimensions(editingProduct.dimensions);
      setFinish(editingProduct.finish);
      setAvailability(editingProduct.availability);
      setFeatured(editingProduct.featured);
      setTrending(Boolean(editingProduct.trending));
      setPublished(editingProduct.published !== false);
      setArchived(Boolean(editingProduct.archived));
      setColorName(editingProduct.colors[0]?.name ?? 'Warm Ivory');
      setColorHex(editingProduct.colors[0]?.hex ?? '#EDE6DB');
      setDescription(editingProduct.description);
      setInstallationInfo(editingProduct.installationInfo);
      setImageUrl(editingProduct.mainImage || editingProduct.images[0] || ASSETS.studio.wallpaper);
      setThumbnailUrl(editingProduct.thumbnailImage ?? '');
      setSupplierSku(editingProduct.supplierSku ?? '');
      setMediaGallery(editingProduct.mediaGallery ?? {});
      setAttributes(editingProduct.attributes ?? {});

      if (isSuperAdmin) {
        void fetchProductCommercial(editingProduct.id)
          .then((comm) => {
            if (comm) {
              setSupplierName(comm.supplierName);
              setSupplierCode(comm.supplierCode ?? '');
              setSupplierContact(comm.supplierContact ?? '');
              setPurchasePrice(comm.purchasePrice);
              setMinOrderQty(comm.minOrderQty ?? 1);
              setInternalNotes(comm.internalNotes ?? '');
            } else {
              setSupplierName('');
              setSupplierCode('');
              setSupplierContact('');
              setPurchasePrice(0);
              setMinOrderQty(1);
              setInternalNotes('');
            }
          })
          .catch(() => {});
      }
    } else {
      setCode(`WD-${Math.floor(1000 + Math.random() * 9000)}`);
      setName('');
      setNameHi('');
      setCategoryId('wallpaper');
      setSubcategory('Botanical & Silk');
      setBrand(brands[0]?.name ?? 'WALLDECOR99 Signature');
      setCollection(collections[0]?.name ?? 'Heritage Botanicals 2026');
      setCatalogueName('2026 Studio Edition');
      setMaterial('Non-Woven Vinyl');
      setDesign('Contemporary Architectural');
      setTexture('Woven Linen Matte');
      setStyle('Modern');
      setRoomsInput('Living Room, Bedroom');
      setPrice(2850);
      setMrp(3350);
      setUnit('per roll');
      setCoverageSqFt(57);
      setWidth('0.53m');
      setHeight('10.05m');
      setThickness('240 GSM');
      setDimensions('0.53m × 10.05m (57 sq.ft)');
      setFinish('Matte Embossed');
      setAvailability('In Stock');
      setFeatured(false);
      setTrending(false);
      setPublished(true);
      setArchived(false);
      setColorName('Champagne Ivory');
      setColorHex('#DFD2BC');
      setDescription('');
      setInstallationInfo('Professional dry-surface adhesive installation recommended.');
      setImageUrl(ASSETS.studio.wallpaper);
      setThumbnailUrl('');
      setSupplierSku('');
      setMediaGallery({});
      setAttributes({});
      setSupplierName('');
      setSupplierCode('');
      setSupplierContact('');
      setPurchasePrice(0);
      setMinOrderQty(1);
      setInternalNotes('');
    }
  }, [open, editingProduct, brands, collections, isSuperAdmin]);

  if (!open) return null;

  const matchingSubcategories = subcategories.filter((s) => s.categoryId === categoryId);
  const computedDiscount = mrp > price ? Math.min(95, Math.round(((mrp - price) / mrp) * 100)) : 0;
  const computedMargin =
    purchasePrice > 0 && price > 0 ? Math.round(((price - purchasePrice) / price) * 100) : 0;

  const handleStorageImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadNotice('');
    setUploadProgress(5);
    try {
      const targetId = editingProduct?.id || `prod-${code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      const res = await uploadProductImagePair(targetId, file, (pct) => setUploadProgress(pct));
      setImageUrl(res.mainImageUrl);
      setThumbnailUrl(res.thumbnailUrl);
      setUploadProgress(null);
      showToast('Compressed image & thumbnail uploaded to Firebase Storage');
    } catch (err) {
      setUploadProgress(null);
      const classified = classifyStorageError(err);
      setUploadNotice(classified.message);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim() || !material.trim() || price <= 0) {
      setError('Product code, name, material, and a valid positive price are required.');
      return;
    }

    const rooms = roomsInput
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);

    const payload: Omit<Product, 'id' | 'createdAt'> = {
      code: code.trim().toUpperCase(),
      name: name.trim(),
      nameHi: nameHi.trim() || name.trim(),
      categoryId,
      subcategory: subcategory.trim() || matchingSubcategories[0]?.name || 'General',
      brand,
      collection,
      catalogueName: catalogueName.trim() || undefined,
      material: material.trim(),
      color: colorName.trim() || 'Ivory',
      design: design.trim() || 'Architectural Modern',
      texture: texture.trim() || finish.trim(),
      style: style.trim() || undefined,
      rooms,
      styleTags: style.trim() ? [style.trim()] : undefined,
      price: Number(price),
      mrp: mrp >= price ? Number(mrp) : undefined,
      discountPercent: computedDiscount,
      unit,
      coverageSqFt: Math.max(0.5, Number(coverageSqFt) || 1),
      width: width.trim() || undefined,
      height: height.trim() || undefined,
      thickness: thickness.trim() || undefined,
      dimensions: dimensions.trim() || 'Standard specification',
      finish: finish.trim() || 'Matte',
      colors: [{ name: colorName.trim() || 'Ivory', hex: colorHex }],
      availability,
      featured,
      trending,
      published: !archived && published,
      archived,
      description:
        description.trim() || 'Premium architectural interior surface curated by WALLDECOR99.',
      installationInfo:
        installationInfo.trim() || 'Standard professional interior installation recommended.',
      mainImage: imageUrl,
      thumbnailImage: thumbnailUrl || mediaGallery.thumbnail || imageUrl,
      visualizerTextureImage: mediaGallery.texture || imageUrl,
      images: [imageUrl, mediaGallery.preview, mediaGallery.lifestyle, mediaGallery.closeup]
        .filter((u): u is string => Boolean(u && u.trim() && !u.startsWith('data:')))
        .filter((v, i, arr) => arr.indexOf(v) === i),
      supplierSku: supplierSku.trim() || undefined,
      mediaGallery: Object.keys(mediaGallery).length > 0 ? { ...mediaGallery, original: imageUrl } : undefined,
      attributes: Object.keys(attributes).length > 0 ? attributes : undefined,
    };

    if (editingProduct) {
      updateProduct({
        ...editingProduct,
        ...payload,
        colors:
          editingProduct.colors.length > 1
            ? [{ name: colorName.trim() || 'Ivory', hex: colorHex }, ...editingProduct.colors.slice(1)]
            : payload.colors,
        images:
          editingProduct.images.length > 1
            ? [imageUrl, ...editingProduct.images.slice(1)]
            : [imageUrl],
      });
    } else {
      addProduct(payload);
    }

    onClose();
  };

  const handleSaveCommercial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct || !authUser || !isSuperAdmin) return;
    if (!supplierName.trim()) {
      setError('Supplier name is required for commercial records.');
      return;
    }
    setSavingCommercial(true);
    setError('');
    try {
      const record: ProductCommercial = {
        productId: editingProduct.id,
        supplierName: supplierName.trim(),
        supplierCode: supplierCode.trim() || undefined,
        supplierContact: supplierContact.trim() || undefined,
        purchasePrice: Number(purchasePrice) || 0,
        profitMarginPercent: computedMargin,
        minOrderQty: Number(minOrderQty) || 1,
        internalNotes: internalNotes.trim() || undefined,
      };
      await saveProductCommercial(record, {
        uid: authUser.uid,
        email: authUser.email || 'admin@walldecor99.com',
        role: 'super_admin',
      });
      showToast(`Confidential commercial data saved to productCommercials/${editingProduct.id}`);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSavingCommercial(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#292929]/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="product-form-title"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-15 px-6 flex items-center justify-between border-b border-[#EDE6DB] bg-[#FAF8F2]">
          <div>
            <h2 id="product-form-title" className="font-display text-base sm:text-lg font-semibold text-[#292929]">
              {editingProduct ? `Edit Product · ${editingProduct.code}` : 'Add New Firestore Product'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product form"
            className="w-9 h-9 rounded-xl hover:bg-[#EDE6DB] flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Strip (Commercial tab restricted to Super Admin editing existing SKU) */}
        {editingProduct && isSuperAdmin && (
          <div className="px-6 pt-3 pb-2 border-b border-[#EDE6DB] flex gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('details')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                activeTab === 'details' ? 'bg-[#292929] text-white' : 'bg-[#FAF8F2] text-[#292929]/70'
              }`}
            >
              Public Catalogue Specs
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('commercial')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'commercial' ? 'bg-[#292929] text-white' : 'bg-[#FAF8F2] text-[#8C6D3F]'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              Confidential Commercial (Super Admin)
            </button>
          </div>
        )}

        {activeTab === 'details' ? (
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
            {error && (
              <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                {error}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
              <div>
                <label htmlFor="pf-code" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Unique SKU *
                </label>
                <div className="flex gap-1">
                  <input
                    id="pf-code"
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm uppercase"
                  />
                  <button
                    type="button"
                    disabled={generatingSku}
                    title="Allocate transactional collision-free SKU"
                    onClick={async () => {
                      setGeneratingSku(true);
                      try {
                        const [nextSku] = await allocateSkuBatchTransactional(categoryId, 1);
                        setCode(nextSku);
                        showToast(`Allocated transactional SKU ${nextSku}`);
                      } catch (err) {
                        setError(extractFriendlyErrorMessage(err));
                      } finally {
                        setGeneratingSku(false);
                      }
                    }}
                    className="h-10 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#C5A574] text-[#8C6D3F] cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${generatingSku ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="pf-sup-sku" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Supplier SKU
                </label>
                <input
                  id="pf-sup-sku"
                  type="text"
                  value={supplierSku}
                  onChange={(e) => setSupplierSku(e.target.value)}
                  placeholder="Optional factory code"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="pf-name" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Product Name (English) *
                </label>
                <input
                  id="pf-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Como Travertine Fluted Wall Panel"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="pf-name-hi" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Product Name (Hindi)
                </label>
                <input
                  id="pf-name-hi"
                  type="text"
                  value={nameHi}
                  onChange={(e) => setNameHi(e.target.value)}
                  placeholder="हिन्दी नाम"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
              <div>
                <label htmlFor="pf-cat-book" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Catalogue Name
                </label>
                <input
                  id="pf-cat-book"
                  type="text"
                  value={catalogueName}
                  onChange={(e) => setCatalogueName(e.target.value)}
                  placeholder="e.g. Milano Vol. 4"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="pf-cat" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Category
                </label>
                <select
                  id="pf-cat"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm bg-white"
                >
                  {physicalCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="pf-sub" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Subcategory
                </label>
                <input
                  id="pf-sub"
                  type="text"
                  list="subcat-suggestions"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
                <datalist id="subcat-suggestions">
                  {matchingSubcategories.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label htmlFor="pf-price" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Selling Price (₹) *
                </label>
                <input
                  id="pf-price"
                  type="number"
                  min={1}
                  value={price}
                  onChange={(e) => setPrice(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="pf-mrp" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  MRP (₹) {computedDiscount > 0 ? `(${computedDiscount}% off)` : ''}
                </label>
                <input
                  id="pf-mrp"
                  type="number"
                  min={0}
                  value={mrp}
                  onChange={(e) => setMrp(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="pf-unit" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Unit
                </label>
                <select
                  id="pf-unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as PriceUnit)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm bg-white"
                >
                  <option value="per roll">per roll</option>
                  <option value="per panel">per panel</option>
                  <option value="per sqft">per sqft</option>
                  <option value="per piece">per piece</option>
                </select>
              </div>
              <div>
                <label htmlFor="pf-cov" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Coverage (sq.ft)
                </label>
                <input
                  id="pf-cov"
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={coverageSqFt}
                  onChange={(e) => setCoverageSqFt(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="pf-width" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Width
                </label>
                <input
                  id="pf-width"
                  type="text"
                  value={width}
                  onChange={(e) => setWidth(e.target.value)}
                  placeholder="e.g. 0.53m"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
              <div>
                <label htmlFor="pf-height" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Height / Length
                </label>
                <input
                  id="pf-height"
                  type="text"
                  value={height}
                  onChange={(e) => setHeight(e.target.value)}
                  placeholder="e.g. 10.05m"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
              <div>
                <label htmlFor="pf-thick" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Thickness / GSM
                </label>
                <input
                  id="pf-thick"
                  type="text"
                  value={thickness}
                  onChange={(e) => setThickness(e.target.value)}
                  placeholder="e.g. 12mm / 240 GSM"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="pf-material" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Material *
                </label>
                <input
                  id="pf-material"
                  type="text"
                  value={material}
                  onChange={(e) => setMaterial(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
              <div>
                <label htmlFor="pf-texture" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Texture / Finish
                </label>
                <input
                  id="pf-texture"
                  type="text"
                  value={texture}
                  onChange={(e) => setTexture(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
              <div>
                <label htmlFor="pf-style" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Style
                </label>
                <input
                  id="pf-style"
                  type="text"
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  placeholder="Luxury / Modern / Floral"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="pf-brand" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Brand
                </label>
                <select
                  id="pf-brand"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm bg-white"
                >
                  {brands.map((b) => (
                    <option key={b.id} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="pf-col" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Collection
                </label>
                <select
                  id="pf-col"
                  value={collection}
                  onChange={(e) => setCollection(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm bg-white"
                >
                  {collections.map((col) => (
                    <option key={col.id} value={col.name}>
                      {col.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="pf-avail" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Stock Status
                </label>
                <select
                  id="pf-avail"
                  value={availability}
                  onChange={(e) => setAvailability(e.target.value as AvailabilityStatus)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm bg-white"
                >
                  <option value="In Stock">In Stock</option>
                  <option value="Low Stock">Low Stock</option>
                  <option value="Made to Order">Made to Order</option>
                  <option value="Out of Stock">Out of Stock</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="pf-rooms" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Suitable Rooms (comma-separated)
                </label>
                <input
                  id="pf-rooms"
                  type="text"
                  value={roomsInput}
                  onChange={(e) => setRoomsInput(e.target.value)}
                  placeholder="Living Room, Bedroom, Office"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
              <div>
                <label htmlFor="pf-color" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Primary Colour
                </label>
                <div className="flex gap-2">
                  <input
                    type="color"
                    aria-label="Colour swatch hex"
                    value={colorHex}
                    onChange={(e) => setColorHex(e.target.value)}
                    className="w-10 h-10 rounded-lg border border-[#292929]/15 p-1 bg-white"
                  />
                  <input
                    id="pf-color"
                    type="text"
                    value={colorName}
                    onChange={(e) => setColorName(e.target.value)}
                    className="flex-1 h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Image Asset Selector + Firebase Storage Compressed Upload */}
            <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="pf-img" className="text-xs font-semibold text-[#292929]">
                  Main Product Image (Studio Preset or Firebase Storage)
                </label>
                <label className="h-8 px-3 rounded-lg bg-white border border-[#C5A574] text-[11px] font-semibold text-[#292929] inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#8C6D3F]" />
                  {uploadProgress !== null ? `Uploading ${uploadProgress}%` : 'Upload Compressed'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/avif"
                    onChange={handleStorageImageUpload}
                    className="hidden"
                  />
                </label>
              </div>
              <select
                id="pf-img"
                value={IMAGE_PRESETS.some((p) => p.url === imageUrl) ? imageUrl : ''}
                onChange={(e) => {
                  if (e.target.value) setImageUrl(e.target.value);
                }}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm bg-white"
              >
                <option value="">Custom / Uploaded URL</option>
                {IMAGE_PRESETS.map((preset) => (
                  <option key={preset.url} value={preset.url}>
                    {preset.label}
                  </option>
                ))}
              </select>
              {uploadNotice && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                  {uploadNotice}
                </p>
              )}

              {/* Multi-Role Image Slots */}
              <details className="pt-2 border-t border-[#E8E2D8]">
                <summary className="text-xs font-semibold text-[#8C6D3F] cursor-pointer">
                  Multi-Role Media Slots (Preview, Lifestyle, Seamless Texture, Close-Up, Installation)
                </summary>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2.5">
                  {(
                    [
                      { key: 'preview', label: 'Preview Image URL' },
                      { key: 'lifestyle', label: 'Room / Lifestyle Image URL' },
                      { key: 'texture', label: 'Seamless Texture Image URL' },
                      { key: 'closeup', label: 'Close-Up Material Detail URL' },
                      { key: 'installation', label: 'Installation Reference URL' },
                    ] as const
                  ).map((slot) => (
                    <div key={slot.key}>
                      <label className="block text-[11px] text-[#292929]/65 mb-0.5">{slot.label}</label>
                      <input
                        type="text"
                        value={String(mediaGallery[slot.key] || '')}
                        onChange={(e) =>
                          setMediaGallery((prev) => ({ ...prev, [slot.key]: e.target.value }))
                        }
                        placeholder="https://... or /images/..."
                        className="w-full h-8 px-2.5 rounded-lg border border-[#292929]/15 bg-white text-xs"
                      />
                    </div>
                  ))}
                </div>
              </details>
            </div>

            {/* Category-Specific & Custom Product Attributes */}
            <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-4 space-y-3">
              <p className="text-xs font-semibold text-[#292929]">
                Category-Specific Technical Attributes ({categoryId})
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(CATEGORY_ATTRIBUTE_TEMPLATES[categoryId] || []).map((field) => (
                  <div key={field.key}>
                    <label className="block text-[11px] text-[#292929]/70 mb-0.5">{field.label}</label>
                    {field.type === 'boolean' ? (
                      <label className="inline-flex items-center gap-2 text-xs text-[#292929] h-8 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(attributes[field.key])}
                          onChange={(e) =>
                            setAttributes((prev) => ({ ...prev, [field.key]: e.target.checked }))
                          }
                          className="w-4 h-4 accent-[#C5A574]"
                        />
                        Yes / Supported
                      </label>
                    ) : field.type === 'select' ? (
                      <select
                        value={String(attributes[field.key] ?? '')}
                        onChange={(e) =>
                          setAttributes((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                        className="w-full h-8 px-2.5 rounded-lg border border-[#292929]/15 bg-white text-xs"
                      >
                        <option value="">Select...</option>
                        {(field.options || []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={field.type === 'number' ? 'number' : 'text'}
                        value={String(attributes[field.key] ?? '')}
                        placeholder={field.placeholder}
                        onChange={(e) =>
                          setAttributes((prev) => ({
                            ...prev,
                            [field.key]:
                              field.type === 'number' && e.target.value !== ''
                                ? Number(e.target.value)
                                : e.target.value,
                          }))
                        }
                        className="w-full h-8 px-2.5 rounded-lg border border-[#292929]/15 bg-white text-xs"
                      />
                    )}
                  </div>
                ))}
              </div>

              {/* Add Custom Attribute Without Code Changes */}
              <div className="pt-2 border-t border-[#E8E2D8] space-y-2">
                <p className="text-[11px] font-medium text-[#8C6D3F]">Custom Specifications</p>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(attributes)
                    .filter(([k]) => !(CATEGORY_ATTRIBUTE_TEMPLATES[categoryId] || []).some((f) => f.key === k))
                    .map(([k, v]) => (
                      <span
                        key={k}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-[#E8E2D8] text-[11px]"
                      >
                        <strong>{k}:</strong> {String(v)}
                        <button
                          type="button"
                          onClick={() =>
                            setAttributes((prev) => {
                              const next = { ...prev };
                              delete next[k];
                              return next;
                            })
                          }
                          className="text-red-500 ml-0.5 cursor-pointer"
                          aria-label={`Remove attribute ${k}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                </div>
                <div className="flex gap-2">
                  <select
                    value={customAttrKey}
                    onChange={(e) => setCustomAttrKey(e.target.value)}
                    aria-label="Specification attribute"
                    className="flex-1 h-8 px-2.5 rounded-lg border border-[#292929]/15 bg-white text-xs"
                  >
                    <option value="">Select public specification...</option>
                    {EXTRA_PUBLIC_ATTRIBUTE_OPTIONS.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={customAttrVal}
                    onChange={(e) => setCustomAttrVal(e.target.value)}
                    placeholder="Value"
                    className="flex-1 h-8 px-2.5 rounded-lg border border-[#292929]/15 bg-white text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!customAttrKey.trim() || !customAttrVal.trim()) return;
                      setAttributes((prev) => ({
                        ...prev,
                        [customAttrKey.trim()]: customAttrVal.trim(),
                      }));
                      setCustomAttrKey('');
                      setCustomAttrVal('');
                    }}
                    className="h-8 px-3 rounded-lg bg-[#292929] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3 text-[#C5A574]" /> Add
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="pf-desc" className="block text-xs font-medium text-[#292929]/70 mb-1">
                Product Description
              </label>
              <textarea
                id="pf-desc"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full p-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#292929] cursor-pointer">
                <input
                  type="checkbox"
                  checked={published}
                  onChange={(e) => setPublished(e.target.checked)}
                  className="w-4 h-4 accent-[#C5A574]"
                />
                Published (Visible to Customers)
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#292929] cursor-pointer">
                <input
                  type="checkbox"
                  checked={featured}
                  onChange={(e) => setFeatured(e.target.checked)}
                  className="w-4 h-4 accent-[#C5A574]"
                />
                Featured
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#292929] cursor-pointer">
                <input
                  type="checkbox"
                  checked={trending}
                  onChange={(e) => setTrending(e.target.checked)}
                  className="w-4 h-4 accent-[#C5A574]"
                />
                Trending
              </label>
            </div>

            <div className="pt-3 border-t border-[#EDE6DB] flex justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="h-11 px-5 rounded-xl border border-[#292929]/15 text-xs font-semibold text-[#292929] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-11 px-6 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold cursor-pointer"
              >
                {editingProduct ? 'Save to Firestore' : 'Create Product'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSaveCommercial} className="flex-1 overflow-y-auto p-6 space-y-4">
            <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3.5 text-xs text-[#292929]/75">
              <strong className="text-[#292929]">Isolated Collection Security:</strong> These fields
              are stored in <code className="bg-white px-1.5 py-0.5 rounded">productCommercials/{editingProduct?.id}</code>{' '}
              and strictly blocked from Customers, Guests, and Staff by deployed Firestore Security Rules.
            </div>

            {error && (
              <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                {error}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="comm-sup" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Supplier Name *
                </label>
                <input
                  id="comm-sup"
                  type="text"
                  required
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="e.g. Milano Wallcoverings S.r.l."
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
              <div>
                <label htmlFor="comm-code" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Supplier SKU / Code
                </label>
                <input
                  id="comm-code"
                  type="text"
                  value={supplierCode}
                  onChange={(e) => setSupplierCode(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>
              <div>
                <label htmlFor="comm-cost" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Purchase Price (₹)
                </label>
                <input
                  id="comm-cost"
                  type="number"
                  min={0}
                  value={purchasePrice}
                  onChange={(e) => setPurchasePrice(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="comm-moq" className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Min Order Qty · Est. Margin ({computedMargin}%)
                </label>
                <input
                  id="comm-moq"
                  type="number"
                  min={1}
                  value={minOrderQty}
                  onChange={(e) => setMinOrderQty(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm tabular-nums"
                />
              </div>
            </div>

            <div>
              <label htmlFor="comm-contact" className="block text-xs font-medium text-[#292929]/70 mb-1">
                Supplier Contact / Representative
              </label>
              <input
                id="comm-contact"
                type="text"
                value={supplierContact}
                onChange={(e) => setSupplierContact(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>

            <div>
              <label htmlFor="comm-notes" className="block text-xs font-medium text-[#292929]/70 mb-1">
                Internal Notes
              </label>
              <textarea
                id="comm-notes"
                rows={3}
                value={internalNotes}
                onChange={(e) => setInternalNotes(e.target.value)}
                className="w-full p-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>

            <div className="pt-3 border-t border-[#EDE6DB] flex justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="h-11 px-5 rounded-xl border border-[#292929]/15 text-xs font-semibold text-[#292929] cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={savingCommercial}
                className="h-11 px-6 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingCommercial ? 'Saving...' : 'Save Confidential Record'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
