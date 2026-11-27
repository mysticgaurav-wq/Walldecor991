import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileText,
  FolderKanban,
  Globe,
  Heart,
  LogIn,
  LogOut,
  MailCheck,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { t } from '../data/i18n';
import { UserProfile } from '../types';
import { extractFriendlyErrorMessage } from '../firebase/errorHandler';

export function ProfilePage() {
  const {
    authUser,
    userProfile,
    userRole,
    setAuthModalOpen,
    resendEmailVerification,
    logout,
    updateProfileDetails,
    language,
    setLanguage,
    selectedLocation,
    wishlistIds,
    projects,
    quotations,
    orders,
    enquiries,
    navigate,
    resetDemoData,
    showToast,
  } = useApp();

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [nameDraft, setNameDraft] = useState(userProfile?.displayName || authUser?.displayName || '');
  const [phoneDraft, setPhoneDraft] = useState(userProfile?.phone || '');
  const [cityDraft, setCityDraft] = useState(userProfile?.city || selectedLocation);
  const [typeDraft, setTypeDraft] = useState<NonNullable<UserProfile['customerType']>>(
    userProfile?.customerType || 'Homeowner'
  );

  useEffect(() => {
    setNameDraft(userProfile?.displayName || authUser?.displayName || '');
    setPhoneDraft(userProfile?.phone || '');
    setCityDraft(userProfile?.city || selectedLocation);
    setTypeDraft(userProfile?.customerType || 'Homeowner');
  }, [userProfile, authUser, selectedLocation]);

  const roleLabel =
    userRole === 'super_admin'
      ? 'Super Admin (Verified)'
      : userRole === 'staff'
        ? 'WALLDECOR99 Staff'
        : authUser
          ? 'Authenticated Customer'
          : 'Guest Browser Session';

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser) return;
    setSaving(true);
    try {
      await updateProfileDetails({
        displayName: nameDraft,
        phone: phoneDraft,
        city: cityDraft,
        customerType: typeDraft,
        preferredLanguage: language,
      });
      setEditing(false);
    } catch (err) {
      showToast(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Account Identity Header Card */}
      <div className="bg-white rounded-3xl p-6 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {authUser?.photoURL ? (
            <img
              src={authUser.photoURL}
              alt={nameDraft || 'User avatar'}
              className="w-15 h-15 rounded-2xl object-cover border border-[#E8E2D8] shrink-0"
            />
          ) : (
            <div className="w-15 h-15 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] flex items-center justify-center shrink-0">
              <User className="w-7 h-7 text-[#8C6D3F]" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#8C6D3F]">{roleLabel}</p>
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#292929] truncate">
              {authUser
                ? userProfile?.displayName || authUser.displayName || 'WALLDECOR99 Member'
                : 'Guest Interior Planner'}
            </h1>
            <p className="text-xs text-[#292929]/60 mt-0.5 truncate">
              {authUser ? `${authUser.email} · ${cityDraft}, India` : `${selectedLocation}, India`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
          {authUser ? (
            <>
              <button
                type="button"
                onClick={() => setEditing((v) => !v)}
                className="h-10 px-4 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] cursor-pointer"
              >
                {editing ? 'Cancel' : 'Edit Profile'}
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="h-10 px-4 rounded-xl border border-[#E8E2D8] hover:border-red-300 text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="h-10 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <LogIn className="w-4 h-4 text-[#C5A574]" />
              Sign In / Create Account
            </button>
          )}
        </div>
      </div>

      {/* Verification or Sync Banner */}
      {authUser && !authUser.emailVerified && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-amber-900">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4.5 h-4.5 shrink-0 mt-0.5" />
            <p>
              <strong>Email verification pending:</strong> Verify your email address to enable cloud
              sync for saved projects, quotations, orders, and tracked product enquiries.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void resendEmailVerification()}
            className="h-9 px-3.5 rounded-xl bg-amber-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
          >
            <MailCheck className="w-3.5 h-3.5" />
            Resend Email
          </button>
        </div>
      )}

      {authUser && authUser.emailVerified && (
        <div className="bg-[#EDE6DB]/65 border border-[#E8E2D8] rounded-2xl p-4 flex items-start gap-3 text-xs sm:text-sm text-[#292929]/80">
          <CheckCircle2 className="w-4.5 h-4.5 text-emerald-700 shrink-0 mt-0.5" />
          <p>
            <strong>Cloud Sync Active:</strong> Your wishlist, recently viewed designs, room
            projects, quotations, and enquiries are synced privately to your Firebase account across
            devices.
          </p>
        </div>
      )}

      {!authUser && (
        <div className="bg-[#EDE6DB]/65 border border-[#E8E2D8] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-[#292929]/80">
          <p>
            <strong>Browsing as Guest:</strong> Sign in with Google or Email/Password to sync your
            wishlist, room projects, and quotations across phones, tablets, and desktop browsers.
          </p>
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="h-9 px-4 rounded-xl bg-[#292929] text-white text-xs font-semibold whitespace-nowrap cursor-pointer shrink-0"
          >
            Sign In Now
          </button>
        </div>
      )}

      {/* Cloud Profile Editor */}
      {editing && authUser && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="prof-name" className="block text-xs text-[#292929]/65 mb-1">
                Full Name
              </label>
              <input
                id="prof-name"
                type="text"
                required
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-phone" className="block text-xs text-[#292929]/65 mb-1">
                Phone / WhatsApp
              </label>
              <input
                id="prof-phone"
                type="tel"
                value={phoneDraft}
                onChange={(e) => setPhoneDraft(e.target.value)}
                placeholder="+91 98XXX XXXXX"
                className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-city" className="block text-xs text-[#292929]/65 mb-1">
                City
              </label>
              <input
                id="prof-city"
                type="text"
                value={cityDraft}
                onChange={(e) => setCityDraft(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-type" className="block text-xs text-[#292929]/65 mb-1">
                Account Type
              </label>
              <select
                id="prof-type"
                value={typeDraft}
                onChange={(e) => setTypeDraft(e.target.value as NonNullable<UserProfile['customerType']>)}
                className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm bg-white"
              >
                <option value="Homeowner">Homeowner</option>
                <option value="Interior Designer">Interior Designer</option>
                <option value="Architect">Architect</option>
                <option value="Contractor">Contractor</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="h-10 px-5 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving to Firestore...' : 'Save Cloud Profile'}
            </button>
          </div>
        </form>
      )}

      {/* Activity Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => navigate('wishlist')}
          className="bg-white rounded-2xl p-4 sm:p-5 border border-[#E8E2D8] text-left hover:border-[#C5A574] transition-colors cursor-pointer"
        >
          <Heart className="w-5 h-5 text-[#8C6D3F]" />
          <p className="font-display text-2xl font-semibold text-[#292929] mt-2 tabular-nums">
            {wishlistIds.length}
          </p>
          <p className="text-xs text-[#292929]/60">{t(language, 'navWishlist')}</p>
        </button>

        <button
          type="button"
          onClick={() => navigate('projects')}
          className="bg-white rounded-2xl p-4 sm:p-5 border border-[#E8E2D8] text-left hover:border-[#C5A574] transition-colors cursor-pointer"
        >
          <FolderKanban className="w-5 h-5 text-[#8C6D3F]" />
          <p className="font-display text-2xl font-semibold text-[#292929] mt-2 tabular-nums">
            {projects.length}
          </p>
          <p className="text-xs text-[#292929]/60">{t(language, 'toolProjects')}</p>
        </button>

        <button
          type="button"
          onClick={() => navigate('quotation')}
          className="bg-white rounded-2xl p-4 sm:p-5 border border-[#E8E2D8] text-left hover:border-[#C5A574] transition-colors cursor-pointer"
        >
          <FileText className="w-5 h-5 text-[#8C6D3F]" />
          <p className="font-display text-2xl font-semibold text-[#292929] mt-2 tabular-nums">
            {quotations.length}
          </p>
          <p className="text-xs text-[#292929]/60">Quotations</p>
        </button>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-[#E8E2D8] text-left">
          <ClipboardList className="w-5 h-5 text-[#8C6D3F]" />
          <p className="font-display text-2xl font-semibold text-[#292929] mt-2 tabular-nums">
            {orders.length + enquiries.length}
          </p>
          <p className="text-xs text-[#292929]/60">Orders &amp; Enquiries</p>
        </div>
      </div>

      {/* Preferences & Admin Studio Access */}
      <div className="bg-white rounded-3xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Globe className="w-5 h-5 text-[#8C6D3F]" />
            <div>
              <p className="text-sm font-semibold text-[#292929]">Display Language</p>
              <p className="text-xs text-[#292929]/55">Switch interface between English and Hindi</p>
            </div>
          </div>
          <div className="inline-flex bg-[#FAF8F2] p-1 rounded-xl border border-[#292929]/8">
            <button
              type="button"
              onClick={() => setLanguage('en')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                language === 'en' ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLanguage('hi')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                language === 'hi' ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
              }`}
            >
              हिन्दी
            </button>
          </div>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-5 h-5 text-[#8C6D3F]" />
            <div>
              <p className="text-sm font-semibold text-[#292929]">WALLDECOR99 Admin Dashboard</p>
              <p className="text-xs text-[#292929]/55">
                {userRole === 'super_admin' || userRole === 'staff'
                  ? `Authorized as ${roleLabel} · Manage Firestore products, pricing, orders & roles`
                  : 'Role-protected workspace for verified Super Admins and Staff'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('admin')}
            className="h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
          >
            Open Admin
          </button>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BookOpen className="w-5 h-5 text-[#8C6D3F]" />
            <div>
              <p className="text-sm font-semibold text-[#292929]">Clear Local Session Cache</p>
              <p className="text-xs text-[#292929]/55">
                Reset local cart &amp; browser preview cache without deleting Firestore records
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => resetDemoData()}
            className="h-10 px-4 rounded-xl border border-[#292929]/15 hover:border-[#292929] text-xs font-semibold text-[#292929] whitespace-nowrap cursor-pointer"
          >
            Reset Local Cache
          </button>
        </div>
      </div>
    </div>
  );
}
