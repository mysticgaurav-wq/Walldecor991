import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Clock, Search, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { t } from '../data/i18n';
import { buildSearchSuggestions, SearchSuggestion } from '../utils/catalogueEngine';

const RECENT_SEARCHES_KEY = 'walldecor99_recent_searches_v1';

function loadRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

interface SearchBarProps {
  compact?: boolean;
  initialValue?: string;
  onSearchSubmit?: (query: string) => void;
}

export function SearchBar({ compact = false, initialValue, onSearchSubmit }: SearchBarProps) {
  const { language, products, categories, filters, navigate, setFilters } = useApp();
  const [inputValue, setInputValue] = useState(initialValue ?? filters.query);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const recordRecentSearch = (term: string) => {
    const cleaned = term.trim();
    if (cleaned.length < 2) return;
    setRecentSearches((prev) => {
      const next = [cleaned, ...prev.filter((item) => item.toLowerCase() !== cleaned.toLowerCase())].slice(0, 6);
      try {
        window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  useEffect(() => {
    if (initialValue !== undefined) {
      setInputValue(initialValue);
    }
  }, [initialValue]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const suggestions = useMemo(
    () => buildSearchSuggestions(inputValue, products, categories, 7),
    [inputValue, products, categories]
  );

  const quickHints = ['WD-UV-601', 'Fluted Panel', 'Herringbone', 'Calacatta', 'Botanical'];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setOpen(false);
    recordRecentSearch(inputValue);
    if (onSearchSubmit) {
      onSearchSubmit(inputValue);
    } else {
      navigate('products', { categoryId: 'all-products', query: inputValue });
    }
  };

  const handleSelectSuggestion = (item: SearchSuggestion) => {
    setOpen(false);
    recordRecentSearch(item.value);
    if (item.productId) {
      navigate('product-detail', { productId: item.productId });
      return;
    }
    if (item.categoryId) {
      setInputValue('');
      navigate('products', { categoryId: item.categoryId, query: '' });
      return;
    }
    setInputValue(item.value);
    if (onSearchSubmit) {
      onSearchSubmit(item.value);
    } else {
      navigate('products', { categoryId: 'all-products', query: item.value });
    }
  };

  const handleClear = () => {
    setInputValue('');
    if (onSearchSubmit) {
      onSearchSubmit('');
    } else {
      setFilters((prev) => ({ ...prev, query: '', page: 1 }));
    }
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <form onSubmit={handleSubmit} role="search" aria-label="Search WALLDECOR99 catalogue">
        <div
          className={`flex items-center bg-white border border-[#E8E2D8] focus-within:border-[#C5A574] focus-within:ring-2 focus-within:ring-[#C5A574]/20 transition-all shadow-[0_2px_10px_rgba(41,41,41,0.03)] ${
            compact ? 'rounded-2xl h-11 px-3.5' : 'rounded-full h-12 sm:h-13 px-4 sm:px-5'
          }`}
        >
          <Search className="w-4.5 h-4.5 text-[#8C6D3F] shrink-0 mr-2.5 sm:mr-3" strokeWidth={2} />
          <label htmlFor={compact ? 'catalogue-search' : 'home-search'} className="sr-only">
            {t(language, 'searchPlaceholder')}
          </label>
          <input
            id={compact ? 'catalogue-search' : 'home-search'}
            type="search"
            value={inputValue}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setInputValue(e.target.value);
              setOpen(true);
              if (onSearchSubmit) {
                onSearchSubmit(e.target.value);
              }
            }}
            placeholder={t(language, 'searchPlaceholder')}
            className="w-full bg-transparent text-sm text-[#292929] placeholder:text-[#292929]/45 focus:outline-none min-w-0"
          />
          {inputValue && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear search"
              className="p-1.5 text-[#292929]/45 hover:text-[#292929] rounded-full transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="submit"
            className="ml-1.5 px-3.5 py-1.5 bg-[#292929] text-white text-xs font-medium rounded-full hover:bg-[#3D3D3D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {language === 'hi' ? 'खोजें' : 'Search'}
          </button>
        </div>
      </form>

      {open && (
        <div
          className="absolute left-0 right-0 mt-2 bg-white rounded-2xl border border-[#E8E2D8] shadow-[0_14px_36px_rgba(41,41,41,0.10)] z-40 overflow-hidden"
          role="listbox"
          aria-label="Search suggestions"
        >
          {inputValue.trim() ? (
            suggestions.length > 0 ? (
              <div className="divide-y divide-[#EDE6DB]">
                {suggestions.map((s, idx) => (
                  <button
                    key={`${s.type}-${s.value}-${idx}`}
                    type="button"
                    onClick={() => handleSelectSuggestion(s)}
                    className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-[#FAF8F2] transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 pr-3">
                      <p className="text-sm font-medium text-[#292929] truncate">{s.label}</p>
                      <p className="text-xs text-[#292929]/55 truncate">{s.sublabel}</p>
                    </div>
                    <ArrowUpRight className="w-4 h-4 text-[#8C6D3F] shrink-0" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="px-4 py-4 text-sm text-[#292929]/60">
                No direct suggestions for "{inputValue}". Press Enter to view all matches.
              </div>
            )
          ) : (
            <div className="p-4 space-y-3.5">
              {recentSearches.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-medium text-[#292929]/50 inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#8C6D3F]" />
                      {language === 'hi' ? 'हाल की खोज' : 'Recent Searches'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setRecentSearches([]);
                        try {
                          window.localStorage.removeItem(RECENT_SEARCHES_KEY);
                        } catch {
                          // ignore
                        }
                      }}
                      className="text-[11px] font-medium text-[#8C6D3F] hover:text-[#292929] cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {recentSearches.map((recent) => (
                      <button
                        key={recent}
                        type="button"
                        onClick={() => {
                          setInputValue(recent);
                          setOpen(false);
                          if (onSearchSubmit) onSearchSubmit(recent);
                          else navigate('products', { categoryId: 'all-products', query: recent });
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-[#292929] bg-white border border-[#E8E2D8] hover:border-[#C5A574] rounded-lg transition-colors cursor-pointer"
                      >
                        {recent}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="text-xs font-medium text-[#292929]/50 mb-2">
                  {language === 'hi' ? 'लोकप्रिय खोज' : 'Popular Searches & SKUs'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {quickHints.map((hint) => (
                    <button
                      key={hint}
                      type="button"
                      onClick={() => {
                        setInputValue(hint);
                        recordRecentSearch(hint);
                        setOpen(false);
                        if (onSearchSubmit) onSearchSubmit(hint);
                        else navigate('products', { categoryId: 'all-products', query: hint });
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-[#292929] bg-[#FAF8F2] hover:bg-[#EDE6DB] rounded-lg transition-colors cursor-pointer"
                    >
                      {hint}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
