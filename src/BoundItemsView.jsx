import { useEffect, useRef, useState } from 'react';
import { getShowcase } from './data/backend.js';
import { ProjectHeaderLeft, ProjectHeaderRight } from './ProjectHeader.jsx';
import ItemDetailsPanel from './ItemDetailsPanel.jsx';
import { useT } from './i18n/i18n.jsx';

// SC 261222-16 Double-click > Row: the Catalog View on the Items bound to
// the double-clicked Shared table row. The Items may belong to several
// projects, so each project's data is loaded (same approach as the
// cross-project My ratings view, SC 261216-1). Items are grouped by
// project, each group under a horizontal strip with the project name and
// a coloured rectangle; the 1st bound Item is selected by default.
// Selected Item: its main image and details (ItemDetailsPanel, FIX518),
// from its own project's setup.
export default function BoundItemsView({
  projects, projectName, ratingEnabled, isRegisteredRater, sharedTables, bannerRight = {},
  onNavigateHome, currentView, onSwitchView,
}) {
  const t = useT('502. Catalogue view');
  // [{ project, data | null, error }] in table project order.
  const [groups, setGroups] = useState(null);
  const [selected, setSelected] = useState(null); // { projectId, folderId }
  const [detailsWidth, setDetailsWidth] = useState(() => {
    const saved = Number(localStorage.getItem('sc-bound-details-width'));
    return Number.isFinite(saved) && saved > 200 ? saved : 420;
  });
  const mainRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setGroups(null);
    setSelected(null);
    Promise.all(projects.map((p) => getShowcase(p.slug)
      .then((data) => ({ project: p, data, error: null }))
      .catch((e) => ({ project: p, data: null, error: e.message || String(e) }))))
      .then((list) => {
        if (cancelled) return;
        setGroups(list);
        // By default, the 1st bound Item is selected.
        for (const g of list) {
          const f = itemsOf(g)[0];
          if (f) { setSelected({ projectId: g.project.id, folderId: f.id }); break; }
        }
      });
    return () => { cancelled = true; };
  }, [projects]);

  const onSplitterDown = (e) => {
    e.preventDefault();
    const mainRect = mainRef.current?.getBoundingClientRect();
    const startX = e.clientX;
    const startW = detailsWidth;
    let last = startW;
    const move = (ev) => {
      const max = (mainRect?.width ?? 1200) - 240 - 6;
      last = Math.max(240, Math.min(max, startW - (ev.clientX - startX)));
      setDetailsWidth(last);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      try { localStorage.setItem('sc-bound-details-width', String(last)); } catch { /* ignore */ }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const selGroup = groups?.find((g) => g.project.id === selected?.projectId) ?? null;
  const selFolder = selGroup ? itemsOf(selGroup).find((f) => f.id === selected.folderId) ?? null : null;
  const data = selGroup?.data ?? null;
  const properties = data?.properties ?? [];

  return (
    <div className="sc-layout" data-yagu-id="panel-project-home">
      <div className="sc-topbar" data-yagu-id="panel-catalogue-header">
        <ProjectHeaderLeft
          projectName={projectName}
          onNavigateHome={onNavigateHome}
          currentView={currentView}
          onSwitchView={onSwitchView}
          ratingEnabled={ratingEnabled}
          isRegisteredRater={isRegisteredRater}
          sharedTables={sharedTables}
        />
        <span className="sc-topbar-spacer" />
        <ProjectHeaderRight {...bannerRight} />
      </div>
      <div className="sc-my-ratings-content" data-yagu-id="panel-bound-items" ref={mainRef}>
        {!groups && <div className="sc-catalogue-loading">{t('Loading…')}</div>}
        {groups && (
          <>
            <section className="sc-gallery-panel sc-bound-items">
              <div className="sc-gallery-scroll">
                {groups.map((g) => (
                  <div key={g.project.id} className="sc-gallery-strip">
                    {/* SC 261222-16: horizontal strip above the project's
                        Items: project name + coloured rectangle. */}
                    <div className="sc-gallery-strip-label sc-bound-strip-label">
                      {g.project.name}
                      <span
                        className="shared-table-header-colour"
                        style={g.project.colour ? { background: g.project.colour } : undefined}
                      />
                    </div>
                    {g.error && <div className="visits-err">{g.error}</div>}
                    <div className="sc-gallery-images">
                      {itemsOf(g).map((f) => (
                        <div
                          key={f.id}
                          className={`sc-gallery-cell${selFolder?.id === f.id ? ' selected' : ''}`}
                          onClick={() => setSelected({ projectId: g.project.id, folderId: f.id })}
                        >
                          {f.main_image_url ? (
                            <div className="sc-gallery-thumb">
                              <img
                                src={f.main_image_thumb_url || f.main_image_url}
                                alt={f.name}
                                loading="lazy"
                                onError={(e) => {
                                  if (e.target.src !== f.main_image_url) e.target.src = f.main_image_url;
                                }}
                              />
                            </div>
                          ) : (
                            <div className="sc-gallery-cell-blank">{t('No image')}</div>
                          )}
                          <div className="sc-gallery-caption">{f.name}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
            <div
              className="sc-splitter"
              onMouseDown={onSplitterDown}
              role="separator"
              aria-orientation="vertical"
            />
            <section className="sc-viewer sc-my-ratings-details" style={{ width: detailsWidth, flex: '0 0 auto' }}>
              {selFolder?.main_image_url && (
                <img className="sc-bound-main-image" src={selFolder.main_image_url} alt={selFolder.name} />
              )}
              <ItemDetailsPanel
                folder={selFolder}
                folders={selGroup?.data?.folders ?? []}
                properties={properties}
                propertiesByLabel={new Map(properties.map((p) => [p.label, p]))}
                deletedPropertyId={data?.view_setup?.item_filters?.deleted_property_id ?? null}
                folderColumnName={data?.view_setup?.showcase?.folder_column_name || '#'}
              />
            </section>
          </>
        )}
      </div>
    </div>
  );
}

// The project's Items bound to the row, in the row's bound order.
function itemsOf(g) {
  const byRef = new Map((g.data?.folders ?? []).map((f) => [f.name, f]));
  return g.project.refs.map((r) => byRef.get(r)).filter(Boolean);
}
