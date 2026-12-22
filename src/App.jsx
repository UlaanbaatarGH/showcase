import { useEffect, useRef, useState } from 'react';
import { ViewSwitchContext } from './viewSwitch.js';
import HomeView from './HomeView.jsx';
import CatalogueView from './CatalogueView.jsx';
import MyRatingsView from './MyRatingsView.jsx';
import SharedTableView from './SharedTableView.jsx';
import { AuthProvider, useAuth } from './AuthContext.jsx';
import { LanguageProvider, useT } from './i18n/i18n.jsx';
import { navigate, parseLocation, projectSlug } from './router.js';
import { forceLocalMode, checkCloudReachable } from './data/backend.js';

const isLocalApp = import.meta.env.DEV;

// FIX680.3 <local-start-mode-popup>: local-app-only, shown once at startup —
// blocks HomeView/CatalogueView from mounting until the user picks a mode.
// FIX680.3.1: 'On-line' stays disabled until checkCloudReachable() resolves
// true; it never re-checks after that (FIX680.2 — a later reconnect, or a
// connection that drops right after this check, is not this popup's
// concern, just the existing reactive per-call fallback's).
function LocalStartModePopup({ onChoose }) {
  // FIX509 i18n
  const t = useT('400. App home page');
  const [checking, setChecking] = useState(true);
  const [reachable, setReachable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    checkCloudReachable().then((ok) => {
      if (!cancelled) { setReachable(ok); setChecking(false); }
    });
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="setup-overlay">
      <div className="sc-shrink-box" data-yagu-id="popup-local-start-mode">
        <h3>{t('Local app start mode')}</h3>
        <div className="sc-shrink-actions">
          <button
            type="button"
            data-yagu-id="button-start-online"
            disabled={checking || !reachable}
            onClick={() => onChoose('online')}
            title={checking ? t('Checking connection…') : (!reachable ? t('No connection to the public DB') : undefined)}
          >
            {checking ? t('Checking…') : t('On-line')}
          </button>
          <button
            type="button"
            data-yagu-id="button-start-offline"
            onClick={() => onChoose('offline')}
          >{t('Off-line')}</button>
        </div>
      </div>
    </div>
  );
}

