import { useEffect, useRef, useState } from 'react';
import { IconHome, IconSignOut } from './Icons.jsx';
import { useAuth } from './AuthContext.jsx';
import AdminMenu from './AdminMenu.jsx';
import { useT } from './i18n/i18n.jsx';
import { useViewSwitch } from './viewSwitch.js';

// FIX503.2.1/.2.2 + FIX701.2.1/.2.2 + FIX503.2.10 / FIX701.2.3
// <menu-view>: the LEFT-aligned header elements shared by
// <panel-catalogue-header> (Catalogue view, FIX503) and
// <panel-my-ratings-header> (My ratings view, FIX701) — Home, project
// name, the View switcher. Split from ProjectHeaderRight (below) rather
// than one wrapping component so each caller can keep its own existing
// middle content (Columns/Grouping/Import/Admin/Setup for Catalogue;
// nothing for My ratings) exactly where it already lives in its own
// JSX, instead of threading it through as children.
//
// FIX503.2.11 / .2.11.0 <select-catalogue-show-as>: only for the
// Catalogue view (currentView === 'catalogue' — CatalogueView.jsx always
// passes 'catalogue' here, MyRatingsView.jsx always passes 'my-ratings',
// so this doesn't depend on <menu-view> itself being visible/available).
// The showAs value and its setter live in CatalogueView (only place that
// needs to know which panel to render), passed through as plain props —
// undefined for MyRatingsView's caller, which just never renders this.
export function ProjectHeaderLeft({
  projectName, onNavigateHome, currentView, onSwitchView, ratingEnabled, isRegisteredRater,
  showAs, onShowAsChange, sharedTables = [],
}) {
  // FIX509 i18n
  const t = useT('503. Catalogue header panel');
  const { profile } = useAuth();
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewMenuRef = useRef(null);
  const viewSwitch = useViewSwitch();
  const canRateView = !!(profile && ratingEnabled && (isRegisteredRater || profile.is_admin));
  // SC 261206-1477 / SC 261221-2: the my-ratings view is named My basket.
  const selectedViewName = currentView === 'my-ratings' ? t('My basket')
    : currentView?.startsWith('table:')
      ? (sharedTables.find((x) => `table:${x.id}` === currentView)?.name ?? '')
      : t('Catalogue');

  useEffect(() => {
    if (!viewMenuOpen) return;
    const onDown = (e) => {
      if (viewMenuRef.current && !viewMenuRef.current.contains(e.target)) {
        setViewMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [viewMenuOpen]);

  return (
    <>
      {/* FIX503.2.1 + .2.1.0 + .2.1.1 + FIX503.3.1 / FIX701.2.1 + .2.1.0
          <button-home>: icon button, navigates to the home page. */}
      <button
        type="button"
        className="sc-icon-btn"
        data-yagu-id="button-home"
        onClick={onNavigateHome}
        aria-label={t('Home')}
        title={t('Home')}
      >
        <IconHome size={22} />
      </button>
      {/* FIX503.2.2 + .2.2.0 / FIX701.2.2 + .2.2.0 <label-project-name>. */}
      <h1 className="sc-project-title" data-yagu-id="label-project-name">
        {projectName ?? t('Showcase')}
      </h1>
      {/* FIX503.2.10 + .2.10.0 + .2.10.2 / FIX701.2.3 + .2.3.0 <menu-view>:
          switch between <view-catalogue> (FIX503.3.6) and
          <view-my-ratings> (FIX503.3.7). FIX503.4.5 (updated): only
          visible when logged in, the project has rating enabled
          (<field-enable-rating> / rating_setup.enabled), AND the caller
          either has <role-rater> for this project or is an admin (the
          old <table-users-allowed-to-rate>-membership-only gate is
          gone) — otherwise there's nothing to show in My ratings, and
          (for a non-admin rater) per the backend's own set_item_rating
          check they couldn't rate anything from it either. */}
      {/* SC 261206-902 / SC 261220-1: each shared table visible in the
          project adds a View named after the table, so the menu also
          shows when there is at least one; Catalogue and My ratings keep
          their own gate. */}
      {(canRateView || sharedTables.length > 0) && (
        <div className="sc-menu" data-yagu-id="menu-view" ref={viewMenuRef}>
          {/* SC 261221-1 App banner: View [{selected-view}v]. */}
          <span className="sc-view-label">{t('View')}</span>
          <button
            type="button"
            className="sc-menu-trigger"
            onClick={() => setViewMenuOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={viewMenuOpen}
          >{selectedViewName} ▾</button>
          {viewMenuOpen && (
            <ul className="sc-menu-items" role="menu">
              <li>
                {/* FIX503.2.10.2.1 + FIX503.3.6 <menu-view-catalogue>. */}
                <button
                  type="button"
                  role="menuitem"
                  data-yagu-id="menu-view-catalogue"
                  onClick={() => { setViewMenuOpen(false); onSwitchView('catalogue'); }}
                >
                  {currentView === 'catalogue' ? '✓ ' : ''}{t('Catalogue')}</button>
              </li>
              {canRateView && <li>
                {/* FIX503.2.10.2.2 + FIX503.3.7 <menu-view-my-ratings>. */}
                <button
                  type="button"
                  role="menuitem"
                  data-yagu-id="menu-view-my-ratings"
                  onClick={() => { setViewMenuOpen(false); onSwitchView('my-ratings'); }}
                >
                  {currentView === 'my-ratings' ? '✓ ' : ''}{t('My basket')}</button>
              </li>}
              {/* SC 261220-4 Shared table View panel, one per table. */}
              {sharedTables.map((tb) => (
                <li key={`table-${tb.id}`}>
                  <button
                    type="button"
                    role="menuitem"
                    data-yagu-id="menu-view-shared-table"
                    onClick={() => { setViewMenuOpen(false); onSwitchView(`table:${tb.id}`); }}
                  >
                    {currentView === `table:${tb.id}` ? '✓ ' : ''}{tb.name}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* SC 261221-1 [switch-view] / SC 261222-18 Switch view: back to the
          last view opened in this web session; disabled until there is one. */}
      {viewSwitch.onSwitch && (
        <button
          type="button"
          className="sc-icon-btn sc-switch-view"
          data-yagu-id="button-switch-view"
          onClick={viewSwitch.onSwitch}
          disabled={!viewSwitch.canSwitch}
          aria-label={t('Switch view')}
          title={t('Switch view')}
        >⇄</button>
      )}
      {currentView === 'catalogue' && onShowAsChange && (
        <ShowAsSelector showAs={showAs} onShowAsChange={onShowAsChange} />
      )}
    </>
  );
}

// FIX503.2.11 <select-catalogue-show-as>: '(x) Gallery list (x) Item list'
// radio pair, default Gallery list (FIX503.2.11.2 — CatalogueView's showAs
// state itself defaults to 'gallery'). Split out from ProjectHeaderLeft so
// the local app's own header (which skips the rest of ProjectHeaderLeft —
// no Home/Title/View menu, per FIX650.1) can still render this one piece:
// FIX503.2.11 is part of the Catalogue view generally, not specific to the
// online header it happened to live inside.
export function ShowAsSelector({ showAs, onShowAsChange }) {
  // FIX509 i18n
  const t = useT('503. Catalogue header panel');
  return (
    <div className="sc-show-as-selector" data-yagu-id="select-catalogue-show-as">
      <label>
        <input
          type="radio"
          name="catalogue-show-as"
          checked={showAs === 'gallery'}
          onChange={() => onShowAsChange('gallery')}
        />{t('Gallery list')}</label>
      <label>
        <input
          type="radio"
          name="catalogue-show-as"
          checked={showAs === 'list'}
          onChange={() => onShowAsChange('list')}
        />{t('Item list')}</label>
    </div>
  );
}

// FIX503.2.9/.2.8 + FIX701.2.9/.2.8 {user} + <button-sign-out>: the
// RIGHT-most header elements, shared the same way as ProjectHeaderLeft
// above. Reads profile/signOut itself (AuthContext) so callers don't
// need to thread them through as props.
// SC 261221-1 App banner: [Admin][Setup] in every view. Catalogue renders
// its own (with its Setup panel); the other views pass showAdmin /
// onOpenSetup here.
export function ProjectHeaderRight({ showAdmin = false, projectId = null, onOpenSetup = null }) {
  // FIX509 i18n
  const t = useT('503. Catalogue header panel');
  const { profile, signOut } = useAuth();
  if (!profile) return null;
  return (
    <>
      {showAdmin && <AdminMenu projectId={projectId} />}
      {onOpenSetup && (
        <button
          type="button"
          className="sc-setup-btn"
          data-yagu-id="button-setup"
          onClick={onOpenSetup}
          aria-label={t('Open setup')}
          title={t('Setup')}
        >
          ⚙
        </button>
      )}
      {/* FIX503.2.9 + .2.9.0 + .2.9.1 / FIX701.2.9 + .2.9.0 {user}. */}
      <span className="sc-user-label">{profile.login_name}</span>
      {/* FIX503.2.8 + .2.8.0 + .2.8.2 / FIX701.2.8 + .2.8.0
          <button-sign-out>. */}
      <button
        type="button"
        className="sc-icon-btn"
        data-yagu-id="button-sign-out"
        onClick={signOut}
        aria-label={t('Sign out')}
        title={t('Sign out')}
      >
        <IconSignOut size={22} />
      </button>
    </>
  );
}
