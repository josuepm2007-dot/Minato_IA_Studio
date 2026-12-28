import type { Dispatch, SetStateAction } from 'react';
import type { User } from 'firebase/auth';
import {
  Cloud,
  LogIn,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { MINATO_VERSION_TAG } from '../../shared/version';
import type { TabId } from '../types';
import type { NavItem } from './appTypes';
import { NAV_GROUPS } from './constants';

interface FirestoreAccountBoxProps {
  authReady: boolean;
  cloudUser: User | null;
  authBusy: boolean;
  handleGoogleSignIn: () => Promise<void>;
  handleGoogleSignOut: () => Promise<void>;
}

function FirestoreAccountBox({
  authReady,
  cloudUser,
  authBusy,
  handleGoogleSignIn,
  handleGoogleSignOut,
}: FirestoreAccountBoxProps) {
  return (
        <div className="mx-2.5 mb-2.5 rounded-xl border border-[var(--border-hairline)] bg-[rgba(19,26,48,0.62)] p-3 text-[12px]">
          {!authReady ? (
            <div className="text-[#64759B]">Conectando nube...</div>
          ) : cloudUser ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[#22C55E]">
                <Cloud size={13} className="shrink-0" />
                <span className="truncate font-medium">Sesión privada activa</span>
              </div>
              <div className="truncate text-[11.5px] text-[#E2E8F0]">
                {cloudUser.email || cloudUser.displayName}
              </div>
              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleSignOut}
                className="btn-base w-full justify-center py-1.5 text-[11.5px]"
              >
                <LogOut size={12} />
                Desconectar
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-[11px] leading-relaxed text-[#98A8CA]">
                Activa tu espacio privado con Google para sincronizar proyectos y bóveda.
              </div>
              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleSignIn}
                className="btn-base btn-primary w-full justify-center py-1.5 text-[12px]"
              >
                <LogIn size={13} />
                {authBusy ? 'Conectando...' : 'Entrar con Google'}
              </button>
            </div>
          )}
        </div>
  );
}

interface SidebarContentProps {
  compact: boolean;
  navItems: NavItem[];
  activeTab: TabId;
  setActiveTab: Dispatch<SetStateAction<TabId>>;
  setMobileNavOpen: Dispatch<SetStateAction<boolean>>;
  authReady: boolean;
  cloudUser: User | null;
  authBusy: boolean;
  handleGoogleSignIn: () => Promise<void>;
  handleGoogleSignOut: () => Promise<void>;
  projectName: string;
  availableProviders: string[];
  toggleSidebarCollapsed: () => void;
}

