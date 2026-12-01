import { LogIn, LogOut } from 'lucide-react';
import { PortalMode } from '../lib/portalRouting';
import { UserRole } from '../types/hospital';
import { TotLogo } from './TotLogo';

export type ActiveTab = 'portal' | 'bookings' | 'reception' | 'management';

interface TopBarProps {
  activeTab: ActiveTab;
  onChangeTab: (tab: ActiveTab) => void;
  userLabel: string | null;
  role: UserRole;
  portalMode: PortalMode;
  onSignIn: () => void;
  onSignOut: () => void;
  authLoading: boolean;
}

export function TopBar({
  activeTab,
  onChangeTab,
  userLabel,
  portalMode,
  onSignIn,
  onSignOut,
  authLoading,
}: TopBarProps) {
  const navItems: { id: ActiveTab; label: string; visible: boolean }[] = [
    {
      id: 'portal',
      label: 'Patient Portal',
      visible: portalMode === 'all' || portalMode === 'patient' || portalMode === 'tokens',
    },
    {
      id: 'bookings',
      label: 'My Tokens',
      visible: portalMode === 'all' || portalMode === 'patient' || portalMode === 'tokens',
    },
    {
      id: 'reception',
      label: 'Reception Desk',
      visible: portalMode === 'all' || portalMode === 'reception',
    },
    {
      id: 'management',
      label: 'Hospital Management',
      visible: portalMode === 'all' || portalMode === 'management',
    },
  ];

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line brand mark */}
        <button
          type="button"
          onClick={() => onChangeTab('portal')}
          aria-label="TOT Home"
          className="inline-flex items-center whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
        >
          <TotLogo size="sm" variant="dark" />
        </button>

        {/* Zone 2: Single-line navigation links */}
        <nav className="hidden md:flex items-center gap-6" aria-label="Primary Navigation">
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeTab(item.id)}
                  className={`py-1.5 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                    isActive
                      ? 'border-blue-600 text-blue-700'
                      : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
        </nav>

        {/* Zone 3: Single primary auth action */}
        <div className="flex items-center shrink-0">
          {userLabel ? (
            <button
              type="button"
              onClick={onSignOut}
              disabled={authLoading}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <LogOut className="w-4 h-4 text-slate-500" />
              <span>Sign Out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={authLoading}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white hover:bg-blue-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <LogIn className="w-4 h-4" />
              <span>{authLoading ? 'Signing In...' : 'Sign In'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
