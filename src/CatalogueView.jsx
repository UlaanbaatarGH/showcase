import { useEffect, useMemo, useState, useRef, useReducer } from 'react';
import { shortcutFromEvent } from './basketShortcut.js';
import AdminMenu from './AdminMenu.jsx';
import SetupPanel from './SetupPanel.jsx';
import ShowcaseViewSetupPanel from './ShowcaseViewSetupPanel.jsx';
import ShowcaseImageCanvas from './viewer/ShowcaseImageCanvas.jsx';
import ClearFlagDialog from './ClearFlagDialog.jsx';
import ShowcaseImgListEditor from './viewer/ShowcaseImgListEditor.jsx';
import ItemDetailsPanel from './ItemDetailsPanel.jsx';
import { bakeRotatedCrop } from './viewer/ShowcaseImageCanvas.jsx';
import { publishItemImages, isLocalRow, measureDims } from './viewer/publishItemImages.js';
import GsheetImportDialog from './gsheet/GsheetImportDialog.jsx';
import GsheetFormatErrorPopup from './gsheet/GsheetFormatErrorPopup.jsx';
import { planFromUrl } from './gsheet/gsheetImport.js';
import SetGsheetPanel from './gsheet/SetGsheetPanel.jsx';
import ImportImagesDialog from './images/ImportImagesDialog.jsx';
import GroupingPanel from './grouping/GroupingPanel.jsx';
import {
  IconCamera,
  RichText,
  RATING_ICONS,
  IconRatingConflict,
  IconFlag,
} from './Icons.jsx';
import { ProjectHeaderLeft, ProjectHeaderRight, ShowAsSelector } from './ProjectHeader.jsx';
import { parseSegment, bucketsWithValues, bucketsFor, NO_VALUE_KEY } from './grouping/segments.js';
import { clickValues } from './grouping/selection.js';
import { wordRows } from './grouping/wordGroups.js';
import { normalizeGroups } from './grouping/groups.js';
import { useAuth } from './AuthContext.jsx';
import {
  getShowcase, getFolderImages, trackVisit, setFolderZoomFactor, setMyRating, setMyComment, setItemFlag, setItemFlagNotes, setItemExternalBasket,
  listProjects, saveSetup,
  createFolder, renameFolder, deleteFolder, isLocalModeActive, createLocalProject,
} from './data/backend.js';
import { navigate, projectSlug } from './router.js';
import { REFERENCE_VIEWPORT } from './zoom.js';
import { computePropertyValue, parseTrailingValues, valueSetEdge } from './properties/formulas.js';
import { computeImageCaption } from './properties/imgCaption.js';
import CaptionMarkup, { renderCaptionRuns } from './viewer/CaptionMarkup.jsx';
import { isAcceptedImage } from './images/importImages.js';
import { getStagingRoot, getLegacyStagingRoot, migrateLegacyProjectFolder, stagingItemDir, syncStagingFolder, readManifestEntries, sanitizeSegment, createItemStagingFolder, renameItemFolder, clearRenameTag, resolveItemFolderDir, markItemFolderDeleted, clearDeletedTag, rmPath, listStagingItems, readStagedItemImages, imageAttrsFromManifest, stagedImageUrl, stagedMainImagePath } from './viewer/itemStaging.js';
import { useT } from './i18n/i18n.jsx';

// FIX653 <cmd-capture-cam-img>: same local Agent server the (now-relocated)
// Photo Module and ShowcaseImgListEditor's FIX620 auto-insert already talk
// to — no shared module for this literal, matching the existing per-file
// redeclaration convention.
const AGENT_URL = 'http://localhost:3001';
const CAMERA_CAPTURE_LAST_FOLDER_KEY = 'sc-camera-capture-last-folder';

// FIX670 Changes & Publication: a captured photo used to live only as an
// in-memory URL.createObjectURL blob until Publish — gone on reload/crash/
// closing the app, even though its item Ref had already been created on the
// server, leaving a permanently empty orphan item. Copying the file into a
// stable staging root under the project itself (tech/data/staging, resolved
// by the Agent from its own __dirname — see /agent/status, keyed by project
// name per FIX670.1), independent of whichever folder is currently being
// watched, lets a project reload rebuild the staged rows from disk instead —
// see itemStaging.js (shared with ShowcaseImgListEditor.jsx and
// publishItemImages.js; this used to be FIX653's own capture-only copy of
// the same mechanism, now formalized and generalized by FIX670).

// Live viewport-size listener; pairs with FIX503.4.4 (long vs short
// project title pick). Returns `true` when the media query matches
// and re-renders on resize.
function useMediaQuery(query) {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia(query).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia(query);
    const handler = (e) => setMatches(e.matches);
    mq.addEventListener('change', handler);
    setMatches(mq.matches);
    return () => mq.removeEventListener('change', handler);
  }, [query]);
  return matches;
}

function romanToInt(s) {
  const m = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = m[s[i]];
    const next = m[s[i + 1]];
    if (!cur) return null;
    total += next && cur < next ? -cur : cur;
  }
  return total;
}

function formatYearValue(value, propertyLabel, enabled) {
  if (!enabled || value == null || value === '') return value;
  if ((propertyLabel || '').toLowerCase() !== 'year') return value;
  const trimmed = String(value).trim();
  if (!/^[MDCLXVI]+$/i.test(trimmed)) return value;
  const year = romanToInt(trimmed.toUpperCase());
  if (!year || year < 1 || year > 3999) return value;
  return `${value} (${year})`;
}

function columnKey(col) {
  if (col.type === 'property') return `prop_${col.property_id}`;
  return col.type;
}

// FIX504.2.1.2.2.4 <Image size>: human-readable total bytes of an item's
// images. Empty string when the item has no images (or zero bytes).
function formatImageSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

// FIX504.2.1.2.1.1 / .1.1: width sample is free text; column width = the
// text's character count, expressed in `ch` units. FIX504.2.1.2.1.1.1:
// when the text is *just* a number n, treat it as n characters (i.e. 'n zeros').
function widthCss(width) {
  if (width == null) return undefined;
  const t = String(width).trim();
  if (!t) return undefined;
  const n = /^\d+$/.test(t) ? Number(t) : t.length;
  return `${n}ch`;
}

function getColumnValue(folder, col, propertiesById, propertiesByLabel, ratingSetup) {
  if (col.type === 'folder_name') return folder.name ?? '';
  if (col.type === 'img') return folder.has_image ? 'x' : '';
  // FIX504.2.1.2.2.4 <Image size>
  if (col.type === 'img_size') return formatImageSize(folder.image_bytes);
  // FIX504.2.1.2.2.5 <Img zoom factor>: stored item Zoom Factor.
  if (col.type === 'img_zoom') return folder.zoom_factor == null ? '' : folder.zoom_factor.toFixed(2);
  if (col.type === 'property') {
    const prop = propertiesById?.get(col.property_id);
    if (prop) return computePropertyValue(folder, prop, propertiesByLabel);
    return folder.properties?.[String(col.property_id)] ?? '';
  }
  // FIX352.3.4.5 <role-rater>: 'My Rating' — the caller's own rating,
  // auto-available (not admin-configured) the moment the role is granted.
  // FIX504.2.1.2.2.6 (deep-old): replaces the old per-arbitrary-rater
  // <user_rating> column type this branch used to handle. Sort/filter on
  // the rating's configured sort_order (its rank in <table-rating-values>),
  // not its text — a rating scale has an inherent order the admin already
  // defined.
  if (col.type === 'my_rating') {
    const rvId = folder.my_rating_value_id;
    if (rvId == null) return '';
    const rv = (ratingSetup?.values ?? []).find((v) => v.id === rvId);
    return rv ? String(rv.sort_order) : '';
  }
  return '';
}

// FIX525.3.4.2 / FIX525.4.7 <rating-conflict-detection>: mirrors the
// backend's own folder-level conflict computation (main.py's _is_high /
// high_count loop) so setting or clearing a rating reassesses the item's
// has_rating_conflict flag immediately, from the caller's own optimistic
// update, instead of leaving it stale until the next full reload.
function computeHasRatingConflict(ratingsByUser, ratingSetup) {
  if (!ratingSetup?.show_conflict) return false;
  const threshold = ratingSetup.conflict_threshold ?? 3;
  const comparator = ratingSetup.conflict_comparator === '>' ? '>' : '<';
  const rankById = new Map(
    (ratingSetup.values ?? []).map((v) => [v.id, v.sort_order + 1]),
  );
  let highCount = 0;
  for (const rvId of Object.values(ratingsByUser ?? {})) {
    if (rvId == null) continue;
    const rank = rankById.get(rvId);
    if (rank == null) continue;
    const isHigh = comparator === '<' ? rank < threshold : rank > threshold;
    if (isHigh) highCount += 1;
  }
  return highCount >= 2;
}

function compareValues(a, b) {
  if (a === '' && b === '') return 0;
  if (a === '') return -1;
  if (b === '') return 1;
  const aNum = Number(a);
  const bNum = Number(b);
  if (
    Number.isFinite(aNum) &&
    Number.isFinite(bNum) &&
    String(aNum) === String(a).trim() &&
    String(bNum) === String(b).trim()
  ) {
    return aNum - bNum;
  }
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base' });
}

// FIX502 [ex-showcase-view] <view-catalogue>: renamed from 'Showcase
// View' -- it's a catalogue (table + image viewer) of a project's
// items, not the app's namesake view. currentView/onSwitchView come
// from the parent (App.jsx) so <menu-view> (FIX503.2.10, rendered by
// the shared ProjectHeader) can flip to <view-my-ratings> (FIX700)
// without touching the URL. initialProjectName/onProjectLoaded cache
// the project name at the App.jsx level: switching to My ratings and
// back would otherwise remount this component, so the header briefly
// falls back to the 'Showcase' placeholder while data re-fetches --
// visibly bumping <label-project-name> and everything right of it
// (<menu-view> included) sideways. Seeding the header from the cached
// name (still refetching underneath, unchanged) keeps that cluster
// pixel-stable across a view switch.
// Bug fix (FIX511.2.2 + FIX670): gallery thumbnail fields for an item
// whose main image (is_main, else first non-deleted) is a staged local
// file; null when the main image is a plain public one (already has a
// server thumbnail).
// SC 261206-1183: the gallery thumbnail is recomputed after its main image
// is modified. A saved edit gets a regenerated server thumbnail; a pending
// (non-destructive, local app) crop is baked here from the full image into
// a small canvas, until Flatten/Publish makes it permanent.
const editedThumbCache = new Map();
function EditedGalleryThumb({ url, rotation, crop, alt }) {
  const c = typeof crop === 'string' ? JSON.parse(crop) : crop;
  const key = `${url}|${rotation}|${JSON.stringify(c)}`;
  const [src, setSrc] = useState(() => editedThumbCache.get(key) || null);
  useEffect(() => {
    if (editedThumbCache.has(key)) { setSrc(editedThumbCache.get(key)); return; }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const big = bakeRotatedCrop(img, rotation, c);
        const k = 400 / Math.max(big.width, big.height, 1);
        const small = document.createElement('canvas');
        small.width = Math.max(1, Math.round(big.width * Math.min(1, k)));
        small.height = Math.max(1, Math.round(big.height * Math.min(1, k)));
        small.getContext('2d').drawImage(big, 0, 0, small.width, small.height);
        const data = small.toDataURL('image/jpeg', 0.85);
        editedThumbCache.set(key, data);
        if (!cancelled) setSrc(data);
      } catch {
        if (!cancelled) setSrc(url);
      }
    };
    img.onerror = () => { if (!cancelled) setSrc(url); };
    img.src = url;
    return () => { cancelled = true; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!src) return null;
  return (
    <img
      src={src}
      alt={alt}
      onLoad={(e) => {
        // SC 261218-22: same side-ratio rule as the server thumbnail.
        const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
        const full = w > 0 && h > 0 && Math.max(w, h) / Math.min(w, h) > 1.3;
        e.currentTarget.parentElement?.classList.toggle('sc-thumb-full', full);
      }}
    />
  );
}

function stagedMainThumb(rows) {
  const live = (rows || []).filter((r) => !r.deleted);
  const main = live.find((r) => r.is_main) || live[0];
  if (!main || !main.localFile) return null;
  return { main_image_url: main.url, main_image_thumb_url: null, main_rotation: main.rotation || 0, main_crop: main.crop || null };
}

