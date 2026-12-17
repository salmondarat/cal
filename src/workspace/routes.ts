// Route table for workspace modules.
//
// Each entry maps a hash route (e.g. `#/tasks`) to a lazily loaded module
// component. Modules are split into separate chunks by Vite so the initial
// bundle only contains the shell + the currently visible module.
//
import { lazy, type ComponentType } from 'react';

export interface WorkspaceRoute {
  /** Hash route path, e.g. `/tasks`. */
  path: string;
  /** Human-readable label for navigation UI. */
  label: string;
  /** Lazy-loaded module component. */
  component: ComponentType;
}

/** Every workspace module route. New modules are added here. */
export const WORKSPACE_ROUTES: WorkspaceRoute[] = [
  {
    path: '/calendar',
    label: 'Calendar',
    component: lazy(() => import('./modules/CalendarModule')),
  },
  {
    path: '/tasks',
    label: 'Tasks',
    component: lazy(() => import('./modules/TasksModule')),
  },
  {
    path: '/notes',
    label: 'Notes',
    component: lazy(() => import('./modules/NotesModule')),
  },
  {
    path: '/projects',
    label: 'Projects',
    component: lazy(() => import('./modules/ProjectsModule')),
  },
  {
    path: '/planner',
    label: 'Planner',
    component: lazy(() => import('./modules/PlannerModule')),
  },
  {
    path: '/search',
    label: 'Search',
    component: lazy(() => import('./modules/SearchModule')),
  },
  {
    path: '/booking',
    label: 'Booking',
    component: lazy(() => import('./modules/BookingModule')),
  },
];

/** Looks up a route by its hash path. */
export function findRouteByPath(path: string): WorkspaceRoute | undefined {
  return WORKSPACE_ROUTES.find((route) => route.path === path);
}

/** All route paths. */
export const WORKSPACE_ROUTE_PATHS: string[] = WORKSPACE_ROUTES.map((r) => r.path);
