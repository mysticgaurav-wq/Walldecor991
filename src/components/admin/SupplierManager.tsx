import React, { useMemo, useState } from 'react';
import {
  Building2,
  Edit3,
  Lock,
  Phone,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Category, SupplierRecord } from '../../types';
import { AuditActor } from '../../firebase/firestoreService';
import {
  deleteSupplierInFirestore,
  saveSupplierInFirestore,
} from '../../firebase/catalogueImportService';
import { extractFriendlyErrorMessage } from '../../firebase/errorHandler';

interface SupplierManagerProps {
  suppliers: SupplierRecord[];
  categories: Category[];
  actor: AuditActor;
  isSuperAdmin: boolean;
  onSuppliersChange: (next: SupplierRecord[]) => void;
  onToast: (msg: string) => void;
}

const EMPTY_SUPPLIER: Omit<SupplierRecord, 'id' | 'createdAt' | 'updatedAt'> = {
  supplierName: '',
  companyName: '',
  contactPerson: '',
  mobileNumber: '',
  whatsappNumber: '',
  email: '',
  city: '',
  state: '',
  address: '',
  gstNumber: '',
  productCategories: [],
  brandsSupplied: [],
  leadTimeDays: 7,
  paymentTerms: '',
  notes: '',
  status: 'active',
};

