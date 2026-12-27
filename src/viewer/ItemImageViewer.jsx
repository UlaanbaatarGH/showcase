import { useEffect, useRef, useState } from 'react';
import { getFolderImages } from '../data/backend.js';
import { computeImageCaption } from '../properties/imgCaption.js';
import { RATING_ICONS, IconFlag, IconRatingConflict } from '../Icons.jsx';
import { useT } from '../i18n/i18n.jsx';
import CaptionMarkup from './CaptionMarkup.jsx';
import ShowcaseImageCanvas from './ShowcaseImageCanvas.jsx';

// SC 261206-1480 'Image viewer panel/Image' outside the Catalogue: the
// read-only viewer of one item's images, same look (shared CSS classes) and
// behaviour as CatalogueView.jsx's own, which stays separate because it is
// tied to staging, sections and edition. `data` is the item's project
// showcase data; onSaveComment(folderId, comment) saves the user comment.
export default function ItemImageViewer({ folder, data, onSaveComment }) {
  // Same i18n section as the Catalogue viewer: same labels, already translated.
  const tt = useT('502. Catalogue view');
  const folderId = folder?.id ?? null;
  const [images, setImages] = useState(null); // null = loading
  const [error, setError] = useState(null);
  const [idx, setIdx] = useState(0);
  const [fullScreen, setFullScreen] = useState(false);

  // SC 261206-1286: the main image first, else the first image.
  useEffect(() => {
    setImages(null);
    setError(null);
    setIdx(0);
    if (folderId == null) return undefined;
    let alive = true;
    getFolderImages(folderId)
      .then((imgs) => {
        if (!alive) return;
        setImages(imgs);
        setIdx(Math.max(0, imgs.findIndex((i) => i.is_main)));
      })
      .catch((e) => { if (alive) setError(e.message || String(e)); });
    return () => { alive = false; };
  }, [folderId]);

  const count = images?.length ?? 0;
  const go = (d) => setIdx((i) => Math.max(0, Math.min(count - 1, i + d)));

  // Left / right: previous / next image. ESC leaves full screen.
  useEffect(() => {
    const onKey = (e) => {
      const ae = document.activeElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(ae?.tagName) || ae?.isContentEditable) return;
      if (e.key === 'Escape') setFullScreen(false);
      if (!count || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      go(e.key === 'ArrowLeft' ? -1 : 1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  // System back leaves full screen instead of the page (as in the Catalogue).
  useEffect(() => {
    if (!fullScreen) return undefined;
    window.history.pushState({ scFullScreen: true }, '');
    const onPop = () => setFullScreen(false);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (window.history.state?.scFullScreen) window.history.back();
    };
  }, [fullScreen]);

  const image = images?.[idx] ?? null;
  const setup = data?.view_setup ?? {};
  const properties = data?.properties ?? [];
  const byId = (id) => properties.find((p) => p.id === id) ?? null;
  // SC 261206-1293: automatic caption when the image has none of its own.
  const caption = image && (image.caption || computeImageCaption(
    setup.img_caption_rules,
    folder,
    byId(setup.item_filters?.category_property_id),
    byId(setup.item_filters?.shape_property_id),
    new Map(properties.map((p) => [p.label, p])),
  ));

  // SC 261218-13: flag and flag notes in red over the image.
  const flag = folder?.is_flagged ? (
    <div className="sc-viewer-flag" data-yagu-id="label-item-flag">
      <div className="sc-viewer-flag-icon" data-yagu-id="icon-item-flag" title={tt('Flagged')}>
        <IconFlag size={18} />
      </div>
      {folder.flag_notes && <div className="sc-viewer-flag-notes">{folder.flag_notes}</div>}
    </div>
  ) : null;

  const rating = data?.rating_setup?.enabled
    ? (data.rating_setup.values ?? []).find((v) => v.id === folder?.my_rating_value_id)
    : null;
  const RatingIcon = rating ? RATING_ICONS[rating.icon] : null;

  if (!image) {
    return (
      <div className="sc-viewer-main">
        <div className="sc-viewer-empty-frame">
          {flag}
          {error ? <div className="sc-viewer-err">{error}</div>
            : folderId != null && images == null ? <div className="sc-viewer-img-spinner" />
              : (
                <div className="sc-viewer-empty">
                  {folderId == null ? tt('No item selected.') : tt('No images in this item.')}
                </div>
              )}
        </div>
      </div>
    );
  }

  const stage = (fs) => (
    <ImageStage
      // Zoom is per image: a new image starts back at fit.
      key={`${fs}-${image.id}`}
      fullScreen={fs}
      image={image}
      tt={tt}
      onClick={() => setFullScreen(!fs)}
      onSwipe={go}
      flag={flag}
      caption={caption}
      captionStyle={setup.img_caption_height ? { fontSize: `${setup.img_caption_height}px` } : undefined}
      // SC 261219-4: only while the user's rating is 'Maybe'.
      comment={(rating?.text ?? '').trim().toLowerCase() === 'maybe' && (
        <UserComment key={folder.id} folder={folder} tt={tt} onSave={onSaveComment} />
      )}
    >
      {RatingIcon && (
        <div className="sc-viewer-rating-icon" data-yagu-id="icon-rating" title={rating.text}>
          <RatingIcon size={22} />
          {folder.has_rating_conflict && (
            <IconRatingConflict size={14} className="sc-viewer-rating-conflict" />
          )}
        </div>
      )}
      <div className="sc-viewer-nav" onClick={(e) => e.stopPropagation()}>
        <button type="button" data-yagu-id="cmd-prev-img" onClick={() => go(-1)} disabled={idx === 0} aria-label={tt('Previous image')}>‹</button>
        <span className="sc-viewer-pos" data-yagu-id="label-image-index">{idx + 1} / {count}</span>
        <button type="button" data-yagu-id="cmd-next-img" onClick={() => go(1)} disabled={idx >= count - 1} aria-label={tt('Next image')}>›</button>
      </div>
    </ImageStage>
  );

  return (
    <>
      <div className="sc-viewer-main">{stage(false)}</div>
      {fullScreen && (
        <div
          className="sc-fullscreen"
          data-yagu-id="panel-showcase-img-viewer-fullscreen"
          onClick={() => setFullScreen(false)}
        >
          {stage(true)}
        </div>
      )}
    </>
  );
}

// SC 261219-2 / SC 261219-3: the user's comment, always editable.
function UserComment({ folder, tt, onSave }) {
  const saved = folder.my_comment ?? '';
  return (
    <div className="sc-viewer-user-comment-row" onClick={(e) => e.stopPropagation()}>
      <textarea
        className="sc-viewer-user-comment"
        data-yagu-id="field-user-comment"
        rows={1}
        defaultValue={saved}
        placeholder={tt('Comment')}
        onMouseDown={(e) => e.stopPropagation()}
        onBlur={(e) => {
          const next = e.target.value.trim();
          if (next !== saved) onSave(folder.id, next);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); }
          if (e.key === 'Escape') { e.currentTarget.value = saved; e.currentTarget.blur(); }
        }}
      />
    </div>
  );
}

// Zoom slider + image + caption block, in the page or in full screen:
// wheel zoom, drag to pan once zoomed, swipe to change image.
function ImageStage({ fullScreen, image, tt, onClick, onSwipe, flag, caption, captionStyle, comment, children }) {
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(false);
  const [panning, setPanning] = useState(false);
  const wrapRef = useRef(null);
  const panRef = useRef(null);
  const touchRef = useRef(null);
  // A pan or a swipe also ends with a click, which must then do nothing.
  const movedRef = useRef(false);

  useEffect(() => {
    if (!panning) return undefined;
    const move = (e) => {
      const p = panRef.current;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) movedRef.current = true;
      wrapRef.current.scrollLeft = p.left - dx;
      wrapRef.current.scrollTop = p.top - dy;
    };
    const up = () => setPanning(false);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [panning]);

  const tools = (
    <div
      className={fullScreen ? 'sc-fullscreen-zoom' : 'sc-viewer-zoom'}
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
        value={zoom}
        onChange={(e) => { setZoom(Number(e.target.value)); }}
        // Give the keyboard back to rating and image navigation.
        onPointerUp={(e) => e.currentTarget.blur()}
        aria-label={tt('Zoom image')}
        title={tt('Zoom')}
      />
    </div>
  );
  const panel = (
    <div
      ref={wrapRef}
      className={`${fullScreen ? 'sc-fullscreen-img-wrap' : 'sc-viewer-img-scroll sc-viewer-img-clickable'}${zoom > 1 ? ' zoomed' : ''}${panning ? ' panning' : ''}`}
      data-yagu-id="panel-img"
      title={fullScreen ? undefined : zoom > 1
        ? tt('Drag to pan')
        : tt('Click to view full screen — swipe left/right to navigate')}
      onClick={(e) => {
        e.stopPropagation();
        if (movedRef.current) { movedRef.current = false; return; }
        onClick();
      }}
      onTouchStart={(e) => {
        const p = e.touches[0];
        touchRef.current = { x: p.clientX, y: p.clientY };
        movedRef.current = false;
      }}
      onTouchEnd={(e) => {
        const s = touchRef.current;
        const p = e.changedTouches[0];
        touchRef.current = null;
        if (!s || !p || zoom > 1) return;
        const dx = p.clientX - s.x;
        if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(p.clientY - s.y)) return;
        movedRef.current = true;
        onSwipe(dx > 0 ? -1 : 1);
      }}
      onMouseDown={(e) => {
        movedRef.current = false;
        if (zoom <= 1) return;
        e.preventDefault();
        const w = wrapRef.current;
        panRef.current = { x: e.clientX, y: e.clientY, left: w.scrollLeft, top: w.scrollTop };
        setPanning(true);
      }}
      onWheel={(e) => {
        const { deltaY } = e;
        setZoom((z) => Math.min(3, Math.max(1, Math.round((z - deltaY * 0.001) * 10) / 10)));
      }}
    >
      <div className="sc-viewer-img-frame">
        <ShowcaseImageCanvas
          url={image.url}
          rotation={image.rotation ?? 0}
          crop={image.crop ?? null}
          className={fullScreen ? 'sc-fullscreen-img' : 'sc-viewer-img'}
          zoom={zoom}
          onLoadingChange={setLoading}
        />
        {flag}
      </div>
      <div className={`sc-viewer-bottom${caption ? ' has-caption' : ''}`}>
        {caption && (
          <div className="sc-viewer-caption" data-yagu-id="label-img-caption" style={captionStyle}>
            <CaptionMarkup text={caption} />
          </div>
        )}
        {comment}
      </div>
      {loading && <div className="sc-viewer-img-spinner" />}
      {children}
    </div>
  );
  return fullScreen ? <>{tools}{panel}</> : <div className="sc-viewer-img-wrap">{tools}{panel}</div>;
}