// SC 261206-1071 / SC 261206-1074 Catalogue view: grouping panel, Item list
// (SC 261206-1131) or Item gallery, Image viewer.
export default function CatalogueView({
  slug, initialItemId, onNavigateHome, currentView, onSwitchView,
  initialProjectName, initialRatingEnabled, initialIsRegisteredRater, onProjectLoaded,
  initialSharedTables, openSetupOnLoad, onSetupOpened,
  boundProjects = null, boundSelect = null, onBoundSelected, onOpenBoundItem,
}) {
  // signOut moved into ProjectHeaderRight (own useAuth() call) since the
  // sign-out button lives there now — profile is still needed here for
  // other gates (rating, sensitive-field visibility, etc).
  // FIX509 i18n
  const tt = useT('502. Catalogue view');
  const { profile } = useAuth();
  const [data, setData] = useState(null);
  // FIX503.4.1: <menu-import>, <button-item-grouping>, <button-setup>,
  // <menu-admin> are visible only to project Admins/Managers. The
  // backend computes per-project membership and returns the flag on
  // /api/showcase.
  const isAdminOrManager = !!data?.project?.is_admin_or_manager;
  // FIX300.3.10.3.2 / FIX300.3.10.6.2 <role-layout-mngr> /
  // <role-setup-mngr>: <button-item-grouping>/<button-columns> and
  // <button-setup> each gate on their own role now, not the Data
  // Manager-driven isAdminOrManager above.
  const isLayoutMngr = !!data?.project?.is_layout_mngr;
  const isSetupMngr = !!data?.project?.is_setup_mngr;
  // FIX503.4.5 / FIX504.5.3: is the logged-in user themselves a
  // registered rater on this project (<role-rater>)? Drives
  // <menu-view>'s visibility and, further below, the 'My Rating' column's
  // (FIX352.3.4.5) visibility/pickability.
  // Bug fix: raters used to carry an `enabled` flag, but the FIX300 access-
  // rights refactor dropped it -- project_rater rows only exist while
  // <role-rater> is granted (see backend _sync_project_rater_for_project),
  // so membership in `raters` alone means enabled now. Checking a
  // nonexistent .enabled field here always evaluated to false, silently
  // disabling <action-item-rating> for every real rater.
  const myRaterEntry = (data?.rating_setup?.raters ?? []).find((r) => r.user_id === profile?.id);
  const isRegisteredRater = myRaterEntry != null;
  // FIX510.2.1.11: Ctrl-click adds rows to the selection. The order
  // matters because FIX510.5.3 / SC 261206-1161 says the *first* selected row drives
  // what the right-hand Item Panel renders.
  // Single-select callers keep working via `selectedFolderId`, which
  // is derived as the head of this list.
  const [selectedFolderIds, setSelectedFolderIds] = useState([]);
  const selectedFolderId = selectedFolderIds[0] ?? null;
  // Mirror of selectedFolderId for the FIX653 reconciliation effect below —
  // its async fetch chain would otherwise close over whatever selectedFolderId
  // was at effect-start (often still null, since the auto-select-first-item
  // effect's own selectOnly() call hasn't landed in a render yet), and compare
  // against that stale value once the fetches finally resolve. Same pattern
  // as ShowcaseImgListEditor.jsx's selIdxsRef.
  const selectedFolderIdRef = useRef(null);
  useEffect(() => {
    selectedFolderIdRef.current = selectedFolderId;
  }, [selectedFolderId]);
  const selectOnly = (id) =>
    setSelectedFolderIds(id == null ? [] : [id]);
  const toggleSelected = (id) => {
    setSelectedFolderIds((prev) => (
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    ));
  };
  // FIX510.2.1.11: Shift-click pivot — the last plain/Ctrl-clicked row.
  const itemSelectAnchorRef = useRef(null);
  const selectRange = (rows, fromId, toId) => {
    const lo = rows.findIndex((f) => f.id === fromId);
    const hi = rows.findIndex((f) => f.id === toId);
    if (lo === -1 || hi === -1) { selectOnly(toId); return; }
    const [a, b] = lo <= hi ? [lo, hi] : [hi, lo];
    setSelectedFolderIds(rows.slice(a, b + 1).map((f) => f.id));
  };
  // FIX515: Item Details panel — two tabs sharing the right column.
  // FIX515.4.1 / SC 261206-1205: tab persists when the selected item changes (state lives
  // here, not reset by selection). FIX515.4.2 / SC 261206-1206: 'Images' is the default.
  const [viewerTab, setViewerTab] = useState('images');
  // FIX515.2.2 / FIX515.3.2 / SC 261206-1195 <cmd-edit-item-page>: toggle edition mode for
  // the currently open tab. Reset when the user switches tabs or items so
  // unsaved edits don't silently follow the selection.
  const [editionMode, setEditionMode] = useState(false);
  // FIX515.2.3/515.4.4 <cmd-quit-edit-item-page>: mirrors the online Images
  // panel's own pending-rotate/crop-draft state up, so Quit can stay
  // disabled rather than silently discarding an unsaved online-panel draft
  // — the same protection the removed local 'Done' button's
  // disabled={interactionLocked} used to give.
  const [imagesEditPending, setImagesEditPending] = useState(false);
  // FIX654 <local-setup-menu>: local-app Setup menu On/Off options,
  // persisted as browser prefs (like sc-list-width below).
  const [stayInEdition, setStayInEdition] = useState(
    () => localStorage.getItem('sc-stay-in-edition') === '1',
  );
  const [hideSections, setHideSections] = useState(
    () => localStorage.getItem('sc-hide-sections') === '1',
  );
  const [setupMenuOpen, setSetupMenuOpen] = useState(false);
  const setupMenuRef = useRef(null);
  const toggleStayInEdition = () => {
    setStayInEdition((v) => {
      const next = !v;
      localStorage.setItem('sc-stay-in-edition', next ? '1' : '0');
      return next;
    });
  };
  const toggleHideSections = () => {
    setHideSections((v) => {
      const next = !v;
      localStorage.setItem('sc-hide-sections', next ? '1' : '0');
      return next;
    });
  };
  // Image edition state now lives inside <panel-showcase-img-list-editor>
  // (FIX521); the viewer itself is read-only (FIX520 after the .2.10 toolbox
  // removal).
  const [images, setImages] = useState([]);
  const [currentImageIdx, setCurrentImageIdx] = useState(0);
  const [error, setError] = useState(null);
  const isLocalApp = import.meta.env.DEV;

  // FIX652 [ex-FIX375]: staged (non-blank status) image changes need to survive
  // switching items within the local app so <cmd-publish-all-changes>/
  // <cmd-publish-selection> have something cross-item to act on —
  // session-only (browser memory), same as every other FIX610 staging; lost
  // on reload like the rest of it.
  // Keyed by folder id. Cleared when the project changes.
  const imagesByFolderRef = useRef({});
  useEffect(() => {
    imagesByFolderRef.current = {};
  }, [data?.project?.id]);
  // Mutating imagesByFolderRef alone doesn't trigger a re-render — the
  // reconciliation-on-load effect below updates it for every staged item on
  // disk, but only the *selected* one also gets a setImages call. Without
  // this, needsPublish's red styling for every other reconciled item stays
  // stale (rendered from before the ref was populated) until some unrelated
  // state change happens to re-render the list — e.g. clicking one of them.
  const [, bumpImagesByFolderTick] = useReducer((c) => c + 1, 0);

  // FIX670.1 / FIX670.10-FIX670.14: on opening a project, rebuild any
  // staged-but-unpublished local edits (add/remove/unremove/move) from the
  // staging root on disk — covers reopening the app after a reload, a
  // crash, or a multi-day gap, when the in-memory state from the edit
  // session is long gone but the item folder + its list.txt manifest are
  // still sitting there. FIX653's camera-capture flow is just one producer
  // of this same on-disk state, not a separate mechanism (generalized by
  // FIX670 to cover manual Add/Drop/Remove/Unremove/Move too).
  useEffect(() => {
    const pid = data?.project?.id;
    const projectName = data?.project?.name;
    const folders = data?.folders;
    if (!isLocalApp || pid == null || projectName == null || !folders) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const root = await getStagingRoot();
        // FIX670.1 migration: fold any leftover pre-FIX670 capture-staging
        // data for this project (real unpublished camera captures, keyed by
        // the old numeric-id scheme) into the new tree — the app is the one
        // place that already knows this project's id *and* name together,
        // so this is where the migration belongs, not a manual one-off.
        try {
          const legacyRoot = await getLegacyStagingRoot();
          await migrateLegacyProjectFolder({ projectId: pid, projectName, root, legacyRoot });
        } catch {
          // Best-effort — a failed migration just leaves the legacy folder
          // in place to retry next time this project is opened.
        }
        // Bug fix: this used to list the project's staging dir raw and match
        // folders.find((f) => f.name === entry.name) — entry.name is the
        // on-disk folder name, which carries a postfix ( (chged)/(deleted)/
        // (ex-{oldRef})) for anything but a brand-new item, so it never
        // equals a plain server ref and reconciliation silently no-opped for
        // every postfixed folder (a plain 'chged' item's staged image edits
        // vanished from the list on reload). listStagingItems already parses
        // the ref out of the folder name (used elsewhere in this same file)
        // — reuse it here instead of re-deriving from a raw dir listing.
        const staged = await listStagingItems(root, projectName);
        if (staged.length === 0) return; // nothing staged for this project
        let anyReconciled = false;
        for (const item of staged) {
          if (cancelled) return;
          // FIX670.10.8: a 'renamed' item's parsed ref is the new,
          // still-unpublished ref — data.folders keeps showing the old
          // (server) ref until Publish, so match on that instead.
          const folder = folders.find((f) => f.name === (item.flag === 'renamed' ? item.oldRef : item.ref));
          // FIX670: only skip if this item's cache already carries staged
          // state (already reconciled, or edited this session) — an empty
          // array is a legitimate cache entry the sibling per-item
          // images-fetch effect may have raced in first, and must not be
          // mistaken for "already reconciled".
          if (!folder) continue;
          const already = imagesByFolderRef.current[folder.id];
          if (already && already.some((im) => im.added || im.chged || im.moved || im.deleted || isLocalRow(im))) continue;
          const itemDir = item.dir;
          // FIX670.10: list.txt is the manifest of every public + local
          // image in display order — an item folder only exists on disk
          // while something is pending (FIX670.20), so an empty/missing
          // manifest here means nothing left to reconstruct.
          const manifest = await readManifestEntries(itemDir);
          if (manifest.length === 0 || cancelled) continue;
          const publicBaseline = await getFolderImages(folder.id).catch(() => null);
          if (publicBaseline == null || cancelled) continue;
          const byFilename = new Map(publicBaseline.map((im) => [im.filename, im]));
          const usedFilenames = new Set();
          // FIX670.1.2.2.2: `moved` is a pure comparison between the
          // manifest's immutable origPosition (frozen the moment this
          // folder was created, never recomputed) and this public image's
          // current rank among public images as walked in manifest order —
          // no live fetch of the true public order needed to detect it, so
          // this survives an offline restart.
          let publicRank = 0;
          const rows = [];
          for (const { filename, origPosition, chged, moved: wasMoved, deleted, attrs } of manifest) {
            if (cancelled) return;
            const pub = byFilename.get(filename);
            if (pub) {
              usedFilenames.add(filename);
              publicRank += 1;
              const sort_order = publicRank - 1;
              const origSortOrder = (origPosition ?? publicRank) - 1;
              const moved = sort_order !== origSortOrder;
              if (chged) {
                // FIX611.1: a public image locally re-saved (crop/rotate) —
                // serve the staged, already-baked bytes instead of the
                // stale public URL. rotation/crop reset to identity: the
                // transform is baked into these pixels already, pub's live
                // DB values (never touched by the local-app save) would
                // otherwise get re-applied on top by the viewer.
                const filePath = `${itemDir}/${filename}`;
                const imgRes = await fetch(`${AGENT_URL}/agent/dir/image?path=${encodeURIComponent(filePath)}`);
                if (imgRes.ok) {
                  const blob = await imgRes.blob();
                  rows.push({
                    ...pub, sort_order, origSortOrder, added: false, chged: true, moved, deleted: !!deleted,
                    rotation: 0, crop: null,
                    // FIX670.1.2.2.4: the staged caption/section/is_main —
                    // pub's are the stale server values, unaffected by a
                    // local-only edit.
                    ...imageAttrsFromManifest(attrs),
                    url: URL.createObjectURL(blob), localFile: blob, stagedPath: filePath,
                  });
                  continue;
                }
                // Staged file missing — fall through to the plain-public
                // row below (best-effort, matches this loop's posture
                // elsewhere for a failed disk read).
              }
              rows.push({ ...pub, sort_order, origSortOrder, added: false, chged: false, moved, deleted: !!deleted });
              continue;
            }
            const filePath = `${itemDir}/${filename}`;
            const imgRes = await fetch(`${AGENT_URL}/agent/dir/image?path=${encodeURIComponent(filePath)}`);
            if (!imgRes.ok) continue;
            const blob = await imgRes.blob();
            rows.push({
              id: `local-${Date.now()}-${camLocalIdRef.current++}`,
              image_id: null,
              url: URL.createObjectURL(blob),
              filename,
              // Bug fix: imageAttrsFromManifest's rotation/crop used to be
              // clobbered right back to 0/null by the two lines that used to
              // sit below this spread -- so a brand-new (never-published)
              // image's pending crop, correctly written to list.txt, never
              // made it into the row on reload/restart. Its rotation/crop
              // (0/null when the manifest has none) is already exactly what
              // the two removed lines were re-asserting.
              ...imageAttrsFromManifest(attrs), // FIX670.1.2.2.4
              sort_order: 0,
              added: true, chged: false, moved: false, deleted: false,
              localFile: blob,
              stagedPath: filePath,
            });
          }
          // Defensive fallback — FIX670.10 keeps list.txt comprehensive, so
          // this shouldn't normally fire: a public row the manifest didn't
          // mention is appended unmarked, preserving its baseline order.
          for (const pub of publicBaseline) {
            if (!usedFilenames.has(pub.filename)) rows.push({ ...pub, added: false, chged: false, moved: false, deleted: false });
          }
          if (rows.length === 0 || cancelled) continue;
          imagesByFolderRef.current[folder.id] = rows;
          anyReconciled = true;
          if (folder.id === selectedFolderIdRef.current) setImages(rows);
        }
        // Every OTHER reconciled item's red styling only lives in the ref
        // above until something re-renders — force it once, rather than
        // leaving it stuck black until the user happens to click one.
        if (anyReconciled && !cancelled) bumpImagesByFolderTick();
      } catch {
        // Agent unreachable — reconciliation just skips this time; the
        // staged files on disk aren't touched, so nothing is lost.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.project?.id, isLocalApp]);

  // Bug fix (FIX511.2.2 + FIX670): gallery thumbnails of staged items.
  // The server has no thumbnail for a staged-only main image, so every
  // folder list it returns (project load, and reloadShowcase after each
  // camera capture) showed them as black No-image frames. Whenever the
  // folder list changes and a staged item lacks its local thumbnail, all
  // list.txt files are read in parallel and each thumbnail points straight
  // at its staged file on the Agent (the <img> loads them all at once).
  useEffect(() => {
    const pid = data?.project?.id;
    const projectName = data?.project?.name;
    const folders = data?.folders;
    if (!isLocalApp || pid == null || projectName == null || !folders) return undefined;
    const isLocalThumb = (u) => typeof u === 'string' && (u.startsWith('blob:') || u.startsWith(stagedImageUrl('')));
    let cancelled = false;
    (async () => {
      try {
        const root = await getStagingRoot();
        const staged = await listStagingItems(root, projectName);
        const byName = new Map(folders.map((f) => [f.name, f]));
        const todo = staged.filter((item) => {
          const f = byName.get(item.flag === 'renamed' ? item.oldRef : item.ref);
          return f && !isLocalThumb(f.main_image_url);
        });
        if (todo.length === 0) return;
        const pairs = await Promise.all(todo.map(async (item) => {
          const main = await stagedMainImagePath(item.dir).catch(() => null);
          return main ? [item.flag === 'renamed' ? item.oldRef : item.ref, {
            main_image_url: stagedImageUrl(main.path), main_image_thumb_url: null, main_rotation: main.rotation, main_crop: main.crop,
          }] : null;
        }));
        const thumbByName = new Map(pairs.filter(Boolean));
        if (cancelled || thumbByName.size === 0) return;
        setData((prev) => (prev ? {
          ...prev,
          folders: prev.folders.map((f) => (
            thumbByName.has(f.name) && !isLocalThumb(f.main_image_url) ? { ...f, ...thumbByName.get(f.name) } : f
          )),
        } : prev));
      } catch {
        // Agent unreachable: thumbnails stay as the server sent them.
      }
    })();
    return () => { cancelled = true; };
  }, [data?.folders, isLocalApp]); // eslint-disable-line react-hooks/exhaustive-deps

  // FIX658.2.1.1 / FIX657.4 / FIX655.4: pendingRemoval/originalRef/pendingNew
  // are client-only annotations (or, for a new item, the whole local-item-*
  // entry itself) on top of a real, server-sourced folder list — none of it
  // ever persisted anywhere, so an item flagged (deleted)/(ex-...)/(new) via
  // <cmd-delete-item>/<cmd-change-item-ref>/<cmd-add-item> in an earlier
  // session looked completely normal again — or, for a new item, was simply
  // missing from the list — on the next load, even though its staging
  // folder was still tagged on disk. Restores all three (and the display
  // they drive, renderBodyCell below — same flags backendLocal.js's
  // buildLocalFolders derives for off-line mode, so an item looks identical
  // either way) from the matching <file-flag-...> the moment the project's
  // staged items are known, same disk-is-truth posture as FIX652.2.3's
  // readStagedItemImages (which also rebuilds a new item's own image list
  // here, for the same reason).
  //
  // Depends on data?.folders (not just the project id) so it self-heals any
  // time folders gets replaced wholesale after the flags were already
  // applied — e.g. StrictMode's dev-only double-invoke of the initial
  // getShowcase effect, or any later reloadShowcase() call — instead of
  // only ever running once per project load and losing the race. Idempotent
  // (skips the setData call once every folder already carries its flag, and
  // re-checks for an existing entry against the latest state right before
  // adding one), so this doesn't loop or double-add.
  useEffect(() => {
    const pid = data?.project?.id;
    const projectName = data?.project?.name;
    const folders = data?.folders;
    if (!isLocalApp || pid == null || projectName == null || !folders) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const root = await getStagingRoot();
        const staged = await listStagingItems(root, projectName);
        const removedRefs = new Set(staged.filter((i) => i.flag === 'deleted').map((i) => i.ref));
        const renamedRefs = new Map(
          staged.filter((i) => i.flag === 'renamed').map((i) => [i.ref, i.oldRef]),
        );
        const newItems = staged.filter((i) => i.flag === 'new');
        if (removedRefs.size === 0 && renamedRefs.size === 0 && newItems.length === 0) return;
        if (cancelled) return;

        const knownNames = new Set(folders.map((f) => f.name));
        const missingNew = newItems.filter((i) => !knownNames.has(i.ref));
        const newFolders = [];
        for (const item of missingNew) {
          const imgs = await readStagedItemImages(item.dir).catch(() => []);
          if (cancelled) return;
          const localId = `local-item-${item.ref}`;
          imagesByFolderRef.current[localId] = imgs;
          newFolders.push({
            id: localId, name: item.ref,
            is_main: false, sort_order: 0, zoom_factor: null, pendingNew: true,
            ...(stagedMainThumb(imgs) || {}),
          });
        }

        setData((prev) => {
          if (!prev) return prev;
          let changed = false;
          const nextFolders = prev.folders.map((f) => {
            if (typeof f.id === 'string') return f;
            if (removedRefs.has(f.name) && !f.pendingRemoval) {
              changed = true;
              return { ...f, pendingRemoval: true };
            }
            if (renamedRefs.has(f.name) && f.originalRef == null) {
              changed = true;
              return { ...f, originalRef: renamedRefs.get(f.name) };
            }
            return f;
          });
          if (newFolders.length > 0) {
            const alreadyKnown = new Set(nextFolders.map((f) => f.name));
            const toAdd = newFolders.filter((f) => !alreadyKnown.has(f.name));
            if (toAdd.length > 0) {
              changed = true;
              nextFolders.push(...toAdd);
            }
          }
          return changed ? { ...prev, folders: nextFolders } : prev;
        });
      } catch {
        // Agent unreachable — retried next time folders changes; the
        // staging folder's own tag is untouched, so nothing is lost.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.project?.id, isLocalApp, data?.folders]);

  // Wraps setImages so every update to the current folder's images is also
  // mirrored into the cross-item cache, without ShowcaseImgListEditor (or
  // anything else calling this) needing to know the cache exists.
  const setImagesForCurrentFolder = (updater) => {
    setImages((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (selectedFolderId != null) imagesByFolderRef.current[selectedFolderId] = next;
      return next;
    });
  };

  // FIX652 [ex-FIX375] <cmd-publish-all-changes> / FIX660 <cmd-publish-selection>:
  // publish every item's staged changes project-wide (FIX652) or restricted
  // to the current selection's item refs (FIX660.3), local-app only.
  // FIX652.2: driven by the on-disk <folder-staged-item> flags, not just
  // imagesByFolderRef — a plain (unflagged) item still just publishes its
  // staged image changes (FIX652.2.4), but <file-flag-removed-item>/
  // <file-flag-chged-item-ref>/<file-flag-new-item> items now get their own
  // real action too (FIX652.2.1/.2/.3). null | 'recap' | 'running' | 'done'.
  const [crossPublishStage, setCrossPublishStage] = useState(null);
  const [crossPublishPlan, setCrossPublishPlan] = useState(null);
  const [crossPublishProgress, setCrossPublishProgress] = useState(null);
  // FIX670.20.3.2: elapsed-time display for the progress modal, ticking
  // every second while 'running' and frozen once 'done'.
  const [crossPublishElapsedMs, setCrossPublishElapsedMs] = useState(0);
  const crossPublishStartRef = useRef(0);
  useEffect(() => {
    if (crossPublishStage !== 'running') return undefined;
    const iv = setInterval(() => {
      setCrossPublishElapsedMs(performance.now() - crossPublishStartRef.current);
    }, 1000);
    return () => clearInterval(iv);
  }, [crossPublishStage]);
  // FIX652.3.1.1.2: cumulated size in Mb, 1 float digit, e.g. '4.2Mb'.
  const formatMb = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)}Mb`;
  // FIX652.3.1.1.1 {item-changes}: only the non-zero change types, in
  // 'new img'/'chged img'/'moved img'/'deleted img' order.
  const formatChanges = (p) => [
    p.addCount ? tt('{count} new img', { count: p.addCount }) : null,
    p.changeCount ? tt('{count} chged img', { count: p.changeCount }) : null,
    p.moveCount ? tt('{count} moved img', { count: p.moveCount }) : null,
    p.removeCount ? tt('{count} deleted img', { count: p.removeCount }) : null,
  ].filter(Boolean).join(', ');
  // FIX670.20.3.2: 'm\'ss' elapsed-time format.
  const formatElapsed = (ms) => {
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}'${String(s).padStart(2, '0')}`;
  };
  // `scopeRefs`: null publishes every staged item project-wide (FIX652);
  // a Set of item refs restricts the plan to those items only (FIX660.3).
  const handleOpenCrossPublish = async (scopeRefs = null) => {
    // FIX680: Publish needs the network (upload + DB write) that local mode
    // means we don't have, and FIX680.2 keeps local mode sticky for the
    // rest of the session — no point letting this run.
    if (isLocalModeActive()) return;
    const root = await getStagingRoot();
    const allStaged = await listStagingItems(root, data?.project?.name);
    const staged = scopeRefs ? allStaged.filter((item) => scopeRefs.has(item.ref)) : allStaged;
    const plan = [];
    const scopeIdxsOf = (imgs) => imgs.map((_, idx) => idx).filter((idx) => imgs[idx].added || imgs[idx].chged || imgs[idx].moved || imgs[idx].deleted);
    const countsOf = (imgs, scopeIdxs) => ({
      addCount: scopeIdxs.filter((i) => imgs[i].added).length,
      removeCount: scopeIdxs.filter((i) => imgs[i].deleted).length,
      moveCount: scopeIdxs.filter((i) => imgs[i].moved).length,
      changeCount: scopeIdxs.filter((i) => imgs[i].chged).length,
    });
    // FIX652.3.1.1.2 / FIX670.20.3.2: cumulated new+chged image sizes, as
    // they'll actually be uploaded. localFile is the only place pre-publish
    // pixel bytes live (a not-yet-uploaded Added row, or a chged row
    // carrying either baked pixels or the FIX611.1 original-bytes staging
    // copy) -- but a row with a pending, un-baked crop still has the
    // *original* (pre-crop) bytes in localFile, which would badly
    // overstate the upload size for a crop specifically done to shrink it.
    // Estimate the post-crop size by pixel-area ratio instead of a full
    // bake+re-encode (measureDims is a cheap decode-only probe, unlike
    // bakeRotatedCropToBlob's canvas draw + JPEG encode) -- rotation alone
    // doesn't change pixel count, so it's left out of the ratio.
    const bytesOf = async (imgs, scopeIdxs) => {
      let sum = 0;
      for (const i of scopeIdxs) {
        const im = imgs[i];
        if (!im.added && !im.chged) continue;
        const original = im.localFile?.size || 0;
        if (im.crop && im.localFile && original) {
          const url = URL.createObjectURL(im.localFile);
          const dims = await measureDims(url);
          URL.revokeObjectURL(url);
          if (dims && dims.w > 0 && dims.h > 0) {
            const ratio = (im.crop.width * im.crop.height) / (dims.w * dims.h);
            sum += Math.round(original * Math.min(1, Math.max(0, ratio)));
            continue;
          }
        }
        sum += original;
      }
      return sum;
    };
    for (const item of staged) {
      if (item.flag === 'deleted') {
        // FIX670.20 <process-staged-items-publication>: matches a real item
        // FIX658 already flagged pendingRemoval.
        const folder = (data?.folders || []).find((f) => f.name === item.ref && f.pendingRemoval);
        if (!folder) continue;
        plan.push({ kind: 'deleted', ref: item.ref, dir: item.dir, folderId: folder.id });
        continue;
      }
      if (item.flag === 'new') {
        // FIX670.20: never given a real DB row yet — rebuilt straight from
        // disk (manifest + files), not imagesByFolderRef/data.folders, so
        // it publishes correctly even after a reload wiped this session's
        // in-memory state.
        const imgs = await readStagedItemImages(item.dir);
        const scopeIdxs = imgs.map((_, idx) => idx);
        plan.push({
          kind: 'new', ref: item.ref, dir: item.dir, images: imgs, scopeIdxs,
          addCount: scopeIdxs.length, removeCount: 0, moveCount: 0, changeCount: 0,
          bytes: await bytesOf(imgs, scopeIdxs),
        });
        continue;
      }
      if (item.flag === 'renamed') {
        // FIX670.20: a real item mid-rename (FIX657) — data.folders already
        // carries the new ref optimistically.
        const folder = (data?.folders || []).find((f) => f.name === item.ref && typeof f.id !== 'string');
        if (!folder) continue;
        const imgs = imagesByFolderRef.current[folder.id] || [];
        const scopeIdxs = scopeIdxsOf(imgs);
        plan.push({
          kind: 'renamed', ref: item.ref, oldRef: item.oldRef, dir: item.dir, folderId: folder.id, scopeIdxs,
          ...countsOf(imgs, scopeIdxs),
          bytes: await bytesOf(imgs, scopeIdxs),
        });
        continue;
      }
      // FIX670.20: 'chged' (or a bare legacy folder) — a real item with
      // plain staged image changes, no item-level flag.
      const folder = (data?.folders || []).find((f) => f.name === item.ref && typeof f.id !== 'string');
      if (!folder) continue;
      const imgs = imagesByFolderRef.current[folder.id] || [];
      const scopeIdxs = scopeIdxsOf(imgs);
      if (scopeIdxs.length === 0) continue; // nothing actually pending
      plan.push({
        kind: 'plain', ref: item.ref, dir: item.dir, folderId: folder.id, scopeIdxs,
        ...countsOf(imgs, scopeIdxs), bytes: await bytesOf(imgs, scopeIdxs),
      });
    }
    // Show the recap regardless — an empty plan just shows an all-zero line
    // with Confirm disabled, rather than a blocking error.
    setCrossPublishPlan(plan);
    setCrossPublishStage('recap');
  };
  // FIX660 <cmd-publish-selection>: same recap/confirm pipeline as
  // <cmd-publish-all-changes> (FIX660.3), scoped to the current selection's
  // item refs.
  const handleOpenPublishSelection = () => {
    const refs = new Set(
      (data?.folders || [])
        .filter((f) => selectedFolderIds.includes(f.id))
        .map((f) => f.name),
    );
    handleOpenCrossPublish(refs);
  };
  // Shared by the 'new'/'renamed'/'plain' branches below: publishes the
  // in-scope images for a (now-real) folder id, updates the in-memory
  // caches, and resyncs/removes the on-disk staging folder afterward
  // (FIX670.30) — the same cleanup every publish path already relies on.
  const publishAndSync = async (folderId, itemName, images, scopeIdxs, onProgress) => {
    const finalImages = await publishItemImages({
      projectId: data.project.id,
      itemName,
      folderId,
      images,
      scopeIdxs,
      onProgress,
    });
    imagesByFolderRef.current[folderId] = finalImages;
    if (folderId === selectedFolderId) setImages(finalImages);
    try {
      let t = performance.now();
      const root = await getStagingRoot();
      console.log(`[publish] getStagingRoot: ${(performance.now() - t).toFixed(0)}ms`);
      t = performance.now();
      await syncStagingFolder({
        root,
        projectName: data.project?.name,
        itemName,
        images: finalImages,
        setImages: (updater) => {
          const prev = imagesByFolderRef.current[folderId] || [];
          const next = typeof updater === 'function' ? updater(prev) : updater;
          imagesByFolderRef.current[folderId] = next;
          if (folderId === selectedFolderId) setImages(next);
        },
      });
      console.log(`[publish] syncStagingFolder (post-publish cleanup): ${(performance.now() - t).toFixed(0)}ms`);
    } catch {
      // Best-effort — matches FIX670's posture everywhere else.
    }
    return finalImages;
  };
  const confirmCrossPublish = async () => {
    if (!crossPublishPlan?.length) return;
    setCrossPublishStage('running');
    crossPublishStartRef.current = performance.now();
    setCrossPublishElapsedMs(0);
    // Every plan entry counts for at least 1 progress unit, even a pure
    // delete/rename with no image changes of its own.
    const totalUnits = crossPublishPlan.reduce((s, p) => s + Math.max(p.scopeIdxs?.length || 0, 1), 0);
    const totalBytes = crossPublishPlan.reduce((s, p) => s + (p.bytes || 0), 0);
    let doneUnits = 0;
    let doneBytesBase = 0; // bytes from plan entries fully finished before the current one
    setCrossPublishProgress({ done: 0, total: totalUnits, bytesDone: 0, totalBytes });
    setError(null);
    try {
      for (const p of crossPublishPlan) {
        if (p.kind === 'deleted') {
          // FIX670.20: delete on both the public site and locally.
          await deleteFolder(p.folderId);
          await rmPath(p.dir).catch(() => {});
          setData((prev) => (prev ? { ...prev, folders: prev.folders.filter((f) => f.id !== p.folderId) } : prev));
          delete imagesByFolderRef.current[p.folderId];
          setSelectedFolderIds((prev) => prev.filter((id) => id !== p.folderId));
          doneUnits += 1;
          setCrossPublishProgress({ done: doneUnits, total: totalUnits, bytesDone: doneBytesBase, totalBytes });
          continue;
        }
        if (p.kind === 'new') {
          // FIX670.20: add it on the website, then publish everything
          // staged for it (all-new, so the whole image list is in scope) —
          // p.images came straight from disk, not imagesByFolderRef.
          const { id: newFolderId } = await createFolder({ project_id: data.project.id, name: p.ref });
          await publishAndSync(
            newFolderId, p.ref, p.images, p.scopeIdxs,
            (d, _t, b) => setCrossPublishProgress({
              done: doneUnits + d, total: totalUnits, bytesDone: doneBytesBase + (b || 0), totalBytes,
            }),
          );
          doneUnits += Math.max(p.scopeIdxs.length, 1);
          doneBytesBase += p.bytes || 0;
          // A local-item-{ref} entry only exists in data.folders when this
          // session is the one that created it (createLocalItem) — after a
          // reload there is none, so add a fresh row instead of swapping one.
          const localId = `local-item-${p.ref}`;
          delete imagesByFolderRef.current[localId];
          setData((prev) => {
            if (!prev) return prev;
            const hasLocalEntry = prev.folders.some((f) => f.id === localId);
            const folders = hasLocalEntry
              // FIX655.4: clear pendingNew — it's published now, no longer '+'.
              ? prev.folders.map((f) => (f.id === localId ? { ...f, id: newFolderId, pendingNew: false } : f))
              : [...prev.folders, { id: newFolderId, name: p.ref, is_main: false, sort_order: 0, zoom_factor: null }];
            return { ...prev, folders };
          });
          setSelectedFolderIds((prev) => prev.map((id) => (id === localId ? newFolderId : id)));
          continue;
        }
        if (p.kind === 'renamed') {
          // FIX670.20: apply the ref swap on the public site, then publish
          // whatever image changes were also staged for it.
          await renameFolder(p.folderId, p.ref);
          if (p.scopeIdxs.length > 0) {
            await publishAndSync(
              p.folderId, p.ref, imagesByFolderRef.current[p.folderId] || [], p.scopeIdxs,
              (d, _t, b) => setCrossPublishProgress({
                done: doneUnits + d, total: totalUnits, bytesDone: doneBytesBase + (b || 0), totalBytes,
              }),
            );
          } else {
            await rmPath(p.dir).catch(() => {});
          }
          // FIX657.4/.5: the rename is live now — clear the pending flag
          // (and its '!' display) so it doesn't linger on a published item.
          setData((prev) => (prev ? {
            ...prev,
            folders: prev.folders.map((f) => (f.id === p.folderId ? { ...f, originalRef: null } : f)),
          } : prev));
          doneUnits += Math.max(p.scopeIdxs.length, 1);
          doneBytesBase += p.bytes || 0;
          setCrossPublishProgress({ done: doneUnits, total: totalUnits, bytesDone: doneBytesBase, totalBytes });
          continue;
        }
        // FIX670.20: 'chged'/plain — publish the staged image changes.
        await publishAndSync(
          p.folderId, p.ref, imagesByFolderRef.current[p.folderId], p.scopeIdxs,
          (d, _t, b) => setCrossPublishProgress({
            done: doneUnits + d, total: totalUnits, bytesDone: doneBytesBase + (b || 0), totalBytes,
          }),
        );
        doneUnits += Math.max(p.scopeIdxs.length, 1);
        doneBytesBase += p.bytes || 0;
      }
      // FIX670.20.3.2: stay open on 'done' (final Items/Size/Elapsed
      // reading) until the user clicks Ok, instead of auto-dismissing.
      setCrossPublishElapsedMs(performance.now() - crossPublishStartRef.current);
      setCrossPublishStage('done');
    } catch (e) {
      setError(e.message || String(e));
      setCrossPublishStage(null);
      setCrossPublishPlan(null);
      setCrossPublishProgress(null);
    }
  };

  const [sortKeys, setSortKeys] = useState([]);
  const [filters, setFilters] = useState({});
  // FIX503.3.2 <button-columns> opens a standalone <panel-showcase-view-setup>
  // (anyone can tweak columns). FIX500.2 <button-setup> opens the tabbed
  // general Setup (admin territory: property list + file-explorer settings).
  const [showColumns, setShowColumns] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  // SC 261221-1 App banner: [Setup] pressed in another view switches
  // here and opens Setup once the project is loaded.
  useEffect(() => {
    if (!openSetupOnLoad || !data) return;
    if (isSetupMngr) setShowSetup(true);
    onSetupOpened?.();
  }, [openSetupOnLoad, data, isSetupMngr]); // eslint-disable-line react-hooks/exhaustive-deps
  const [showGrouping, setShowGrouping] = useState(false);
  // FIX503.2.11 / FIX503.2.11.0 <select-catalogue-show-as>: Item list vs
  // Gallery list, default Gallery list (FIX503.2.11.2). Lives here (not in
  // ProjectHeaderLeft, which just renders it) since it drives which panel
  // -- <panel-item-list> or <panel-item-gallery> -- fills the same middle
  // slot below.
  const [showAs, setShowAs] = useState('gallery');
  // FIX508.2.6 / <setup-initial-show-as>: once the project's own view_setup
  // loads, its stored initial_show_as (defaulted to 'list' per FIX508.2.6.2)
  // wins over the useState above -- that 'gallery' initial value only
  // matters for the brief moment before data arrives (or a project that
  // somehow has no view_setup at all). Seeded once per project load, not
  // re-applied on every data refresh, so it doesn't stomp the user's own
  // in-session toggle.
  const showAsSeededRef = useRef(null);
  useEffect(() => {
    if (!data?.project || showAsSeededRef.current === data.project.id) return;
    showAsSeededRef.current = data.project.id;
    setShowAs(data.view_setup?.initial_show_as === 'gallery' ? 'gallery' : 'list');
  }, [data]);
  // FIX511.2.1 <panel-item-gallery>: property selector for the gallery's
  // strip-by-value layout (FIX511.2.0.2); null = no sorting, one flat grid
  // (FIX511.2.0.1).
  const [galleryPropertyId, setGalleryPropertyId] = useState(null);
  // SC 261218-11 Filter by > Flagged: gallery lists only flagged items.
  const [galleryFlaggedOnly, setGalleryFlaggedOnly] = useState(false);
  // SC 261227-20: why a push to an External Basket was refused, 4 s.
  const [basketMessage, setBasketMessage] = useState(null);
  useEffect(() => {
    if (!basketMessage) return undefined;
    const timer = setTimeout(() => setBasketMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [basketMessage]);
  // SC 261206-1284: folder id whose flag (with notes) awaits clearing.
  const [clearFlagId, setClearFlagId] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importImagesOpen, setImportImagesOpen] = useState(false);
  // FIX375.1.1: format-check errors found when opening the gsheet, shown
  // via <popup-gsheet-format-err> (FIX379) for information only -- unlike
  // the import dialog, they don't stop anything (the tab is already open).
  const [gsheetOpenErrors, setGsheetOpenErrors] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // FIX656 'Other…' group: local-app-only Commands menu items that aren't in
  // the always-visible top-level set (Add item/Delete item/Publish all) live
  // in a nested flyout submenu, toggled by this. Reset false on every
  // open/close of the parent menu so it never persists open to the next
  // time the whole menu opens.
  const [otherCommandsOpen, setOtherCommandsOpen] = useState(false);
  // FIX650.1.2.1 / FIX651 <menu-projects>: local-app-only project switcher,
  // replaces the website's <button-home> + project list.
  const [projectsMenuOpen, setProjectsMenuOpen] = useState(false);
  const [allProjects, setAllProjects] = useState([]);
  // FIX653.2 <cmd-create-new-project>: name-only prompt, same shape as
  // HomeView.jsx's own create-local-project popup (FIX680.1.2) but reachable
  // from inside an already-open project too, not just the cold-start
  // HomeView case.
  const [createProjectPopup, setCreateProjectPopup] = useState(null); // null | { name, error, busy }
  // FIX653 / FIX620.4.2.2 <cmd-capture-cam-img>: "Create item mode" — unlike
  // FIX620's per-item "Update item mode" (ShowcaseImgListEditor.jsx, edits an
  // already-open item), a captured photo here has no item to attach to yet,
  // so each one immediately becomes a brand-new item (next Ref, blank
  // properties) via the same auto-create-on-unknown-item-name behavior
  // /api/images/confirm already has for FIX371's hard-disk import — no
  // staging, no manual Publish step.
  const [cameraCaptureActive, setCameraCaptureActive] = useState(false);
  const [cameraCapturePopup, setCameraCapturePopup] = useState(null); // null | {folder, error, checking}
  const [cameraCaptureDir, setCameraCaptureDir] = useState('');
  const camSeenNamesRef = useRef(null);
  const camPollingRef = useRef(false);
  const nextRefRef = useRef(1);
  // FIX620.4.2.2 bugfix: which project nextRefRef was last correctly seeded
  // for. See handleStartCameraCapture — without this, stopping and quickly
  // restarting Camera capture reseeds the counter from `data?.folders`,
  // which reloadShowcase() (fire-and-forget after every capture) may not
  // have refreshed yet, handing out an already-used Ref and creating a
  // duplicate item once published.
  const nextRefSeededProjectRef = useRef(null);
  const camLocalIdRef = useRef(0);
  // FIX680.1.2 <add-local-item>: local-mode-only "Add a new item" — the
  // first addition this session prompts for a ref (offlineAddItemPopup),
  // every later one just increments offlineNextRefRef. Purely client-side:
  // no createFolder call, no disk write until the item's first image is
  // added (which already flows through FIX670's syncStagingFolder).
  const offlineNextRefRef = useRef(null);
  const [offlineAddItemPopup, setOfflineAddItemPopup] = useState(null); // null | { value, error }
  // FIX657 <cmd-change-item-ref>
  const [changeItemRefPopup, setChangeItemRefPopup] = useState(null); // null | { value, error }
  // FIX376.1 <cmd-set-properties-gsheet>: opens <panel-set-gsheet>
  // (FIX377, see SetGsheetPanel.jsx) — holds just the initial url text;
  // the panel component owns its own field/validation state.
  const [setGsheetPopup, setSetGsheetPopup] = useState(null); // null | { initialUrl }
  // FIX658 <cmd-delete-item>: no per-item input, just a Confirm/Cancel gate —
  // true/false is enough state.
  const [deleteItemPopup, setDeleteItemPopup] = useState(false);
  // FIX659.3.1 <cmd-reset-item> / FIX658.3.1 <cmd-undelete-item>: same
  // Confirm/Cancel-only shape as deleteItemPopup above.
  const [resetItemPopup, setResetItemPopup] = useState(false);
  const [undeleteItemPopup, setUndeleteItemPopup] = useState(false);
  const [activeGroupId, setActiveGroupId] = useState(null);
  // SC 261206-570 / SC 261226-1 / SC 261226-2: selected group values,
  // see grouping/selection.js. null = 'All'.
  const [bucketSelection, setBucketSelection] = useState(null); // { anchor, keys }
  // FIX503.4.4: pick the smartphone vs PC variant of <project-title>.
  // 600px matches the existing breakpoint used to hide
  // <label-project-name> on mobile.
  const isSmallScreen = useMediaQuery('(max-width: 600px)');
  const [listWidth, setListWidth] = useState(() => {
    const saved = Number(localStorage.getItem('sc-list-width'));
    return Number.isFinite(saved) && saved > 200 ? saved : 640;
  });
  // FIX525.3.2: clicking the viewer image opens it in a full-screen
  // overlay; ESC (or clicking the backdrop) exits.
  const [fullScreen, setFullScreen] = useState(false);
  // FIX526.3: zoom slider for the in-page viewer — 1 = fit (default),
  // >1 enlarges the image past the container so scrollbars appear.
  const [zoomLevel, setZoomLevel] = useState(1);
  // Waiting sign for the main viewer image (ShowcaseImageCanvas draws to a
  // canvas, which is just blank while its underlying Image object is
  // still fetching/decoding -- unlike a plain <img> there's nothing to
  // show meanwhile without this). Separate state for the fullscreen
  // overlay's own ShowcaseImageCanvas instance -- both can be mounted at
  // once (fullscreen overlays the in-page viewer rather than replacing
  // it), each loading the same url independently.
  const [mainImgLoading, setMainImgLoading] = useState(false);
  const [fsImgLoading, setFsImgLoading] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  // FIX523.3.5: zoom slider for the full-screen viewer — independent of
  // the in-page one (separate panel, own state), same fit/scroll/pan
  // mechanics.
  const [fsZoomLevel, setFsZoomLevel] = useState(1);
  // Experimental spike (uncommitted, no spec item): toggles a size-info
  // line below the viewed image. A single flag, not reset per
  // currentImageIdx, so it stays on/off across Prev/Next as requested.
  // Toggled by the button left of Edit/Quit and by Space bar (below,
  // near currentImage's declaration).
  const [showImgSizeInfo, setShowImgSizeInfo] = useState(false);
  const [fsIsPanning, setFsIsPanning] = useState(false);
  const menuRef = useRef(null);
  const projectsMenuRef = useRef(null);
  const mainRef = useRef(null);
  const selectedRowRef = useRef(null);
  // Swipe-to-navigate on the viewer image (FIX520 mobile UX). Refs so we
  // don't re-render on every touchmove, and so the click handler can
  // detect "this was actually a swipe, don't open fullscreen".
  const touchStartXRef = useRef(null);
  const touchStartYRef = useRef(null);
  const wasSwipeRef = useRef(false);
  // FIX526.3: drag-to-pan while zoomed. viewerScrollRef is the scrolling
  // element itself (scrollLeft/scrollTop are moved directly on drag);
  // draggedRef tells the click handler a pan just happened so it doesn't
  // also open fullscreen.
  const viewerScrollRef = useRef(null);
  const panStateRef = useRef(null);
  const draggedRef = useRef(false);
  // FIX523.3.5: same drag-to-pan mechanics, independent full-screen copy.
  const fsViewerScrollRef = useRef(null);
  const fsPanStateRef = useRef(null);
  const fsDraggedRef = useRef(false);
  const onImageTouchStart = (e) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartXRef.current = t.clientX;
    touchStartYRef.current = t.clientY;
    wasSwipeRef.current = false;
  };
  const onImageTouchEnd = (e) => {
    const sx = touchStartXRef.current;
    const sy = touchStartYRef.current;
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    if (sx == null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - sx;
    const dy = t.clientY - sy;
    // Treat as a swipe only when motion is mostly horizontal and over a
    // sensible threshold; otherwise let it fall through as a click
    // (fullscreen) or vertical scroll.
    if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy)) return;
    wasSwipeRef.current = true;
    setCurrentImageIdx((i) =>
      dx > 0 ? Math.max(0, i - 1) : Math.min(images.length - 1, i + 1),
    );
  };
  const onImageClick = () => {
    // FIX525.3.2: click opens fullscreen, but a horizontal swipe must
    // not also fire fullscreen (the touch sequence ends with a click).
    if (wasSwipeRef.current) {
      wasSwipeRef.current = false;
      return;
    }
    // FIX526.3: a drag-to-pan gesture also ends with a click — don't
    // let it also open fullscreen.
    if (draggedRef.current) {
      draggedRef.current = false;
      return;
    }
    setFullScreen(true);
  };

  // FIX526.3: zoom slider — once zoomed, dragging on the image pans it
  // (hand-shape cursor), mirroring the scrollbars that appear alongside.
  const onZoomPointerDown = (e) => {
    if (zoomLevel <= 1) return;
    const wrap = viewerScrollRef.current;
    if (!wrap) return;
    e.preventDefault();
    draggedRef.current = false;
    panStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: wrap.scrollLeft,
      scrollTop: wrap.scrollTop,
    };
    setIsPanning(true);
  };
  // FIX526.3 (enhancement, not in the literal spec text — requested
  // directly in session): mouse wheel also drives the zoom slider.
  const onZoomWheel = (e) => {
    e.preventDefault();
    setZoomLevel((z) => Math.min(3, Math.max(1, Math.round((z - e.deltaY * 0.001) * 10) / 10)));
  };
  useEffect(() => {
    if (!isPanning) return undefined;
    const move = (e) => {
      const wrap = viewerScrollRef.current;
      const p = panStateRef.current;
      if (!wrap || !p) return;
      const dx = e.clientX - p.startX;
      const dy = e.clientY - p.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) draggedRef.current = true;
      wrap.scrollLeft = p.scrollLeft - dx;
      wrap.scrollTop = p.scrollTop - dy;
    };
    const up = () => {
      setIsPanning(false);
      panStateRef.current = null;
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [isPanning]);

  // FIX523.3.5: zoom slider — independent full-screen copy of the
  // FIX526.3 drag-to-pan mechanics. fsDraggedRef also suppresses the
  // backdrop's click-to-close so a pan gesture doesn't exit fullscreen.
  const onFsZoomPointerDown = (e) => {
    if (fsZoomLevel <= 1) return;
    const wrap = fsViewerScrollRef.current;
    if (!wrap) return;
    e.preventDefault();
    fsDraggedRef.current = false;
    fsPanStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: wrap.scrollLeft,
      scrollTop: wrap.scrollTop,
    };
    setFsIsPanning(true);
  };
  // FIX523.3.5 (enhancement, not in the literal spec text — requested
  // directly in session): mouse wheel also drives the zoom slider.
  const onFsZoomWheel = (e) => {
    e.preventDefault();
    setFsZoomLevel((z) => Math.min(3, Math.max(1, Math.round((z - e.deltaY * 0.001) * 10) / 10)));
  };
  useEffect(() => {
    if (!fsIsPanning) return undefined;
    const move = (e) => {
      const wrap = fsViewerScrollRef.current;
      const p = fsPanStateRef.current;
      if (!wrap || !p) return;
      const dx = e.clientX - p.startX;
      const dy = e.clientY - p.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) fsDraggedRef.current = true;
      wrap.scrollLeft = p.scrollLeft - dx;
      wrap.scrollTop = p.scrollTop - dy;
    };
    const up = () => {
      setFsIsPanning(false);
      fsPanStateRef.current = null;
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [fsIsPanning]);

  // Draggable vertical splitter between the item table and the image viewer.
  const onSplitterDown = (e) => {
    e.preventDefault();
    const mainRect = mainRef.current?.getBoundingClientRect();
    const groupsOffset = activeGroup && mainRect ? 220 : 0;
    const startX = e.clientX;
    const startW = listWidth;
    const minList = 240;
    const minViewer = 240;
    const move = (ev) => {
      const dx = ev.clientX - startX;
      const maxList = (mainRect?.width ?? 1200) - groupsOffset - minViewer - 6;
      const next = Math.max(minList, Math.min(maxList, startW + dx));
      setListWidth(next);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      // Persist between sessions.
      try { localStorage.setItem('sc-list-width', String(listWidth)); }
      catch { /* ignore */ }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // FIX508.2.3: auto-selection now lives in a separate effect below that
  // fires against the *displayed* list (post grouping, bucket and column
  // filters), so the "first item" matches what the user actually sees.
  // FIX401.2: every fetch is scoped to the URL's project slug so the
  // showcase only sees one project's items, properties, images,
  // grouping and column definitions.
  const reloadShowcase = () =>
    getShowcase(slug)
      .then((d) => { console.info('[thumbs] item list reloaded from server (reloadShowcase)'); setData(d); })
      .catch((e) => setError(e.message || String(e)));

  // FIX376.2 / FIX377.3.2 / FIX378.3.4.11.1: save the url in
  // <setup-properties-gsheet> — shared by <panel-set-gsheet>'s Done button
  // and <panel-create-gsheet>'s successful Finish. /api/setup diffs the
  // incoming `properties` array against what's in DB and deletes whatever's
  // missing (GroupingPanel.jsx does the same full-array-resend for this
  // reason) -- so this resends every existing property verbatim and only
  // actually changes properties_gsheet_url inside view_setup.
  const saveGsheetUrl = async (url) => {
    try {
      await saveSetup({
        project_id: data?.project?.id ?? null,
        properties: (data?.properties ?? []).map((p, i) => ({
          id: p.id,
          label: p.label,
          short_label: p.short_label ?? null,
          formula: p.formula ?? null,
          trailing_values: p.trailing_values ?? null,
          accepted_value_set: !!p.accepted_value_set,
          sort_order: p.sort_order ?? i,
        })),
        view_setup: { ...(data?.view_setup || {}), properties_gsheet_url: url },
      });
      setSetGsheetPopup(null);
      reloadShowcase();
    } catch (e) {
      setError(e.message || String(e));
    }
  };

  // FIX371.6: after an image import, reload the view (FIX371.6.5) and store
  // each affected item's max image ZF <item-img-zoom-factor> (FIX371.6.4 /
  // FIX521.5.8.1). itemMaxZf maps item name (folder #) -> max ZF among the
  // images uploaded in that run. Since adding images can only raise an item's
  // max ZF, the new value is max(previously stored, just-imported). Persisting
  // each image's own ZF (also required by FIX521.5.8.1) needs a per-image
  // backend field/endpoint that does not exist yet — only the item ZF is stored.
  const handleImportDone = async (itemMaxZf) => {
    let d;
    try {
      d = await getShowcase(slug);
    } catch (e) {
      setError(e.message || String(e));
      return;
    }
    const pending = [];
    const folders = (d.folders || []).map((f) => {
      const measured = itemMaxZf?.[f.name];
      if (measured == null) return f;
      const merged = Math.max(f.zoom_factor ?? 0, measured);
      if (merged === (f.zoom_factor ?? 0)) return f;
      pending.push([f.id, merged]);
      return { ...f, zoom_factor: merged };
    });
    setData({ ...d, folders });
    // FIX371.6.6: the 'Img zoom factor' derived column reads folder.zoom_factor,
    // so updating it above refreshes the property; persist to the backend too.
    for (const [id, zf] of pending) setFolderZoomFactor(id, zf).catch(() => {});
  };

  useEffect(() => {
    setData(null);
    selectOnly(null);
    getShowcase(slug)
      .then((d) => {
        setData(d);
        // FIX503.4.5: has <role-rater> for this project (or is admin --
        // <menu-view> visibility itself also allows that, see
        // ProjectHeader.jsx). The old <table-users-allowed-to-rate>
        // concept is gone (FIX300 access-rights refactor); membership in
        // `raters` is the enabled state, no separate flag to check.
        const registeredRater = (d.rating_setup?.raters ?? [])
          .some((r) => r.user_id === profile?.id);
        onProjectLoaded?.(d.project?.name, !!d.rating_setup?.enabled, registeredRater, d.project);
      })
      .catch((e) => setError(e.message || String(e)));
    // FIX503.4.1: re-fetch on sign-in/sign-out too — the response
    // carries the per-user is_admin_or_manager flag that gates the
    // header's admin affordances.
  }, [slug, profile?.id]);

  // FIX352.3.10.10: re-fetch when admin saves project details (name,
  // managers, intros, slugs etc.) so the open CatalogueView reflects
  // them without a manual reload. Skip when the event is for a
  // different project.
  useEffect(() => {
    const onUpdated = (e) => {
      const updatedId = e?.detail?.projectId;
      const currentId = data?.project?.id;
      if (updatedId != null && currentId != null && updatedId !== currentId) {
        return;
      }
      reloadShowcase();
    };
    window.addEventListener('project:updated', onUpdated);
    return () => window.removeEventListener('project:updated', onUpdated);
    // reloadShowcase reads `slug` from the closure; rebind whenever
    // slug or the open project's id changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, data?.project?.id]);

  // FIX410.1.1.1.1.1: log a consultation of <panel-project-home>.
  // FIX412.2.1.1.1: tag the visit with the resolved project id so the
  // History tab can render its name. Fire once per project — the
  // backend dedups within 30s anyway so a re-fire on slug change is
  // harmless.
  const trackedProjectIdRef = useRef(null);
  useEffect(() => {
    const pid = data?.project?.id;
    if (pid == null) return;
    if (trackedProjectIdRef.current === pid) return;
    trackedProjectIdRef.current = pid;
    trackVisit('project', { project_id: pid });
  }, [data?.project?.id]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  useEffect(() => {
    if (!projectsMenuOpen) return;
    const onDown = (e) => {
      if (projectsMenuRef.current && !projectsMenuRef.current.contains(e.target)) {
        setProjectsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [projectsMenuOpen]);

  // FIX653.2 <cmd-create-new-project>: mirrors HomeView.jsx's
  // confirmCreateLocal — creates the staging folder only (no DB row), then
  // navigates to it exactly like picking any other project from this same
  // menu.
  const confirmCreateProject = async () => {
    const name = (createProjectPopup?.name || '').trim();
    if (!name) {
      setCreateProjectPopup((p) => ({ ...p, error: tt('Enter a name') }));
      return;
    }
    setCreateProjectPopup((p) => ({ ...p, busy: true, error: null }));
    try {
      const p = await createLocalProject(name);
      setCreateProjectPopup(null);
      setProjectsMenuOpen(false);
      navigate(`/${p.official_slug || projectSlug(p.name)}`);
    } catch (e) {
      setCreateProjectPopup((p) => ({ ...p, busy: false, error: e.message || String(e) }));
    }
  };

  // FIX654 <local-setup-menu>: outside-click close, same pattern as
  // <menu-projects>/<menu-import> above.
  useEffect(() => {
    if (!setupMenuOpen) return;
    const onDown = (e) => {
      if (setupMenuRef.current && !setupMenuRef.current.contains(e.target)) setSetupMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [setupMenuOpen]);

  // FIX651: local app lists every project, unfiltered — there's no
  // sign-in/visibility gate to apply once login is dropped.
  useEffect(() => {
    if (!isLocalApp) return;
    listProjects().then(setAllProjects).catch(() => setAllProjects([]));
  }, []);

  // FIX655.2 / FIX670.10.1: create the item's staging folder right away,
  // marked ' (new)', together with its (empty) manifest — per FIX655.2's
  // own wording, the <file-staged-item-img-list> is part of what
  // <cmd-add-item> creates, not something that only shows up once an
  // image is staged.
  const ensureStagingFolder = async (itemName) => {
    try {
      const root = await getStagingRoot();
      await createItemStagingFolder(root, data?.project?.name, itemName);
    } catch {
      // Best-effort.
    }
  };
  // FIX655.3: pushes a brand-new client-side-only item ({ id:
  // `local-item-{ref}` }, mirroring images' own `local-` id convention)
  // into data.folders and selects it. A just-added item earns its real DB
  // id only at Publish (FIX652.2.3) — never at add time, on-line or off —
  // so both handleAddItemClick branches below go through this.
  const createLocalItem = (itemName) => {
    const newFolder = {
      id: `local-item-${itemName}`, name: itemName,
      is_main: false, sort_order: 0, zoom_factor: null,
      // FIX655.4: drives the '+' display — explicit rather than inferred
      // from the id being a string, since in off-line mode *every* folder
      // (new, removed, or plain) has a synthetic string id (see
      // backendLocal.js's buildLocalFolders); the flag is what actually
      // means "genuinely new" in both modes alike.
      pendingNew: true,
    };
    // FIX655.3: seed the image cache with an (empty) row now — no DB row
    // exists for this id yet (FIX652.2.3), so leaving it uncached would let
    // the selection effect below fall through to getFolderImages(id), which
    // needs a real numeric folder id and 422s on a local-item-* string.
    imagesByFolderRef.current[newFolder.id] = [];
    setData((prev) => (prev ? { ...prev, folders: [...(prev.folders || []), newFolder] } : prev));
    selectOnly(newFolder.id);
    ensureStagingFolder(itemName);
  };
  // FIX655 <cmd-add-item> / FIX655.1: on-line assigns the next ref (existing
  // upper number + 1, same computation handleStartCameraCapture already
  // uses) straight away, since live data.folders is already at hand. Off-line
  // has no "last ref" from the website, so the first click this session
  // prompts for one instead (offlineNextRefRef/offlineAddItemPopup below),
  // and later clicks +1 from there.
  const handleAddItemClick = () => {
    if (!isLocalApp) return;
    if (isLocalModeActive()) {
      if (offlineNextRefRef.current == null) {
        setOfflineAddItemPopup({ value: '', error: null }); // FIX655.1: first addition prompts for a ref
        return;
      }
      const itemName = String(offlineNextRefRef.current).padStart(3, '0'); // FIX655.1: later ones auto +1
      offlineNextRefRef.current += 1;
      createLocalItem(itemName);
      return;
    }
    const existingRefs = (data?.folders || [])
      .map((f) => Number(f.name))
      .filter((n) => Number.isFinite(n));
    const itemName = String((existingRefs.length ? Math.max(...existingRefs) : 0) + 1).padStart(3, '0');
    createLocalItem(itemName);
  };
  const confirmAddLocalItemRef = () => {
    const raw = (offlineAddItemPopup?.value || '').trim();
    if (!/^\d+$/.test(raw)) {
      setOfflineAddItemPopup((p) => ({ ...p, error: tt('Enter a numeric ref') }));
      return;
    }
    const n = Number(raw);
    const itemName = String(n).padStart(3, '0');
    if ((data?.folders || []).some((f) => f.name === itemName)) {
      setOfflineAddItemPopup((p) => ({ ...p, error: tt('Ref {ref} is already in use', { ref: itemName }) }));
      return;
    }
    offlineNextRefRef.current = n + 1;
    setOfflineAddItemPopup(null);
    createLocalItem(itemName);
  };

  // FIX657 <cmd-change-item-ref>: first selected item gets the input ref, next
  // ones +1 (FIX657.3.1). Renames both local-only and real DB items — a
  // real item's id stays the same (only its displayed name changes); the
  // DB row itself is updated later, at Publish (FIX652.2.2), once the
  // on-disk <file-flag-chged-item-ref> tag confirms the rename stuck.
  const confirmChangeItemRef = async () => {
    const raw = (changeItemRefPopup?.value || '').trim();
    if (!/^\d+$/.test(raw)) {
      setChangeItemRefPopup((p) => ({ ...p, error: tt('Enter a numeric ref') }));
      return;
    }
    const start = Number(raw);
    const ids = selectedFolderIds;
    const renames = ids.map((id, i) => {
      const folder = (data?.folders || []).find((f) => f.id === id);
      return {
        id,
        oldName: folder?.name,
        // FIX657.5: the ref this item had before *any* rename this
        // session — set once on the first rename, carried through further
        // ones (mirrors <file-flag-chged-item-ref>'s own ' (ex-...)' tag,
        // which likewise never overwrites itself on a second rename).
        originalRef: folder?.originalRef ?? folder?.name,
        newName: String(start + i).padStart(3, '0'),
      };
    });
    const untouchedNames = new Set((data?.folders || []).filter((f) => !ids.includes(f.id)).map((f) => f.name));
    const collision = renames.find((r) => untouchedNames.has(r.newName));
    if (collision) {
      setChangeItemRefPopup((p) => ({ ...p, error: tt('Ref {ref} is already in use', { ref: collision.newName }) }));
      return;
    }
    setChangeItemRefPopup(null);
    const root = await getStagingRoot();
    for (const r of renames) {
      if (typeof r.id !== 'string') {
        // Real DB item: id is stable, only the displayed ref changes now.
        // FIX657.5: renaming back to the original ref clears the pending
        // rename entirely instead of re-tagging it with itself.
        const reverted = r.newName === r.originalRef;
        if (reverted) {
          await clearRenameTag(root, data?.project?.name, r.oldName).catch(() => {});
        } else {
          await renameItemFolder(root, data?.project?.name, r.oldName, r.newName).catch(() => {});
        }
        setData((prev) => (prev ? {
          ...prev,
          folders: prev.folders.map((f) => (f.id === r.id
            ? { ...f, name: r.newName, originalRef: reverted ? null : r.originalRef }
            : f)),
        } : prev));
        continue;
      }
      await renameItemFolder(root, data?.project?.name, r.oldName, r.newName).catch(() => {});
      const newId = `local-item-${r.newName}`;
      setData((prev) => (prev ? {
        ...prev,
        folders: prev.folders.map((f) => (f.id === r.id ? { ...f, id: newId, name: r.newName } : f)),
      } : prev));
      if (imagesByFolderRef.current[r.id]) {
        imagesByFolderRef.current[newId] = imagesByFolderRef.current[r.id];
        delete imagesByFolderRef.current[r.id];
      }
      setSelectedFolderIds((prev) => prev.map((x) => (x === r.id ? newId : x)));
    }
  };

  // FIX670.10.9 <cmd-delete-item>: local items (string 'local-item-*' ids)
  // are deleted outright — no DB row exists, so both the list entry and its
  // staging folder are dropped now. Public (real DB) items have no
  // delete-folder API, so they're left in the list flagged pendingRemoval
  // for the crossed-out/non-published display and their staging folder is
  // tagged ' (deleted)' for Publish to pick up.
  const confirmDeleteItems = async () => {
    setDeleteItemPopup(false);
    const ids = selectedFolderIds;
    const root = await getStagingRoot();
    const removedIds = [];
    for (const id of ids) {
      const folder = (data?.folders || []).find((f) => f.id === id);
      if (!folder) continue;
      if (typeof id === 'string') {
        const dir = await resolveItemFolderDir(root, data?.project?.name, folder.name).catch(() => null);
        if (dir) await rmPath(dir).catch(() => {});
        removedIds.push(id);
        delete imagesByFolderRef.current[id];
      } else {
        await markItemFolderDeleted(root, data?.project?.name, folder.name).catch(() => {});
      }
    }
    setData((prev) => (prev ? {
      ...prev,
      folders: prev.folders
        .filter((f) => !removedIds.includes(f.id))
        .map((f) => (ids.includes(f.id) ? { ...f, pendingRemoval: true } : f)),
    } : prev));
    setSelectedFolderIds((prev) => prev.filter((id) => !removedIds.includes(id)));
  };

  // FIX661 <cmd-undelete-item> / FIX670.10.10: unmarks the selected items
  // currently staged to-be-deleted, in place — confirmed via undeleteItemPopup
  // below (FIX658.3.1) before this runs. Per the FIX670.10.10 Google-sheet
  // rule: only a real DB item flagged pendingRemoval has anything to
  // undelete — a Local item can't reach that state (Delete removes it
  // outright, FIX670.10.9.1) and a plain Public item was never deleted to
  // begin with.
  // FIX658.2 (the requirements file's own numbering for this Undelete-item
  // block's Enabling entry, colliding with Delete item's unrelated FIX658.2
  // above — see the button's disabled condition below, which is this
  // requirement): "Visible only in the local app. Enabled only when the
  // items selection has at least 1 item at status to-be-deleted."
  const handleUndeleteItems = async () => {
    const root = await getStagingRoot();
    const ids = selectedFolderIds.filter((id) => {
      const folder = (data?.folders || []).find((f) => f.id === id);
      return folder?.pendingRemoval;
    });
    if (ids.length === 0) return;
    for (const id of ids) {
      const folder = (data?.folders || []).find((f) => f.id === id);
      await clearDeletedTag(root, data?.project?.name, folder.name).catch(() => {});
    }
    setData((prev) => (prev ? {
      ...prev,
      folders: prev.folders.map((f) => (ids.includes(f.id) ? { ...f, pendingRemoval: false } : f)),
    } : prev));
  };

  // FIX659.2 / FIX660.2: an item counts as "staged" for enabling purposes
  // the same way needsPublish's red styling does (render function below),
  // minus the isLocalApp gate since these checks only ever run inside the
  // local app already.
  const isItemStaged = (folder) => !!folder && (
    folder.pendingRemoval
    || folder.pendingNew
    || folder.originalRef != null
    || isLocalModeActive()
    || (imagesByFolderRef.current[folder.id] || []).some((im) => im.added || im.chged || im.moved || im.deleted)
  );

  // FIX659.2 (updated): Reset item's own enabling scope — a real (non-local)
  // item that's currently staged. Narrower than isItemStaged alone, which
  // also counts a pendingNew Local item — Reset has no defined effect on
  // one of those (FIX670.10.11.1: N/A), so it shouldn't make the command
  // enabled either.
  const isUnpublishedPublicItem = (folder) => !!folder && typeof folder.id !== 'string' && isItemStaged(folder);

  // FIX659 <cmd-reset-item> / FIX670.10.11: cancels every locally staged
  // change for the selected items, in place — confirmed via resetItemPopup
  // below (FIX659.3.1) before this runs.
  // FIX670.10.11.1: a Local item (string 'local-item-*' id, no public
  // baseline) has no defined Reset effect per the Google-sheet test-matrix
  // rule (FIX670.10 <process-item-staging-management>) — left untouched.
  // FIX670.10.11.2: an Unpublished public item is set back to its published
  // state — staged folder deleted, ref/pendingRemoval cleared, and every
  // image row reset to the live public baseline (re-fetched fresh, since no
  // local edit is ever actually PATCHed to the server before Publish).
  const handleResetItems = async () => {
    const root = await getStagingRoot();
    for (const id of selectedFolderIds) {
      if (typeof id === 'string') continue; // FIX670.10.11.1: Local item — N/A
      const folder = (data?.folders || []).find((f) => f.id === id);
      if (!folder || !isItemStaged(folder)) continue;
      const dir = await resolveItemFolderDir(root, data?.project?.name, folder.name).catch(() => null);
      if (dir) await rmPath(dir).catch(() => {});
      const fresh = await getFolderImages(folder.id).catch(() => null);
      if (fresh) {
        const blanked = fresh.map((im) => ({ ...im, added: false, chged: false, moved: false, deleted: false }));
        imagesByFolderRef.current[folder.id] = blanked;
        // Bug fix (FIX659.3.2): setImages alone left the viewer showing
        // whatever image was at the old currentImageIdx — right for a
        // same-length, same-order reset but wrong whenever the staged
        // state had reordered/added/removed rows, and this effect's
        // sibling load-on-select effect (the one that normally computes
        // this) only runs on [selectedFolderId], not on an in-place images
        // update — so it never re-ran here. Recomputed the same way that
        // effect does: Main image first, else the first image.
        if (folder.id === selectedFolderId) {
          setImages(blanked);
          const mainIdx = blanked.findIndex((i) => i.is_main);
          setCurrentImageIdx(mainIdx >= 0 ? mainIdx : 0);
        }
      }
      const originalRef = folder.originalRef ?? folder.name;
      setData((prev) => (prev ? {
        ...prev,
        folders: prev.folders.map((f) => (f.id === folder.id
          ? { ...f, name: originalRef, originalRef: null, pendingRemoval: false }
          : f)),
      } : prev));
    }
  };

  // FIX653 <cmd-capture-cam-img>: same shape as FIX620's per-item toggle
  // (ShowcaseImgListEditor.jsx handleToggleAutoInsert/handleStartListening) —
  // push while off opens the folder popup, push while on stops immediately.
  const handleToggleCameraCapture = () => {
    if (cameraCaptureActive) {
      setCameraCaptureActive(false); // FIX653.2 off
      return;
    }
    const lastFolder = localStorage.getItem(CAMERA_CAPTURE_LAST_FOLDER_KEY) || '';
    setCameraCapturePopup({ folder: lastFolder, error: null, checking: false });
  };
  const handleStartCameraCapture = async () => {
    const folder = (cameraCapturePopup?.folder || '').trim();
    if (!folder) {
      setCameraCapturePopup((p) => ({ ...p, error: tt('Enter a folder path') }));
      return;
    }
    setCameraCapturePopup((p) => ({ ...p, checking: true, error: null }));
    try {
      const res = await fetch(`${AGENT_URL}/agent/dir/list?path=${encodeURIComponent(folder)}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setCameraCapturePopup((p) => ({ ...p, checking: false, error: body.error || tt('Folder not found or not accessible') }));
        return;
      }
      localStorage.setItem(CAMERA_CAPTURE_LAST_FOLDER_KEY, folder);
      camSeenNamesRef.current = null; // seeded on the first poll tick below
      // FIX620.4.2.2: seed the next-Ref counter from the current items —
      // kept in-memory (not re-derived from `data` per file) so a burst of
      // several photos in one tick gets distinct sequential Refs even
      // though `data.folders` won't have refreshed mid-loop.
      const capProjectId = data?.project?.id ?? null;
      const existingRefs = (data?.folders || [])
        .map((f) => Number(f.name))
        .filter((n) => Number.isFinite(n));
      const computedNext = (existingRefs.length ? Math.max(...existingRefs) : 0) + 1;
      if (nextRefSeededProjectRef.current !== capProjectId) {
        // First capture in this project (or after switching projects) —
        // data?.folders is the only source of truth available, use it as-is.
        nextRefRef.current = computedNext;
        nextRefSeededProjectRef.current = capProjectId;
      } else {
        // Restarting within the same project: data?.folders may still be
        // missing an item created moments ago by a previous capture tick —
        // never seed backwards, or the next photo reuses that Ref and
        // creates a duplicate item.
        nextRefRef.current = Math.max(nextRefRef.current, computedNext);
      }
      setCameraCaptureDir(folder);
      setCameraCapturePopup(null);
      setCameraCaptureActive(true);
    } catch {
      setCameraCapturePopup((p) => ({ ...p, checking: false, error: tt('Folder not found or not accessible') }));
    }
  };
  // FIX620.4 / FIX620.4.2.2: sync process for "Create item mode" — poll the
  // watched folder, and for each newly arrived supported-extension file,
  // allocate the next 3-digit Ref, create the (blank-property) item, and
  // stage the image locally with status 'Added' — same staged-until-Publish
  // posture as every other FIX610 affordance (FIX610.3.1's manual Add,
  // FIX620's per-item Update mode). Nothing is uploaded to R2 until the
  // user actually Publishes (per-item or cross-item, FIX652).
  useEffect(() => {
    // NOTE: `data?.project?.id` used directly rather than the `projectId`
    // const below (line ~854) — that binding isn't declared yet at this
    // point in the component body.
    const capProjectId = data?.project?.id ?? null;
    const capProjectName = data?.project?.name ?? '';
    if (!cameraCaptureActive || !cameraCaptureDir || !capProjectId) return undefined;
    const poll = async () => {
      if (camPollingRef.current) return;
      camPollingRef.current = true;
      try {
        const res = await fetch(`${AGENT_URL}/agent/dir/list?path=${encodeURIComponent(cameraCaptureDir)}`);
        if (!res.ok) return;
        const { entries } = await res.json();
        const names = (entries || [])
          .filter((e) => e.type === 'file' && isAcceptedImage(e.name))
          .map((e) => e.name)
          .sort();
        // First tick after Start: everything already there is the
        // baseline, not a "new" arrival — only names seen from here on count.
        if (camSeenNamesRef.current === null) {
          camSeenNamesRef.current = new Set(names);
          return;
        }
        const fresh = names.filter((n) => !camSeenNamesRef.current.has(n));
        if (fresh.length === 0) return;
        for (const name of fresh) {
          camSeenNamesRef.current.add(name); // mark seen before the await below
          const imgRes = await fetch(`${AGENT_URL}/agent/dir/image?path=${encodeURIComponent(`${cameraCaptureDir}/${name}`)}`);
          if (!imgRes.ok) continue;
          const blob = await imgRes.blob();
          const itemName = String(nextRefRef.current).padStart(3, '0');
          nextRefRef.current += 1;
          try {
            // FIX620.4.2.2: bare item creation (blank properties) — no
            // image involved yet, unlike /api/images/confirm's auto-create.
            const { id: newFolderId } = await createFolder({ project_id: capProjectId, name: itemName });
            // FIX670.1 / FIX670.10: copy the source file into the stable
            // staging root so it survives a reload/crash/multi-day gap
            // before Publish — best-effort; if it fails, behavior falls back
            // to the old memory-only staging (still works this session).
            let root = null;
            let stagedPath = null;
            try {
              root = await getStagingRoot();
              const dir = stagingItemDir(root, capProjectName, itemName, ' (new)');
              await fetch(`${AGENT_URL}/agent/dir/mkdir`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: dir }),
              });
              stagedPath = `${dir}/${name}`;
              await fetch(`${AGENT_URL}/agent/dir/copy`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ src: `${cameraCaptureDir}/${name}`, dst: stagedPath }),
              });
            } catch {
              stagedPath = null;
            }
            // Same staged-row shape as ShowcaseImgListEditor.jsx's
            // makeLocalRow — publishItemImages() (called at actual Publish
            // time, not here) knows how to upload/confirm rows in this shape
            // and compute zoom_factor itself.
            const localRow = {
              id: `local-${Date.now()}-${camLocalIdRef.current++}`,
              image_id: null,
              url: URL.createObjectURL(blob),
              filename: name,
              caption: '',
              section: '',
              is_main: false,
              sort_order: 0,
              rotation: 0,
              crop: null,
              added: true, chged: false, moved: false, deleted: false,
              localFile: blob,
              stagedPath, // FIX670.30: durable copy on disk, cleaned up at Publish
            };
            imagesByFolderRef.current[newFolderId] = [localRow];
            // FIX670.10: mirror the new item into list.txt — stagedPath is
            // already set above when the copy succeeded, so syncStagingFolder
            // only writes the manifest here, it doesn't re-copy the file.
            if (stagedPath && root) {
              syncStagingFolder({
                root,
                projectName: capProjectName,
                itemName,
                images: [localRow],
                setImages: (updater) => {
                  const prev = imagesByFolderRef.current[newFolderId] || [];
                  const next = typeof updater === 'function' ? updater(prev) : updater;
                  imagesByFolderRef.current[newFolderId] = next;
                  if (newFolderId === selectedFolderIdRef.current) setImages(next);
                },
              }).catch(() => {});
            }
          } catch {
            // Agent/backend unreachable for this file — next tick won't
            // retry it (already marked seen), matching FIX620's existing
            // "unreachable this tick" tolerance for the Update-mode poller.
          }
        }
        reloadShowcase();
      } catch {
        // Agent unreachable this tick — try again next tick.
      } finally {
        camPollingRef.current = false;
      }
    };
    poll();
    const timer = setInterval(poll, 4000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraCaptureActive, cameraCaptureDir, data?.project?.id]);

  useEffect(() => {
    if (selectedFolderId == null) {
      // No item selected (e.g. a project with no items yet, right after
      // switching projects) — show a blank list instead of leaving the
      // previous project's images on screen.
      setImages([]);
      setCurrentImageIdx(0);
      return;
    }
    // Exit edition when moving to another item — unless FIX654.1
    // <cmd-stay-in-edition> is On and the Images tab is the one being edited.
    if (!(stayInEdition && viewerTab === 'images')) {
      setEditionMode(false);
    }
    // FIX652 [ex-FIX375]: reuse this item's cached (possibly still-staged) images if
    // we've already visited it this session, instead of refetching and
    // silently discarding any pending local-app edits.
    const cached = imagesByFolderRef.current[selectedFolderId];
    if (cached) {
      setImages(cached);
      const mainIdx = cached.findIndex((i) => i.is_main);
      setCurrentImageIdx(mainIdx >= 0 ? mainIdx : 0);
      return;
    }
    setImages([]);
    // FIX655.3: a pendingNew item (local-item-* id, no DB row — FIX652.2.3)
    // has nothing to fetch. Should already be cached (createLocalItem seeds
    // it empty), but guard here too rather than let getFolderImages 422 on
    // a non-numeric id. Checked via the flag, not id shape: FIX680.1.1 gives
    // *every* item a synthetic string id in full off-line mode, not just
    // brand-new ones (same ambiguity the FIX655.4 '+' suffix already solves
    // this same way) — an existing item's string id still has real
    // <file-staged-item-img-list> images to fetch (FIX680.1.1.2), so only
    // pendingNew should short-circuit here.
    const folder = (data?.folders || []).find((f) => f.id === selectedFolderId);
    if (folder?.pendingNew) return;
    getFolderImages(selectedFolderId)
      .then((imgs) => {
        // FIX610.3.4: baseline sort_order snapshot, so the local app can tell
        // whether a row has actually moved from its last-published position.
        // FIX670.10.5.5: the baseline must be the load-time array rank, not
        // the raw `sort_order` value — the server doesn't guarantee those
        // are distinct (a never-reordered item commonly has every row at
        // sort_order 0), and moveSelected's rank comparison degrades to a
        // no-op if origSortOrder is itself tied across rows. Same
        // index-based convention already used by the reconciliation loop
        // above (publicRank/origPosition) and backendLocal.js's
        // buildLocalImageRows (sort_order: i).
        const withBaseline = imgs.map((im, idx) => ({ ...im, origSortOrder: idx }));
        // FIX653: this fetch races the durable-capture reconciliation effect
        // (both target the same just-selected folder right after a project
        // loads) — read the cache fresh here, at resolution time, rather than
        // blindly overwriting it, so whichever of the two finishes second
        // doesn't erase what the other already staged.
        const cachedNow = imagesByFolderRef.current[selectedFolderId] || [];
        const stagedLocal = cachedNow.filter(isLocalRow);
        // Bug fix: this used to keep only isLocalRow (Added) entries from the
        // fresh cache, so a chged/moved/deleted row the reconciliation effect
        // had already restored -- e.g. a pending crop's rotation/crop
        // metadata (FIX611.1), not baked into pixels yet -- got silently
        // dropped whenever this plain server fetch resolved after
        // reconciliation had already staged it: getFolderImages knows
        // nothing about local-only edits, so its row for that filename comes
        // back with rotation/crop reset to the stale public values, undoing
        // the crop the user had just made. Prefer the cache's own staged
        // version of a filename over the freshly fetched plain one.
        const stagedByFilename = new Map(
          cachedNow
            .filter((im) => !isLocalRow(im) && (im.chged || im.moved || im.deleted))
            .map((im) => [im.filename, im]),
        );
        const merged = [
          ...withBaseline.map((im) => stagedByFilename.get(im.filename) ?? im),
          ...stagedLocal,
        ];
        imagesByFolderRef.current[selectedFolderId] = merged;
        setImages(merged);
        // FIX510.3.4 / SC 261206-1156: on item selection, show the Main image first;
        // when no image is flagged main, show the first image of the
        // list. The Main flag is set per row in the Image List editor
        // (FIX521.2.1.1.5 / <item-main-img>, FIX521.5.6).
        const mainIdx = merged.findIndex((i) => i.is_main);
        setCurrentImageIdx(mainIdx >= 0 ? mainIdx : 0);
      })
      .catch((e) => setError(e.message || String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFolderId]);

  // FIX526.3: zoom is per-image — reset to fit whenever the displayed
  // image changes (folder switch or prev/next navigation).
  useEffect(() => {
    setZoomLevel(1);
  }, [currentImageIdx, selectedFolderId]);

  // FIX523.3.5: same per-image reset, independent full-screen zoom —
  // also resets when the overlay is (re)opened.
  useEffect(() => {
    setFsZoomLevel(1);
  }, [currentImageIdx, selectedFolderId, fullScreen]);

  const properties = data?.properties ?? [];
  // Lookup maps for formula evaluation — rebuilt whenever the property list
  // changes. Used by getColumnValue, the grouping bucket logic, and the
  // Item Details panel.
  const propertiesById = useMemo(
    () => new Map(properties.map((p) => [p.id, p])),
    [properties],
  );
  const propertiesByLabel = useMemo(
    () => new Map(properties.map((p) => [p.label, p])),
    [properties],
  );
  // FIX504.5.2 / FIX504.2.1.3.5: anonymous users persist their
  // Showcase Columns tweaks in localStorage; logged-in users hit the DB.
  // The override (when present) wins over the DB config for rendering,
  // but the DB config is preserved as the source of truth — the Reset
  // button clears the override (FIX504.2.1.3.4).
  const isAnonymous = !profile;
  const projectId = data?.project?.id ?? null;
  const localStorageKey = projectId != null ? `sc-columns-${projectId}` : null;
  const [localShowcaseOverride, setLocalShowcaseOverride] = useState(null);
  useEffect(() => {
    if (!isAnonymous || !localStorageKey) {
      setLocalShowcaseOverride(null);
      return;
    }
    try {
      const raw = localStorage.getItem(localStorageKey);
      setLocalShowcaseOverride(raw ? JSON.parse(raw) : null);
    } catch {
      setLocalShowcaseOverride(null);
    }
  }, [isAnonymous, localStorageKey]);
  const dbShowcaseCfg = data?.view_setup?.showcase ?? {};
  const effectiveShowcaseCfg = useMemo(() => {
    if (!localShowcaseOverride) return dbShowcaseCfg;
    return { ...dbShowcaseCfg, ...localShowcaseOverride };
  }, [dbShowcaseCfg, localShowcaseOverride]);
  const viewSetup = useMemo(() => {
    const base = data?.view_setup ?? {};
    if (!localShowcaseOverride) return base;
    return { ...base, showcase: effectiveShowcaseCfg };
  }, [data, effectiveShowcaseCfg, localShowcaseOverride]);
  const showcaseCfg = effectiveShowcaseCfg;
  // FIX506.2.2 / FIX504.2.1.2.2 (updated): the 'Main image icon'
  // column was removed. Filter any leftover entries from previously
  // saved view_setup so existing projects don't render orphan columns.
  // SC 261206-1137: columns come from <list-showcase-columns-setup>.
  const configuredColumns = (() => {
    const cols = (showcaseCfg.columns ?? []).filter((c) => {
      if (c.type === 'main_image_icon') return false;
      // FIX504.2.1.2.2.6 (deep-old): the per-arbitrary-rater column type
      // is retired — silently drop any leftover row from a previously
      // saved config, same treatment as main_image_icon above.
      if (c.type === 'user_rating') return false;
      // FIX352.3.4.5: 'My Rating' is per-viewer — hidden the moment the
      // caller isn't (or is no longer) a registered rater, even though the
      // column stays in the shared saved config for whoever else has it.
      if (c.type === 'my_rating') return isRegisteredRater;
      return true;
    });
    // FIX510.5.4: when no column is defined, fall back to the # column.
    // _hash forces the header to '#' regardless of folder_column_name.
    return cols.length > 0 ? cols : [{ type: 'folder_name', _hash: true }];
  })();
  const folderColumnName = showcaseCfg.folder_column_name || '#';
  const romanYearConverter = !!showcaseCfg.roman_year_converter;
  // FIX373 (updated): groups carry their own id + name. normalizeGroups
  // also upgrades legacy entries that only had property_id.
  const groups = useMemo(
    () => normalizeGroups(showcaseCfg.groups, properties),
    [showcaseCfg.groups, properties],
  );

  // FIX374.1.1 [ex-FIX372.6.1.1]: apply default group on load / whenever view_setup changes,
  // but only if the current selection is no longer valid.
  useEffect(() => {
    if (!groups.length) {
      if (activeGroupId != null) setActiveGroupId(null);
      if (bucketSelection != null) setBucketSelection(null);
      return;
    }
    const stillValid = groups.some((g) => g.id === activeGroupId);
    if (!stillValid) {
      const dflt = groups.find((g) => g.default);
      setActiveGroupId(dflt ? dflt.id : null);
      setBucketSelection(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const activeGroup = groups.find((g) => g.id === activeGroupId) || null;
  const activeParsed = activeGroup ? parseSegment(activeGroup.segment) : null;

  // FIX510.3 / SC 261206-1150 / <setup-property-tagged-deleted>: items whose value for the
  // configured deletion property is non-blank are hidden from the Showcase
  // view — they don't participate in sorting, filtering or grouping.
  const deletedPropertyId = viewSetup.item_filters?.deleted_property_id ?? null;
  // FIX508.2.1 / <show-items-with-no-img>: when off, items without any
  // image are hidden from the Showcase list (FIX510.5.1 / SC 261206-1159) and grouping
  // (FIX374.2.15). Default true (FIX508.2.1.1).
  const showItemsWithNoImg = viewSetup.show_items_with_no_img !== false;
  // FIX506.2.4 / <setup-date-property> + FIX508.2.2 / <show-items-with-no-date>:
  // when the toggle is off AND a date property is configured, items
  // whose date value is blank/missing are hidden from the Showcase
  // list (FIX510.5.2 / SC 261206-1160) and grouping (FIX374.2.16). Default toggle is
  // on (FIX508.2.2.1) — filter only kicks in when the user explicitly
  // unchecks it.
  const datePropertyId = viewSetup.item_filters?.date_property_id ?? null;
  const showItemsWithNoDate = viewSetup.show_items_with_no_date !== false;
  // SC 261222-16: after a Shared table row double-click, only the Items
  // bound to it are shown; this project's are filtered here, the other
  // projects' are loaded below for their gallery strips.
  const boundRefs = useMemo(() => {
    if (!boundProjects) return null;
    return new Set(boundProjects.find((p) => p.id === data?.project?.id)?.refs ?? []);
  }, [boundProjects, data?.project?.id]);
  const [boundForeign, setBoundForeign] = useState({}); // projectId -> folders
  useEffect(() => { setBoundForeign({}); }, [boundProjects]);
  useEffect(() => {
    if (!boundProjects || !data) return;
    let cancelled = false;
    for (const p of boundProjects) {
      if (p.id === data.project?.id || boundForeign[p.id]) continue;
      getShowcase(p.slug)
        .then((d) => {
          const refs = new Set(p.refs);
          // Ratings are per project: not shown on another project's Items.
          const items = (d.folders ?? [])
            .filter((f) => refs.has(f.name))
            .map((f) => ({ ...f, my_rating_value_id: null, has_rating_conflict: false }));
          if (!cancelled) setBoundForeign((m) => ({ ...m, [p.id]: items }));
        })
        .catch(() => { if (!cancelled) setBoundForeign((m) => ({ ...m, [p.id]: [] })); });
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundProjects, data?.project?.id]);
  const liveFolders = useMemo(() => {
    let all = data?.folders ?? [];
    if (boundRefs) all = all.filter((f) => boundRefs.has(f.name));
    if (!showItemsWithNoImg) {
      all = all.filter((f) => f.has_image);
    }
    if (!showItemsWithNoDate && datePropertyId != null) {
      const dKey = String(datePropertyId);
      all = all.filter((f) => {
        const v = (f.properties || {})[dKey];
        return v != null && String(v).trim() !== '';
      });
    }
    if (deletedPropertyId == null) return all;
    const key = String(deletedPropertyId);
    return all.filter((f) => {
      const v = (f.properties || {})[key];
      return v == null || String(v).trim() === '';
    });
  }, [data, deletedPropertyId, showItemsWithNoImg, showItemsWithNoDate, datePropertyId, boundRefs]);

  // FIX510.2.1.5.2 / <derived-property-img>: the special 'img' derived
  // property groups items by whether they have any attached image. Other
  // groups read from the property definition — which may itself be a
  // derived property with a formula, hence the computePropertyValue call.
  const valueForGroup = (folder) => {
    if (!activeGroup) return undefined;
    if (activeGroup.property_id === 'img') {
      return folder.has_image ? tt('With image') : tt('No image');
    }
    // FIX373.5.1 (Topic 6, User's basket): a single 'My basket' grouping
    // on the logged-in user's own rating. The generic bucketing (FIX374)
    // fans this one property out into one bucket per distinct value —
    // undefined (no rating yet) falls into the existing 'No value' bucket,
    // same as any other property.
    if (activeGroup.property_id === 'rating') {
      // FIX373.5.1: "Values are rating icons" — bucket by the rating
      // value's own id (not its icon key, in case two values happen to
      // share an icon) and render the coloured RATING_ICONS glyph for
      // it at display time (see the bucket-list render below).
      return folder.my_rating_value_id == null ? undefined : String(folder.my_rating_value_id);
    }
    const prop = propertiesById.get(activeGroup.property_id);
    if (prop) return computePropertyValue(folder, prop, propertiesByLabel);
    return folder.properties?.[String(activeGroup.property_id)];
  };

  // FIX506.5.5 / FIX374.2.2: only interpret a value as a set/range (so one
  // item can fall in several Group values) when the grouping property is
  // flagged accepted-value-set. The 'img' derived group never is.
  const activeGroupAcceptsSet =
    !!activeGroup &&
    activeGroup.property_id !== 'img' &&
    !!propertiesById.get(activeGroup.property_id)?.accepted_value_set;

  const bucketList = useMemo(() => {
    if (!activeGroup || !activeParsed) return [];
    const values = liveFolders.map(valueForGroup);
    return bucketsWithValues(values, activeParsed, activeGroupAcceptsSet);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGroup, activeParsed, liveFolders, activeGroupAcceptsSet]);

  // SC 261226-3: the listed values, those starting with the same word below
  // an encompassing value. Not for segments nor rating icons. Its count is
  // the number of distinct items.
  const bucketRows = useMemo(() => {
    const groupable = activeParsed?.type === 'exact' && activeGroup?.property_id !== 'rating';
    const rows = wordRows(bucketList, (b) => groupable && b.key !== NO_VALUE_KEY);
    if (!rows.some((r) => r.buckets)) return rows;
    const itemKeys = liveFolders.map((f) =>
      bucketsFor(valueForGroup(f), activeParsed, activeGroupAcceptsSet).map((b) => b.key));
    return rows.map((r) => {
      if (!r.buckets) return r;
      const keys = r.buckets.map((b) => b.key);
      const keySet = new Set(keys);
      return { ...r, keys, count: itemKeys.filter((ks) => ks.some((k) => keySet.has(k))).length };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bucketList]);

  const activeBucketKeys = useMemo(
    () => (bucketSelection ? new Set(bucketSelection.keys) : null),
    [bucketSelection],
  );

  const displayedFolders = useMemo(() => {
    if (!data) return [];
    let rows = liveFolders;
    // SC 261206-570 / SC 261226-1 / SC 261226-2: keep only the items matching a selected
    // group value.
    if (activeGroup && activeBucketKeys && activeParsed) {
      rows = rows.filter((f) => {
        const buckets = bucketsFor(valueForGroup(f), activeParsed, activeGroupAcceptsSet);
        // FIX374.2.3 [ex-FIX372.6.2.3]: folders with no bucketable value sit in this pile.
        if (buckets.length === 0) return activeBucketKeys.has(NO_VALUE_KEY);
        // FIX374.2.2: a set/range item matches any of the buckets it spans.
        return buckets.some((b) => activeBucketKeys.has(b.key));
      });
    }
    const activeFilters = Object.entries(filters).filter(([, v]) => v && v.trim());
    if (activeFilters.length > 0) {
      const colByKey = new Map(configuredColumns.map((c) => [columnKey(c), c]));
      rows = rows.filter((f) =>
        activeFilters.every(([key, v]) => {
          const col = colByKey.get(key);
          if (!col) return true;
          return String(getColumnValue(f, col, propertiesById, propertiesByLabel, data?.rating_setup))
            .toLowerCase()
            .includes(v.trim().toLowerCase());
        }),
      );
    }
    // FIX504.5.1 / <input-row-order>: columns with a positive
    // row_order define a default sort chain — lowest number sorts first.
    // Gaps don't matter; blank means "skip this column for sorting".
    // User-clicked sortKeys take priority and the row_order chain acts as
    // the tiebreaker, with folder.sort_order as the final tiebreaker.
    // FIX510.2.1.4 / SC 261206-1135 also points here.
    const orderedCols = configuredColumns
      .filter((c) => Number.isFinite(c.row_order) && c.row_order > 0)
      .slice()
      .sort((a, b) => a.row_order - b.row_order);
    // FIX506.2.1.1.4 / FIX510.2.1.5: precompute the trailing-value Set
    // per property so we don't re-parse on every comparison.
    const trailingByPropId = new Map();
    for (const p of properties ?? []) {
      if (p.trailing_values) trailingByPropId.set(p.id, parseTrailingValues(p.trailing_values));
    }
    // FIX510.2.1.5: compare two folders on a single column, respecting:
    //  - trailing values: always sorted last regardless of direction
    //  - accepted value sets: pick lo (asc) or hi (desc) edge
    // Returns the final ordering value — caller must NOT flip it.
    const compareOnColumn = (a, b, col, dir) => {
      const prop = col.type === 'property' ? propertiesById.get(col.property_id) : null;
      const va = getColumnValue(a, col, propertiesById, propertiesByLabel, data?.rating_setup);
      const vb = getColumnValue(b, col, propertiesById, propertiesByLabel, data?.rating_setup);
      if (prop) {
        const trailing = trailingByPropId.get(prop.id);
        if (trailing && trailing.size) {
          const aT = trailing.has(String(va).trim());
          const bT = trailing.has(String(vb).trim());
          if (aT !== bT) return aT ? 1 : -1;
        }
      }
      let aVal = va;
      let bVal = vb;
      if (prop?.accepted_value_set) {
        const side = dir === 'desc' ? 'hi' : 'lo';
        aVal = valueSetEdge(va, side);
        bVal = valueSetEdge(vb, side);
      }
      const cmp = compareValues(aVal, bVal);
      return dir === 'desc' ? -cmp : cmp;
    };
    // FIX631.2: the local app's list panel is always Ref-ordered — it
    // ignores any user column-sort / row_order config so a Ref change or
    // a newly-added item always reflows to its increasing-Ref position
    // (this useMemo re-runs whenever liveFolders' names change).
    if (isLocalApp) {
      rows = [...rows].sort((a, b) => compareValues(a.name ?? '', b.name ?? ''));
    } else if (sortKeys.length > 0 || orderedCols.length > 0) {
      const colByKey = new Map(configuredColumns.map((c) => [columnKey(c), c]));
      rows = [...rows].sort((a, b) => {
        for (const { key, dir } of sortKeys) {
          const col = colByKey.get(key);
          if (!col) continue;
          const cmp = compareOnColumn(a, b, col, dir);
          if (cmp !== 0) return cmp;
        }
        for (const col of orderedCols) {
          const cmp = compareOnColumn(a, b, col, 'asc');
          if (cmp !== 0) return cmp;
        }
        return (a.sort_order ?? 0) - (b.sort_order ?? 0);
      });
    }
    return rows;
  }, [liveFolders, filters, sortKeys, configuredColumns, activeGroup, activeBucketKeys, activeParsed, propertiesById, propertiesByLabel, data?.rating_setup]);

  // FIX511.2.0.1 / FIX511.2.0.2: no property selected -> one flat,
  // unlabelled strip; a property selected -> one strip per distinct value,
  // ordered by increasing value (numeric-aware since values are often
  // numbers), blanks collected into their own trailing '(no value)' strip.
  // FIX511.4.2: within each strip (or the single flat list), images are
  // sorted by increasing item ref (folder.name) -- same comparator the
  // local app's own always-Ref-ordered list uses (FIX631.2 above).
  // Must sit above the `if (!data) return` guard below (Rules of Hooks) --
  // same reasoning as curImgSizeInfo's effect further down.
  const galleryStrips = useMemo(() => {
    // SC 261218-11: Flagged filter applies on top of every other filter.
    const galleryFolders = galleryFlaggedOnly
      ? displayedFolders.filter((f) => f.is_flagged)
      : displayedFolders;
    const byRef = (a, b) => compareValues(a.name ?? '', b.name ?? '');
    // SC 261222-16: the bound Items grouped by project, a horizontal strip
    // above each project's Items with its name and a coloured rectangle.
    // Another project's Items are shown only (foreignProject): clicking one
    // opens that project's Catalogue with it selected.
    if (boundProjects) {
      return boundProjects.map((p) => ({
        key: `bound-${p.id}`,
        label: (
          <span className="sc-bound-strip-label">
            {p.name}
            <span
              className="shared-table-header-colour"
              style={p.colour ? { background: p.colour } : undefined}
            />
          </span>
        ),
        items: p.id === data?.project?.id
          ? [...galleryFolders].sort(byRef)
          : [...(boundForeign[p.id] ?? [])].sort(byRef),
        foreignProject: p.id === data?.project?.id ? null : p,
      }));
    }
    if (!galleryPropertyId) {
      return [{ key: null, label: null, items: [...galleryFolders].sort(byRef) }];
    }
    // FIX511.4.3 / <property-my-rating>: 'My Rating' strips sort by the
    // rating's configured index (its rank in <table-rating-values>), not
    // its text, and label as "{rating-icon} {rating-value}" -- distinct
    // enough from the generic increasing-value-text path below that it's
    // simplest kept as its own branch.
    if (galleryPropertyId === 'my_rating') {
      const rvValues = data?.rating_setup?.values ?? [];
      const byRatingValue = new Map();
      const blanks = [];
      for (const f of galleryFolders) {
        const rvId = f.my_rating_value_id;
        if (rvId == null) { blanks.push(f); continue; }
        if (!byRatingValue.has(rvId)) byRatingValue.set(rvId, []);
        byRatingValue.get(rvId).push(f);
      }
      const strips = [...byRatingValue.entries()]
        .map(([rvId, items]) => ({ rv: rvValues.find((v) => v.id === rvId), items }))
        .sort((a, b) => (a.rv?.sort_order ?? 0) - (b.rv?.sort_order ?? 0))
        .map(({ rv, items }) => {
          const RatingIconComp = rv ? RATING_ICONS[rv.icon] : null;
          return {
            key: String(rv?.id ?? ''),
            label: (
              <span className="sc-gallery-strip-rating-label">
                {RatingIconComp && <RatingIconComp size={16} />} {rv?.text}
              </span>
            ),
            items: [...items].sort(byRef),
          };
        });
      if (blanks.length > 0) {
        strips.push({ key: '__novalue__', label: tt('(no value)'), items: [...blanks].sort(byRef) });
      }
      return strips;
    }
    const prop = propertiesById.get(galleryPropertyId);
    const byValue = new Map();
    for (const f of galleryFolders) {
      const raw = prop ? computePropertyValue(f, prop, propertiesByLabel) : undefined;
      const key = raw == null ? '' : String(raw).trim();
      if (!byValue.has(key)) byValue.set(key, []);
      byValue.get(key).push(f);
    }
    const blanks = (byValue.get('') ?? []).sort(byRef);
    byValue.delete('');
    const strips = [...byValue.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
      .map(([key, items]) => ({ key, label: key, items: [...items].sort(byRef) }));
    if (blanks.length > 0) strips.push({ key: '__novalue__', label: tt('(no value)'), items: blanks });
    return strips;
  }, [displayedFolders, galleryFlaggedOnly, galleryPropertyId, propertiesById, propertiesByLabel, data?.rating_setup, boundProjects, boundForeign]);

  // SC 261222-16: select the bound Item asked for (the 1st one on a row
  // double-click) once its project's data is loaded.
  useEffect(() => {
    if (!boundSelect || !data || data.project?.id !== boundSelect.projectId) return;
    const target = (data.folders || []).find((f) => f.name === boundSelect.ref);
    if (target) selectOnly(target.id);
    onBoundSelected?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, boundSelect]);

  // FIX508.2.3 / <setup-select-first-item>: when the option is on, keep
  // the first *displayed* item selected. Runs against displayedFolders
  // (after grouping, bucket and column filters) so the spec's "1st
  // listed item" matches what the user actually sees. Skipped on the
  // website when the option is off — the selection then stays empty, or
  // wherever the user has explicitly clicked.
  // The local app has no such option to turn off — opening another
  // project must always land on its first Ref so the image list follows
  // the switch, instead of staying on whatever was selected (or blank)
  // in the previous project.
  useEffect(() => {
    if (!isLocalApp && !data?.view_setup?.select_first_item) return;
    if (displayedFolders.length === 0) return;
    const stillVisible = displayedFolders.some((f) => f.id === selectedFolderId);
    if (stillVisible) return;
    selectOnly(displayedFolders[0].id);
  }, [data, displayedFolders, selectedFolderId]);

  // FIX404: direct item access via <app-url>/{id}. When the project is public
  // (FIX404.1.1), open the item whose id (folder name) matches the URL — no
  // group selected, item on the right (FIX404.1.2). Runs after the
  // select-first-item effect so this selection wins, and re-applies on each
  // (re)fetch — e.g. the auth-triggered reload (FIX503.4.1) replaces `data`,
  // and we must re-select rather than fall back to the default — until the
  // user picks a row themselves (userPickedRef).
  const userPickedRef = useRef(false);
  useEffect(() => {
    if (!initialItemId || !data || userPickedRef.current) return;
    if (!data.project?.is_public) return; // FIX404.1.1
    const target = (data.folders || []).find((f) => f.name === initialItemId);
    if (!target) return;
    if (selectedFolderId === target.id && activeGroupId == null) return;
    setActiveGroupId(null); // FIX404.1.2: no group selected
    selectOnly(target.id); // FIX404.1.2: item open on the right
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, initialItemId]);

  // SC 261206-1141 click sorts; SC 261206-1142 Ctrl-click adds a 2nd key.
  const handleHeaderClick = (key, ctrl) => {
    if (isLocalApp) return; // FIX631.2: local app list is always Ref-ordered, not user-sortable
    setSortKeys((keys) => {
      const idx = keys.findIndex((k) => k.key === key);
      if (ctrl) {
        if (idx >= 0) {
          const u = [...keys];
          u[idx] = { key, dir: keys[idx].dir === 'asc' ? 'desc' : 'asc' };
          return u;
        }
        return [...keys, { key, dir: 'asc' }];
      }
      if (idx === 0 && keys.length === 1) {
        if (keys[0].dir === 'asc') return [{ key, dir: 'desc' }];
        return [];
      }
      return [{ key, dir: 'asc' }];
    });
  };
  const sortIndicator = (key) => {
    const idx = sortKeys.findIndex((k) => k.key === key);
    if (idx < 0) return '';
    const arrow = sortKeys[idx].dir === 'asc' ? '▲' : '▼';
    return sortKeys.length > 1 ? `${arrow}${idx + 1}` : arrow;
  };
  // SC 261206-1144: filter a column by entering a value.
  const setFilter = (key, v) => setFilters((prev) => ({ ...prev, [key]: v }));

  const handleSaveSetup = (result) => {
    // FIX507.4.6: null when the Rating tab wasn't touched (nothing to
    // reassess) -- otherwise every currently-conflicting folder_id, fresh
    // from the save (rating values / threshold / comparator can all have
    // just changed which items conflict).
    const conflictSet = result.conflicting_folder_ids != null
      ? new Set(result.conflicting_folder_ids)
      : null;
    setData((prev) => ({
      ...prev,
      properties: result.properties ?? prev.properties,
      view_setup: result.view_setup ?? prev.view_setup,
      // FIX507.4.2: rating is saved as part of this same call.
      rating_setup: result.rating_setup ?? prev.rating_setup,
      folders: conflictSet
        ? (prev.folders ?? []).map((f) => ({
            ...f,
            has_rating_conflict: conflictSet.has(f.id),
          }))
        : prev.folders,
    }));
    setSortKeys([]);
    setFilters({});
    setShowSetup(false);
    setShowColumns(false);
  };

  // FIX525.3.4 / FIX525.4.5: set (ratingValueId) or clear (null, the '0'
  // key) the logged-in user's own rating for an item. Optimistic update —
  // FIX525.4.3 means this only ever touches the caller's own value.
  const handleSetMyRating = (folderId, ratingValueId) => {
    const prevFolder = (data?.folders ?? []).find((f) => f.id === folderId);
    const prevRatingValueId = prevFolder?.my_rating_value_id ?? null;
    const prevRatingsByUser = prevFolder?.ratings_by_user;
    const prevHasRatingConflict = prevFolder?.has_rating_conflict ?? false;
    setData((prev) => ({
      ...prev,
      folders: (prev.folders ?? []).map((f) => {
        if (f.id !== folderId) return f;
        // FIX525.4.6: also update the per-rater map so a User's rating
        // list column for the caller's own user reflects the change
        // immediately, without waiting for a reload.
        const nextRatingsByUser = profile?.id
          ? { ...(f.ratings_by_user || {}), [profile.id]: ratingValueId }
          : f.ratings_by_user;
        return {
          ...f,
          my_rating_value_id: ratingValueId,
          ratings_by_user: nextRatingsByUser,
          // FIX525.3.4.2: clearing (or setting) reassesses this item's
          // conflict flag right away, from the caller's own updated
          // rating alongside every other rater's already-known one --
          // not left stale until the next full reload.
          has_rating_conflict: computeHasRatingConflict(nextRatingsByUser, data?.rating_setup),
        };
      }),
    }));
    // Bug fix: the backend can reject this (e.g. caller isn't an enabled
    // rater — FIX507.2.3.1.3) after the optimistic update above already
    // applied, leaving a rating showing that never actually saved. No
    // error message is spec'd for this action, so on failure this just
    // reverts the optimistic change silently rather than surfacing an
    // unspecified full-screen error popup.
    setMyRating(folderId, ratingValueId).catch(() => {
      setData((prev) => ({
        ...prev,
        folders: (prev.folders ?? []).map((f) => (
          f.id === folderId
            ? {
                ...f,
                my_rating_value_id: prevRatingValueId,
                ratings_by_user: prevRatingsByUser,
                has_rating_conflict: prevHasRatingConflict,
              }
            : f
        )),
      }));
    });
  };

  // FIX525.3.5 / <action-item-flagging>: set or clear an item's flag.
  // Optimistic update, same posture as handleSetMyRating -- the backend
  // is the real gate (Admin/Data Manager only), so a rejection here just
  // silently reverts rather than surfacing an unspecified error popup.
  // SC 261206-1284: clearNotes also empties <item-flag-notes>.
  const handleSetItemFlag = (folderId, flagged, clearNotes = false) => {
    const prevF = (data?.folders ?? []).find((f) => f.id === folderId);
    const prev = { is_flagged: prevF?.is_flagged ?? false, flag_notes: prevF?.flag_notes ?? '' };
    const patch = clearNotes ? { is_flagged: flagged, flag_notes: '' } : { is_flagged: flagged };
    const apply = (v) => setData((d) => ({
      ...d,
      folders: (d.folders ?? []).map((f) => (f.id === folderId ? { ...f, ...v } : f)),
    }));
    apply(patch);
    setItemFlag(folderId, flagged, clearNotes ? '' : undefined).catch(() => apply(prev));
  };

  // SC 261227-15 Push to External Basket, optimistic like the flag. The
  // shortcut of the basket the Item is already in takes it out.
  const handlePushToBasket = (folderId, basketId) => {
    const folder = (data?.folders ?? []).find((f) => f.id === folderId);
    const prev = folder?.external_basket_id ?? null;
    const next = prev === basketId ? null : basketId;
    // SC 261227-20: only an Item with no rating, or only red cross ratings,
    // whoever rated it (ignored when rating is off). Taking it out is
    // always allowed. The backend checks the same rule.
    const values = data?.rating_setup?.values ?? [];
    const hasOtherRating = !!data?.rating_setup?.enabled
      && Object.values(folder?.ratings_by_user ?? {}).some((id) => {
        const rv = values.find((v) => v.id === id);
        return rv && rv.icon !== 'no';
      });
    if (next != null && hasOtherRating) {
      setBasketMessage({ text: tt('Not pushed: the Item has a rating other than a red cross.') });
      return;
    }
    setBasketMessage(null);
    const apply = (v) => setData((d) => ({
      ...d,
      folders: (d.folders ?? []).map((f) => (f.id === folderId ? { ...f, external_basket_id: v } : f)),
    }));
    apply(next);
    setItemExternalBasket(folderId, next).catch((e) => {
      apply(prev);
      setBasketMessage({ text: e.message || String(e) });
    });
  };

  // SC 261227-18: shortname of the Item's External Basket (its name when
  // it has no shortname).
  const renderBasketShortname = (folder) => {
    if (folder?.external_basket_id == null) return null;
    const basket = (data?.external_baskets ?? []).find((b) => b.id === folder.external_basket_id);
    if (!basket) return null;
    return (
      <span className="sc-gallery-basket" data-yagu-id="label-external-basket" title={basket.name}>
        {basket.shortname || basket.name}
      </span>
    );
  };

  // FIX525.3.5.2: the small red flag, top-left of the image -- visible to
  // any viewer once set (only setting/clearing it is Manager-gated, not
  // seeing it).
  // SC 261218-7 <item-flag-notes>: shown with the flag (SC 261218-13);
  // edited in <panel-item-details> (SC 261218-12).
  const renderFlagIcon = () => {
    const folder = (data?.folders || []).find((f) => f.id === selectedFolderId);
    if (!folder?.is_flagged) return null;
    // SC 261218-13: flag and flag notes in red over the image.
    return (
      <div className="sc-viewer-flag" data-yagu-id="label-item-flag">
        <div className="sc-viewer-flag-icon" data-yagu-id="icon-item-flag" title={tt('Flagged')}>
          <IconFlag size={18} />
        </div>
        {folder.flag_notes && <div className="sc-viewer-flag-notes">{folder.flag_notes}</div>}
      </div>
    );
  };

  // SC 261218-7 <item-flag-notes>: save, optimistic like the flag itself.
  // SC 261218-12: a non-blank text also sets the flag ON.
  const handleSaveFlagNotes = (folderId, notes) => {
    const prevF = (data?.folders ?? []).find((f) => f.id === folderId);
    const prev = { flag_notes: prevF?.flag_notes ?? '', is_flagged: prevF?.is_flagged ?? false };
    const apply = (v) => setData((d) => ({
      ...d,
      folders: (d.folders ?? []).map((f) => (f.id === folderId ? { ...f, ...v } : f)),
    }));
    apply(notes ? { flag_notes: notes, is_flagged: true } : { flag_notes: notes });
    setItemFlagNotes(folderId, notes).catch(() => apply(prev));
  };

  // SC 261219-1 Comment [user]: save the caller's own comment, optimistic.
  const handleSaveMyComment = (folderId, comment) => {
    const prevF = (data?.folders ?? []).find((f) => f.id === folderId);
    const prevComment = prevF?.my_comment ?? '';
    const next = comment.trim();
    if (next === prevComment) return;
    const apply = (v) => setData((d) => ({
      ...d,
      folders: (d.folders ?? []).map((f) => (f.id === folderId ? { ...f, my_comment: v } : f)),
    }));
    apply(next);
    setMyComment(folderId, next).catch(() => apply(prevComment));
  };

  // SC 261219-3 / SC 261219-4: field 'User comment' -- shown, and always
  // editable (no edition mode needed), only while the caller's rating is
  // the 'Maybe' rating value (matched on its text, case-insensitive).
  // SC 261219-2: bold orange, below the image and its caption.
  const renderUserComment = () => {
    if (!data?.rating_setup?.enabled) return null;
    const folder = (data?.folders || []).find((f) => f.id === selectedFolderId);
    const rvId = folder?.my_rating_value_id;
    if (rvId == null) return null;
    const rv = (data?.rating_setup?.values ?? []).find((v) => v.id === rvId);
    if ((rv?.text ?? '').trim().toLowerCase() !== 'maybe') return null;
    return (
      <div className="sc-viewer-user-comment-row" onClick={(e) => e.stopPropagation()}>
        <textarea
          key={folder.id}
          className="sc-viewer-user-comment"
          data-yagu-id="field-user-comment"
          rows={1}
          defaultValue={folder.my_comment ?? ''}
          placeholder={tt('Comment')}
          onBlur={(e) => handleSaveMyComment(folder.id, e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); }
            if (e.key === 'Escape') { e.currentTarget.value = folder.my_comment ?? ''; e.currentTarget.blur(); }
          }}
        />
      </div>
    );
  };

  // FIX520.2.4 / FIX525.4.4 <icon-rating>: null whenever rating is off or
  // the caller has no rating entered for the current item.
  const renderRatingIcon = () => {
    if (!data?.rating_setup?.enabled) return null;
    const folder = (data?.folders || []).find((f) => f.id === selectedFolderId);
    const rvId = folder?.my_rating_value_id;
    if (rvId == null) return null;
    const rv = (data?.rating_setup?.values ?? []).find((v) => v.id === rvId);
    const RatingIconComp = rv ? RATING_ICONS[rv.icon] : null;
    if (!RatingIconComp) return null;
    return (
      <div className="sc-viewer-rating-icon" data-yagu-id="icon-rating" title={rv.text}>
        <RatingIconComp size={22} />
        {/* FIX525.4.8 <item-with-conflicting-rating>: smaller, right
            after the rating icon. */}
        {folder?.has_rating_conflict && (
          <IconRatingConflict size={14} className="sc-viewer-rating-conflict" />
        )}
      </div>
    );
  };

  // FIX511.2.4 / FIX511.2.5: same rating + conflict icons as <icon-rating>
  // above, but for an arbitrary gallery folder rather than the current
  // selection.
  const renderFolderRatingIcon = (folder) => {
    if (!data?.rating_setup?.enabled) return null;
    const rvId = folder?.my_rating_value_id;
    if (rvId == null) return null;
    const rv = (data?.rating_setup?.values ?? []).find((v) => v.id === rvId);
    const RatingIconComp = rv ? RATING_ICONS[rv.icon] : null;
    if (!RatingIconComp) return null;
    return <RatingIconComp size={14} className="sc-gallery-rating-icon" title={rv.text} />;
  };

  const handleSaveGrouping = (result) => {
    setData((prev) => ({
      ...prev,
      properties: result.properties ?? prev.properties,
      view_setup: result.view_setup ?? prev.view_setup,
    }));
    setShowGrouping(false);
  };

  // FIX510.3.2 / FIX510.3.3 / SC 261206-1154 / SC 261206-1155: keyboard navigation.
  //   ↑/↓ — previous/next item in the Showcase list.
  //   ←/→ — previous/next image in the Image viewer.
  // Skipped when a modal is open, when focus is in an editable field (so
  // filter / dialog inputs still behave natively), and mid-crop (the user
  // is selecting corners and shouldn't lose the image under them).
  // FIX525.3.2: ESC exits full-screen image view. Runs before the main
  // keyboard handler below so it's active even when the viewer is in
  // edition mode.
  useEffect(() => {
    if (!fullScreen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setFullScreen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [fullScreen]);

  // FIX525.3.2.1: also wire the system "back" navigation (smartphone
  // back gesture / browser back button) to leave fullscreen, instead of
  // letting it pop the page off the project entirely. Push a history
  // entry on open so the next "back" lands on our popstate handler;
  // when fullscreen closes for any other reason (Back button in the
  // overlay, ESC, or backdrop click), pop our entry so history stays
  // consistent.
  useEffect(() => {
    if (!fullScreen) return undefined;
    window.history.pushState({ scFullScreen: true }, '');
    const onPopState = () => setFullScreen(false);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (window.history.state && window.history.state.scFullScreen) {
        window.history.back();
      }
    };
  }, [fullScreen]);

  useEffect(() => {
    const onKey = (e) => {
      if (showSetup || showColumns || showGrouping || importOpen || importImagesOpen) return;
      const ae = document.activeElement;
      const tag = ae?.tagName;
      const editable =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae?.isContentEditable;
      // SC 261227-16: in the gallery, the shortcut of an active External
      // Basket pushes the selected thumbnail's Item to it. A digit that is
      // one of my rating values keeps rating. SC 261227-20: admins only.
      if (!editable && profile?.is_admin && showAs === 'gallery' && selectedFolderId != null
          && !document.querySelector('.modal-backdrop')) {
        const shortcut = shortcutFromEvent(e);
        const basket = shortcut
          && (data?.external_baskets ?? []).find((b) => b.is_active && b.shortcut === shortcut);
        const rates = !editionMode && data?.rating_setup?.enabled && isRegisteredRater
          && /^[1-9]$/.test(shortcut) && !!data.rating_setup.values?.[Number(shortcut) - 1];
        if (basket && !rates) {
          e.preventDefault();
          if (!e.repeat) handlePushToBasket(selectedFolderId, basket.id);
          return;
        }
      }
      // FIX525.3.5 / FIX525.3.5.0 <action-item-flagging> / FIX511.3.5 (same
      // action, also effective from the plain item list/gallery per
      // FIX510.3.5's convention): '9' toggles the small red flag on the
      // selected item. FIX525.3.5.2: Admin/Data Manager only -- takes
      // priority over the generic rating-digit branch below when the
      // caller qualifies (a project with 9+ rating values loses '9' as a
      // rating shortcut for a Manager, who gets the flag instead; a
      // non-Manager's '9' still falls through to rating as before).
      // SC 261218-14: '9' toggles the flag on the selected thumbnail.
      // SC 261218-14a (bug): must also work while the image editor panel
      // is open on the right (edition mode) -- no editionMode gate here.
      if (!editable && isAdminOrManager && selectedFolderId != null && e.key === '9') {
        e.preventDefault();
        const folder = (data?.folders ?? []).find((f) => f.id === selectedFolderId);
        // SC 261206-1284: clearing a flag with notes asks first.
        if (folder?.is_flagged && (folder.flag_notes ?? '').trim()) {
          setClearFlagId(selectedFolderId);
        } else {
          handleSetItemFlag(selectedFolderId, !folder?.is_flagged);
        }
        return;
      }
      // FIX525.3.4 / FIX525.3.4.0 <action-item-rating>: '0' clears the
      // rating; any other single digit N sets the Nth <table-rating-values>
      // row (not capped at 2 — the spec's '1'/'2'/'...' pattern generalizes
      // to however many rows are configured). FIX525.3.4.1: gated on both
      // field-enable-rating AND the caller being a registered+enabled rater
      // (isRegisteredRater) -- previously only the former was checked here,
      // so a logged-in non-rater's keypress would optimistically flash a
      // rating before the backend's own check (FIX507.2.3.1.3) silently
      // reverted it (FIX525.4.5); this stops it before that round-trip.
      // FIX510.3.5 / SC 261206-1157: same in and out of fullscreen, and whether or not an
      // item is open in the image viewer -- this runs before the
      // fullscreen branch splits off, so <action-item-rating> is just as
      // effective from the plain item list.
      if (!editable && !editionMode && data?.rating_setup?.enabled && isRegisteredRater
          && selectedFolderId != null && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        if (e.key === '0') {
          handleSetMyRating(selectedFolderId, null);
        } else {
          const rv = (data?.rating_setup?.values ?? [])[Number(e.key) - 1];
          if (rv) handleSetMyRating(selectedFolderId, rv.id);
        }
        return;
      }
      // FIX525.3.2.2: in fullscreen, ←/→ still navigate images (Prev/Next),
      // but ↑/↓ are ignored (no item table to walk through).
      if (fullScreen) {
        if (e.key === 'ArrowLeft') {
          if (!images.length) return;
          e.preventDefault();
          setCurrentImageIdx((i) => Math.max(0, i - 1));
        } else if (e.key === 'ArrowRight') {
          if (!images.length) return;
          e.preventDefault();
          setCurrentImageIdx((i) => Math.min(images.length - 1, i + 1));
        }
        return;
      }
      // FIX521: the Image List editor owns its own arrow-key handling while
      // in edition mode (table row selection, not global item/image nav).
      if (editionMode) return;
      if (editable) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        if (!displayedFolders.length) return;
        e.preventDefault();
        const idx = displayedFolders.findIndex((f) => f.id === selectedFolderId);
        const next = e.key === 'ArrowDown'
          ? Math.min(displayedFolders.length - 1, idx < 0 ? 0 : idx + 1)
          : Math.max(0, idx < 0 ? 0 : idx - 1);
        // Keyboard nav stays single-select — Ctrl-arrow isn't a
        // multi-select gesture in this UI.
        userPickedRef.current = true; // FIX404: stop re-applying the URL item
        selectOnly(displayedFolders[next].id);
      } else if (e.key === 'ArrowLeft') {
        if (!images.length) return;
        e.preventDefault();
        setCurrentImageIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight') {
        if (!images.length) return;
        e.preventDefault();
        setCurrentImageIdx((i) => Math.min(images.length - 1, i + 1));
      } else if (e.key === ' ') {
        // Experimental spike (uncommitted, no spec item): Space toggles the
        // size-info line, same flag the layers button drives — only once an
        // item is actually selected, mirroring the arrow-key guards above.
        if (selectedFolderId == null) return;
        e.preventDefault();
        setShowImgSizeInfo((v) => !v);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [
    showSetup, showColumns, showGrouping, importOpen, importImagesOpen,
    editionMode, displayedFolders, selectedFolderId, images.length,
    data?.rating_setup, isRegisteredRater, data?.folders, isAdminOrManager,
    showAs, data?.external_baskets, profile?.is_admin,
  ]);

  // Keep the selected row in view when ↑/↓ walks past the panel edge.
  useEffect(() => {
    selectedRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedFolderId]);

  // Experimental spike (uncommitted, no spec item): size info for the
  // currently-displayed image, refreshed whenever it changes -- a plain
  // decode-only dims probe (measureDims, already used by the publish
  // pipeline) plus a HEAD request for byte size, same technique
  // ShowcaseImgListEditor's own file-details line already uses. Must sit
  // above the `if (!data) return` guard below (Rules of Hooks) -- reads
  // images[currentImageIdx] directly rather than the `currentImage` const,
  // which is only declared after that guard.
  const [curImgSizeInfo, setCurImgSizeInfo] = useState(null);
  useEffect(() => {
    let cancelled = false;
    setCurImgSizeInfo(null);
    const url = images[currentImageIdx]?.url;
    if (!url) return undefined;
    (async () => {
      const [dims, bytes] = await Promise.all([
        measureDims(url),
        fetch(url, { method: 'HEAD' })
          .then((r) => {
            const len = r.headers.get('content-length');
            return len != null ? Number(len) : null;
          })
          .catch(() => null),
      ]);
      if (!cancelled) setCurImgSizeInfo({ dims, bytes });
    })();
    return () => { cancelled = true; };
  }, [images, currentImageIdx]);
  const formatImgSizeInfo = (info) => {
    if (!info) return '…';
    const { dims, bytes } = info;
    const res = dims ? `${dims.w} × ${dims.h}` : '?';
    let size = '?';
    if (bytes != null) {
      size = bytes < 1024 * 1024
        ? `${(bytes / 1024).toFixed(1)} KB`
        : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    }
    return `${res} · ${size}`;
  };

  // Bug fix: this used to be a bare `<div>Error: {error}</div>` with no way
  // to dismiss it -- any of this file's several setError() calls (a failed
  // Publish, a background fetch) permanently blanked the whole view even
  // though `data` was still loaded and the app was otherwise usable. A
  // Dismiss button just clears the flag; the component falls through to its
  // normal render on the next line since state (data, images, etc.) was
  // never touched.
  if (error) {
    return (
      <div className="sc-error">
        <div className="sc-error-content">
          <div>{tt('Error: {error}', { error })}</div>
          <button type="button" onClick={() => setError(null)}>{tt('Dismiss')}</button>
        </div>
      </div>
    );
  }
  if (!data) {
    // Bug fix: this used to be a bare <div>Loading…</div> — dropping the
    // whole header (Home/name/View-menu/user/sign-out) while re-fetching,
    // which visibly bumped that cluster out and back on every mount
    // (including a view switch away from and back to Catalogue, since
    // MyRatingsView is a fully separate component). Rendering the same
    // minimal header MyRatingsView.jsx uses, seeded with the cached
    // initialProjectName, keeps it pixel-stable while just the content
    // area shows the loading state.
    return (
      <div className="sc-layout" data-yagu-id="panel-project-home">
        <div className="sc-topbar" data-yagu-id="panel-catalogue-header">
          {/* FIX503.2.11: shown for the local app too, same as the main
              (post-load) header below. */}
          {isLocalApp && <ShowAsSelector showAs={showAs} onShowAsChange={setShowAs} />}
          {!isLocalApp && (
            <ProjectHeaderLeft
              projectName={initialProjectName}
              onNavigateHome={() => onNavigateHome?.()}
              currentView={currentView}
              onSwitchView={onSwitchView}
              ratingEnabled={initialRatingEnabled}
              isRegisteredRater={initialIsRegisteredRater}
              sharedTables={initialSharedTables}
              showAs={showAs}
              onShowAsChange={setShowAs}
            />
          )}
          <span className="sc-topbar-spacer" />
          {!isLocalApp && <ProjectHeaderRight />}
        </div>
        {/* Not .sc-loading -- that forces min-height: 100vh, meant for a
            full-page state with no header above it. Reuses
            .sc-my-ratings-content's flex:1 (fills what's left below the
            topbar) instead. */}
        <div className="sc-my-ratings-content sc-catalogue-loading">{tt('Loading…')}</div>
      </div>
    );
  }

  const currentImage = images[currentImageIdx];

  // FIX525.4.9: when the image has no user-defined caption, fall back to
  // the first matching rule from <setup-table-caption-rules>
  // (FIX512.2.2 / FIX512.4.2 / FIX512.4.3). Rules are evaluated against
  // the ITEM's category/shape properties (<setup-category-property> /
  // <setup-shape-property> are item-level, FIX506.2.5/.2.6), not the
  // image, same as every other Setup-driven per-item computation here.
  const categoryPropertyForCaption = properties.find(
    (p) => p.id === viewSetup.item_filters?.category_property_id,
  ) ?? null;
  const shapePropertyForCaption = properties.find(
    (p) => p.id === viewSetup.item_filters?.shape_property_id,
  ) ?? null;
  const selectedFolderForCaption = (data?.folders || []).find((f) => f.id === selectedFolderId) ?? null;
  const effectiveImageCaption = currentImage?.caption || (
    selectedFolderForCaption
      ? computeImageCaption(
          viewSetup.img_caption_rules,
          selectedFolderForCaption,
          categoryPropertyForCaption,
          shapePropertyForCaption,
          propertiesByLabel,
        )
      : null
  );
  // FIX525.2.2 (updated): caption font size comes from
  // <setup-img-caption-height> (FIX512.2.1) when set; undefined leaves
  // .sc-viewer-caption's existing 1rem CSS default (no value stored yet
  // for a project that hasn't visited the new Setup field).
  const captionFontStyle = viewSetup.img_caption_height
    ? { fontSize: `${viewSetup.img_caption_height}px` }
    : undefined;

  // FIX511.4.4: the Item Gallery panel's thumbnail caption ({1} below the
  // thumbnail) uses a matching 'Thumbnail'-targeted rule instead of the
  // Item Ref when one exists for this item -- same category/shape inputs
  // as effectiveImageCaption above, just the other target and no manual-
  // caption-first fallback (there's no per-image manual caption concept in
  // the gallery grid, only the item-level Ref it substitutes for).
  const thumbnailCaptionFor = (folder) =>
    computeImageCaption(
      viewSetup.img_caption_rules,
      folder,
      categoryPropertyForCaption,
      shapePropertyForCaption,
      propertiesByLabel,
      'Thumbnail',
    );

  // FIX374.1: dropdown of all defined Groupings. Labelled by the
  // Grouping Name (FIX373.2.1.1); falls back to the property label
  // for legacy entries that were migrated from the pre-FIX373-update
  // shape and never got a user-entered name.
  // FIX374.2.1.1: no label before the dropdown.
  // SC 261206-540: 'Show all' is the default value, when no group has
  // 'Default' checked.
  const groupSelector =
    groups.length > 0 ? (
      <div className="sc-group-selector">
        <select
          value={activeGroupId ?? ''}
          onChange={(e) => {
            setActiveGroupId(e.target.value || null);
            setBucketSelection(null);
          }}
        >
          <option value="">{tt('Show all')}</option>
          {groups.map((g) => {
            const fallback =
              g.property_id === 'img'
                ? 'Img'
                : properties.find((pp) => pp.id === g.property_id)?.label
                  ?? `Property ${g.property_id}`;
            const label = (g.name && g.name.trim()) || fallback;
            return (
              <option key={g.id} value={g.id}>
                {label}
              </option>
            );
          })}
        </select>
      </div>
    ) : null;

  // SC 261206-1178 / SC 261218-19 / SC 261218-20: Show item page = click a thumbnail.
  // FIX511.3.1 (updated): same multi-select mechanics as a <panel-item-list>
  // row click (FIX510.2.1.11 ctrl/shift/plain) -- no longer also forces the
  // Details tab active; whichever of <panel-item-details>/<panel-item-img-
  // list> was already showing stays as it was.
  const handleGalleryImageClick = (e, folder) => {
    userPickedRef.current = true; // FIX404: stop re-applying the URL item
    if (e.shiftKey && itemSelectAnchorRef.current != null) {
      selectRange(displayedFolders, itemSelectAnchorRef.current, folder.id);
    } else if (e.ctrlKey || e.metaKey) {
      toggleSelected(folder.id);
      itemSelectAnchorRef.current = folder.id;
    } else {
      selectOnly(folder.id);
      itemSelectAnchorRef.current = folder.id;
    }
  };

  const renderHeaderCell = (col) => {
    const key = columnKey(col);
    const label = columnHeaderLabel(col);
    return (
      <th
        key={key}
        style={widthCss(col.width) ? { width: widthCss(col.width) } : undefined}
        onClick={(e) => handleHeaderClick(key, e.ctrlKey || e.metaKey)}
        title={
          // SC 261206-1380: tooltip of the zoom factor column.
          col.type === 'img_zoom'
            ? tt('Max zoom factor of all the item images based on {w}×{h}', { w: REFERENCE_VIEWPORT.w, h: REFERENCE_VIEWPORT.h })
            : tt('Click to sort. Ctrl-click to add a secondary sort key.')
        }
      >
        {label}
        <span className="sc-sort-arrow"> {sortIndicator(key)}</span>
      </th>
    );
  };

  // FIX510.2.1.1.2 / SC 261206-1138 / <property-short-name>: Showcase column headers use the
  // property's short name when defined; fall back to the full name otherwise.
  const columnHeaderLabel = (col) => {
    // FIX510.5.4: _hash marks the fallback # column — always '#', never the renamed label.
    if (col.type === 'folder_name') return col._hash ? '#' : folderColumnName;
    if (col.type === 'img') return 'Img';
    if (col.type === 'img_size') return tt('Img size'); // FIX504.2.1.2.2.4
    if (col.type === 'img_zoom') return tt('Img zoom factor'); // FIX504.2.1.2.2.5
    if (col.type === 'my_rating') return tt('My Rating'); // FIX352.3.4.5
    const prop = properties.find((p) => p.id === col.property_id);
    if (!prop) return tt('(missing)');
    return (prop.short_label && prop.short_label.trim()) || prop.label;
  };

  const renderFilterCell = (col) => {
    const key = columnKey(col);
    const label = columnHeaderLabel(col);
    return (
      <th key={key}>
        <input
          type="text"
          className="sc-filter-input"
          value={filters[key] ?? ''}
          onChange={(e) => setFilter(key, e.target.value)}
          placeholder={tt('filter…')}
          aria-label={tt('Filter {label}', { label })}
        />
      </th>
    );
  };

  const renderBodyCell = (folder, col) => {
    const key = columnKey(col);
    const cellStyle = {};
    const w = widthCss(col.width);
    if (w) cellStyle.width = w;
    if (col.wrap) cellStyle.whiteSpace = 'normal';
    if (col.type === 'folder_name') {
      // FIX630.1: local-app only — an item with any pending (non-blank-
      // status) image, Added, Removed, Moved or Changed (not just Added),
      // requires a Publish, flagged right in the list, no need to open it.
      // Red text rather than a suffix: the Ref column is too narrow for
      // extra words. Gated on isLocalApp per FIX630's own scoping, though
      // imagesByFolderRef is only ever populated with staged rows locally
      // anyway (online edits save immediately, no staging).
      //
      // FIX680.1.1.3: reuses this same red-Ref styling rather than a
      // separate marker — while in off-line/local mode every item in the
      // list is, by construction, not-published (getShowcase's local-mode
      // fallback only ever returns locally-discovered items, never a real
      // published one), so it's unconditionally true for every row there,
      // on top of the ordinary per-item pending-image check.
      // FIX658.2.1.1: a public item staged for deletion reuses this same
      // not-yet-published red styling, plus a strike-through so 'crossed
      // out' reads as its own state rather than just another pending edit.
      // FIX655.2 / FIX655.4 <file-flag-new-item>: a just-added item is
      // eligible for Publish the moment it exists, even with zero images —
      // the per-image status check below can't see that, since there's
      // nothing in imagesByFolderRef yet. Driven by the explicit pendingNew
      // flag, not the id shape — in off-line mode every folder has a
      // synthetic string id regardless of what it actually is (see
      // backendLocal.js's buildLocalFolders), so that alone can't tell a
      // genuinely new item apart from a plain or removed one.
      // FIX657.4 <file-flag-chged-item-ref>: a real item mid-rename
      // (originalRef set by confirmChangeItemRef / restored on load above) is
      // just as not-yet-published as a new or removed item.
      const needsPublish = isLocalApp && (
        folder.pendingRemoval ||
        folder.pendingNew ||
        folder.originalRef != null ||
        isLocalModeActive() ||
        (imagesByFolderRef.current[folder.id] || []).some((im) => im.added || im.chged || im.moved || im.deleted)
      );
      // FIX655.4: added items show '{ref}+'. FIX657.4: renamed items show
      // '{ref}!'. Suffix, not a separate marker — the Ref column is too
      // narrow for extra words (FIX630.1's same reasoning for using red
      // text over a suffix there — this is the one place a single
      // character still fits).
      let suffix = '';
      if (folder.pendingNew) suffix = '+';
      else if (folder.originalRef != null) suffix = '!';
      return (
        <td key={key} className="sc-td-name" style={cellStyle}>
          <span style={needsPublish ? {
            color: '#dc2626',
            textDecoration: folder.pendingRemoval ? 'line-through' : undefined,
          } : undefined}
          >
            {folder.name}{suffix}
          </span>
        </td>
      );
    }
    if (col.type === 'img') {
      return (
        <td key={key} className="sc-td-img" style={cellStyle}>
          {folder.main_image_url ? 'x' : ''}
        </td>
      );
    }
    // FIX504.2.1.2.2.4 <Image size>
    if (col.type === 'img_size') {
      return (
        <td key={key} className="sc-td-img-size" style={cellStyle}>
          {formatImageSize(folder.image_bytes)}
        </td>
      );
    }
    // FIX504.2.1.2.2.5 <Img zoom factor>: stored item Zoom Factor.
    if (col.type === 'img_zoom') {
      return (
        <td key={key} className="sc-td-img-size" style={cellStyle}>
          {folder.zoom_factor == null ? '' : folder.zoom_factor.toFixed(2)}
        </td>
      );
    }
    // FIX352.3.4.5: 'My Rating' icon — always the caller's own rating
    // (<icon-rating>'s value). FIX504.2.1.2.2.6 (deep-old): replaces the
    // old per-arbitrary-rater <user_rating> column this used to be.
    if (col.type === 'my_rating') {
      const rvId = folder.my_rating_value_id;
      const rv = rvId != null
        ? (data?.rating_setup?.values ?? []).find((v) => v.id === rvId)
        : null;
      const RatingIconComp = rv ? RATING_ICONS[rv.icon] : null;
      return (
        <td key={key} data-yagu-id="property-my-rating" style={cellStyle} title={rv?.text}>
          {RatingIconComp ? <RatingIconComp size={18} /> : '—'}
        </td>
      );
    }
    // property
    const prop = propertiesById.get(col.property_id);
    if (!prop) return <td key={key} style={cellStyle}>—</td>;
    const raw = computePropertyValue(folder, prop, propertiesByLabel);
    const display =
      raw === '' || raw == null
        ? '—'
        : formatYearValue(raw, prop.label, romanYearConverter);
    // FIX510.2.1.6: a property value with newlines renders on multiple
    // lines. Override the table's default `white-space: nowrap` (and
    // any col.wrap setting) with pre-line so the newlines survive.
    const cellStyleForDisplay =
      typeof display === 'string' && display.includes('\n')
        ? { ...cellStyle, whiteSpace: 'pre-line' }
        : cellStyle;
    return (
      <td key={key} style={cellStyleForDisplay}>
        {display}
      </td>
    );
  };

  // FIX375.1.1: run the same format checks as the import dialog on the
  // just-opened gsheet, informationally -- window.open must fire
  // synchronously from the click (a later `await` would get popup-blocked),
  // so this runs after, not before, FIX375.1.2's window.open.
  const checkOpenedGsheet = async () => {
    if (!data?.project) return;
    const res = await planFromUrl(viewSetup.properties_gsheet_url, {
      id: data.project.id,
      name: data.project.name,
      properties,
      folders: data.folders,
      deleted_property_id: deletedPropertyId,
      // FIX370.2.1.1 (updated) / FIX370.2.1.7 (updated): setup-item-key-property
      // (FIX506.2.7) and setup-import-chg-ref-col (FIX513.2.1).
      item_key_property_id: viewSetup.item_filters?.item_key_property_id ?? null,
      import_chg_ref_col: viewSetup.import_chg_ref_col || '',
    });
    if (res.errors && res.errors.length > 0) setGsheetOpenErrors(res.errors);
  };

  return (
    // FIX502 [ex-showcase-view] / FIX502.0 <view-catalogue>: reuses
    // <panel-project-home> (FIX401.0) rather than defining a separate
    // Id — same shared-container-Id pattern already used for
    // <menu-import> (FIX369.0 doesn't define a separate one for FIX656
    // either). MyRatingsView.jsx's <view-my-ratings> (FIX700.0) shares
    // it the same way.
    <div className="sc-layout" data-yagu-id="panel-project-home">
      {/* FIX503 / FIX503.0 <panel-catalogue-header> (renamed from <panel-showcase-header>): Showcase header panel.
          FIX503.2.0 (updated) left: <button-home>, <label-project-name>,
            <menu-view> (new), <label-project-title>.
          All other elements are right-aligned. FIX503.3.5(removed):
          <button-project-about> is gone from this left cluster. */}
      <div className="sc-topbar" data-yagu-id="panel-catalogue-header">
        {/* FIX650.1 / FIX650.1.2.1 / FIX651 <menu-projects>: the local
            app's entire header is this switcher + <menu-import> + the
            FIX654 <local-setup-menu> below — no Home/Title/Columns/
            Grouping/website-Admin/website-Setup/sign-out, matching the
            (updated) FIX650.1 mockup's 'Projects Import Setup' row. */}
        {isLocalApp && (
          <div className="sc-menu" data-yagu-id="menu-projects" ref={projectsMenuRef}>
            <button
              type="button"
              className="sc-menu-trigger"
              onClick={() => setProjectsMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={projectsMenuOpen}
            >{tt('Projects ▾')}</button>
            {projectsMenuOpen && (
              <ul className="sc-menu-items" role="menu">
                {allProjects.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProjectsMenuOpen(false);
                        navigate(`/${p.official_slug || projectSlug(p.name)}`);
                      }}
                    >
                      {p.name}
                    </button>
                  </li>
                ))}
                {/* FIX653.2: 'Create new project' at the end of the list. */}
                <li>
                  <button
                    type="button"
                    role="menuitem"
                    data-yagu-id="cmd-create-new-project"
                    onClick={() => setCreateProjectPopup({ name: '', error: null, busy: false })}
                  >{tt('Create new project')}</button>
                </li>
              </ul>
            )}
          </div>
        )}
        {/* FIX503.2.11: part of the Catalogue view generally (not
            specific to the online-only header it happens to otherwise
            live inside via ProjectHeaderLeft) -- the local app shows it
            too, even though it skips the rest of that header (Home/
            Title/View menu, per FIX650.1). */}
        {isLocalApp && <ShowAsSelector showAs={showAs} onShowAsChange={setShowAs} />}
        {!isLocalApp && (
          <>
            {/* FIX503.2.1/.2/.10 + FIX503.3.1/.3.6/.3.7 <button-home> +
                <label-project-name> + <menu-view>: shared with the My
                ratings header (FIX701.2.1/.2.2/.2.3) — see
                ProjectHeader.jsx. FIX503.3.5(removed): the old
                <button-project-about> that used to sit here is gone. */}
            <ProjectHeaderLeft
              projectName={data.project?.name}
              onNavigateHome={() => onNavigateHome?.()}
              currentView={currentView}
              onSwitchView={onSwitchView}
              ratingEnabled={!!data?.rating_setup?.enabled}
              isRegisteredRater={isRegisteredRater}
              sharedTables={data.project?.shared_tables}
              showAs={showAs}
              onShowAsChange={setShowAs}
            />
            {/* FIX503.2.13 + FIX503.2.13.0 + FIX503.2.20.1 + FIX503.4.4
                <label-project-title>: decorative label rendered in the
                left cluster after the View menu. Long text on PC
                viewports, short text on smartphone (matched against
                min/max-width: 600px). When a project only has one of
                the two, that one is shown on both — keeps existing
                single-title projects working. */}
            {(() => {
              const longTxt = (data.project?.title_long_text || '').trim();
              const shortTxt = (data.project?.title_short_text || '').trim();
              const picked = isSmallScreen
                ? (shortTxt || longTxt)
                : (longTxt || shortTxt);
              if (!picked) return null;
              return (
                <span
                  className="sc-project-title-deco"
                  data-yagu-id="label-project-title"
                  style={{
                    fontSize: data.project.title_size
                      ? `${data.project.title_size}px`
                      : undefined,
                    color: data.project.title_colour || undefined,
                    fontWeight: data.project.title_is_bold ? 700 : 400,
                  }}
                >
                  {/* FIX352.3.4.4: '{icon-contact}' placeholders are
                      substituted by the inline envelope icon. */}
                  <RichText text={picked} />
                </span>
              );
            })()}
            {/* FIX503.2.20: spacer pushes the rest of the header to the
                right edge. */}
            <span className="sc-topbar-spacer" />
            {/* FIX503.2.3 + FIX503.2.3.0 + FIX503.3.2 + FIX300.3.10.3.2
                <button-columns>: opens the standalone
                <panel-showcase-view-setup> popup. Gated on
                <role-layout-mngr> (admin-exempt). */}
            {isLayoutMngr && (
              <button
                type="button"
                className="sc-menu-trigger"
                data-yagu-id="button-columns"
                onClick={() => setShowColumns(true)}
              >{tt('Columns')}</button>
            )}
            {/* FIX503.2.4 + FIX503.2.4.0 + FIX503.3.3 + FIX300.3.10.3.2
                <button-item-grouping>: opens <panel-item-grouping-setup> in a
                layer popup, gated on <role-layout-mngr>. */}
            {isLayoutMngr && (
              <button
                type="button"
                className="sc-menu-trigger"
                data-yagu-id="button-item-grouping"
                onClick={() => setShowGrouping(true)}
              >{tt('Grouping')}</button>
            )}
          </>
        )}
        {/* FIX503.2.5 + FIX503.4.1.1 / FIX369 / FIX369.0 <menu-import>:
            Website: admin- or project-manager-only (FIX503.4.1). FIX369.1's
            order now branches on whether <setup-properties-gsheet> is set —
            FIX369.1.1 (set): Open / Import properties gsheet / Import
            images, then <cmd-set-properties-gsheet> in an 'Other…' flyout.
            FIX369.1.2 (not set): <cmd-set-properties-gsheet> / Import
            images only. Local app: always shown (login/admin-gating dropped
            there), but per FIX656 this is now the 'Commands' menu instead —
            top level <cmd-add-item>, <cmd-delete-item>,
            <cmd-publish-all-changes>, plus its own unrelated 'Other…' group
            holding <cmd-capture-cam-img>, <cmd-change-item-ref>,
            <cmd-undelete-item>, <cmd-reset-item>, <cmd-publish-selection> —
            same shared container Id as the website's Import menu (FIX369.0
            doesn't define a separate one for FIX656), the Import options
            stay website-only either way. */}
        {(isLocalApp || isAdminOrManager) && (
          <div className="sc-menu" data-yagu-id="menu-import" ref={menuRef}>
            <button
              type="button"
              className="sc-menu-trigger"
              onClick={() => { setMenuOpen((v) => !v); setOtherCommandsOpen(false); }}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              {isLocalApp ? tt('Commands ▾') : tt('Import ▾')}
            </button>
            {menuOpen && (
              <ul className="sc-menu-items" role="menu">
                {!isLocalApp && (
                  <>
                    {viewSetup.properties_gsheet_url ? (
                      <>
                        {/* FIX369.1.1: <setup-properties-gsheet> is set --
                            Open, Import properties gsheet, Import images,
                            in that order, then <cmd-set-properties-gsheet>
                            tucked into 'Other…' ('other/' in the spec's
                            list). */}
                        {/* FIX375 <cmd-open-properties-gsheet>: opens the
                            gsheet stored at <setup-properties-gsheet>
                            (FIX508.2.5) in a new tab (FIX375.1.2), and
                            runs format checks alongside for information
                            (FIX375.1.1). */}
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-open-properties-gsheet"
                            onClick={() => {
                              setMenuOpen(false);
                              window.open(viewSetup.properties_gsheet_url, '_blank', 'noopener');
                              checkOpenedGsheet();
                            }}
                          >{tt('Open properties gsheet')}</button>
                        </li>
                        {/* FIX370.3 <cmd-import-properties-gsheet>: opens
                            the Google Sheet import dialog (FIX370). Id
                            renamed from <cmd-import-google-sheet>
                            (FIX370.0). */}
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-import-properties-gsheet"
                            onClick={() => { setMenuOpen(false); setImportOpen(true); }}
                          >{tt('Import properties gsheet')}</button>
                        </li>
                        {/* FIX371.2 <cmd-import-harddisk-img>. */}
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-import-harddisk-img"
                            onClick={() => { setMenuOpen(false); setImportImagesOpen(true); }}
                          >{tt('Import images')}</button>
                        </li>
                        {/* FIX369.1.1 'other/<cmd-set-properties-gsheet>':
                            same nested flyout submenu mechanism as
                            FIX656's local-app 'Other…' below, reused here
                            for the website's Import menu. */}
                        <li className="sc-submenu-parent">
                          <button
                            type="button"
                            role="menuitem"
                            aria-haspopup="menu"
                            aria-expanded={otherCommandsOpen}
                            onClick={(e) => { e.stopPropagation(); setOtherCommandsOpen((v) => !v); }}
                          >{tt('Other… ▸')}</button>
                          {otherCommandsOpen && (
                            <ul className="sc-menu-items sc-submenu" role="menu">
                              <li>
                                <button
                                  type="button"
                                  role="menuitem"
                                  data-yagu-id="cmd-set-properties-gsheet"
                                  onClick={() => {
                                    setMenuOpen(false);
                                    setOtherCommandsOpen(false);
                                    setSetGsheetPopup({ initialUrl: viewSetup.properties_gsheet_url || '' });
                                  }}
                                >{tt('Set properties gsheet')}</button>
                              </li>
                            </ul>
                          )}
                        </li>
                      </>
                    ) : (
                      <>
                        {/* FIX369.1.2: <setup-properties-gsheet> is NOT
                            set -- <cmd-set-properties-gsheet> then Import
                            images only. Open / Import properties gsheet
                            don't appear at all with no url to act on. */}
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-set-properties-gsheet"
                            onClick={() => { setMenuOpen(false); setSetGsheetPopup({ initialUrl: '' }); }}
                          >{tt('Set properties gsheet')}</button>
                        </li>
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-import-harddisk-img"
                            onClick={() => { setMenuOpen(false); setImportImagesOpen(true); }}
                          >{tt('Import images')}</button>
                        </li>
                      </>
                    )}
                  </>
                )}
                {/* FIX655 <cmd-add-item>: local-app only, works both online
                    and off-line (FIX655.1 branches internally). Label 'Add
                    item' (was '+ Item'). */}
                {isLocalApp && (
                  <li>
                    <button
                      type="button"
                      role="menuitem"
                      data-yagu-id="cmd-add-item"
                      onClick={() => { setMenuOpen(false); handleAddItemClick(); }}
                    >{tt('Add item')}</button>
                  </li>
                )}
                {/* FIX658 <cmd-delete-item>: enabled only when 1+ items
                    selected. */}
                {isLocalApp && (
                  <li>
                    <button
                      type="button"
                      role="menuitem"
                      data-yagu-id="cmd-delete-item"
                      disabled={selectedFolderIds.length === 0}
                      onClick={() => { setMenuOpen(false); setDeleteItemPopup(true); }}
                    >{tt('Delete item')}</button>
                  </li>
                )}
                {/* FIX656 <cmd-publish-all-changes> / FIX652 [ex-FIX375]:
                    local-app only. */}
                {isLocalApp && (
                  <li>
                    <button
                      type="button"
                      role="menuitem"
                      data-yagu-id="cmd-publish-all-changes"
                      onClick={() => { setMenuOpen(false); handleOpenCrossPublish(); }}
                      disabled={isLocalModeActive()}
                      title={isLocalModeActive() ? tt('Unavailable while offline') : undefined}
                    >{tt('Publish all')}</button>
                  </li>
                )}
                {/* FIX656 'Other…': a true nested flyout submenu (not an
                    inline expand) holding the Commands menu's less-frequent
                    items. Both this <li> and the flyout live inside the
                    same outer menuRef div, so a click anywhere in the
                    flyout is still "inside" the top-level menu for the
                    outside-click-close handler below. */}
                {isLocalApp && (
                  <li className="sc-submenu-parent">
                    <button
                      type="button"
                      role="menuitem"
                      aria-haspopup="menu"
                      aria-expanded={otherCommandsOpen}
                      onClick={(e) => { e.stopPropagation(); setOtherCommandsOpen((v) => !v); }}
                    >{tt('Other… ▸')}</button>
                    {otherCommandsOpen && (
                      <ul className="sc-menu-items sc-submenu" role="menu">
                        {/* FIX656 <cmd-capture-cam-img> / FIX653.1 /
                            FIX653.2 (camera icon + text 'Camera capture').
                            Id realigned to <cmd-capture-cam-img> (was
                            <cmd-capture-live-img>, FIX650.1.2.2's now-
                            superseded literal text) to match FIX656's
                            listing and FIX653.0's own Id for this same
                            command. */}
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-capture-cam-img"
                            onClick={() => { setMenuOpen(false); handleToggleCameraCapture(); }}
                          >
                            {cameraCaptureActive ? '✓ ' : ''}
                            <IconCamera size={16} style={{ verticalAlign: '-0.2em', marginRight: '0.35em' }} />{tt('Camera capture')}</button>
                        </li>
                        {/* FIX657 <cmd-change-item-ref>: enabled only when
                            1+ items selected (FIX657.1). FIX657.2: prefill
                            with the current ref of the first selected
                            item. */}
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-change-item-ref"
                            disabled={selectedFolderIds.length === 0}
                            onClick={() => {
                              setMenuOpen(false);
                              const firstRef = (data?.folders || []).find((f) => f.id === selectedFolderIds[0])?.name || '';
                              setChangeItemRefPopup({ value: firstRef, error: null });
                            }}
                          >{tt('Change item ref')}</button>
                        </li>
                        {/* FIX661 <cmd-undelete-item> / FIX670.10.10 /
                            FIX658.2 (this block's own Enabling entry,
                            mis-numbered in the requirements file — see the
                            comment on handleUndeleteItems above): enabled
                            only when the selection has at least 1 item
                            currently staged to-be-deleted. FIX658.3.1: opens
                            the confirmation popup rather than applying
                            immediately. */}
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-undelete-item"
                            disabled={!selectedFolderIds.some((id) => (data?.folders || []).find((f) => f.id === id)?.pendingRemoval)}
                            onClick={() => { setMenuOpen(false); setUndeleteItemPopup(true); }}
                          >{tt('Undelete item')}</button>
                        </li>
                        {/* FIX659 <cmd-reset-item> / FIX670.10.11: FIX659.2
                            (updated) — visible only in on-line mode, and
                            enabled when the selection has at least 1
                            unpublished public item (was: every selected
                            item must be staged). FIX659.3.1: opens the
                            confirmation popup rather than applying
                            immediately. */}
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-reset-item"
                            disabled={
                              isLocalModeActive()
                              || !selectedFolderIds.some((id) => isUnpublishedPublicItem((data?.folders || []).find((f) => f.id === id)))
                            }
                            title={isLocalModeActive() ? tt('Unavailable while offline') : undefined}
                            onClick={() => { setMenuOpen(false); setResetItemPopup(true); }}
                          >{tt('Reset item')}</button>
                        </li>
                        {/* FIX660 <cmd-publish-selection>: enabled only
                            when 1+ of the selected items is staged
                            (FIX660.2). */}
                        <li>
                          <button
                            type="button"
                            role="menuitem"
                            data-yagu-id="cmd-publish-selection"
                            onClick={() => { setMenuOpen(false); handleOpenPublishSelection(); }}
                            disabled={
                              isLocalModeActive()
                              || !selectedFolderIds.some((id) => isItemStaged((data?.folders || []).find((f) => f.id === id)))
                            }
                            title={isLocalModeActive() ? tt('Unavailable while offline') : undefined}
                          >{tt('Publish selection')}</button>
                        </li>
                      </ul>
                    )}
                  </li>
                )}
              </ul>
            )}
          </div>
        )}
        {/* FIX650.1 (updated) / FIX654 <local-setup-menu>: local-app-only
            Setup menu, wheel icon trigger (matching the website's existing
            ⚙ <button-setup> convention) — third menu in the mockup's
            'Projects Import Setup' row. Just two On/Off options
            (FIX654.1, FIX654.2); unrelated to the website's admin
            <button-setup> (property/columns SetupPanel). */}
        {isLocalApp && (
          <div className="sc-menu" data-yagu-id="local-setup-menu" ref={setupMenuRef}>
            <button
              type="button"
              className="sc-menu-trigger"
              onClick={() => setSetupMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={setupMenuOpen}
              aria-label={tt('Setup')}
              title={tt('Setup')}
            >
              ⚙
            </button>
            {setupMenuOpen && (
              <ul className="sc-menu-items" role="menu">
                {/* FIX654.1 <cmd-stay-in-edition> */}
                <li>
                  <button
                    type="button"
                    role="menuitem"
                    data-yagu-id="cmd-stay-in-edition"
                    onClick={() => { setSetupMenuOpen(false); toggleStayInEdition(); }}
                  >
                    {stayInEdition ? '✓ ' : ''}{tt('Stay in edition')}</button>
                </li>
                {/* FIX654.2 <cmd-hide-sections> */}
                <li>
                  <button
                    type="button"
                    role="menuitem"
                    data-yagu-id="cmd-hide-sections"
                    onClick={() => { setSetupMenuOpen(false); toggleHideSections(); }}
                  >
                    {hideSections ? '✓ ' : ''}{tt('Hide Section & Caption')}</button>
                </li>
              </ul>
            )}
          </div>
        )}
        {/* FIX653.3: flashing camera icon shown at the top of the app while
            Camera capture is on — flashes red (distinct from FIX620.3.4's
            yellow flash on <button-auto-insert-img>). */}
        {isLocalApp && cameraCaptureActive && (
          <span
            className="sc-flash-red"
            title={tt('Camera capture active')}
            aria-label={tt('Camera capture active')}
          >
            <IconCamera size={20} />
          </span>
        )}
        {!isLocalApp && (
          <>
            {/* FIX503.2.7 + FIX503.4.1 (.4.1.4) <menu-admin>: admin- or
                project-manager-only, alongside the other admin affordances.
                Reuses the same component instantiated on the App home page
                (FIX410.4.1 / FIX410.4.2). FIX650: dropped entirely for the
                local app — no admin menu there. */}
            {isAdminOrManager && <AdminMenu projectId={data.project?.id ?? null} />}
            {/* FIX503.2.6 + FIX503.2.6.0 + FIX503.2.6.1 + FIX300.3.10.6.2
                <button-setup>: Setup icon button, gated on
                <role-setup-mngr> (admin-exempt). Opens the tabbed general
                panel (property list + file-explorer settings, plus the
                Showcase tab as a convenience). */}
            {isSetupMngr && (
              <button
                type="button"
                className="sc-setup-btn"
                data-yagu-id="button-setup"
                onClick={() => setShowSetup(true)}
                aria-label={tt('Open setup')}
                title={tt('Setup')}
              >
                ⚙
              </button>
            )}
            {/* FIX503.2.11(removed) <button-contact-admin>: gone from
                the header (see the removal note further down near
                where its popup used to render). */}
            {/* FIX503.2.9/.2.8 {user} + <button-sign-out>: shared with
                the My ratings header (FIX701.2.9/.2.8) — see
                ProjectHeader.jsx. FIX650: local app has no sign-in
                concept, hence this whole block staying inside
                !isLocalApp. */}
            <ProjectHeaderRight />
          </>
        )}
      </div>
      <div
        className="sc-main"
        ref={mainRef}
        style={{
          // FIX374.2.5 [ex-FIX372.6.2.5]: the Item Grouping panel always fits its listed
          // values — CSS grid's max-content resizes automatically as the
          // bucket list changes (new group picked, default group applied).
          gridTemplateColumns: activeGroup
            ? `max-content ${listWidth}px 6px 1fr`
            : `${listWidth}px 6px 1fr`,
        }}
      >
        {/* FIX374.2.0 [ex-FIX372.6.2.0]: the group dropdown is at the top-left of the side
            panel when one is shown, otherwise at the top-left of the item
            table. Rendered once via groupSelector and placed in the right
            parent below. */}
        {activeGroup && (() => {
          // FIX374.2.9 [ex-FIX372.6.2.9]: when the active group uses a segment (integer or
          // text range), each pill gets a tint along a gradient so consecutive
          // segments are visually distinguished. Exact-value groups keep the
          // flat pill background. The 'No value' and 'All' buckets are never
          // tinted.
          const isSegmentMode =
            activeParsed &&
            (activeParsed.type === 'integer' || activeParsed.type === 'text');
          // FIX374.2.10 [ex-FIX372.6.2.10]: 'All ({n-of-items})' pill at the top of the list
          // clears the bucket filter so every item in the current group is
          // displayed.
          // SC 261206-565: number of items, not the sum of the value counts
          // (an item with a range of values is counted in several values).
          const ALL_KEY = '__all__';
          const totalCount = liveFolders.length;
          const displayBuckets =
            bucketList.length === 0
              ? []
              : [
                  { key: ALL_KEY, label: 'All', count: totalCount },
                  ...bucketRows.map((r) => (r.buckets
                    ? { key: `word:${r.wordKey}`, label: r.word, count: r.count, keys: r.keys }
                    : { ...r.bucket, keys: [r.bucket.key], indented: r.indented })),
                ];
          const orderedKeys = bucketRows.filter((r) => r.bucket).map((r) => r.bucket.key);
          const hasWords = bucketRows.some((r) => r.buckets);
          const segCount = bucketList.filter((b) => b.key !== NO_VALUE_KEY).length;
          let segIdx = 0;
          return (
            <section className="sc-groups-panel">
              {groupSelector}
              <ul className={`sc-buckets${isSegmentMode ? ' segment-mode' : ''}${hasWords ? ' has-words' : ''}`}>
                {displayBuckets.map((b) => {
                  const isAll = b.key === ALL_KEY;
                  const isNoValue = b.key === NO_VALUE_KEY;
                  let style;
                  if (isSegmentMode && !isNoValue && !isAll) {
                    const t = segCount > 1 ? segIdx / (segCount - 1) : 0;
                    segIdx += 1;
                    // HSL hue sweep from navy-blue to teal, fixed saturation
                    // and dark lightness matching --color-bg-lighter (#0f3460).
                    style = { background: `hsl(${214 - t * 40}, 65%, 22%)` };
                  }
                  const selected = isAll
                    ? activeBucketKeys == null
                    : !!activeBucketKeys && b.keys.every((k) => activeBucketKeys.has(k));
                  // FIX374.2.4: 'No value' pill rendered in italic so
                  // it reads as a meta-bucket, distinct from real values.
                  const cls = [
                    selected ? 'selected' : '',
                    isNoValue ? 'novalue' : '',
                    b.indented ? 'indented' : '',
                  ].filter(Boolean).join(' ');
                  // FIX373.5.1: "Values are rating icons" — for the 'My
                  // basket' group, render the coloured RATING_ICONS glyph
                  // for the rating value this bucket's key (its id) names,
                  // instead of the raw id string.
                  let bucketContent = b.label;
                  if (activeGroup?.property_id === 'rating' && !isAll && !isNoValue) {
                    const rv = (data?.rating_setup?.values ?? []).find((v) => String(v.id) === b.key);
                    const RatingIconComp = rv ? RATING_ICONS[rv.icon] : null;
                    if (RatingIconComp) bucketContent = <RatingIconComp size={16} />;
                  }
                  return (
                    <li
                      key={b.key}
                      className={cls}
                      style={style}
                      // SC 261226-1a: Shift-click must not select the text.
                      onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
                      onClick={(e) => {
                        if (isAll) { setBucketSelection(null); return; }
                        const mods = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
                        setBucketSelection((sel) =>
                          clickValues(sel, b.keys, orderedKeys, mods));
                      }}
                    >
                      {bucketContent} <span className="sc-bucket-count">({b.count})</span>
                    </li>
                  );
                })}
                {bucketList.length === 0 && (
                  <li className="sc-buckets-empty">{tt('(no matching values)')}</li>
                )}
              </ul>
            </section>
          );
        })()}
        {/* FIX502.2.0: <panel-item-list> and <panel-item-gallery> share
            this one middle slot, toggled by <select-catalogue-show-as>
            (FIX503.2.11) -- never both at once. groupSelector stays
            nested inside whichever section is showing (not a grid sibling
            of its own -- .sc-main's gridTemplateColumns only accounts for
            the groups-panel/list-or-gallery/splitter/viewer children). */}
        {showAs === 'gallery' ? (
          /* FIX511 <panel-item-gallery>: first image of every item in
             <panel-item-list>'s exact same filtered/grouped set
             (displayedFolders), as a checked-pattern grid instead of table
             rows (FIX511.3.3). */
          <section className="sc-gallery-panel" data-yagu-id="panel-item-gallery">
            {/* <ddown-property-selector> must look and sit exactly like
                <panel-item-grouping>'s own dropdown (groupSelector, reusing
                its sc-group-selector class/ghost-placeholder styling) and
                stay level with it -- when groupSelector is inline (no
                active group) they share this one flush toolbar row, side
                by side; when it moves out to the separate groups sidebar
                (FIX374.2.1's "top left of the side panel"), this row is
                still the first thing in the gallery panel, flush with the
                sidebar's own flush-top row (panel padding-top removed
                below), so both stay level even though they're not
                touching. FIX511.2.1 / FIX511.2.1.0 <ddown-property-
                selector>: property selector for the strip-by-value layout
                below (FIX511.2.0.2) -- 'no sorting' (FIX511.2.0.1) is one
                flat strip, same as galleryStrips' own null-property case.
                FIX511.3.4: selecting a property here is what drives
                galleryStrips -- no separate wiring needed, its useMemo
                already keys off this state. */}
            <div className="sc-gallery-toolbar">
              {groups.length > 0 && !activeGroup && groupSelector}
              <div className="sc-group-selector">
                <select
                  data-yagu-id="ddown-property-selector"
                  className={galleryPropertyId == null ? 'is-placeholder' : ''}
                  value={galleryPropertyId ?? ''}
                  // Bug fix (FIX511.3.4): a <select>'s e.target.value is
                  // always a string, but propertiesById is keyed by p.id
                  // (a plain integer from the DB) -- Map.get("5") never
                  // matches key 5, so galleryStrips' `prop` lookup silently
                  // missed for every property, dumping every item into the
                  // '(no value)' strip regardless of which property was
                  // picked. Coerce back to a number here so it matches --
                  // except the synthetic 'my_rating' id (FIX352.3.4.5.1),
                  // which stays a string, same as galleryStrips expects.
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (!raw) return setGalleryPropertyId(null);
                    setGalleryPropertyId(raw === 'my_rating' ? raw : Number(raw));
                  }}
                >
                  <option value="">{tt('No sorting')}</option>
                  {/* FIX352.3.4.5.1: 'My Rating' is added to/removed from
                      this selector the same way it is from the Columns
                      picker -- present only while the caller is a rater. */}
                  {isRegisteredRater && (
                    <option data-yagu-id="property-my-rating" value="my_rating">{tt('My Rating')}</option>
                  )}
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
              </div>
              {/* SC 261218-11 Filter by > Flagged items (layout SC 261206-1167);
                  SC 261218-15: by clicking the checkbox. */}
              <label className="sc-gallery-flagged-filter" data-yagu-id="filter-flagged">
                <input
                  type="checkbox"
                  checked={galleryFlaggedOnly}
                  onChange={(e) => setGalleryFlaggedOnly(e.target.checked)}
                />
                {tt('Flagged')}
              </label>
            </div>
            {/* ddown-property-selector must stay visible all the time --
                only the strips below it scroll, not the toolbar row. */}
            <div className="sc-gallery-scroll">
            {galleryStrips.map((strip) => (
              <div key={strip.key ?? '__flat__'} className="sc-gallery-strip">
                {/* FIX512.2.6 / FIX511.2.0.2: the heading (property value) is
                    panel-wide in a contrasted background, with pill-shaped
                    (round-rectangle) ends -- the images below keep their
                    normal background, only the label row is banded. The
                    flat no-sorting layout (FIX511.2.0.1, strip.label ==
                    null) has no heading at all, so no banding either. */}
                {strip.label != null && (
                  <div className="sc-gallery-strip-label">{strip.label}</div>
                )}
                <div className="sc-gallery-images">
                  {strip.items.map((f) => {
                    const isSelected = selectedFolderIds.includes(f.id);
                    return (
                      <div
                        key={f.id}
                        ref={f.id === selectedFolderId ? selectedRowRef : null}
                        className={`sc-gallery-cell${isSelected ? ' selected' : ''}`}
                        onClick={(e) => (strip.foreignProject
                          ? onOpenBoundItem?.(strip.foreignProject, f.name)
                          : handleGalleryImageClick(e, f))}
                      >
                        {/* FIX511.2.2 (updated): the thumbnail of the item's
                            main image, or its first when no main is set --
                            main_image_url/_thumb_url already resolve that
                            (backend: order by is_main desc, sort_order, id),
                            unchanged by this update. FIX511.4.1: the
                            thumbnail itself (FIX371.6.2.1 / FIX670.20.4), or
                            a black frame with white italic 'No image' when
                            there's no image at all (delta from this update).
                            Falls back to the full image on load error -- an
                            item published or imported before thumbnails
                            existed has none. */}
                        {f.main_image_url ? (
                          // sc-gallery-thumb's spinner is a plain CSS ::after
                          // behind the img (z-index) -- no load-state tracking
                          // needed, the opaque decoded image just covers it
                          // once painted, purely via stacking order.
                          <div className="sc-gallery-thumb">
                            {f.main_crop ? (
                              // SC 261206-1183: main image has a pending
                              // crop -- show it baked from the full image.
                              <EditedGalleryThumb
                                url={f.main_image_url}
                                rotation={f.main_rotation || 0}
                                crop={f.main_crop}
                                alt={f.name}
                              />
                            ) : (
                            <img
                              src={f.main_image_thumb_url || f.main_image_url}
                              alt={f.name}
                              loading="lazy"
                              // Bug fix (FIX521.5.9): main_rotation was already
                              // tracked (onMainImageChange below) but never
                              // applied to the thumbnail -- a local-app rotate
                              // (non-destructive until Flatten/Publish, see
                              // FIX611) left this thumb looking un-rotated
                              // until the image was flattened/republished.
                              // object-fit: cover inside the square thumb
                              // frame keeps a 90°-multiple rotation gap-free.
                              style={f.main_rotation ? { transform: `rotate(${f.main_rotation}deg)` } : undefined}
                              onError={(e) => {
                                if (e.target.src !== f.main_image_url) e.target.src = f.main_image_url;
                              }}
                              // SC 261218-22: side ratio > 1.3 -> show the
                              // whole longer side (contain, letterboxed)
                              // instead of the square crop.
                              onLoad={(e) => {
                                const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                                const full = w > 0 && h > 0 && Math.max(w, h) / Math.min(w, h) > 1.3;
                                e.currentTarget.parentElement?.classList.toggle('sc-thumb-full', full);
                              }}
                            />
                            )}
                            {/* FIX511.2.0.1 (updated) <action-item-flagging>:
                                red flag, top-left of the thumbnail. */}
                            {f.is_flagged && (
                              <div className="sc-gallery-flag-icon" data-yagu-id="icon-item-flag" title={f.flag_notes || tt('Flagged')}>
                                <IconFlag size={12} />
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="sc-gallery-cell-blank">
                            {tt('No image')}
                            {/* SC 261206-1284: flag shown even with no thumbnail. */}
                            {f.is_flagged && (
                              <div className="sc-gallery-flag-icon" data-yagu-id="icon-item-flag" title={f.flag_notes || tt('Flagged')}>
                                <IconFlag size={12} />
                              </div>
                            )}
                          </div>
                        )}
                        {/* FIX511.2.3 / .2.4 / .2.5: ref, my rating icon,
                            conflict icon -- one caption line. FIX511.4.4:
                            {1} is a matching Thumbnail-targeted automatic
                            caption when one is defined, else the Item Ref.
                            Bug fix: run the resolved caption through
                            renderCaptionRuns (CaptionMarkup's inline
                            variant) -- a plain string here left FIX512.4.7's
                            {/B}/{/C#rrggbb} style tags un-parsed, leaking
                            verbatim into the DOM instead of styling the text
                            (e.g. no colour tags). Uses the inline variant,
                            not <CaptionMarkup>, so the trailing icons below
                            stay on this same centred line. */}
                        <div className="sc-gallery-caption">
                          {!strip.foreignProject && thumbnailCaptionFor(f) ? renderCaptionRuns(thumbnailCaptionFor(f)) : f.name}
                          {renderFolderRatingIcon(f)}
                          {f.has_rating_conflict && (
                            <IconRatingConflict size={14} className="sc-gallery-conflict" />
                          )}
                          {renderBasketShortname(f)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            {displayedFolders.length === 0 && !boundProjects && (
              <div className="sc-empty">{tt('No items match the current filter.')}</div>
            )}
            </div>
          </section>
        ) : (
          /* FIX630.0: the local app adapts this same Id rather than
             defining its own — FIX630.1's red-Ref styling (below, in
             renderBodyCell) is the only local-app-specific behavior
             layered on top. */
          <section className="sc-list-panel" data-yagu-id="panel-item-list">
            {groups.length > 0 && !activeGroup && groupSelector}
            <table className="sc-table">
              <thead>
                <tr>{configuredColumns.map(renderHeaderCell)}</tr>
                <tr className="sc-filter-row">
                  {configuredColumns.map(renderFilterCell)}
                </tr>
              </thead>
              <tbody>
                {displayedFolders.map((f) => {
                  const isSelected = selectedFolderIds.includes(f.id);
                  const isPrimary = f.id === selectedFolderId;
                  return (
                    <tr
                      key={f.id}
                      ref={isPrimary ? selectedRowRef : null}
                      /* FIX510.5.3 / SC 261206-1161: the *first* selected row carries an
                         extra 'primary' class so the existing styling
                         (highlight + Item-Panel-target) keeps working. */
                      className={
                        [
                          isSelected ? 'selected' : '',
                          isPrimary ? 'selected-primary' : '',
                        ].filter(Boolean).join(' ')
                      }
                      onClick={(e) => {
                        // FIX510.2.1.11 / SC 261206-1135: Ctrl/Cmd-click toggles the row in the
                        // multi-selection; Shift-click selects the contiguous
                        // range from the last-clicked row; plain click resets
                        // to a single-row selection.
                        userPickedRef.current = true; // FIX404: stop re-applying the URL item
                        if (e.shiftKey && itemSelectAnchorRef.current != null) {
                          selectRange(displayedFolders, itemSelectAnchorRef.current, f.id);
                        } else if (e.ctrlKey || e.metaKey) {
                          toggleSelected(f.id);
                          itemSelectAnchorRef.current = f.id;
                        } else {
                          selectOnly(f.id);
                          itemSelectAnchorRef.current = f.id;
                        }
                      }}
                    >
                      {configuredColumns.map((col) => renderBodyCell(f, col))}
                    </tr>
                  );
                })}
                {displayedFolders.length === 0 && (
                  <tr>
                    <td colSpan={configuredColumns.length || 1} className="sc-empty">{tt('No items match the current filter.')}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        )}
        <div
          className="sc-splitter"
          onMouseDown={onSplitterDown}
          role="separator"
          aria-orientation="vertical"
          title={tt('Drag to resize')}
        />
        {/* FIX502.2.3 / FIX515.0 <panel-item>: a panel dedicated to the
            selected item -- Images (<panel-item-img-list>) + Details
            (<panel-item-details>) tabs share this one column. */}
        <section className="sc-viewer" data-yagu-id="panel-item">
          {/* FIX515.2.1 / SC 261228-2 / SC 261206-1200: tab strip switches between Images and Details.
              FIX515.2.2 + FIX515.2.2.0 + FIX515.3.2 + FIX515.4.3 / SC 261206-1207 / SC 261206-1746
              / SC 261228-13 / SC 261228-15 / SC 261228-17
              <cmd-edit-item-page>: right-aligned on the tab row, signed-in
              only, toggles edition of the current tab. FIX515.2.3 +
              FIX515.2.3.0 + FIX515.4.4 / SC 261206-1197 / SC 261206-1208
              / SC 261228-14 / SC 261228-16 <cmd-quit-edit-item-page>: same
              spot, shown instead of Edit while editionMode is on --
              mutually exclusive per FIX515.4.3/FIX515.4.4. */}
          <div className="sc-viewer-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={viewerTab === 'images'}
              className={viewerTab === 'images' ? 'active' : ''}
              onClick={() => {
                setViewerTab('images');
                setEditionMode(false);
              }}
            >{tt('Images')}</button>
            <button
              type="button"
              role="tab"
              aria-selected={viewerTab === 'details'}
              className={viewerTab === 'details' ? 'active' : ''}
              onClick={() => {
                setViewerTab('details');
                setEditionMode(false);
              }}
            >{tt('Details')}</button>
            {/* Experimental spike (uncommitted, no spec item): a Google
                Maps-style square "layers" icon button, immediately left of
                Edit/Quit. Wrapped together with Edit/Quit under one
                margin-left: auto group instead of giving the layers button
                its own auto margin -- two independent auto margins on the
                same flex line split the free space between them and open
                an unwanted gap, rather than moving as one block. Toggles
                the size-info line below the image; Space bar does the
                same (see the keydown effect above). */}
            <div style={{ display: 'flex', alignItems: 'center', marginLeft: 'auto' }}>
              {viewerTab === 'images' && !editionMode && (
                <button
                  type="button"
                  className={`sc-viewer-layers-btn${showImgSizeInfo ? ' active' : ''}`}
                  onClick={() => setShowImgSizeInfo((v) => !v)}
                  aria-pressed={showImgSizeInfo}
                  title={showImgSizeInfo ? tt('Hide image size info') : tt('Show image size info')}
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
                    <polygon points="12,3 21,9 12,15 3,9" />
                    <polyline points="6,12 12,16 18,12" />
                    <polyline points="6,15.5 12,19.5 18,15.5" />
                  </svg>
                </button>
              )}
              {/* FIX515.4.3/515.4.4 keep Edit/Quit visible to any logged-in
                  user, Images tab only -- FIX515.3.2.2: Details/Properties
                  is always read-only now (only <cmd-import-properties-
                  gsheet> changes it), so there's nothing left to edit on
                  that tab. The local app has no login process, so this
                  stays visible there regardless of profile. */}
              {/* SC 261206-1214: Edit/Quit also on the Details tab for
                  Admins/Data Managers of a flagged item, to edit Flag notes. */}
              {(viewerTab === 'images' ? (isLocalApp || !!profile)
                : (isAdminOrManager && !!(data?.folders || []).find((f) => f.id === selectedFolderId)?.is_flagged)) && (
                editionMode ? (
                  <button
                    type="button"
                    className="sc-viewer-edit-btn"
                    data-yagu-id="cmd-quit-edit-item-page"
                    onClick={() => setEditionMode(false)}
                    disabled={imagesEditPending}
                    title={tt('Quit')}
                  >{tt('Quit')}</button>
                ) : (
                  <button
                    type="button"
                    className="sc-viewer-edit-btn"
                    data-yagu-id="cmd-edit-item-page"
                    onClick={() => setEditionMode(true)}
                    title={tt('Edit')}
                  >{tt('Edit')}</button>
                )
              )}
            </div>
          </div>
          {viewerTab === 'images' ? (
            // FIX515.2.1.1 / FIX520.0 / SC 261228-5 <panel-item-img-list>: the Images
            // tab -- list of this item's images and their attributes,
            // integrating the (read-only or, in edition mode, editable)
            // img viewer itself. FIX520(deep-old) rephrase reuses this
            // same id (previously unattached to any element) rather than
            // the old, never-implemented <panel-showcase-img-viewer>.
            <div className="sc-item-img-list-wrap" data-yagu-id="panel-item-img-list">
            {
            // FIX515.3.2.1: when the user clicks <button-edit> on the Images
            // tab, swap the read-only viewer for <panel-showcase-img-list-editor>.
            editionMode ? (
              <ShowcaseImgListEditor
                images={images}
                selectedIdx={currentImageIdx}
                setSelectedIdx={setCurrentImageIdx}
                setImages={setImagesForCurrentFolder}
                onPendingImageEditChange={setImagesEditPending}
                folderId={selectedFolderId}
                projectId={data.project?.id}
                projectName={data.project?.name}
                itemName={(data?.folders || []).find((f) => f.id === selectedFolderId)?.name}
                hideSections={hideSections}
                // Bug fix (user-reported): the backoffice editor's caption
                // preview only ever showed a manual caption, never falling
                // back to the setup-driven automatic one the read-only
                // viewer already shows (FIX525.4.9) -- no FIX restricts this
                // panel to manual-only, so it should behave the same way.
                imgCaptionRules={viewSetup.img_caption_rules}
                captionFolder={selectedFolderForCaption}
                captionCategoryProperty={categoryPropertyForCaption}
                captionShapeProperty={shapePropertyForCaption}
                propertiesByLabel={propertiesByLabel}
                onItemBytesChange={(bytes) =>
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          folders: prev.folders.map((f) =>
                            f.id === selectedFolderId ? { ...f, image_bytes: bytes } : f,
                          ),
                        }
                      : prev,
                  )
                }
                onItemZoomChange={(zf) => {
                  if (selectedFolderId == null) return;
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          folders: prev.folders.map((f) =>
                            f.id === selectedFolderId ? { ...f, zoom_factor: zf } : f,
                          ),
                        }
                      : prev,
                  );
                  // FIX521.5.8.1 / SC 261206-1395: persist the recomputed item Zoom Factor.
                  // FIX680.1.1: a synthetic local-item id (string) has no
                  // real DB row to persist onto.
                  if (typeof selectedFolderId !== 'string') {
                    setFolderZoomFactor(selectedFolderId, zf).catch(() => {});
                  }
                }}
                onMainImageChange={({ url, thumb_url, rotation, crop }) => {
                  if (selectedFolderId == null) return;
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          folders: prev.folders.map((f) =>
                            // Bug fix (FIX511.2.2 + FIX670): the editor reports
                            // null while the item images are still loading (or
                            // when the item has no public image): never let that
                            // wipe a staged item thumbnail served by the Agent.
                            f.id === selectedFolderId && !(url == null && String(f.main_image_url || '').startsWith(stagedImageUrl('')))
                              ? {
                                  ...f,
                                  main_image_url: url,
                                  main_image_thumb_url: thumb_url || url,
                                  main_rotation: rotation,
                                  main_crop: crop ?? null,
                                }
                              : f,
                          ),
                        }
                      : prev,
                  );
                }}
              />
            ) : (() => {
              // FIX520.2: Showcase Image viewer (read-only). New layout:
              //   Sections panel (left, optional) | Image + nav (right).
              // FIX520.4.2: the sections panel is rendered only when the
              // item has at least one image with a section defined.
              // FIX522.5.1 (ex-520.5.3): a section name appears once per
              // *run* — if S1 reappears after a different S2, it's
              // listed twice (each entry navigates to the start of its
              // own run, not a global "first occurrence").
              // FIX522.5.2 (ex-520.5.4): when a run spans several
              // consecutive images the count is appended as " (n)";
              // n=1 stays unadorned.
              // FIX522.5.3: a single '/' in a section name introduces a
              // hierarchy level (root/sub). '//' escapes to a literal
              // '/'. Consecutive runs sharing the same root collapse
              // under a single header (FIX522.5.3.2).
              // FIX522.5.3.1: the root header is clickable only when an
              // image actually has the bare root as its section name.
              const splitSection = (s) => {
                const out = [];
                let cur = '';
                for (let i = 0; i < s.length; i++) {
                  if (s[i] === '/') {
                    if (s[i + 1] === '/') { cur += '/'; i += 1; }
                    else { out.push(cur.trim()); cur = ''; }
                  } else { cur += s[i]; }
                }
                out.push(cur.trim());
                return out;
              };
              const sectionRuns = [];
              let lastSection = null;
              for (let i = 0; i < images.length; i++) {
                const s = (images[i].section ?? '').trim();
                if (!s) continue;
                if (s !== lastSection) {
                  sectionRuns.push({
                    section: s,
                    parts: splitSection(s),
                    startIdx: i,
                    count: 1,
                  });
                  lastSection = s;
                } else {
                  sectionRuns[sectionRuns.length - 1].count += 1;
                }
              }
              // FIX522.5.3.2: collapse consecutive runs sharing the
              // same root (parts[0]) into a single rendered group.
              const sectionGroups = [];
              for (const run of sectionRuns) {
                const root = run.parts[0];
                const sub = run.parts.length > 1
                  ? run.parts.slice(1).join('/')
                  : null;
                const last = sectionGroups[sectionGroups.length - 1];
                if (last && last.root === root) {
                  last.items.push({ sub, run });
                } else {
                  sectionGroups.push({ root, items: [{ sub, run }] });
                }
              }
              // The active run is the latest run whose startIdx <=
              // currentImageIdx — keeps the right entry highlighted
              // even on images with no section between two named runs.
              let activeRunIdx = -1;
              for (let i = 0; i < sectionRuns.length; i++) {
                if (sectionRuns[i].startIdx <= currentImageIdx) activeRunIdx = i;
                else break;
              }
              const activeRun = sectionRuns[activeRunIdx] || null;
              const runLabel = (r) =>
                r.count > 1 ? `${r.section} (${r.count})` : r.section;
              const subLabel = (it) =>
                it.run.count > 1 ? `${it.sub} (${it.run.count})` : it.sub;
              // FIX520.2.5.0 (updated, deep-old retires the earlier
              // sections-panel-vs-caption-strip split): {index-block} is
              // now always overlaid on the image's own bottom-left corner
              // (rendered next to renderRatingIcon() below), regardless of
              // whether the sections panel is shown.
              const navPill = currentImage ? (
                <div className="sc-viewer-nav">
                  {/* FIX520.2.5.1 <cmd-prev-img> (button-prev, retired by
                      the FIX520(deep-old) cascade, is renamed here). */}
                  <button
                    type="button"
                    data-yagu-id="cmd-prev-img"
                    onClick={() => setCurrentImageIdx((i) => Math.max(0, i - 1))}
                    disabled={currentImageIdx === 0}
                    aria-label={tt('Previous image')}
                  >
                    ‹
                  </button>
                  {/* FIX520.2.5.2 / FIX520.2.5.0 <label-image-index>. */}
                  <span
                    className="sc-viewer-pos"
                    data-yagu-id="label-image-index"
                  >
                    {currentImageIdx + 1} / {images.length}
                  </span>
                  {/* FIX520.2.5.3 <cmd-next-img> (button-next, retired by
                      the FIX520(deep-old) cascade, is renamed here). */}
                  <button
                    type="button"
                    data-yagu-id="cmd-next-img"
                    onClick={() =>
                      setCurrentImageIdx((i) => Math.min(images.length - 1, i + 1))
                    }
                    disabled={currentImageIdx >= images.length - 1}
                    aria-label={tt('Next image')}
                  >
                    ›
                  </button>
                </div>
              ) : null;
              return (
                <div className="sc-viewer-body">
                  {/* FIX522 / FIX522.0 <panel-img-sections>.
                      FIX520.4.2: only visible when at least one image
                      has a section. FIX522.5.3: a single '/' in a
                      section name renders as a nested child under a
                      shared root header. */}
                  {sectionRuns.length > 0 && (
                    <div
                      className="sc-viewer-sections"
                      data-yagu-id="panel-img-sections"
                    >
                      <ul>
                        {sectionGroups.map((g, gi) => {
                          const bare = g.items.find((it) => it.sub === null);
                          const children = g.items.filter((it) => it.sub !== null);
                          // Flat case — no '/' anywhere in this group
                          // (just a plain run, possibly repeated). Render
                          // as a single clickable entry, no header/child
                          // structure.
                          if (children.length === 0 && bare) {
                            return (
                              <li key={gi}>
                                <button
                                  type="button"
                                  className={bare.run === activeRun ? 'active' : ''}
                                  onClick={() => setCurrentImageIdx(bare.run.startIdx)}
                                  title={tt('Jump to image {n} ("{section}")', { n: bare.run.startIdx + 1, section: bare.run.section })}
                                >
                                  {runLabel(bare.run)}
                                </button>
                              </li>
                            );
                          }
                          // FIX522.5.3.1: header is clickable only when a
                          // bare-root run exists in this group.
                          return (
                            <li key={gi} className="sc-section-group">
                              {bare ? (
                                <button
                                  type="button"
                                  className={`sc-section-header${bare.run === activeRun ? ' active' : ''}`}
                                  onClick={() => setCurrentImageIdx(bare.run.startIdx)}
                                  title={tt('Jump to image {n} ("{section}")', { n: bare.run.startIdx + 1, section: bare.run.section })}
                                >
                                  {runLabel(bare.run)}
                                </button>
                              ) : (
                                <div className="sc-section-header sc-section-header-static">
                                  {g.root}
                                </div>
                              )}
                              <ul className="sc-section-children">
                                {children.map((it, ci) => (
                                  <li key={ci}>
                                    <button
                                      type="button"
                                      className={it.run === activeRun ? 'active' : ''}
                                      onClick={() => setCurrentImageIdx(it.run.startIdx)}
                                      title={tt('Jump to image {n} ("{section}")', { n: it.run.startIdx + 1, section: it.run.section })}
                                    >
                                      {subLabel(it)}
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                  <div className="sc-viewer-main">
                    {currentImage ? (
                      <>
                        {/* FIX520.2 (updated): <panel-img-viewer-tools>
                            (FIX526) pinned above; <panel-img> (FIX525)
                            fills the rest -- <icon-rating> overlays its
                            top-right corner (FIX520.2.4), {index-block}
                            its bottom-left (FIX520.2.5.0), and the
                            {image}+{caption} block (FIX525.2.10) is
                            vertically centred within it, the caption
                            always docked to the image's own bottom edge. */}
                        <div className="sc-viewer-img-wrap">
                          {/* FIX526 <panel-img-viewer-tools> / FIX526.2.1
                              <cmd-zoom-slider>: displays the image bigger;
                              past 1x the scroll region below grows
                              scrollbars and switches to a hand cursor for
                              drag-to-pan (FIX526.3). */}
                          <div
                            className="sc-viewer-zoom"
                            data-yagu-id="panel-img-viewer-tools"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="sc-viewer-zoom-label">{tt('Zoom')}</span>
                            <input
                              type="range"
                              data-yagu-id="cmd-zoom-slider"
                              min={1}
                              max={3}
                              step={0.1}
                              value={zoomLevel}
                              onChange={(e) => setZoomLevel(Number(e.target.value))}
                              aria-label={tt('Zoom image')}
                              title={tt('Zoom')}
                            />
                          </div>
                          <div
                            ref={viewerScrollRef}
                            className={`sc-viewer-img-scroll sc-viewer-img-clickable${
                              zoomLevel > 1 ? ' zoomed' : ''
                            }${isPanning ? ' panning' : ''}`}
                            data-yagu-id="panel-img"
                            onClick={onImageClick}
                            onTouchStart={onImageTouchStart}
                            onTouchEnd={onImageTouchEnd}
                            onMouseDown={onZoomPointerDown}
                            onWheel={onZoomWheel}
                            title={
                              zoomLevel > 1
                                ? tt('Drag to pan')
                                : tt('Click to view full screen — swipe left/right to navigate')
                            }
                          >
                            {/* FIX525.3.5 (updated, user-reported): the flag
                                needs to sit on the image's own rendered box,
                                not float in panel-img's possibly-larger
                                letterboxed area around it (e.g. a portrait
                                image in a wider panel) -- a tight wrapper
                                around just the canvas, shrunk to its content
                                by the parent's align-items:center, gives it
                                an accurate positioning context. Rating stays
                                anchored to the panel itself, unchanged. */}
                            <div className="sc-viewer-img-frame">
                              <ShowcaseImageCanvas
                                url={currentImage.url}
                                rotation={currentImage.rotation ?? 0}
                                crop={currentImage.crop ?? null}
                                className="sc-viewer-img"
                                zoom={zoomLevel}
                                onLoadingChange={setMainImgLoading}
                              />
                              {renderFlagIcon()}
                            </div>
                            {/* FIX525.2.2 / FIX525.2.10: the caption is now
                                a sibling of the image WITHIN <panel-img>
                                (not a sibling of the whole panel), so
                                justify-content:center on .sc-viewer-img-scroll
                                (index.css) centers the (image + caption)
                                block as one unit, docked together. */}
                            <div
                              className={`sc-viewer-bottom${effectiveImageCaption ? ' has-caption' : ''}`}
                            >
                              {/* FIX525.4.9: falls back to the automatic
                                  caption (effectiveImageCaption) only when
                                  this image has no manually-entered one. */}
                              {effectiveImageCaption && (
                                <div
                                  className="sc-viewer-caption"
                                  data-yagu-id="label-img-caption"
                                  style={captionFontStyle}
                                >
                                  <CaptionMarkup text={effectiveImageCaption} />
                                </div>
                              )}
                              {/* Experimental spike (uncommitted, no spec
                                  item): size-info line, toggled by the
                                  layers button / Space bar. */}
                              {showImgSizeInfo && (
                                <div className="sc-viewer-caption">
                                  {formatImgSizeInfo(curImgSizeInfo)}
                                </div>
                              )}
                              {/* SC 261206-1269: {user-comment} below {caption}. */}
                              {renderUserComment()}
                            </div>
                            {mainImgLoading && <div className="sc-viewer-img-spinner" />}
                            {renderRatingIcon()}
                            {navPill}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="sc-viewer-empty-frame">
                        {/* SC 261206-1284: flag shown even with no image. */}
                        {selectedFolderId != null && renderFlagIcon()}
                        <div className="sc-viewer-empty">
                          {selectedFolderId == null
                            ? tt('No item selected.')
                            : tt('No images in this item.')}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
            }
            </div>
          ) : (
            // FIX518 <panel-item-details>: extracted into
            // ItemDetailsPanel.jsx so FIX702.2.3's My-ratings panel can
            // genuinely reuse it instead of duplicating this rendering.
            // FIX515.3.2.2 / SC 261206-1195: always read-only -- Properties can only be
            // changed via <cmd-import-properties-gsheet>.
            <ItemDetailsPanel
              folder={(data?.folders || []).find((f) => f.id === selectedFolderId)}
              folders={data?.folders || []}
              properties={properties}
              propertiesByLabel={propertiesByLabel}
              deletedPropertyId={deletedPropertyId}
              folderColumnName={folderColumnName}
              canEditFlagNotes={isAdminOrManager}
              onSaveFlagNotes={handleSaveFlagNotes}
              editionMode={editionMode}
              onQuitEdition={() => setEditionMode(false)}
            />
          )}
        </section>
      </div>
      {showSetup && (
        <SetupPanel
          projectId={data?.project?.id ?? null}
          properties={properties}
          viewSetup={viewSetup}
          ratingSetup={data?.rating_setup}
          // FIX512.2.2.1: same (folders, propertiesByLabel) pair
          // ItemDetailsPanel gets, so the Image Caption rules table's
          // Category dropdown can compute <setup-category-property>'s
          // distinct values.
          folders={data?.folders || []}
          propertiesByLabel={propertiesByLabel}
          onCancel={() => setShowSetup(false)}
          onSave={handleSaveSetup}
        />
      )}
      {showColumns && (
        <ShowcaseViewSetupPanel
          projectId={data?.project?.id ?? null}
          properties={properties}
          viewSetup={viewSetup}
          isRegisteredRater={isRegisteredRater}
          isAnonymous={isAnonymous}
          onCancel={() => setShowColumns(false)}
          onSave={handleSaveSetup}
          onLocalSave={(showcaseCfgLocal) => {
            // FIX504.2.1.3.5 — anonymous Save persists locally.
            if (localStorageKey) {
              try {
                localStorage.setItem(localStorageKey, JSON.stringify(showcaseCfgLocal));
              } catch { /* quota / disabled storage — ignore */ }
            }
            setLocalShowcaseOverride(showcaseCfgLocal);
            setShowColumns(false);
          }}
          onLocalReset={() => {
            // FIX504.2.1.3.4 — anonymous Reset drops the local
            // override and reverts to the DB config.
            if (localStorageKey) {
              try { localStorage.removeItem(localStorageKey); } catch { /* */ }
            }
            setLocalShowcaseOverride(null);
            setShowColumns(false);
          }}
        />
      )}
      {gsheetOpenErrors && (
        <GsheetFormatErrorPopup
          errors={gsheetOpenErrors}
          onOk={() => setGsheetOpenErrors(null)}
        />
      )}
            {basketMessage && (
        <div className="sc-basket-message" role="status">{basketMessage.text}</div>
      )}
      {clearFlagId != null && (
        <ClearFlagDialog
          notes={(data.folders ?? []).find((f) => f.id === clearFlagId)?.flag_notes ?? ''}
          onCancel={() => setClearFlagId(null)}
          onClear={() => { handleSetItemFlag(clearFlagId, false, true); setClearFlagId(null); }}
        />
      )}
      {importOpen && data.project && (
        <GsheetImportDialog
          project={{
            id: data.project.id,
            name: data.project.name,
            properties,
            folders: data.folders,
            deleted_property_id: deletedPropertyId,
            // FIX370.4.1 / <setup-properties-gsheet> (FIX508.2.5): the
            // import now reads this instead of prompting for a URL.
            properties_gsheet_url: viewSetup.properties_gsheet_url || '',
            // FIX370.2.1.1 (updated) / FIX370.2.1.7 (updated): setup-item-key-property
            // (FIX506.2.7) and setup-import-chg-ref-col (FIX513.2.1).
            item_key_property_id: viewSetup.item_filters?.item_key_property_id ?? null,
            import_chg_ref_col: viewSetup.import_chg_ref_col || '',
          }}
          slug={slug}
          onClose={() => setImportOpen(false)}
          onDone={reloadShowcase}
        />
      )}
      {showGrouping && (
        <GroupingPanel
          projectId={data?.project?.id ?? null}
          properties={properties}
          viewSetup={viewSetup}
          onCancel={() => setShowGrouping(false)}
          onSave={handleSaveGrouping}
        />
      )}
      {importImagesOpen && data.project && (
        <ImportImagesDialog
          project={{ id: data.project.id, name: data.project.name }}
          onClose={() => setImportImagesOpen(false)}
          onDone={handleImportDone}
        />
      )}
      {/* FIX653 / FIX620.2.2: <cmd-capture-cam-img> popup, shown on toggling
          Camera capture on. Cancel closes without starting; Start validates
          the folder first (via the Local Agent) before arming the poll —
          same pattern as FIX620's per-item auto-insert popup. */}
      {cameraCapturePopup && (
        <div className="setup-overlay" onMouseDown={() => setCameraCapturePopup(null)}>
          <div className="sc-shrink-box sc-auto-insert-popup" onMouseDown={(e) => e.stopPropagation()}>
            <p>{tt('Automatic insertion of images dropped in folder:')}</p>
            <input
              type="text"
              className="sc-auto-insert-folder-input"
              value={cameraCapturePopup.folder}
              onChange={(e) => setCameraCapturePopup((p) => ({ ...p, folder: e.target.value }))}
              disabled={cameraCapturePopup.checking}
            />
            {cameraCapturePopup.error && <div className="sc-viewer-err">{cameraCapturePopup.error}</div>}
            <div className="sc-shrink-actions">
              <button type="button" onClick={() => setCameraCapturePopup(null)} disabled={cameraCapturePopup.checking}>{tt('Cancel')}</button>
              <button type="button" className="primary" onClick={handleStartCameraCapture} disabled={cameraCapturePopup.checking}>{tt('Start listening')}</button>
            </div>
          </div>
        </div>
      )}
      {/* FIX680.1.2 <add-local-item>: ref prompt, first addition only. */}
      {offlineAddItemPopup && (
        <div className="setup-overlay" onMouseDown={() => setOfflineAddItemPopup(null)}>
          <div className="sc-shrink-box" onMouseDown={(e) => e.stopPropagation()}>
            <p>{tt('Enter the new item\'s ref:')}</p>
            <input
              type="text"
              data-yagu-id="input-add-local-item-ref"
              value={offlineAddItemPopup.value}
              onChange={(e) => setOfflineAddItemPopup((p) => ({ ...p, value: e.target.value }))}
              autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') confirmAddLocalItemRef(); }}
            />
            {offlineAddItemPopup.error && <div className="sc-viewer-err">{offlineAddItemPopup.error}</div>}
            <div className="sc-shrink-actions">
              <button type="button" onClick={() => setOfflineAddItemPopup(null)}>{tt('Cancel')}</button>
              <button type="button" className="primary" onClick={confirmAddLocalItemRef}>{tt('Add item')}</button>
            </div>
          </div>
        </div>
      )}
      {/* FIX657 <cmd-change-item-ref>: first-new-ref-of-the-range prompt. */}
      {changeItemRefPopup && (
        <div className="setup-overlay" onMouseDown={() => setChangeItemRefPopup(null)}>
          <div className="sc-shrink-box" onMouseDown={(e) => e.stopPropagation()}>
            <p>{tt('Enter the first new ref of the selection:')}</p>
            <input
              type="text"
              data-yagu-id="input-change-item-ref"
              value={changeItemRefPopup.value}
              onChange={(e) => setChangeItemRefPopup((p) => ({ ...p, value: e.target.value }))}
              autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') confirmChangeItemRef(); }}
            />
            {changeItemRefPopup.error && <div className="sc-viewer-err">{changeItemRefPopup.error}</div>}
            <div className="sc-shrink-actions">
              <button type="button" onClick={() => setChangeItemRefPopup(null)}>{tt('Cancel')}</button>
              <button type="button" className="primary" onClick={confirmChangeItemRef}>{tt('OK')}</button>
            </div>
          </div>
        </div>
      )}
      {/* FIX376.1 <cmd-set-properties-gsheet>: opens <panel-set-gsheet>
          (FIX377), which can itself launch <panel-create-gsheet> (FIX378).
          Both paths end up calling saveGsheetUrl(). */}
      {setGsheetPopup && data.project && (
        <SetGsheetPanel
          initialUrl={setGsheetPopup.initialUrl}
          project={{
            id: data.project.id,
            name: data.project.name,
            properties,
            folders: data.folders,
            deleted_property_id: deletedPropertyId,
            // FIX370.2.1.1 (updated) / FIX370.2.1.7 (updated): setup-item-key-property
            // (FIX506.2.7) and setup-import-chg-ref-col (FIX513.2.1).
            item_key_property_id: viewSetup.item_filters?.item_key_property_id ?? null,
            import_chg_ref_col: viewSetup.import_chg_ref_col || '',
          }}
          onCancel={() => setSetGsheetPopup(null)}
          onDone={saveGsheetUrl}
        />
      )}
      {/* FIX658 <cmd-delete-item>: Title 'Item deletion', prompt lists every
          selected ref one per line (FIX658.1). */}
      {deleteItemPopup && (
        <div className="setup-overlay" onMouseDown={() => setDeleteItemPopup(false)}>
          <div className="sc-shrink-box" onMouseDown={(e) => e.stopPropagation()}>
            <p><strong>{tt('Item deletion')}</strong></p>
            <p style={{ whiteSpace: 'pre-line' }}>
              {tt('Confirm deletion of items {items}', {
                items: selectedFolderIds
                  .map((id) => (data?.folders || []).find((f) => f.id === id)?.name)
                  .filter(Boolean)
                  .join('\n')
              })}
            </p>
            <div className="sc-shrink-actions">
              <button type="button" onClick={() => setDeleteItemPopup(false)}>{tt('Cancel')}</button>
              <button type="button" className="primary" onClick={confirmDeleteItems}>{tt('Confirm')}</button>
            </div>
          </div>
        </div>
      )}
      {/* FIX659.3.1 <cmd-reset-item>: Title 'Item reset', prompt lists only
          the selected items Reset actually has a defined effect on (public,
          currently staged ones — FIX670.10.11.1's Local items are silently
          excluded, same scope as the button's own enabling condition). */}
      {resetItemPopup && (
        <div className="setup-overlay" onMouseDown={() => setResetItemPopup(false)}>
          <div className="sc-shrink-box" onMouseDown={(e) => e.stopPropagation()}>
            <p><strong>{tt('Item reset')}</strong></p>
            <p style={{ whiteSpace: 'pre-line' }}>
              {tt('Items: {items}', {
                items: selectedFolderIds
                  .map((id) => (data?.folders || []).find((f) => f.id === id))
                  .filter((f) => isUnpublishedPublicItem(f))
                  .map((f) => f.name)
                  .join('\n')
              })}
            </p>
            <div className="sc-shrink-actions">
              <button type="button" onClick={() => setResetItemPopup(false)}>{tt('Cancel')}</button>
              <button
                type="button"
                className="primary"
                onClick={() => { setResetItemPopup(false); handleResetItems(); }}
              >{tt('Confirm')}</button>
            </div>
          </div>
        </div>
      )}
      {/* FIX658.3.1 <cmd-undelete-item>: Title 'Item undeletion', prompt
          lists only the selected to-be-deleted items (FIX658.3.1's own
          "Can only list to-be-deleted public items" — a real DB item is the
          only kind that can ever carry pendingRemoval). */}
      {undeleteItemPopup && (
        <div className="setup-overlay" onMouseDown={() => setUndeleteItemPopup(false)}>
          <div className="sc-shrink-box" onMouseDown={(e) => e.stopPropagation()}>
            <p><strong>{tt('Item undeletion')}</strong></p>
            <p style={{ whiteSpace: 'pre-line' }}>
              {tt('Items: {items}', {
                items: selectedFolderIds
                  .map((id) => (data?.folders || []).find((f) => f.id === id))
                  .filter((f) => f?.pendingRemoval)
                  .map((f) => f.name)
                  .join('\n')
              })}
            </p>
            <div className="sc-shrink-actions">
              <button type="button" onClick={() => setUndeleteItemPopup(false)}>{tt('Cancel')}</button>
              <button
                type="button"
                className="primary"
                onClick={() => { setUndeleteItemPopup(false); handleUndeleteItems(); }}
              >{tt('Confirm')}</button>
            </div>
          </div>
        </div>
      )}
      {/* FIX653.2 <cmd-create-new-project>: name-only prompt, no tech ID —
          same shape as HomeView.jsx's create-local-project popup. */}
      {createProjectPopup && (
        <div className="setup-overlay" onMouseDown={() => !createProjectPopup.busy && setCreateProjectPopup(null)}>
          <div className="sc-shrink-box" onMouseDown={(e) => e.stopPropagation()}>
            <p>{tt('New project name:')}</p>
            <input
              type="text"
              data-yagu-id="input-create-new-project-name"
              value={createProjectPopup.name}
              onChange={(e) => setCreateProjectPopup((p) => ({ ...p, name: e.target.value }))}
              autoFocus
              disabled={createProjectPopup.busy}
              onKeyDown={(e) => { if (e.key === 'Enter') confirmCreateProject(); }}
            />
            {createProjectPopup.error && <div className="sc-viewer-err">{createProjectPopup.error}</div>}
            <div className="sc-shrink-actions">
              <button type="button" onClick={() => setCreateProjectPopup(null)} disabled={createProjectPopup.busy}>{tt('Cancel')}</button>
              <button type="button" className="primary" onClick={confirmCreateProject} disabled={createProjectPopup.busy}>
                {createProjectPopup.busy ? tt('Creating…') : tt('Create')}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* FIX652 [ex-FIX375.1-ish]: <cmd-publish-all-changes>/<cmd-publish-selection>
          recap — one Ref line per item with pending changes, plus FIX652.2's
          own item-level actions (removed/renamed/new) called out by name
          rather than an image-change count. Nothing pending shows a single
          all-zero line with Confirm disabled, rather than an error. */}
      {crossPublishStage === 'recap' && crossPublishPlan && (
        <div className="setup-overlay" onMouseDown={() => { setCrossPublishStage(null); setCrossPublishPlan(null); }}>
          <div className="sc-shrink-box" onMouseDown={(e) => e.stopPropagation()}>
            <h3>{tt('Item publication:')}</h3>
            {/* Bug fix (FIX670.20.3.1): a long plan pushed Cancel/Confirm
                off-screen -- the list scrolls, the buttons stay visible. */}
            <div style={{ maxHeight: '60vh', overflowY: 'auto' }}>
            {crossPublishPlan.length === 0 ? (
              <p>{tt('0 new img, 0 chged img, 0 moved img, 0 deleted img')}</p>
            ) : (
              crossPublishPlan.map((p) => {
                const changes = formatChanges(p);
                const size = changes ? ` ${formatMb(p.bytes || 0)}` : '';
                return (
                  <p key={p.ref}>
                    {p.kind === 'deleted' && tt('Ref {ref}: item deleted', { ref: p.ref })}
                    {p.kind === 'new' && tt('Ref {ref}: new item, {changes}{size}', { ref: p.ref, changes, size })}
                    {p.kind === 'renamed' && (
                      tt('Ref {ref}: renamed from {oldRef}', { ref: p.ref, oldRef: p.oldRef }) + (changes ? `, ${changes}${size}` : '')
                    )}
                    {p.kind === 'plain' && tt('Ref {ref}: {changes}{size}', { ref: p.ref, changes, size })}
                  </p>
                );
              })
            )}
            </div>
            <div className="sc-shrink-actions">
              <button type="button" onClick={() => { setCrossPublishStage(null); setCrossPublishPlan(null); }}>{tt('Cancel')}</button>
              <button
                type="button"
                className="primary"
                disabled={crossPublishPlan.length === 0}
                onClick={confirmCrossPublish}
              >{tt('Confirm')}</button>
            </div>
          </div>
        </div>
      )}
      {/* FIX670.20.3.2 <process-staged-items-publication>: progress modal --
          stays open through 'running' and 'done' so the final reading is
          visible; Ok only enables once the publication is over. */}
      {(crossPublishStage === 'running' || crossPublishStage === 'done') && (
        <div className="setup-overlay">
          <div className="sc-shrink-box">
            <h3>{tt('Publication')}</h3>
            <p>{tt('Items:')} {crossPublishProgress?.done ?? 0} / {crossPublishProgress?.total ?? 0}</p>
            <p>{tt('Size: {done} / {total}', {
              done: formatMb(crossPublishProgress?.bytesDone ?? 0),
              total: formatMb(crossPublishProgress?.totalBytes ?? 0),
            })}</p>
            <p>{tt('Elapsed time: {elapsed}', { elapsed: formatElapsed(crossPublishElapsedMs) })}</p>
            <div className="sc-shrink-actions">
              <button
                type="button"
                className="primary"
                disabled={crossPublishStage !== 'done'}
                onClick={() => {
                  setCrossPublishStage(null);
                  setCrossPublishPlan(null);
                  setCrossPublishProgress(null);
                }}
              >{tt('Ok')}</button>
            </div>
          </div>
        </div>
      )}
      {/* FIX503.2.11(removed) <button-contact-admin> / <panel-contact-admin>:
          the Contact entry point is gone from the Catalogue header. FIX420
          (the contact-form feature itself) is untouched/still spec'd —
          this only removes its trigger here. */}
      {/* FIX503.3.5(removed) 'About' popup: the whole feature (button +
          popup) is gone per direct instruction — <project-introduction>
          had no other visible entry point, so it's effectively dormant
          data now (still stored/editable in Setup, just not surfaced). */}
      {/* FIX525.3.2 + FIX523 <panel-showcase-img-viewer-fullscreen>:
          full-screen image overlay. FIX523.2: same layout as the
          in-page viewer with no sections panel — <panel-img-viewer-tools>
          (FIX526) pinned above, then <panel-img> (FIX525) with the
          (image + caption) block centred inside it (FIX525.2.10) and
          <icon-rating> / {index-block} overlaid on its corners.
          FIX523.3.1 ESC + FIX523.3.2 system back close the overlay (no
          in-overlay Back button — rely on the navigator). FIX523.3.4
          swipe handlers wired on the image wrap. */}
      {fullScreen && currentImage && (
        <div
          className="sc-fullscreen"
          data-yagu-id="panel-showcase-img-viewer-fullscreen"
          onClick={() => setFullScreen(false)}
        >
          {/* FIX526 <panel-img-viewer-tools> / FIX526.2.1
              <cmd-zoom-slider>: same mechanics as the in-page one
              (FIX526.3), own state. Click swallowed so dragging the
              slider doesn't close the overlay. */}
          <div
            className="sc-fullscreen-zoom"
            data-yagu-id="panel-img-viewer-tools"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="sc-viewer-zoom-label">{tt('Zoom')}</span>
            <input
              type="range"
              data-yagu-id="cmd-zoom-slider"
              min={1}
              max={3}
              step={0.1}
              value={fsZoomLevel}
              onChange={(e) => setFsZoomLevel(Number(e.target.value))}
              aria-label={tt('Zoom image')}
              title={tt('Zoom')}
            />
          </div>
          <div
            ref={fsViewerScrollRef}
            className={`sc-fullscreen-img-wrap${fsZoomLevel > 1 ? ' zoomed' : ''}${fsIsPanning ? ' panning' : ''}`}
            data-yagu-id="panel-img"
            onTouchStart={onImageTouchStart}
            onTouchEnd={onImageTouchEnd}
            onMouseDown={onFsZoomPointerDown}
            onWheel={onFsZoomWheel}
            onClick={(e) => {
              if (wasSwipeRef.current) {
                wasSwipeRef.current = false;
                e.stopPropagation();
              }
              if (fsDraggedRef.current) {
                fsDraggedRef.current = false;
                e.stopPropagation();
              }
            }}
          >
            {/* FIX525.3.5 (updated, user-reported): same tight image-frame
                wrapper as the in-page viewer, so the flag sits on the
                image's own box, not the possibly-larger letterboxed panel
                around it. */}
            <div className="sc-viewer-img-frame">
              <ShowcaseImageCanvas
                url={currentImage.url}
                rotation={currentImage.rotation ?? 0}
                crop={currentImage.crop ?? null}
                className="sc-fullscreen-img"
                zoom={fsZoomLevel}
                onLoadingChange={setFsImgLoading}
              />
              {renderFlagIcon()}
            </div>
            {/* FIX525.2.2 / FIX525.2.10: caption is a sibling of the image
                WITHIN <panel-img> now (FIX523.2: same layout as the
                in-page viewer), so justify-content:center on
                .sc-fullscreen-img-wrap (index.css) centers the
                (image + caption) block as one unit. Click swallowed so
                the backdrop dismiss only fires on a real outside tap. */}
            <div
              className={`sc-viewer-bottom${effectiveImageCaption ? ' has-caption' : ''}`}
              onClick={(e) => e.stopPropagation()}
            >
              {/* FIX525.4.9: same manual-caption-first fallback as the
                  in-page viewer above. */}
              {effectiveImageCaption && (
                <div
                  className="sc-viewer-caption"
                  data-yagu-id="label-img-caption"
                  style={captionFontStyle}
                >
                  <CaptionMarkup text={effectiveImageCaption} />
                </div>
              )}
              {/* Experimental spike (uncommitted, no spec item): same
                  size-info line as the in-page viewer. */}
              {showImgSizeInfo && (
                <div className="sc-viewer-caption">
                  {formatImgSizeInfo(curImgSizeInfo)}
                </div>
              )}
              {/* SC 261206-1269: same {user-comment} line in fullscreen. */}
              {renderUserComment()}
            </div>
            {fsImgLoading && <div className="sc-viewer-img-spinner" />}
            {renderRatingIcon()}
            {/* FIX523.3.3 / FIX520.2.5.0: prev / i-n / next pill, overlaid
                on the image's bottom-left corner, identical to the
                in-page nav (FIX523.2: "exactly the same layout"). Click
                swallowed so the backdrop dismiss only fires on a real
                outside tap. */}
            <div className="sc-viewer-nav" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                data-yagu-id="cmd-prev-img"
                onClick={() => setCurrentImageIdx((i) => Math.max(0, i - 1))}
                disabled={currentImageIdx === 0}
                aria-label={tt('Previous image')}
              >
                ‹
              </button>
              <span
                className="sc-viewer-pos"
                data-yagu-id="label-image-index"
              >
                {currentImageIdx + 1} / {images.length}
              </span>
              <button
                type="button"
                data-yagu-id="cmd-next-img"
                onClick={() =>
                  setCurrentImageIdx((i) => Math.min(images.length - 1, i + 1))
                }
                disabled={currentImageIdx >= images.length - 1}
                aria-label={tt('Next image')}
              >
                ›
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