function AppBody() {
  const { loading: authLoading, profile, inMaintenance } = useAuth();
  const [route, setRoute] = useState(parseLocation);
  // FIX680.3: decided once per session — local-app builds start gated,
  // online (production) builds skip the popup entirely.
  const [startModeChosen, setStartModeChosen] = useState(!isLocalApp);
  // FIX503.2.10 / FIX503.3.6 / FIX503.3.7 <menu-view>: which of the two
  // views (<view-catalogue> / <view-my-ratings>) is showing for the
  // current project. Client-side only, on purpose — the URL stays on
  // the project (per direct instruction: item-level deep-linking for a
  // specific view is a later, still-TBD feature), so switching views
  // never touches history/pushState.
  const [projectView, setProjectView] = useState('catalogue');
  // SC 261216-1: cross-project My ratings opened from the home page's
  // [My ratings]; the URL stays on the home page.
  const [homeMyRatings, setHomeMyRatings] = useState(false);
  // Cached from CatalogueView's own fetch (CatalogueView.jsx's
  // onProjectLoaded) so the header's project name and <menu-view>'s
  // visibility (FIX503.4.5: logged-in + rating-enabled + registered
  // rater only) — and everything right of them in the same row — don't
  // bump when switching views. Catalogue is the default view and
  // always fetches first, so by the time My ratings can even be
  // reached these are already populated; My ratings never fetches its
  // own copy.
  const [projectName, setProjectName] = useState(null);
  const [ratingEnabled, setRatingEnabled] = useState(false);
  const [isRegisteredRater, setIsRegisteredRater] = useState(false);
  // SC 261220-1: shared tables visible in this project as a View
  // ('table:{id}' in projectView, SC 261220-4).
  const [projectId, setProjectId] = useState(null);
  const [sharedTables, setSharedTables] = useState([]);
  // SC 261221-1 App banner: Admin / Setup in every view. Setup lives in
  // Catalogue (it needs the loaded project), so the other views switch
  // there and ask it to open Setup.
  const [projectRoles, setProjectRoles] = useState({ adminOrManager: false, setupMngr: false });
  const [openSetupOnLoad, setOpenSetupOnLoad] = useState(false);
  const bannerRight = {
    showAdmin: projectRoles.adminOrManager,
    projectId,
    onOpenSetup: projectRoles.setupMngr
      ? () => { setOpenSetupOnLoad(true); setProjectView('catalogue'); }
      : null,
  };

  // Leaving the home page (or signing out) closes the cross-project view.
  useEffect(() => {
    if (route.view !== 'home' || !profile) setHomeMyRatings(false);
  }, [route.view, profile]);

  useEffect(() => {
    const onPop = () => setRoute(parseLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // FIX410.1.1.6.2: "any direct link to a sub-page is redirected to the
  // home page" while in maintenance, admin excepted. Waits for
  // authLoading to settle so a signed-in admin isn't bounced during the
  // brief window before their profile (and is_admin) resolves.
  useEffect(() => {
    if (authLoading) return;
    if (route.view === 'project' && inMaintenance && !profile?.is_admin) {
      navigate('/');
    }
  }, [authLoading, route.view, inMaintenance, profile?.is_admin]);

  // SC 261222-18 / SC 261222-16: view to open in the next project, when a
  // Switch view or a bound Item jump changes project.
  const pendingViewRef = useRef(null);
  // Slug the current projectView belongs to (set with it on a project
  // change), so the view history never records a view against the wrong
  // project during the switch.
  const [viewSlug, setViewSlug] = useState(route.slug);

  // Reset to Catalogue whenever the project itself changes — a view
  // choice made on one project shouldn't leak into the next one opened.
  useEffect(() => {
    setProjectView(pendingViewRef.current || 'catalogue');
    pendingViewRef.current = null;
    setViewSlug(route.slug);
    setProjectName(null);
    setRatingEnabled(false);
    setIsRegisteredRater(false);
    setProjectId(null);
    setSharedTables([]);
    setProjectRoles({ adminOrManager: false, setupMngr: false });
    setOpenSetupOnLoad(false);
  }, [route.slug]);

  // SC 261222-18: last view opened in this web session (project + view),
  // kept in sessionStorage so it survives a reload of the tab.
  const [viewHist, setViewHist] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('sc-view-history')) || {}; } catch { return {}; }
  });
  useEffect(() => {
    if (route.view !== 'project' || viewSlug !== route.slug) return;
    const cur = viewHist.current;
    if (cur && cur.slug === route.slug && cur.view === projectView) return;
    const next = { previous: cur || null, current: { slug: route.slug, view: projectView } };
    setViewHist(next);
    try { sessionStorage.setItem('sc-view-history', JSON.stringify(next)); } catch { /* disabled */ }
  }, [route.view, route.slug, viewSlug, projectView]); // eslint-disable-line react-hooks/exhaustive-deps

  const openView = (slug, view) => {
    if (slug === route.slug) { setProjectView(view); return; }
    pendingViewRef.current = view;
    navigate(`/${slug}`);
  };
  // SC 261222-16: the double-clicked Shared table row, while its project
  // strip is shown in the Catalogue view: { projects: [{ id, name, colour,
  // slug, refs }], selectedId } (refs = the project's bound Items).
  // Opening another view or leaving the project pages closes it.
  const [boundRow, setBoundRow] = useState(null);
  useEffect(() => { if (route.view !== 'project') setBoundRow(null); }, [route.view]);
  const switchView = (view) => { setBoundRow(null); setProjectView(view); };

  const viewSwitch = {
    canSwitch: !!viewHist.previous,
    onSwitch: () => {
      if (!viewHist.previous) return;
      setBoundRow(null);
      openView(viewHist.previous.slug, viewHist.previous.view);
    },
  };

  // SC 261222-16: bound Items to show only (1st selected) once their
  // project's Catalogue is loaded: { projectId, refs }.
  const [jumpItem, setJumpItem] = useState(null);
  const openBoundProject = (p) => {
    setJumpItem({ projectId: p.id, refs: p.refs });
    setBoundRow((b) => (b ? { ...b, selectedId: p.id } : b));
    if (p.id === projectId) setProjectView('catalogue');
    else openView(p.slug || projectSlug(p.name), 'catalogue');
  };
  // By default, the 1st Project with a bound Item is selected.
  const openBoundRow = (projects) => {
    const first = projects.find((p) => p.refs.length > 0);
    if (!first) return;
    setBoundRow({ projects, selectedId: first.id });
    openBoundProject(first);
  };

  if (isLocalApp && !startModeChosen) {
    return (
      <LocalStartModePopup
        onChoose={(mode) => {
          // FIX680.3: 'off-line' commits immediately, regardless of what
          // the reachability check said — an explicit user choice, not a
          // fallback. 'on-line' does nothing special: the existing
          // reactive fallback (FIX680.1/.2) is still there as a safety net
          // if the connection turns out to not actually work.
          if (mode === 'offline') forceLocalMode();
          setStartModeChosen(true);
        }}
      />
    );
  }

  if (route.view === 'home' && homeMyRatings && profile) {
    return (
      <MyRatingsView
        crossProject
        onNavigateHome={() => setHomeMyRatings(false)}
        currentView="my-ratings"
        onSwitchView={() => {}}
      />
    );
  }

  if (route.view === 'home') {
    return (
      <HomeView
        onOpenMyRatings={() => setHomeMyRatings(true)}
        onOpenProject={(p) =>
          // FIX352.3.4: prefer the project's official slug from the
          // server (stable across renames). Fall back to a fresh
          // slugify of the name for legacy responses without it.
          navigate(`/${p.official_slug || projectSlug(p.name)}`)
        }
      />
    );
  }

  // route.view === 'project'
  // SC 261220-4 Shared table View panel.
  let content;
  if (projectView.startsWith('table:') && projectId != null) {
    content = (
      <SharedTableView
        projectId={projectId}
        tableId={Number(projectView.slice(6))}
        projectName={projectName}
        ratingEnabled={ratingEnabled}
        isRegisteredRater={isRegisteredRater}
        sharedTables={sharedTables}
        bannerRight={bannerRight}
        onNavigateHome={() => navigate('/')}
        currentView={projectView}
        onSwitchView={switchView}
        onOpenBoundRow={openBoundRow}
      />
    );
  } else if (projectView === 'my-ratings') {
    content = (
      <MyRatingsView
        slug={route.slug}
        projectName={projectName}
        ratingEnabled={ratingEnabled}
        isRegisteredRater={isRegisteredRater}
        sharedTables={sharedTables}
        bannerRight={bannerRight}
        onNavigateHome={() => navigate('/')}
        currentView={projectView}
        onSwitchView={switchView}
      />
    );
  } else {
    content = (
    <CatalogueView
      slug={route.slug}
      initialItemId={route.item}
      selectItem={jumpItem}
      boundRow={boundRow}
      onBoundProject={openBoundProject}
      onBoundClear={() => setBoundRow(null)}
      onItemSelected={() => setJumpItem(null)}
      onNavigateHome={() => navigate('/')}
      currentView={projectView}
      onSwitchView={switchView}
      initialProjectName={projectName}
      initialRatingEnabled={ratingEnabled}
      initialIsRegisteredRater={isRegisteredRater}
      initialSharedTables={sharedTables}
      openSetupOnLoad={openSetupOnLoad}
      onSetupOpened={() => setOpenSetupOnLoad(false)}
      onProjectLoaded={(name, enabled, registeredRater, project) => {
        setProjectName(name);
        setRatingEnabled(enabled);
        setIsRegisteredRater(registeredRater);
        setProjectId(project?.id ?? null);
        setSharedTables(project?.shared_tables ?? []);
        setProjectRoles({
          adminOrManager: !!project?.is_admin_or_manager,
          setupMngr: !!project?.is_setup_mngr,
        });
      }}
    />
    );
  }
  // SC 261222-18 [switch-view] in the App banner of every project view.
  return <ViewSwitchContext.Provider value={viewSwitch}>{content}</ViewSwitchContext.Provider>;
}

export default function App() {
  return (
    <AuthProvider>
      <LanguageProvider>
        <AppBody />
      </LanguageProvider>
    </AuthProvider>
  );
}
