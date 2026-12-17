// Workspace shell: HashRouter + route table + lazy module loading.
//
// Wraps the entire app in a HashRouter so workspace modules can be
// addressed by hash URL (e.g. `#/tasks`, `#/notes`). Direct navigation
// to any module URL loads that module; the root route renders the
// existing social calendar (App) until it is moved behind /social in
// task 3.9.
//
// Modules are lazy-loaded with React.lazy, so each module lands in its
// own Vite chunk — verified by `pnpm build` producing split chunks.
//
import React, { Suspense } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { WORKSPACE_ROUTES } from './routes.ts';
import App from '../App.tsx';
import ShellNav from './Nav.tsx';

/** Fallback shown while a lazy module is still loading. */
function ModuleSuspenseFallback(): React.ReactNode {
  return (
    <div className="p-6 flex flex-col items-center justify-center min-h-[300px]">
      <p className="text-[12px] text-[#5b6a80]">Loading module…</p>
    </div>
  );
}

export default function Shell(): React.ReactNode {
  return (
    <HashRouter>
      <ShellNav />
      <Suspense fallback={<ModuleSuspenseFallback />}>
        <Routes>
          <Route path="/" element={<App />} />
          {WORKSPACE_ROUTES.map((route) => (
            <Route
              key={route.path}
              path={route.path}
              element={route.component as unknown as React.ReactNode}
            />
          ))}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </HashRouter>
  );
}
