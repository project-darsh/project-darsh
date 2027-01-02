import '@fontsource/nunito-sans/400.css';
import '@fontsource/nunito-sans/600.css';
import '@fontsource/nunito-sans/700.css';
import '@fontsource/hind/devanagari-400.css';
import '@fontsource/hind/devanagari-600.css';
import './editor/fonts';
import './app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router';
import { InstallButton } from './install';
import { CheckImport } from './pages/CheckImport';
import { Data } from './pages/Data';
import { EditorPage } from './pages/Editor';
import { LibraryPage } from './pages/Library';
import { Languages } from './pages/Languages';
import { Login } from './pages/Login';
import { NewCity } from './pages/NewCity';
import { NewImport } from './pages/NewImport';
import { Places } from './pages/Places';
import { ProjectPage } from './pages/Project';
import { Projects } from './pages/Projects';
import { StyleMaker } from './pages/StyleMaker';
import { SessionProvider, useSession, useUser } from './session';
import { COPYRIGHT, ROLES, T } from './text';

export const Brand = () => (
  <span className="brand">
    <i aria-hidden="true" />
    <span lang="mr">दर्श</span> Darsh
  </span>
);

function SignedIn() {
  const { user } = useSession();
  const { pathname, search } = useLocation();
  return user ? <Outlet /> : <Navigate to="/login" replace state={{ from: pathname + search }} />;
}
/** Editors start with their maps, approvers with what waits for them. */
const Start = () => <Navigate to={useUser().can_edit ? '/projects' : '/data'} replace />;

function Shell() {
  const user = useUser();
  const { signOut } = useSession();
  return (
    <>
      <header className="top">
        <Brand />
        <nav aria-label="Sections">
          <NavLink to="/projects">{T.projects}</NavLink>
          <NavLink to="/places">{T.places}</NavLink>
          <NavLink to="/data">{T.data}</NavLink>
          <NavLink to="/library">{T.library}</NavLink>
          {user.role === 'admin' && <a href="/django-admin/">{T.lists}</a>}
        </nav>
        <span className="who">
          {user.name} <b>{ROLES[user.role ?? 'editor']}</b>
        </span>
        <InstallButton />
        <button onClick={() => void signOut()}>{T.signOut}</button>
      </header>
      <main>
        <Outlet />
      </main>
      <footer className="rights">{COPYRIGHT}</footer>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login brand={<Brand />} />} />
          <Route element={<SignedIn />}>
            <Route path="/canvas/:uid" element={<EditorPage />} />
            <Route element={<Shell />}>
              <Route index element={<Start />} />
              <Route path="/projects" element={<Projects />} />
              <Route path="/projects/:uid" element={<ProjectPage />} />
              <Route path="/projects/:uid/languages" element={<Languages />} />
              <Route path="/data" element={<Data />} />
              <Route path="/data/new" element={<NewImport />} />
              <Route path="/data/cities/new" element={<NewCity />} />
              <Route path="/data/imports/:id" element={<CheckImport />} />
              <Route path="/places/:uid?" element={<Places />} />
              <Route path="/library" element={<Navigate to="/library/styles" replace />} />
              <Route path="/library/:tab" element={<LibraryPage />} />
              <Route path="/library/styles/:uid" element={<StyleMaker />} />
              <Route path="*" element={<h1>{T.noPage}</h1>} />
            </Route>
          </Route>
        </Routes>
      </BrowserRouter>
    </SessionProvider>
  </StrictMode>,
);
