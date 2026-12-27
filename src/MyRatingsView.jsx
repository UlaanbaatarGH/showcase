import { useEffect, useRef, useState } from 'react';
import { getShowcase, listProjects, setItemFlag, setMyComment, setMyRating } from './data/backend.js';
import { useAuth } from './AuthContext.jsx';
import { projectSlug } from './router.js';
import { ProjectHeaderLeft, ProjectHeaderRight } from './ProjectHeader.jsx';
import { RATING_ICONS, IconRatingConflict } from './Icons.jsx';
import ItemImageViewer from './viewer/ItemImageViewer.jsx';
import ClearFlagDialog from './ClearFlagDialog.jsx';
import { wordRows } from './grouping/wordGroups.js';
import { computePropertyValue } from './properties/formulas.js';
import { useT } from './i18n/i18n.jsx';

// SC 261227-53 Location: no setting defines it, so it is the property named
// Lieu (or Location). SC 261227-56 Category: the Item category property of
// the project's Setup, else the property named Catégorie (or Category).
// Returns item -> { _location, _category }, '' when it has none.
const foldLabel = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
function locationAndCategory(data) {
  const properties = data.properties ?? [];
  const byLabel = new Map(properties.map((p) => [p.label, p]));
  const named = (...labels) => properties.find((p) => labels.includes(foldLabel(p.label)));
  const categoryId = data.view_setup?.item_filters?.category_property_id;
  const location = named('lieu', 'location');
  const category = properties.find((p) => p.id === categoryId) ?? named('categorie', 'category');
  const valueOf = (f, p) => (p ? String(computePropertyValue(f, p, byLabel) ?? '').trim() : '');
  return (f) => ({ _location: valueOf(f, location), _category: valueOf(f, category) });
}

// One titled list of the left panel, always open, its rows toggled by a
// click; rows = [{ key, name, count? }]. Not shown when it has no row.
function ToggleList({ title, yaguId, rows, selected, onToggle }) {
  if (!rows.length) return null;
  return (
    <>
      <div className="sc-ratings-title">{title}</div>
      <ul className="sc-buckets" data-yagu-id={yaguId}>
        {rows.map((r) => (
          <li
            key={r.key}
            className={selected.has(r.key) ? 'selected' : ''}
            onClick={() => onToggle(r.key)}
          >
            {r.name}
            {r.count != null && <>{' '}<span className="sc-bucket-count">({r.count})</span></>}
          </li>
        ))}
      </ul>
    </>
  );
}

// SC 261227-66: a filtering list (Project, Location, Category). `selected`
// empty = all the values, no filter: collapsed at first, with only an All
// row. Clicking the title opens the whole list, All first; clicking anywhere
// else closes it, leaving '(p/n)' and the selected values only.
// SC 261227-67: the title shows even when the list has no value.
// SC 261227-58: `grouped` lists the values starting with the same word,
// indented, below a group row showing that word (same rule as the
// Catalogue's grouping, SC 261226-3); clicking it selects or deselects them
// all. Closed, a wholly selected group shows as its group row only.
function FilterList({ title, yaguId, rows, selected, onChange, grouped = false }) {
  const t = useT('700. My ratings view');
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  const close = () => {
    setOpen(false);
    // Every value selected is the same as all.
    if (selected.size && rows.every((r) => selected.has(r.key))) onChange(new Set());
  };
  // Re-registered on each render while open, to close with the latest
  // selection. Capture phase: the image viewer stops its own clicks.
  useEffect(() => {
    if (!open) return undefined;
    const onClick = (e) => { if (!boxRef.current?.contains(e.target)) close(); };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  });
  // One displayed row stands for one value, or for all those of a group.
  const isSelected = (keys) => keys.every((k) => selected.has(k));
  const toggleKeys = (keys) => {
    const next = new Set(selected);
    const remove = isSelected(keys);
    for (const k of keys) { if (remove) next.delete(k); else next.add(k); }
    onChange(next);
  };
  const lines = [];
  let groupShown = false; // closed: the current group's row is enough
  for (const w of wordRows(rows.map((r) => ({ ...r, label: r.name })), () => grouped)) {
    if (w.buckets) {
      const keys = w.buckets.map((b) => b.key);
      groupShown = !open && isSelected(keys);
      if (open || groupShown) lines.push({ id: `word:${w.wordKey}`, name: w.word, keys });
    } else if (open || (selected.has(w.bucket.key) && !(w.indented && groupShown))) {
      lines.push({ id: `value:${w.bucket.key}`, name: w.bucket.name, keys: [w.bucket.key], indented: open && w.indented });
    }
  }
  const nbSelected = rows.filter((r) => selected.has(r.key)).length;
  return (
    <div className="sc-filter-list" data-yagu-id={yaguId} ref={boxRef}>
      <button
        type="button"
        className="sc-ratings-title"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {title}
        {!open && selected.size > 0 && (
          <span className="sc-bucket-count">{' '}({nbSelected}/{rows.length})</span>
        )}
      </button>
      <ul className={`sc-buckets${lines.some((l) => l.indented) ? ' has-words' : ''}`}>
        {(open || !selected.size) && (
          <li
            className={open ? '' : 'selected'}
            onClick={() => { if (open) { onChange(new Set()); setOpen(false); } else setOpen(true); }}
          >{t('All')}</li>
        )}
        {lines.map((l) => (
          <li
            key={l.id}
            className={[
              isSelected(l.keys) ? 'selected' : '',
              l.indented ? 'indented' : '',
            ].filter(Boolean).join(' ')}
            onClick={() => toggleKeys(l.keys)}
          >{l.name}</li>
        ))}
      </ul>
    </div>
  );
}

