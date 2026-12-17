// Shell navigation: links to each workspace module with active state and
// session restoration.
//
// Clicking a module navigates via the hash router and persists the choice to
// localStorage so a reload restores the same module. The Planner module also
// persists the last viewed date.
//
import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { WORKSPACE_ROUTES, findRouteByPath } from './routes.ts';

const LAST_MODULE_KEY = 'relate_workspace_last_module';
const PLANNER_LAST_DATE_KEY = 'relate_workspace_planner_last_date';

/** Navigation pill for a single workspace module. */
function ModuleLink({ route }: { route: (typeof WORKSPACE_ROUTES)[number] }): React.ReactNode {
  const { pathname } = useLocation();
  const isActive = pathname === route.path;
  return (
    <NavLink
      to={route.path}
      className={({ isActive: active }) =>
        `rounded-xl px-3 py-1.5 text-[11.5px] font-medium transition-colors ${
          active
            ? 'bg-[#0f172a] text-white'
            : 'text-[#334155] hover:bg-[#f1f4f8] hover:text-[#0f172a]'
        }`}
    >
      {route.label}
    </NavLink>
  );
}

export default function ShellNav(): React.ReactNode {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [restored, setRestored] = useState(false);

  // Restore the last visited module on first load when at the root route.
  useEffect(() => {
    if (restored || pathname !== '/') return;
    const last = localStorage.getItem(LAST_MODULE_KEY);
    const route = last ? findRouteByPath(last) : null;
    if (route) {
      navigate(route.path, { replace: true });
    }
    setRestored(true);
  }, [pathname, navigate, restored]);

  // Persist the current module whenever the route changes.
  useEffect(() => {
    const route = findRouteByPath(pathname);
    if (route) {
      localStorage.setItem(LAST_MODULE_KEY, route.path);
      if (route.path === '/planner') {
        // Planner's last date is managed by the Planner module itself; we
        // just ensure the key exists so the module can read/write it.
        const existing = localStorage.getItem(PLANNER_LAST_DATE_KEY);
        if (!existing) {
          localStorage.setItem(PLANNER_LAST_DATE_KEY, new Date().toISOString().slice(0, 10));
        }
      }
    }
  }, [pathname]);

  return (
    <nav className="border-b border-[#e8ecf2] bg-[#fafbfd] px-4 py-2.5">
      <div className="flex flex-wrap gap-1">
        {WORKSPACE_ROUTES.map((route) => (
          <ModuleLink key={route.path} route={route} />
        ))}
      </div>
    </nav>
  );
}
