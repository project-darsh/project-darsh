import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, whenSignedOut, type ApiError, type Person } from './api';
import { Problem } from './parts/ui';
import { T } from './text';

interface Session {
  user: Person | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}
const Context = createContext<Session | null>(null);
export const useSession = () => useContext(Context)!;
/** For pages that only open once someone has signed in. */
export const useUser = () => useSession().user!;

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Person | null>();
  const [error, setError] = useState<ApiError | null>(null);
  const load = () => {
    setError(null);
    api<{ user: Person | null }>('session').then((s) => setUser(s.user), setError);
  };
  useEffect(() => {
    whenSignedOut(() => setUser(null));
    load();
  }, []);
  if (error) return <Problem error={error} retry={load} />;
  if (user === undefined) return <p className="wait">{T.loading}</p>;
  const session: Session = {
    user,
    signIn: async (email, password) =>
      setUser((await api<{ user: Person }>('session', 'POST', { email, password })).user),
    signOut: async () => {
      await api('session', 'DELETE');
      setUser(null);
    },
  };
  return <Context value={session}>{children}</Context>;
}
