import { useEffect, useRef, useState } from 'react';
import VisitsPanel from './VisitsPanel.jsx';
import UsersPanel from './UsersPanel.jsx';
import ProjectsPanel from './ProjectsPanel.jsx';
import MessagesPanel from './MessagesPanel.jsx';
import VersionsPanel from './VersionsPanel.jsx';
import SharedDataPanel from './SharedDataPanel.jsx';
import LanguagesPanel from './LanguagesPanel.jsx';
import BasketsPanel from './BasketsPanel.jsx';
import { useAuth } from './AuthContext.jsx';
import { setMaintenanceMode } from './data/backend.js';
import { useT } from './i18n/i18n.jsx';

// FIX410 <menu-admin>: dropdown grouping admin-only views.
// FIX410.2.1 Visits → <panel-visits>; FIX410.2.2 Users →
// <panel-users-list>; FIX351 (sibling) Projects →
// <panel-project-list>; FIX410.2 Shared data → <panel-shared-data>
// (FIX415); FIX410.1.1.4 Messages →
// <panel-message-list> (filtered by projectId when the menu is
// rendered on a project page); FIX410.1.1.5 Versions →
// <panel-app-versions>. SC 261217-2 Languages → <panel-languages>.
// SC 261206-835 layout: Visits, Users, Projects, Shared data,
// External baskets (SC 261227-1, admin only), Messages, Languages, Versions, In maintenance.
export default function AdminMenu({ className = '', projectId = null }) {
  // FIX509 i18n
  const t = useT('410. Admin menu');
  const { profile, inMaintenance, refreshMaintenance } = useAuth();
  const isAdmin = !!profile?.is_admin;
  const [open, setOpen] = useState(false);
  const [visitsOpen, setVisitsOpen] = useState(false);
  const [usersOpen, setUsersOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [sharedOpen, setSharedOpen] = useState(false);
  const [basketsOpen, setBasketsOpen] = useState(false);
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [languagesOpen, setLanguagesOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <>
      <div className={`sc-menu ${className}`.trim()} data-yagu-id="menu-admin" ref={ref}>
        <button
          type="button"
          className="sc-menu-trigger"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
        >{t('Admin ▾')}</button>
        {open && (
          <ul className="sc-menu-items" role="menu">
            <li>
              <button
                type="button"
                role="menuitem"
                data-yagu-id="menu-option-visits"
                onClick={() => { setOpen(false); setVisitsOpen(true); }}
              >{t('Visits')}</button>
            </li>
            <li>
              <button
                type="button"
                role="menuitem"
                data-yagu-id="menu-option-users"
                onClick={() => { setOpen(false); setUsersOpen(true); }}
              >{t('Users')}</button>
            </li>
            <li>
              <button
                type="button"
                role="menuitem"
                data-yagu-id="menu-option-projects"
                onClick={() => { setOpen(false); setProjectsOpen(true); }}
              >{t('Projects')}</button>
            </li>
            <li>
              {/* FIX410.2 [Shared data], between Projects and Messages:
                  opens FIX415 <panel-shared-data>. */}
              <button
                type="button"
                role="menuitem"
                data-yagu-id="menu-option-shared-data"
                onClick={() => { setOpen(false); setSharedOpen(true); }}
              >{t('Shared data')}</button>
            </li>
            {isAdmin && (
              <li>
                {/* SC 261227-1: opens the Admin/Baskets panel. */}
                <button
                  type="button"
                  role="menuitem"
                  data-yagu-id="menu-option-external-baskets"
                  onClick={() => { setOpen(false); setBasketsOpen(true); }}
                >{t('External baskets')}</button>
              </li>
            )}
            <li>
              {/* FIX410.1.1.4 + FIX410.1.1.4.1 <menu-option-messages>:
                  opens <panel-message-list>, scoped to the current
                  project when projectId is provided. */}
              <button
                type="button"
                role="menuitem"
                data-yagu-id="menu-option-messages"
                onClick={() => { setOpen(false); setMessagesOpen(true); }}
              >{t('Messages')}</button>
            </li>
            <li>
              {/* SC 261217-2 [Languages], between Messages and Versions
                  (SC 261206-835): opens <panel-languages>. */}
              <button
                type="button"
                role="menuitem"
                data-yagu-id="menu-option-languages"
                onClick={() => { setOpen(false); setLanguagesOpen(true); }}
              >{t('Languages')}</button>
            </li>
            <li>
              {/* FIX410.1.1.5 + FIX410.1.1.5.1 <menu-option-versions>:
                  opens <panel-app-versions>. */}
              <button
                type="button"
                role="menuitem"
                data-yagu-id="menu-option-versions"
                onClick={() => { setOpen(false); setVersionsOpen(true); }}
              >{t('App versions')}</button>
            </li>
            {isAdmin && (
              <li className="sc-menu-checkbox-item">
                {/* FIX410.2 / FIX410.1.1.6 <website-In-maintenance>:
                    admin-only toggle, not a panel opener like the rest
                    of this menu. */}
                <label>
                  <input
                    type="checkbox"
                    data-yagu-id="website-In-maintenance"
                    checked={inMaintenance}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setMaintenanceMode(next)
                        .then(refreshMaintenance)
                        .catch(() => {});
                    }}
                  />{t('In maintenance')}</label>
              </li>
            )}
          </ul>
        )}
      </div>
      {visitsOpen && <VisitsPanel onClose={() => setVisitsOpen(false)} />}
      {usersOpen && <UsersPanel onClose={() => setUsersOpen(false)} />}
      {projectsOpen && <ProjectsPanel onClose={() => setProjectsOpen(false)} />}
      {sharedOpen && <SharedDataPanel onClose={() => setSharedOpen(false)} />}
      {basketsOpen && <BasketsPanel onClose={() => setBasketsOpen(false)} />}
      {messagesOpen && (
        <MessagesPanel
          onClose={() => setMessagesOpen(false)}
          projectId={projectId}
        />
      )}
      {languagesOpen && (
        <LanguagesPanel onClose={() => setLanguagesOpen(false)} />
      )}
      {versionsOpen && (
        <VersionsPanel onClose={() => setVersionsOpen(false)} />
      )}
    </>
  );
}