function SidebarContent({
  compact,
  navItems,
  activeTab,
  setActiveTab,
  setMobileNavOpen,
  authReady,
  cloudUser,
  authBusy,
  handleGoogleSignIn,
  handleGoogleSignOut,
  projectName,
  availableProviders,
  toggleSidebarCollapsed,
}: SidebarContentProps) {
  return (
    <>
      <div
        className={`flex h-14 shrink-0 items-center border-b border-[var(--border-hairline)] ${
          compact ? 'justify-center px-2' : 'justify-between gap-2.5 px-4'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#8B5CF6]/25 via-[#3B82F6]/20 to-[#00BFFF]/20 ring-1 ring-[#A78BFA]/35 shadow-sm shadow-[#8B5CF6]/25">
            <img
              src="/minato-icon.svg"
              alt="MINATO Beta"
              className="h-5 w-5 rounded"
            />
          </div>
          {!compact && (
            <div className="flex min-w-0 flex-col leading-none">
              <div className="flex items-baseline gap-1.5">
                <span className="brand-gradient font-display text-[15.5px] font-bold tracking-tight whitespace-nowrap">
                  MINATO Beta
                </span>
                <span className="shrink-0 font-mono text-[10px] text-[#64759B]">
                  {MINATO_VERSION_TAG}
                </span>
              </div>
              <span className="mt-0.5 text-[10px] font-medium tracking-wider text-[#64759B] uppercase whitespace-nowrap">
                AI Studio Tahoe
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Cerrar menú"
          className="btn-base btn-ghost p-1.5 text-slate-400 lg:hidden"
        >
          <X size={16} />
        </button>
      </div>

      <nav
        aria-label="Navegación principal"
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2.5 py-3"
      >
        {NAV_GROUPS.map((group) => {
          const items = navItems.filter((i) => i.group === group);
          return (
            <div key={group} className="space-y-0.5">
              {!compact && (
                <div className="px-3 pb-1 text-[10px] font-semibold tracking-[0.11em] text-[#64759B] uppercase">
                  {group}
                </div>
              )}
              {items.map((item) => {
                const active = activeTab === item.id;
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.label}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`tahoe-nav-item transition-all ${
                      active ? 'tahoe-nav-item-active' : 'hover:bg-white/[0.04]'
                    } ${compact ? 'justify-center px-2 py-2' : ''}`}
                    style={
                      active
                        ? {
                            borderColor: `${item.accent}55`,
                            background: `linear-gradient(90deg, ${item.accent}24 0%, ${item.accent}0a 100%)`,
                            boxShadow: `inset 2px 0 0 ${item.accent}, 0 0 18px ${item.accent}1a`,
                          }
                        : undefined
                    }
                  >
                    <Icon
                      size={15}
                      className="shrink-0 transition-transform"
                      style={{
                        color: active ? item.accent : `${item.accent}cc`,
                        filter: active ? `drop-shadow(0 0 6px ${item.accent}88)` : undefined,
                      }}
                    />
                    {!compact && (
                      <span
                        className={`truncate ${active ? 'font-semibold text-white' : ''}`}
                      >
                        {item.label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      {!compact && (
        <FirestoreAccountBox
          authReady={authReady} cloudUser={cloudUser} authBusy={authBusy}
          handleGoogleSignIn={handleGoogleSignIn} handleGoogleSignOut={handleGoogleSignOut}
        />
      )}

      <div
        className={`flex items-center border-t border-[var(--border-hairline)] text-[11.5px] ${
          compact ? 'justify-center px-2 py-2.5' : 'justify-between gap-2 px-3.5 py-2.5'
        }`}
      >
        {!compact && (
          <div className="min-w-0">
            <div className="truncate font-medium text-[#E2E8F0]">
              {projectName || 'Sin proyecto'}
            </div>
            <div className="tabular-nums mt-0.5 truncate text-[11px] text-[#64759B]">
              {availableProviders.length > 0
                ? `${availableProviders.length} proveedor(es) listo(s)`
                : 'Inicializando...'}
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={toggleSidebarCollapsed}
          title={compact ? 'Expandir menú lateral' : 'Contraer menú lateral'}
          aria-label={compact ? 'Expandir menú lateral' : 'Contraer menú lateral'}
          className="btn-base btn-ghost hidden shrink-0 p-1.5 text-[#98A8CA] lg:inline-flex"
        >
          {compact ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>
      </div>
    </>
  );
}

export interface AppNavigationProps {
  navItems: NavItem[];
  activeTab: TabId;
  setActiveTab: Dispatch<SetStateAction<TabId>>;
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  setMobileNavOpen: Dispatch<SetStateAction<boolean>>;
  authReady: boolean;
  cloudUser: User | null;
  authBusy: boolean;
  handleGoogleSignIn: () => Promise<void>;
  handleGoogleSignOut: () => Promise<void>;
  projectName: string;
  availableProviders: string[];
  toggleSidebarCollapsed: () => void;
}

export function AppNavigation({
  navItems,
  activeTab,
  setActiveTab,
  sidebarCollapsed,
  mobileNavOpen,
  setMobileNavOpen,
  authReady,
  cloudUser,
  authBusy,
  handleGoogleSignIn,
  handleGoogleSignOut,
  projectName,
  availableProviders,
  toggleSidebarCollapsed,
}: AppNavigationProps) {
  return (
    <>
      {/* Desktop Left Navigation Rail */}
      <aside
        className={`tahoe-sidebar hidden shrink-0 flex-col border-r transition-[width] duration-200 ease-out lg:flex ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        <SidebarContent
          compact={sidebarCollapsed} navItems={navItems} activeTab={activeTab}
          setActiveTab={setActiveTab} setMobileNavOpen={setMobileNavOpen}
          authReady={authReady} cloudUser={cloudUser} authBusy={authBusy}
          handleGoogleSignIn={handleGoogleSignIn} handleGoogleSignOut={handleGoogleSignOut}
          projectName={projectName} availableProviders={availableProviders}
          toggleSidebarCollapsed={toggleSidebarCollapsed}
        />
      </aside>

      {/* Mobile / Tablet Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#050814]/75 backdrop-blur-sm"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="tahoe-sidebar relative z-10 flex w-[264px] max-w-[85vw] flex-col border-r">
            <SidebarContent
              compact={false} navItems={navItems} activeTab={activeTab}
              setActiveTab={setActiveTab} setMobileNavOpen={setMobileNavOpen}
              authReady={authReady} cloudUser={cloudUser} authBusy={authBusy}
              handleGoogleSignIn={handleGoogleSignIn} handleGoogleSignOut={handleGoogleSignOut}
              projectName={projectName} availableProviders={availableProviders}
              toggleSidebarCollapsed={toggleSidebarCollapsed}
            />
          </aside>
        </div>
      )}
    </>
  );
}