export function SupplierManager({
  suppliers,
  categories,
  actor,
  isSuperAdmin,
  onSuppliersChange,
  onToast,
}: SupplierManagerProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_SUPPLIER);
  const [brandsInput, setBrandsInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const physicalCategories = useMemo(
    () => categories.filter((c) => c.id !== 'all-products'),
    [categories]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && !s.productCategories.includes(categoryFilter)) return false;
      if (!q) return true;
      return (
        s.supplierName.toLowerCase().includes(q) ||
        s.companyName.toLowerCase().includes(q) ||
        s.contactPerson.toLowerCase().includes(q) ||
        s.city.toLowerCase().includes(q) ||
        s.brandsSupplied.some((b) => b.toLowerCase().includes(q))
      );
    });
  }, [suppliers, search, categoryFilter, statusFilter]);

  if (!isSuperAdmin) {
    return (
      <div className="bg-white rounded-3xl p-8 border border-[#E8E2D8] text-center space-y-2">
        <Lock className="w-8 h-8 text-[#8C6D3F] mx-auto" />
        <h3 className="font-display text-base font-semibold text-[#292929]">
          Private Supplier Directory — Super Admin Only
        </h3>
        <p className="text-xs text-[#292929]/65 max-w-md mx-auto">
          Supplier contacts, GST numbers, payment terms, and procurement pricing are isolated in the
          Super Admin–only <code className="bg-[#FAF8F2] px-1 rounded">suppliers</code> Firestore collection.
        </p>
      </div>
    );
  }

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_SUPPLIER);
    setBrandsInput('');
    setError('');
    setModalOpen(true);
  };

  const openEdit = (sup: SupplierRecord) => {
    setEditingId(sup.id);
    setForm({
      supplierName: sup.supplierName,
      companyName: sup.companyName,
      contactPerson: sup.contactPerson,
      mobileNumber: sup.mobileNumber,
      whatsappNumber: sup.whatsappNumber || '',
      email: sup.email || '',
      city: sup.city,
      state: sup.state || '',
      address: sup.address || '',
      gstNumber: sup.gstNumber || '',
      productCategories: sup.productCategories || [],
      brandsSupplied: sup.brandsSupplied || [],
      leadTimeDays: sup.leadTimeDays ?? 7,
      paymentTerms: sup.paymentTerms || '',
      notes: sup.notes || '',
      status: sup.status,
    });
    setBrandsInput((sup.brandsSupplied || []).join(', '));
    setError('');
    setModalOpen(true);
  };

  const toggleCategory = (catId: string) => {
    setForm((prev) => ({
      ...prev,
      productCategories: prev.productCategories.includes(catId)
        ? prev.productCategories.filter((c) => c !== catId)
        : [...prev.productCategories, catId],
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.supplierName.trim() || !form.companyName.trim() || !form.contactPerson.trim() || !form.mobileNumber.trim() || !form.city.trim()) {
      setError('Supplier Name, Company Name, Contact Person, Mobile Number, and City are required.');
      return;
    }
    setSaving(true);
    setError('');
    const id = editingId || `sup-${Date.now()}`;
    const record: SupplierRecord = {
      ...form,
      id,
      supplierName: form.supplierName.trim(),
      companyName: form.companyName.trim(),
      contactPerson: form.contactPerson.trim(),
      mobileNumber: form.mobileNumber.trim(),
      whatsappNumber: form.whatsappNumber?.trim() || undefined,
      email: form.email?.trim() || undefined,
      city: form.city.trim(),
      state: form.state?.trim() || undefined,
      address: form.address?.trim() || undefined,
      gstNumber: form.gstNumber?.trim().toUpperCase() || undefined,
      brandsSupplied: brandsInput
        .split(',')
        .map((b) => b.trim())
        .filter(Boolean),
      paymentTerms: form.paymentTerms?.trim() || undefined,
      notes: form.notes?.trim() || undefined,
      createdAt: editingId
        ? suppliers.find((s) => s.id === editingId)?.createdAt || new Date().toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10),
      updatedAt: new Date().toISOString().slice(0, 10),
    };

    try {
      await saveSupplierInFirestore(record, actor);
      const next = editingId
        ? suppliers.map((s) => (s.id === editingId ? record : s))
        : [record, ...suppliers];
      onSuppliersChange(next);
      onToast(`Private supplier "${record.supplierName}" saved to Firestore`);
      setModalOpen(false);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (sup: SupplierRecord) => {
    try {
      await deleteSupplierInFirestore(sup.id, actor);
      onSuppliersChange(suppliers.filter((s) => s.id !== sup.id));
      onToast(`Removed supplier "${sup.supplierName}"`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F] inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" /> Strictly Private · Super Admin Only
          </p>
          <h3 className="font-display text-lg font-semibold text-[#292929] mt-0.5">
            Supplier Management Directory ({suppliers.length})
          </h3>
          <p className="text-xs text-[#292929]/60 mt-0.5">
            Never exposed to customer catalogues, public queries, or guest API calls.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-4 h-4 text-[#C5A574]" />
          Add Supplier
        </button>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
        <div className="sm:col-span-2 relative">
          <Search className="w-4 h-4 text-[#292929]/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier, company, city, or brand..."
            className="w-full h-10 pl-10 pr-3 rounded-xl bg-white border border-[#E8E2D8] text-xs"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-10 px-3 rounded-xl bg-white border border-[#E8E2D8] text-xs"
        >
          <option value="ALL">All Categories</option>
          {physicalCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
          className="h-10 px-3 rounded-xl bg-white border border-[#E8E2D8] text-xs"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      {/* Supplier Cards */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-3xl p-8 border border-[#E8E2D8] text-center space-y-2">
          <Building2 className="w-8 h-8 text-[#C5A574] mx-auto" />
          <p className="text-sm font-semibold text-[#292929]">No suppliers recorded yet</p>
          <p className="text-xs text-[#292929]/60">
            Add your wallpaper, panel, flooring, or blind manufacturers to link private catalogues and landed costs.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((sup) => (
            <div key={sup.id} className="bg-white rounded-2xl p-4 border border-[#E8E2D8] space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="font-display text-sm font-semibold text-[#292929] truncate">
                      {sup.supplierName}
                    </h4>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${
                        sup.status === 'active'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-[#EDE6DB] text-[#292929]/60'
                      }`}
                    >
                      {sup.status}
                    </span>
                  </div>
                  <p className="text-xs text-[#292929]/70 truncate">{sup.companyName}</p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(sup)}
                    className="w-8 h-8 rounded-lg hover:bg-[#FAF8F2] flex items-center justify-center text-[#292929]/70 cursor-pointer"
                    aria-label={`Edit ${sup.supplierName}`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(sup)}
                    className="w-8 h-8 rounded-lg hover:bg-red-50 flex items-center justify-center text-red-600 cursor-pointer"
                    aria-label={`Delete ${sup.supplierName}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs text-[#292929]/75 bg-[#FAF8F2] rounded-xl p-3">
                <div>
                  <span className="text-[10px] uppercase text-[#292929]/45 block">Contact</span>
                  <span className="font-medium text-[#292929]">{sup.contactPerson}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-[#292929]/45 block">Mobile / WhatsApp</span>
                  <span className="font-medium text-[#292929] inline-flex items-center gap-1">
                    <Phone className="w-3 h-3 text-[#8C6D3F]" />
                    {sup.mobileNumber}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-[#292929]/45 block">Location</span>
                  <span>
                    {sup.city}
                    {sup.state ? `, ${sup.state}` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-[#292929]/45 block">Lead Time / GST</span>
                  <span>
                    {sup.leadTimeDays ?? 0}d {sup.gstNumber ? `· ${sup.gstNumber}` : ''}
                  </span>
                </div>
              </div>

              {(sup.productCategories.length > 0 || sup.brandsSupplied.length > 0) && (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {sup.productCategories.map((cid) => (
                    <span key={cid} className="px-2 py-0.5 rounded-md bg-[#EDE6DB] text-[#292929]/80">
                      {categories.find((c) => c.id === cid)?.name || cid}
                    </span>
                  ))}
                  {sup.brandsSupplied.map((b) => (
                    <span key={b} className="px-2 py-0.5 rounded-md bg-[#FAF8F2] border border-[#E8E2D8] text-[#8C6D3F]">
                      {b}
                    </span>
                  ))}
                </div>
              )}

              {sup.paymentTerms && (
                <p className="text-[11px] text-[#292929]/60">
                  <strong>Terms:</strong> {sup.paymentTerms}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#292929]/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-6 flex items-center justify-between border-b border-[#EDE6DB] bg-[#FAF8F2]">
              <h3 className="font-display text-base font-semibold text-[#292929]">
                {editingId ? 'Edit Private Supplier' : 'Add Private Supplier'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-[#EDE6DB] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-4">
              {error && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2">
                  {error}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">Supplier Name *</label>
                  <input
                    type="text"
                    required
                    value={form.supplierName}
                    onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
                    placeholder="e.g. Decor Milano Trade"
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">Company Name *</label>
                  <input
                    type="text"
                    required
                    value={form.companyName}
                    onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                    placeholder="Legal entity name"
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">Contact Person *</label>
                  <input
                    type="text"
                    required
                    value={form.contactPerson}
                    onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">Mobile Number *</label>
                  <input
                    type="text"
                    required
                    value={form.mobileNumber}
                    onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">WhatsApp Number</label>
                  <input
                    type="text"
                    value={form.whatsappNumber || ''}
                    onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">Email</label>
                  <input
                    type="email"
                    value={form.email || ''}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">City *</label>
                  <input
                    type="text"
                    required
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">State</label>
                  <input
                    type="text"
                    value={form.state || ''}
                    onChange={(e) => setForm({ ...form, state: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">GST Number</label>
                  <input
                    type="text"
                    value={form.gstNumber || ''}
                    onChange={(e) => setForm({ ...form, gstNumber: e.target.value })}
                    placeholder="22AAAAA0000A1Z5"
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">Lead Time (Days)</label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={form.leadTimeDays ?? 7}
                    onChange={(e) => setForm({ ...form, leadTimeDays: Number(e.target.value) })}
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#292929]/70 mb-1">Full Address</label>
                <input
                  type="text"
                  value={form.address || ''}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#292929]/70 mb-1">
                  Product Categories Supplied
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {physicalCategories.map((c) => {
                    const active = form.productCategories.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleCategory(c.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer border ${
                          active
                            ? 'bg-[#292929] text-white border-[#292929]'
                            : 'bg-[#FAF8F2] text-[#292929]/75 border-[#E8E2D8]'
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">
                    Brands Supplied (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={brandsInput}
                    onChange={(e) => setBrandsInput(e.target.value)}
                    placeholder="Atelier Milano, Nordik Timber"
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">Payment Terms</label>
                  <input
                    type="text"
                    value={form.paymentTerms || ''}
                    onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })}
                    placeholder="50% advance, Net 15 on dispatch"
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">Internal Notes</label>
                  <textarea
                    rows={2}
                    value={form.notes || ''}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    className="w-full p-2.5 rounded-xl border border-[#292929]/15 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#292929]/70 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as 'active' | 'inactive' })}
                    className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 border-t border-[#EDE6DB] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-10 px-4 rounded-xl border border-[#292929]/15 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 px-5 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Private Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