// SC 261206-1477 My basket view (ex My ratings, name kept in the code).
// FIX700 <view-my-ratings>: give a visual view of the items the user has
// rated. Deliberately its own file/component rather than a mode flag
// inside CatalogueView.jsx (per direct instruction to keep the two
// views clearly separate) — the only shared code is the header
// (ProjectHeaderLeft/Right, see ProjectHeader.jsx).
//
// Does its own getShowcase(slug) fetch (same call CatalogueView.jsx
// makes — siblings, never mounted together, so there's nothing to
// share) but — unlike CatalogueView's data fetch, which used to blank
// the whole header while loading — always renders the header
// immediately from the cached `projectName` prop (see App.jsx) and
// only the content area shows its own loading state, so switching
// into this view never bumps Home/name/menu-view/user.
//
// SC 261216-1 (cross-project My ratings, opened from the home page's
// [My ratings]): `crossProject` loads every project the user can rate in
// (rating enabled + rater, or admin -- same gate as <menu-view>,
// FIX503.4.5) and lists them below the rating values; one or several can
// be selected (SC 261227-66, all on opening). Rating values are matched across
// projects by icon, since each project defines its own <table-rating-values>.
export default function MyRatingsView({ slug, projectName, ratingEnabled, isRegisteredRater, sharedTables = [], bannerRight = {}, onNavigateHome, currentView, onSwitchView, crossProject = false }) {
  // FIX509 i18n
  const t = useT('700. My ratings view');
  const tc = useT('502. Catalogue view'); // labels shared with the gallery
  const { profile } = useAuth();
  // One entry per loaded project: { slug, name, data }. Single-project
  // mode always holds exactly one.
  const [sets, setSets] = useState(null);
  const [error, setError] = useState(null);
  // SC 261216-1: slugs of the projects selected in the project list; none
  // selected = all of them (SC 261227-66).
  const [selectedSlugs, setSelectedSlugs] = useState(() => new Set());
  // SC 261206-1510 / SC 261227-52: the selected rows of My basket (rating
  // value key, or 'novalue') and Other basket ('basket:{id}'). Clicking a
  // row toggles it, several can be selected; nothing selected on opening.
  const [selectedKeys, setSelectedKeys] = useState(() => new Set());
  // SC 261227-53 Location and SC 261227-56 Category: selected values, each
  // list narrowing the items; none selected = no filter.
  const [selectedLocations, setSelectedLocations] = useState(() => new Set());
  const [selectedCategories, setSelectedCategories] = useState(() => new Set());
  // FIX702.3.3: which image in <panel-rated-images> is selected — no
  // FTag defines the click-to-select itself (none numbered between
  // FIX702.3.1 and FIX702.3.3), but the keyboard shortcuts need a
  // target, same as <panel-item>'s own selectedFolderId.
  const [selectedItemId, setSelectedItemId] = useState(null);
  // SC 261206-1284: item whose flag has notes, waiting for confirmation.
  const [clearFlagId, setClearFlagId] = useState(null);
  // SC 261206-1508: slidable vertical splitter between the rated images and
  // the right column, now the image viewer (SC 261206-1480), hence its own
  // storage key: a width chosen for the former details would be too narrow.
  const [viewerWidth, setViewerWidth] = useState(() => {
    const saved = Number(localStorage.getItem('sc-my-ratings-viewer-width'));
    return saved > 200 ? saved : Math.max(360, Math.round(window.innerWidth * 0.45));
  });
  const mainRef = useRef(null);
  const onSplitterDown = (e) => {
    e.preventDefault();
    const mainRect = mainRef.current?.getBoundingClientRect();
    const startX = e.clientX;
    const startW = viewerWidth;
    let width = startW;
    const minImages = 240;
    const minViewer = 240;
    const move = (ev) => {
      const dx = ev.clientX - startX;
      const maxViewer = (mainRect?.width ?? 1200) - minImages - 6;
      // Dragging right shrinks the viewer — it's anchored to the
      // right edge here, the opposite relationship from CatalogueView's
      // list (left-anchored, grows when dragged right).
      width = Math.max(minViewer, Math.min(maxViewer, startW - dx));
      setViewerWidth(width);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      try { localStorage.setItem('sc-my-ratings-viewer-width', String(width)); }
      catch { /* ignore */ }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  useEffect(() => {
    let cancelled = false;
    setSets(null);
    setError(null);
    setSelectedKeys(new Set());
    setSelectedLocations(new Set());
    setSelectedCategories(new Set());
    setSelectedItemId(null);
    const load = crossProject
      // SC 261216-1: every visible project, kept only where the user can
      // rate (a failing project is skipped rather than failing the view).
      ? listProjects().then((projects) => Promise.all((projects ?? []).map((p) => {
          const s = p.official_slug || projectSlug(p.name);
          return getShowcase(s)
            .then((d) => ({ slug: s, name: d.project?.name ?? p.name, data: d }))
            .catch(() => null);
        }))).then((all) => all.filter((x) => x && x.data.rating_setup?.enabled && (
          profile?.is_admin || (x.data.rating_setup?.raters ?? []).some((r) => r.user_id === profile?.id)
        )))
      : getShowcase(slug).then((d) => [{ slug, name: projectName, data: d }]);
    load
      .then((list) => {
        if (cancelled) return;
        setSets(list);
        setSelectedSlugs(new Set());
      })
      .catch((e) => { if (!cancelled) setError(e.message || String(e)); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, crossProject, profile?.id]);

  // Patch one item inside whichever project holds it.
  const patchFolder = (folderId, patch) => setSets((prev) => (prev ?? []).map((x) => ({
    ...x,
    data: {
      ...x.data,
      folders: (x.data.folders ?? []).map((f) => (
        f.id === folderId ? { ...f, ...patch } : f
      )),
    },
  })));

  // FIX702.3.3 / FIX702.3.3.1: set (ratingValueId) or clear (null, the
  // '0' key) the selected image's rating — same digit-key convention
  // (0 clears, N picks the Nth <table-rating-values> row) and the same
  // optimistic-update-with-silent-revert-on-failure as CatalogueView's
  // handleSetMyRating (no error message is spec'd for a rejected
  // rating here either). FIX702.3.3.1's three consequences are handled
  // as follows once my_rating_value_id changes locally:
  //   - "removes the image from the current list": automatic —
  //     selectedFolders re-filters by my_rating_value_id.
  //   - "reassess the number of items for each rating": automatic —
  //     ratingBuckets re-derives its counts from folders.
  //   - "reassess the conflicts for this image": has_rating_conflict is
  //     computed server-side against every rater's score, not just the
  //     caller's — a silent background re-fetch (no loading flash,
  //     data only swapped once it lands) picks up the recomputed flag
  //     for every item, not just this one.
  const handleSetRating = (folderId, ratingValueId) => {
    const prevFolder = allFolders.find((f) => f.id === folderId);
    const prevRatingValueId = prevFolder?.my_rating_value_id ?? null;
    const ownerSlug = prevFolder?._slug;
    patchFolder(folderId, { my_rating_value_id: ratingValueId });
    setMyRating(folderId, ratingValueId)
      .then(() => getShowcase(ownerSlug).then((d) => setSets((prev) => (prev ?? []).map((x) => (
        x.slug === ownerSlug ? { ...x, data: d } : x
      )))).catch(() => {}))
      .catch(() => patchFolder(folderId, { my_rating_value_id: prevRatingValueId }));
  };

  // SC 261219-3 user comment and SC 261218-2 flag, from the image viewer:
  // optimistic, reverted when the backend refuses.
  const handleSaveComment = (folderId, comment) => {
    const prev = allFolders.find((f) => f.id === folderId)?.my_comment ?? '';
    patchFolder(folderId, { my_comment: comment });
    setMyComment(folderId, comment).catch(() => patchFolder(folderId, { my_comment: prev }));
  };
  const handleSetFlag = (folderId, flagged, clearNotes = false) => {
    const f = allFolders.find((x) => x.id === folderId);
    const prev = { is_flagged: f?.is_flagged ?? false, flag_notes: f?.flag_notes ?? '' };
    patchFolder(folderId, clearNotes ? { is_flagged: flagged, flag_notes: '' } : { is_flagged: flagged });
    setItemFlag(folderId, flagged, clearNotes ? '' : undefined).catch(() => patchFolder(folderId, prev));
  };

  useEffect(() => {
    const onKey = (e) => {
      const ae = document.activeElement;
      const tag = ae?.tagName;
      const editable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae?.isContentEditable;
      if (editable || !(crossProject || ratingEnabled) || selectedItemId == null || !/^[0-9]$/.test(e.key)
        || document.querySelector('.modal-backdrop')) return;
      e.preventDefault();
      // SC 261218-1 / SC 261218-2: '9' is the flag for a data manager of the
      // item's project, before rating, as in the Catalogue.
      if (e.key === '9' && data?.project?.is_admin_or_manager && selectedItemFolder) {
        if (selectedItemFolder.is_flagged && (selectedItemFolder.flag_notes ?? '').trim()) {
          setClearFlagId(selectedItemId);
        } else {
          handleSetFlag(selectedItemId, !selectedItemFolder.is_flagged);
        }
      } else if (e.key === '0') {
        handleSetRating(selectedItemId, null);
      } else {
        // SC 261216-1: digits follow the selected item's own project values.
        const owner = (sets ?? []).find((x) => x.slug === selectedItemFolder?._slug);
        const rv = (owner?.data?.rating_setup?.values ?? [])[Number(e.key) - 1];
        if (rv) handleSetRating(selectedItemId, rv.id);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItemId, selectedSlugs, ratingEnabled, sets, crossProject]);

  // FIX702.2.1 / SC 261227-24 My basket: the same auto-managed 'My basket'
  // grouping (FIX373.5.1, property_id 'rating') CatalogueView's own
  // grouping panel uses, built directly off rating_setup's own order
  // (not the generic bucketsWithValues() sort-by-label, which
  // would reorder by rating_value id instead of the admin-defined
  // rating order).
  // Every loaded item, tagged with its project, location and category.
  // `projectItems` keeps only the selected projects' items (single-project
  // mode: always all of them); `folders`, those of them that also match the
  // selected locations and categories.
  const loaded = sets ?? [];
  const allFolders = loaded.flatMap((x) => {
    const tags = locationAndCategory(x.data);
    return (x.data.folders ?? []).map((f) => ({ ...f, _slug: x.slug, ...tags(f) }));
  });
  const inScope = (slugOf) => !selectedSlugs.size || selectedSlugs.has(slugOf);
  const selectedSets = loaded.filter((x) => inScope(x.slug));
  const projectItems = allFolders.filter((f) => inScope(f._slug));
  const matchesLocation = (f) => !selectedLocations.size || selectedLocations.has(f._location);
  const matchesCategory = (f) => !selectedCategories.size || selectedCategories.has(f._category);
  const folders = projectItems.filter((f) => matchesLocation(f) && matchesCategory(f));
  // Bucket key of a rating value: its id in one project; its icon across
  // projects (SC 261216-1), as each project has its own value ids.
  const valueKey = (v) => String(crossProject ? v.icon : v.id);
  const valueById = new Map(loaded.flatMap((x) => (x.data.rating_setup?.values ?? []).map((v) => [v.id, v])));
  const folderKey = (f) => {
    const v = valueById.get(f.my_rating_value_id);
    return v ? valueKey(v) : null;
  };
  // SC 261227-32: listed by increasing rating value, the order of the
  // Rating setup tab (rating_setup.values comes back in it). Across
  // projects, the values of the selected projects in that order, first
  // occurrence kept.
  const ratingValues = (() => {
    const seen = new Map();
    for (const x of selectedSets) {
      for (const v of (x.data.rating_setup?.values ?? [])) {
        if (!seen.has(valueKey(v))) seen.set(valueKey(v), v);
      }
    }
    return [...seen.values()];
  })();
  const ratingBuckets = (() => {
    const counts = new Map();
    let noValueCount = 0;
    for (const f of folders) {
      const k = folderKey(f);
      if (k == null) noValueCount += 1;
      else counts.set(k, (counts.get(k) || 0) + 1);
    }
    // FIX702.4.2: every defined rating value is listed even with a 0
    // count (no .filter() here, unlike the 'No value' catch-all below,
    // which isn't one of <table-rating-values>'s own entries and stays
    // hidden when nothing is unrated).
    const list = ratingValues
      .map((v) => ({ key: valueKey(v), ratingValueId: v.id, icon: v.icon, count: counts.get(valueKey(v)) || 0 }));
    if (noValueCount > 0 || selectedKeys.has('novalue')) {
      list.push({ key: 'novalue', ratingValueId: null, icon: null, count: noValueCount, noValue: true });
    }
    return list;
  })();

  // SC 261227-30 Other basket: the External Baskets, common to all
  // projects, in the order they are defined (SC 261227-33), with their
  // number of items in the project scope (SC 261227-31). Visible to
  // every user; only admins put items in them. An inactive
  // basket is listed only while it still holds items.
  const basketKey = (id) => `basket:${id}`;
  const basketBuckets = (loaded[0]?.data.external_baskets ?? [])
    .map((b) => ({
      key: basketKey(b.id),
      name: b.name,
      isActive: b.is_active,
      count: folders.filter((f) => f.external_basket_id === b.id).length,
    }))
    .filter((b) => b.isActive || b.count > 0 || selectedKeys.has(b.key));

  // Items of the selected ratings and baskets (an item shows when it matches
  // any selected row), in their existing display order. An item without an
  // image is an item like the others: shown too, as a blank tile, so that the
  // counts match and it can be rated.
  const isInSelection = (f) => selectedKeys.has(folderKey(f) ?? 'novalue')
    || (f.external_basket_id != null && selectedKeys.has(basketKey(f.external_basket_id)));
  const selectedFolders = folders.filter(isInSelection);

  // SC 261227-55 / SC 261227-58: the names in alphabetical order, taken from
  // the items of the selected ratings and baskets (all items while none is
  // selected) that match the other list. A selected name always stays
  // listed, so that it can be deselected.
  const namesOf = (field, matchesOther, selected) => {
    const names = new Set(selected);
    for (const f of projectItems) {
      if (f[field] && matchesOther(f) && (!selectedKeys.size || isInSelection(f))) names.add(f[field]);
    }
    return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
  };
  const locationNames = namesOf('_location', matchesCategory, selectedLocations);
  const categoryNames = namesOf('_category', matchesLocation, selectedCategories);

  // SC 261227-40: the project list shows only in the cross-project view, with
  // at least 2 projects. The selected ones are the scope of the other lists.
  const showProjects = crossProject && loaded.length >= 2;
  const toggle = (setSelection, value) => setSelection((prev) => {
    const next = new Set(prev);
    if (next.has(value)) next.delete(value); else next.add(value);
    return next;
  });

  // SC 261206-1480 / SC 261206-1511: the selected item, shown in the viewer.
  const selectedItemFolder = folders.find((f) => f.id === selectedItemId) ?? null;
  // Captions and roles come from the selected item's own project.
  const data = (loaded.find((x) => x.slug === selectedItemFolder?._slug) ?? loaded[0])?.data ?? null;

  return (
    // FIX700.0 <view-my-ratings>: reuses <panel-project-home> (FIX401.0)
    // rather than defining a separate Id — same shared-container-Id
    // pattern CatalogueView.jsx's <view-catalogue> (FIX502.0) uses.
    <div className="sc-layout" data-yagu-id="panel-project-home">
      {/* FIX701 / FIX701.0 <panel-my-ratings-header>: just the shared
          Home/name/View-menu/user/sign-out cluster — no Columns/
          Grouping/Import/Admin/Setup, matching FIX701.2's leaner
          layout diagram. */}
      <div className="sc-topbar" data-yagu-id="panel-my-ratings-header">
        {/* SC 261216-1: across projects, the title reads My basket and
            there is no View menu (it switches views of one project). */}
        <ProjectHeaderLeft
          projectName={crossProject ? t('My basket') : projectName}
          onNavigateHome={onNavigateHome}
          currentView={currentView}
          onSwitchView={onSwitchView}
          ratingEnabled={crossProject ? false : ratingEnabled}
          isRegisteredRater={isRegisteredRater}
          sharedTables={crossProject ? [] : sharedTables}
        />
        <span className="sc-topbar-spacer" />
        {/* SC 261221-1 App banner: Admin / Setup in every view. */}
        <ProjectHeaderRight {...(crossProject ? {} : bannerRight)} />
      </div>
      {/* FIX702 / FIX702.0 <panel-my-ratings-content> / FIX702.2.0
          (updated): three columns — ratings list, checked image
          pattern, image viewer (SC 261206-1480) — the last two split by a slidable
          splitter (FIX702.2.10). */}
      <div className="sc-my-ratings-content" data-yagu-id="panel-my-ratings-content" ref={mainRef}>
        {error && <div className="sc-viewer-err">{error}</div>}
        {!sets && !error && <div className="sc-catalogue-loading">{t('Loading…')}</div>}
        {sets && (
          <>
            {/* FIX702.2.1 + .2.1.0 + .2.1.1 <panel-ratings-list>: reuses
                the grouping side-panel's exact pill styling
                (.sc-groups-panel/.sc-buckets) for visual consistency
                with the 'My basket' grouping it's built from. */}
            <section className="sc-groups-panel sc-ratings-list" data-yagu-id="panel-ratings-list">
              {/* SC 261227-23 layout: My basket, Other basket, Project,
                  Location, Category. */}
              <div className="sc-ratings-title">{t('My basket')}</div>
              <ul className="sc-buckets">
                {ratingBuckets.map((b) => {
                  const RatingIconComp = b.icon ? RATING_ICONS[b.icon] : null;
                  return (
                    <li
                      key={b.key}
                      className={[
                        selectedKeys.has(b.key) ? 'selected' : '',
                        b.noValue ? 'novalue' : '',
                      ].filter(Boolean).join(' ')}
                      onClick={() => toggle(setSelectedKeys, b.key)}
                    >
                      {RatingIconComp ? <RatingIconComp size={16} /> : t('No value')}
                      {' '}
                      <span className="sc-bucket-count">({b.count})</span>
                    </li>
                  );
                })}
                {ratingBuckets.length === 0 && (
                  <li className="sc-buckets-empty">{crossProject && loaded.length === 0 ? t('(no project to rate)') : t('(no ratings yet)')}</li>
                )}
              </ul>
              <ToggleList
                title={t('Other basket')}
                yaguId="list-other-baskets"
                rows={basketBuckets}
                selected={selectedKeys}
                onToggle={(key) => toggle(setSelectedKeys, key)}
              />
              {/* SC 261227-63 Project: names only. */}
              {showProjects && (
                <FilterList
                  title={t('Project')}
                  yaguId="panel-ratings-projects"
                  rows={loaded.map((x) => ({ key: x.slug, name: x.name }))}
                  selected={selectedSlugs}
                  onChange={setSelectedSlugs}
                />
              )}
              <FilterList
                title={t('Location')}
                yaguId="list-locations"
                rows={locationNames.map((name) => ({ key: name, name }))}
                selected={selectedLocations}
                onChange={setSelectedLocations}
              />
              <FilterList
                title={t('Category')}
                yaguId="list-categories"
                rows={categoryNames.map((name) => ({ key: name, name }))}
                selected={selectedCategories}
                onChange={setSelectedCategories}
                grouped
              />
            </section>
            {/* FIX702.2.2 + .2.2.0 + .2.2.1 + .2.2.2 <panel-rated-images>:
                first image of every item carrying the selected rating,
                in a checked (grid) pattern with a vertical scrollbar. */}
            <section className="sc-rated-images" data-yagu-id="panel-rated-images">
              {selectedFolders.map((f) => (
                // FIX702.3.2 (updated): click selects the image and
                // refreshes the image viewer on the right — the
                // latter is automatic, ItemImageViewer re-renders off
                // selectedItemFolder whenever selectedItemId changes.
                // FIX702.3.3: selecting also enables the 0-9 keyboard
                // rating shortcuts.
                <div
                  key={f.id}
                  className={`sc-rated-image-cell${f.id === selectedItemId ? ' selected' : ''}`}
                  onClick={() => setSelectedItemId(f.id)}
                >
                  {/* FIX702.4.5: the thumbnail created at image import or
                      publication (FIX371.6.2.1 / FIX670.20.4), falling
                      back to the full image for items from before
                      thumbnails existed. */}
                  {f.main_image_url ? (
                    <img
                      src={f.main_image_thumb_url || f.main_image_url}
                      alt={f.name}
                      loading="lazy"
                      onError={(e) => {
                        if (e.target.src !== f.main_image_url) e.target.src = f.main_image_url;
                      }}
                    />
                  ) : (
                    <div className="sc-rated-image-blank">
                      <span>{tc('No image')}</span>
                      {f._category && <span>{f._category}</span>}
                    </div>
                  )}
                  {/* FIX702.4.4 + FIX702.4.3 (updated): caption row below
                      the image — item ref (folder.name), white, centred
                      (FIX702.4.4), with a conflicting rating's red bold
                      exclamation point (same has_rating_conflict flag +
                      icon as the Catalogue viewer's <icon-rating>,
                      FIX520.4.8) at the right of the ref, separated by a
                      space. */}
                  <div className="sc-rated-image-caption">
                    {f.name}
                    {f.has_rating_conflict && (
                      <>
                        {' '}
                        <IconRatingConflict size={14} className="sc-rated-image-conflict" />
                      </>
                    )}
                  </div>
                </div>
              ))}
            </section>
            {/* FIX702.2.10: slidable vertical splitter between
                <panel-rated-images> and the image viewer, same
                drag mechanics as CatalogueView.jsx's list/viewer one. */}
            <div
              className="sc-splitter"
              onMouseDown={onSplitterDown}
              role="separator"
              aria-orientation="vertical"
              title={t('Drag to resize')}
            />
            {/* SC 261206-1480 Image viewer panel/Image: replaces the item
                details as the right column. */}
            <section className="sc-viewer" data-yagu-id="panel-item-viewer" style={{ width: viewerWidth, flex: '0 0 auto' }}>
              <div className="sc-viewer-body">
                <ItemImageViewer folder={selectedItemFolder} data={data} onSaveComment={handleSaveComment} />
              </div>
            </section>
            {clearFlagId != null && (
              <ClearFlagDialog
                notes={allFolders.find((f) => f.id === clearFlagId)?.flag_notes ?? ''}
                onCancel={() => setClearFlagId(null)}
                onClear={() => { handleSetFlag(clearFlagId, false, true); setClearFlagId(null); }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
