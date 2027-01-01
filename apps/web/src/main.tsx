import '@fontsource/nunito-sans/400.css';
import '@fontsource/nunito-sans/600.css';
import '@fontsource/nunito-sans/700.css';
import '@fontsource/hind/devanagari-400.css';
import '@fontsource/hind/devanagari-600.css';
import './app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router';
import { CheckImport } from './pages/CheckImport';
import { Data } from './pages/Data';
import { Login } from './pages/Login';
import { NewImport } from './pages/NewImport';
import { Places } from './pages/Places';
import { SessionProvider, useSession } from './session';
import { ROLES, T } from './text';

export const Brand = () => (
  <span className="brand">
    <i aria-hidden="true" />
    <span lang="mr">दर्श</span> Darsh
  </span>
);

function Shell() {
  const { user, signOut } = useSession();
  const { pathname, search } = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: pathname + search }} />;
  return (
    <>
      <header className="top">
        <Brand />
        <nav aria-label="Sections">
          <NavLink to="/places">{T.places}</NavLink>
          <NavLink to="/data">{T.data}</NavLink>
          {user.role === 'admin' && <a href="/django-admin/">{T.lists}</a>}
        </nav>
        <span className="who">
          {user.name} <b>{ROLES[user.role ?? 'editor']}</b>
        </span>
        <button onClick={() => void signOut()}>{T.signOut}</button>
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login brand={<Brand />} />} />
          <Route element={<Shell />}>
            <Route index element={<Navigate to="/data" replace />} />
            <Route path="/data" element={<Data />} />
            <Route path="/data/new" element={<NewImport />} />
            <Route path="/data/imports/:id" element={<CheckImport />} />
            <Route path="/places/:uid?" element={<Places />} />
            <Route path="*" element={<h1>{T.noPage}</h1>} />
          </Route>
        </Routes>
      </BrowserRouter>
    </SessionProvider>
  </StrictMode>,
);
