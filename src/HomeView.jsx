import { useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from './AuthContext.jsx';
import SignInPanel from './SignInPanel.jsx';
import AdminMenu from './AdminMenu.jsx';
import { IconSignIn, IconSignOut, RichText } from './Icons.jsx';
import {
  listProjects,
  updateProject,
  signProjectCoverUpload,
  trackVisit,
  isLocalModeActive,
  createLocalProject,
} from './data/backend.js';
import { useT } from './i18n/i18n.jsx';

// FIX400: Home page.
// FIX400.2.2 / FIX400.2.2.0 <button-sign-in>
// FIX400.2.3/.4/.5 Edit / Cancel / Save buttons (signed-in only)
// FIX400.3.1 click project opens it (when not in edition)
// FIX400.3.2 Edit switches the page to edition — renameable + droppable
//            cover image, for projects the user owns
// FIX400.3.3/.3.4 Save / Cancel the edition
// FIX400.4.1 / SC 261206-1046 anon sees public only
// FIX400.4.2 / SC 261206-1047 signed-in sees accessible private + public
// FIX400.4.3/.4/.5 / SC 261206-1048 / SC 261206-1049 / SC 261206-1050 button visibility rules
// FIX400.4.7 / SC 261206-1052 [ex-400.2.1.1] projects ordered as in <panel-project-list>
// FIX400.4.8 / SC 261206-1053 [ex-400.2.1.2] public projects visible to anyone
// FIX400.4.9 / SC 261206-1054 [ex-400.2.1.3] private projects visible to admin/managers
// SC 261206-1051 <menu-admin> visible only when signed in
export default function HomeView({ onOpenProject, onOpenMyRatings }) {
  // FIX509 i18n
  const t = useT('400. App home page');
  const { token, profile, signOut, configured, inMaintenance } = useAuth();
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState(null);
  const [signInOpen, setSignInOpen] = useState(false);
  // FIX680.1.1: set once listProjects() falls back to disk (no connection
  // to the public DB) — gates the "Create local project" affordance
  // (FIX680.1.2, "[2] Add a new project" — was FIX680.1.3 before the spec
  // reorganized this family) and the local badge on each card.
  const [localMode, setLocalMode] = useState(false);
  // FIX680.1.2 <create-local-project>: name-only prompt, no tech ID.
  const [createLocalOpen, setCreateLocalOpen] = useState(false);
  const [createLocalName, setCreateLocalName] = useState('');
  const [createLocalError, setCreateLocalError] = useState(null);
  const [createLocalBusy, setCreateLocalBusy] = useState(false);

  // Edition state — only meaningful when profile is set. `drafts` holds
  // per-project pending edits keyed by project id: { name?, coverFile?,
  // coverPreviewUrl? }. Cleared on Cancel or successful Save.
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState(false);

  const loadProjects = useCallback(() => {
    listProjects()
      .then((ps) => {
        setProjects(ps);
        setLocalMode(isLocalModeActive()); // FIX680.1.1
      })
      .catch((e) => setError(e.message || String(e)));
  }, [token]);

  useEffect(() => { loadProjects(); }, [loadProjects]);

  // FIX352.3.10.10: refresh the project list when admin saves edits
  // to any project — the home page is "a web page using them".
  useEffect(() => {
    const onUpdated = () => loadProjects();
    window.addEventListener('project:updated', onUpdated);
    return () => window.removeEventListener('project:updated', onUpdated);
  }, [loadProjects]);

  // FIX410.1.1.1.1.1: log a consultation of <panel-app-home>.
  useEffect(() => { trackVisit('home'); }, []);

  // FIX400.4.3/.4/.5: buttons follow (signed-in AND editing-state) rules.
  const showEdit = !!profile && !editing;
  const showSaveCancel = !!profile && editing;

  const enterEdit = () => {
    setDrafts({});
    setEditing(true);
  };

  const cancelEdit = () => {
    // Release any blob: URLs we created for drop previews so they can be
    // garbage-collected.
    for (const d of Object.values(drafts)) {
      if (d?.coverPreviewUrl) URL.revokeObjectURL(d.coverPreviewUrl);
    }
    setDrafts({});
    setEditing(false);
  };

  const setDraftName = (projectId, name) => {
    setDrafts((d) => ({
      ...d,
      [projectId]: { ...(d[projectId] || {}), name },
    }));
  };

  const setDraftCover = (projectId, file) => {
    setDrafts((d) => {
      const prev = d[projectId] || {};
      if (prev.coverPreviewUrl) URL.revokeObjectURL(prev.coverPreviewUrl);
      return {
        ...d,
        [projectId]: {
          ...prev,
          coverFile: file,
          coverPreviewUrl: URL.createObjectURL(file),
        },
      };
    });
  };

  const saveEdit = async () => {
    setSaving(true);
    try {
      for (const p of projects) {
        if (!p.can_edit) continue;
        const d = drafts[p.id];
        if (!d) continue;
        const patch = {};
        if (d.name != null && d.name.trim() && d.name.trim() !== p.name) {
          patch.name = d.name.trim();
        }
        if (d.coverFile) {
          const sign = await signProjectCoverUpload(p.id, d.coverFile.name);
          const putRes = await fetch(sign.signed_url, {
            method: 'PUT',
            headers: { 'Content-Type': d.coverFile.type || 'application/octet-stream' },
            body: d.coverFile,
          });
          if (!putRes.ok) {
            throw new Error(t('Upload {name}: {status}', { name: p.name, status: putRes.status }));
          }
          patch.cover_image_key = sign.storage_key;
        }
        if (Object.keys(patch).length) {
          await updateProject(p.id, patch);
        }
      }
      // Reload from the source of truth so any server-side massaging
      // (trim, versioned URL) shows up.
      await new Promise((r) => {
        listProjects()
          .then((ps) => { setProjects(ps); r(); })
          .catch((e) => { setError(e.message || String(e)); r(); });
      });
      for (const v of Object.values(drafts)) {
        if (v?.coverPreviewUrl) URL.revokeObjectURL(v.coverPreviewUrl);
      }
      setDrafts({});
      setEditing(false);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setSaving(false);
    }
  };

  const openProject = (p) => {
    if (editing) return;
    onOpenProject?.(p);
  };

  // FIX680.1.2 <create-local-project>: a project that only ever exists
  // locally — a name, no DB row ("no tech ID"). Once created, it's opened
  // exactly like any other project card (onOpenProject falls back to
  // projectSlug(name) when there's no official_slug, which is always the
  // case here).
  const confirmCreateLocal = async () => {
    const name = createLocalName.trim();
    if (!name) { setCreateLocalError(t('Enter a name')); return; }
    setCreateLocalBusy(true);
    setCreateLocalError(null);
    try {
      const p = await createLocalProject(name);
      setCreateLocalOpen(false);
      setCreateLocalName('');
      onOpenProject?.(p);
    } catch (e) {
      setCreateLocalError(e.message || String(e));
    } finally {
      setCreateLocalBusy(false);
    }
  };

  return (
    <div className="home" data-yagu-id="panel-app-home">
      <div className="home-topbar">
        {/* FIX400.2.10 / SC 261206-1034: every command on the home top bar uses the
            same .sc-menu-trigger styling as the project header
            (<panel-catalogue-header>) — same font, same colour, same
            border, regardless of whether it acts like a button or a
            menu. */}
        {profile ? (
          <>
            {showEdit && (
              <button
                type="button"
                className="sc-menu-trigger"
                data-yagu-id="button-edit-project"
                onClick={enterEdit}
              >{t('Edit')}</button>
            )}
            {showSaveCancel && (
              <>
                <button
                  type="button"
                  className="sc-menu-trigger"
                  data-yagu-id="button-cancel-edit-project"
                  onClick={cancelEdit}
                  disabled={saving}
                >{t('Cancel')}</button>
                <button
                  type="button"
                  className="sc-menu-trigger"
                  data-yagu-id="button-save-edit-project"
                  onClick={saveEdit}
                  disabled={saving}
                >
                  {saving ? t('Saving…') : t('Save')}
                </button>
              </>
            )}
            {/* FIX400.2.6 <menu-admin>: signed-in only, between Edit
                and {user} per the FIX400.2 layout. */}
            <AdminMenu />
            {/* FIX400.2.7 {user}: the signed-in user's name, between
                Admin and Sign in/out. Only visible when signed in. */}
            <span className="home-user">{profile.login_name}</span>
            {/* SC 261206-1011 + SC 261216-1 [My basket]: between {user}
                and Sign in/out; opens the My basket view across projects.
                Same command styling as the others (FIX400.2.10). */}
            <button
              type="button"
              className="sc-menu-trigger"
              data-yagu-id="button-my-ratings"
              onClick={onOpenMyRatings}
              disabled={editing}
            >{t('My basket')}</button>
            {/* FIX400.2.3 + FIX400.2.3.0 + FIX400.2.3.1 + FIX400.4.10 / SC 261206-1055
                <button-sign-out>: icon button, only visible when a
                user has signed in. */}
            <button
              type="button"
              className="sc-icon-btn"
              data-yagu-id="button-sign-out"
              onClick={signOut}
              disabled={editing}
              aria-label={t('Sign out')}
              title={t('Sign out')}
            >
              <IconSignOut size={22} />
            </button>
          </>
        ) : (
          /* FIX400.2.2 + FIX400.2.2.0 + FIX400.2.2.1 + FIX400.4.10
             <button-sign-in>: icon button, only visible when no user
             is signed in. */
          <button
            type="button"
            className="sc-icon-btn"
            data-yagu-id="button-sign-in"
            onClick={() => setSignInOpen(true)}
            disabled={!configured}
            aria-label={t('Sign in')}
            title={configured ? t('Sign in') : t('Sign-in not configured')}
          >
            <IconSignIn size={22} />
          </button>
        )}
      </div>

      {/* Page content sits in its own flex container that grows to
          fill the remaining viewport height and vertically centres
          the title + project grid (the topbar above is the only
          element pinned to the top edge). */}
      <div className="home-content">
        {/* FIX410.1.1.6.2: big-letters banner, above the page title,
            while <website-In-maintenance> is set. */}
        {inMaintenance && (
          <p className="home-maintenance-banner" data-yagu-id="home-maintenance-banner">{t('Website in maintenance')}</p>
        )}
        {/* FIX400.2.11 + FIX400.2.11.1 'Showcase' title, centred,
            big. Not translated — the app name stays 'Showcase' in
            every locale. */}
        <h1 className="home-title">{t('Showcase')}</h1>

        {/* FIX680.1.1 / FIX680.1.2: local-app-only — shown once
            listProjects() has fallen back to disk (no connection to the
            public DB). Offers FIX680.1.2's "[2] Add a new project" —
            starting a brand-new local-only project — as the cold-start
            entry point when no project is open yet (FIX653.2 adds a second
            entry point inside an already-open project's <menu-projects>). */}
        {localMode && (
          <div className="home-local-banner" data-yagu-id="local-mode-banner">
            <span>{t('No connection to the public database — showing local projects only.')}</span>
            <button
              type="button"
              className="sc-menu-trigger"
              data-yagu-id="button-create-local-project"
              onClick={() => { setCreateLocalName(''); setCreateLocalError(null); setCreateLocalOpen(true); }}
            >{t('Create local project')}</button>
          </div>
        )}

        {/* FIX400.2.1: project list — name, image, front-introduction
            per card. */}
        {error && <div className="home-err">{t('Backend error: {error}', { error })}</div>}

        {projects === null && !error && <div className="home-loading">{t('Loading…')}</div>}

        {projects && projects.length === 0 && (
          <div className="home-empty">{t('No projects visible yet.')}</div>
        )}

        {projects && projects.length > 0 && (
          <ul className="home-projects">
            {projects.map((p) => (
              <HomeProjectCard
                key={p.id}
                project={p}
                editing={editing}
                draft={drafts[p.id]}
                onOpen={() => openProject(p)}
                onNameChange={(v) => setDraftName(p.id, v)}
                onCoverDrop={(file) => setDraftCover(p.id, file)}
              />
            ))}
          </ul>
        )}
      </div>

      {signInOpen && (
        // FIX315.1: outside clicks must NOT dismiss this popup -- only
        // its own Sign in / Cancel buttons may close it.
        <div className="modal-backdrop">
          <div className="modal">
            <SignInPanel onClose={() => setSignInOpen(false)} />
          </div>
        </div>
      )}

      {/* FIX680.1.2 <create-local-project>: name-only prompt, no tech ID —
          same popup shape as the camera-capture folder prompt
          (ShowcaseView.jsx's <cmd-capture-cam-img>). */}
      {createLocalOpen && (
        <div className="setup-overlay" onMouseDown={() => !createLocalBusy && setCreateLocalOpen(false)}>
          <div className="sc-shrink-box" onMouseDown={(e) => e.stopPropagation()}>
            <p>{t('Local project name:')}</p>
            <input
              type="text"
              data-yagu-id="input-create-local-project-name"
              value={createLocalName}
              onChange={(e) => setCreateLocalName(e.target.value)}
              autoFocus
              disabled={createLocalBusy}
              onKeyDown={(e) => { if (e.key === 'Enter') confirmCreateLocal(); }}
            />
            {createLocalError && <div className="sc-viewer-err">{createLocalError}</div>}
            <div className="sc-shrink-actions">
              <button type="button" onClick={() => setCreateLocalOpen(false)} disabled={createLocalBusy}>{t('Cancel')}</button>
              <button
                type="button"
                className="primary"
                data-yagu-id="button-confirm-create-local-project"
                onClick={confirmCreateLocal}
                disabled={createLocalBusy}
              >
                {createLocalBusy ? t('Creating…') : t('Create')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function HomeProjectCard({
  project: p,
  editing,
  draft,
  onOpen,
  onNameChange,
  onCoverDrop,
}) {
  // FIX509 i18n
  const t = useT('400. App home page');
  const fileInputRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);

  const editable = editing && p.can_edit;
  const displayName = draft?.name ?? p.name;
  const displayCoverUrl = draft?.coverPreviewUrl ?? p.cover_image_url;

  const onDragOver = (e) => {
    if (!editable) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOver(true);
  };
  const onDragLeave = (e) => {
    if (!editable) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
  };
  const onDrop = (e) => {
    if (!editable) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith('image/')) {
      onCoverDrop(file);
    }
  };
  const onPickFile = (e) => {
    const file = e.target.files?.[0];
    if (file) onCoverDrop(file);
    e.target.value = '';
  };

  const cover = (
    <div
      className={`home-project-cover${editable ? ' editable' : ''}${dragOver ? ' drop-hover' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onClick={editable ? (e) => { e.stopPropagation(); fileInputRef.current?.click(); } : undefined}
      title={editable ? t('Drop an image or click to pick one') : undefined}
    >
      {/* FIX350.1.2.0 <project-img>: project cover image. */}
      {displayCoverUrl
        ? <img src={displayCoverUrl} alt="" data-yagu-id="project-img" />
        : <div className="home-project-cover-placeholder" data-yagu-id="project-img" />}
      {editable && (
        <>
          <div className="home-project-cover-hint">{t('Drop image')}</div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={onPickFile}
          />
        </>
      )}
    </div>
  );

  const body = (
    <>
      {cover}
      {/* FIX350.1.1.0 <project-name>: editable input in edit mode,
          read-only label otherwise. */}
      {editable ? (
        <input
          type="text"
          className="home-project-name-input"
          data-yagu-id="project-name"
          value={displayName}
          onChange={(e) => onNameChange(e.target.value)}
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <div className="home-project-name" data-yagu-id="project-name">
          {displayName}
        </div>
      )}
      {/* FIX400.2.1 + FIX352.2.5 <project-front-introduction>:
          per-project blurb shown under the name on the home page.
          Hidden when empty so cards keep their compact size. */}
      {(p.front_introduction || '').trim() && (
        <div
          className="home-project-front-intro"
          data-yagu-id="project-front-introduction"
        >
          {/* FIX352.3.4.4: '{icon-contact}' placeholders are
              substituted by the inline envelope icon. */}
          <RichText text={p.front_introduction} />
        </div>
      )}
      {/* FIX680.1.1: a locally-discovered project (no DB row) gets a
          distinct badge instead of the misleading "private" one. */}
      {p.local ? (
        <div className="home-project-badge">local</div>
      ) : (
        !p.is_public && <div className="home-project-badge">private</div>
      )}
    </>
  );

  return (
    <li>
      {editing ? (
        // FIX400.3.1 negated: in edition, the card is not clickable to
        // open the project. Wrapping div (not button) avoids submitting
        // on Enter inside the name input.
        <div className="home-project-card editing">{body}</div>
      ) : (
        <button
          type="button"
          className="home-project-card"
          onClick={onOpen}
        >
          {body}
        </button>
      )}
    </li>
  );
}
