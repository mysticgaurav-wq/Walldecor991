import React from 'react';
import {
  Calculator,
  Cloud,
  FileText,
  FolderKanban,
  LogIn,
  Package,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ASSETS } from '../data/assets';
import { t } from '../data/i18n';
import { formatCurrency } from '../utils/materialCalculator';
import { ImageWithFallback } from '../components/ImageWithFallback';

export function MyProjectsPage() {
  const {
    language,
    authUser,
    projects,
    quotations,
    orders,
    settings,
    deleteProject,
    setAuthModalOpen,
    navigate,
  } = useApp();

  const isCloudSynced = Boolean(authUser && authUser.emailVerified);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] overflow-hidden shrink-0">
            <ImageWithFallback
              src={ASSETS.tools.projects}
              alt="My Projects"
              priority
              className="w-full h-full object-cover"
            />
          </div>
          <div>
            <p className="text-xs font-medium text-[#8C6D3F] inline-flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5" />
              {isCloudSynced
                ? 'Cloud-Synced via Firebase Firestore · Multi-Device History'
                : 'Guest Session · Sign in to sync projects & orders across devices'}
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#292929] mt-0.5">
              {t(language, 'toolProjects')}
            </h1>
            <p className="text-xs sm:text-sm text-[#292929]/60 mt-0.5">
              Review your saved wall measurements, material calculations, quotations, and order
              history.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {!authUser && (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="h-10 px-4 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] border border-[#C5A574] text-xs font-semibold text-[#8C6D3F] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              Sign In to Sync
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('calculator')}
            className="h-10 px-4 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] border border-[#E8E2D8] text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Calculator className="w-4 h-4 text-[#8C6D3F]" />
            New Calculation
          </button>
          <button
            type="button"
            onClick={() => navigate('quotation')}
            className="h-10 px-4 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-4 h-4 text-[#C5A574]" />
            New Quotation
          </button>
        </div>
      </div>

      {/* Saved Room Projects & Calculations */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[#292929]">
          Saved Room Projects ({projects.length})
        </h2>

        {projects.length === 0 ? (
          <div className="bg-white rounded-3xl p-10 border border-[#E8E2D8] text-center space-y-3">
            <FolderKanban className="w-8 h-8 text-[#8C6D3F] mx-auto" />
            <p className="text-sm text-[#292929]/65">
              No saved room projects yet. Save a material calculation or design combination to track
              it here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {projects.map((proj) => (
              <article
                key={proj.id}
                className="bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-[#8C6D3F]">
                      {proj.roomType} · {proj.createdAt}
                    </p>
                    <h3 className="font-display text-base font-semibold text-[#292929] mt-0.5">
                      {proj.title}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteProject(proj.id)}
                    aria-label={`Delete project ${proj.title}`}
                    className="p-2 rounded-xl text-[#292929]/45 hover:text-red-600 hover:bg-[#FAF8F2] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {proj.roomPhotoUrl && (
                  <div className="aspect-[16/9] rounded-xl overflow-hidden bg-[#FAF8F2] border border-[#E8E2D8]">
                    <ImageWithFallback
                      src={proj.roomPhotoUrl}
                      alt={`Room photo for ${proj.title}`}
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                {proj.productName && (
                  <p className="text-xs text-[#292929]/75 font-medium">{proj.productName}</p>
                )}

                <div className="grid grid-cols-3 gap-2 bg-[#FAF8F2] rounded-xl p-3 text-center">
                  <div>
                    <p className="text-[11px] text-[#292929]/55">Dimensions</p>
                    <p className="text-xs font-semibold tabular-nums mt-0.5">
                      {proj.widthFt}×{proj.heightFt} ft
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#292929]/55">Quantity</p>
                    <p className="text-xs font-semibold tabular-nums mt-0.5">
                      {proj.unitsRequired} {proj.unitLabel.replace('per ', '')}s
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#292929]/55">Est. Cost</p>
                    <p className="text-xs font-semibold text-[#8C6D3F] tabular-nums mt-0.5">
                      {formatCurrency(proj.estimatedMaterialCost, settings.currencySymbol)}
                    </p>
                  </div>
                </div>

                {proj.aiPreviewStatus && proj.aiPreviewStatus !== 'none' && (
                  <p className="text-[11px] text-[#8C6D3F] inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    AI Render Pipeline Status: {proj.aiPreviewStatus}
                  </p>
                )}

                {proj.notes && <p className="text-xs text-[#292929]/60">{proj.notes}</p>}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Saved Quotations */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[#292929]">
          Saved Quotations ({quotations.length})
        </h2>

        {quotations.length === 0 ? (
          <div className="bg-white rounded-2xl p-6 border border-[#E8E2D8] text-xs text-[#292929]/60">
            No quotation requests saved yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {quotations.map((q) => (
              <article
                key={q.id}
                className="bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#8C6D3F] tabular-nums">
                    {q.quoteNumber} · {q.status}
                  </p>
                  <span className="text-xs text-[#292929]/55 tabular-nums">{q.createdAt}</span>
                </div>
                <h3 className="font-display text-base font-semibold text-[#292929]">
                  {q.projectTitle}
                </h3>
                <p className="text-xs text-[#292929]/65">
                  {q.customerName} · {q.customerPhone} · {q.items.length} line item(s)
                </p>
                <div className="pt-2 border-t border-[#EDE6DB] flex items-center justify-between">
                  <span className="text-xs text-[#292929]/55">Grand Total (incl. GST)</span>
                  <span className="font-display text-base font-semibold text-[#292929] tabular-nums">
                    {formatCurrency(q.grandTotal, settings.currencySymbol)}
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Customer Order History */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[#292929]">
          Order &amp; Enquiry History ({orders.length})
        </h2>

        {orders.length === 0 ? (
          <div className="bg-white rounded-2xl p-6 border border-[#E8E2D8] text-xs text-[#292929]/60 flex items-center gap-2.5">
            <Package className="w-4 h-4 text-[#8C6D3F]" />
            <span>
              No orders placed yet. Submit an order enquiry from your Shopping Bag to track status
              here.
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {orders.map((ord) => (
              <article
                key={ord.id}
                className="bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#8C6D3F] tabular-nums">
                    {ord.reference} · {ord.status}
                  </p>
                  <span className="text-xs text-[#292929]/55 tabular-nums">{ord.createdAt}</span>
                </div>
                <p className="text-sm font-semibold text-[#292929]">
                  {ord.customerName} ({ord.channel})
                </p>
                <p className="text-xs text-[#292929]/60">
                  {ord.itemsSummary} · {ord.customerPhone}
                </p>
                <div className="pt-2 border-t border-[#EDE6DB] flex items-center justify-between">
                  <span className="text-xs text-[#292929]/55">Order Value</span>
                  <span className="font-display text-base font-semibold text-[#292929] tabular-nums">
                    {formatCurrency(ord.totalValue, settings.currencySymbol)}
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
