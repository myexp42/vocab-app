import { useEffect, useState } from 'react';
import { ROUTES, parseRoute, type RouteId } from './routes';
import { AppProvider } from './AppContext';
import { HomePage } from '../ui/Home';
import { BooksPage } from '../ui/Books';
import { SettingsPage } from '../ui/Settings';
import { LearnPage } from '../ui/Learn';
import { ReviewPage } from '../ui/Review';
import { StatsPage } from '../ui/Stats';

function Placeholder({ id }: { id: RouteId }) {
  const r = ROUTES.find((x) => x.id === id)!;
  return (
    <section className="panel empty" data-testid="empty-state">
      <p className="empty-title">這個頁面還在開發中</p>
      <p>
        預計內容：{r.note}。<br />
        排在里程碑 <strong>{r.milestone}</strong> 實作。
      </p>
    </section>
  );
}

function Page({ id }: { id: RouteId }) {
  if (id === 'home') return <HomePage />;
  if (id === 'books') return <BooksPage />;
  if (id === 'learn') return <LearnPage />;
  if (id === 'prefs') return <SettingsPage />;
  if (id === 'review') return <ReviewPage />;
  if (id === 'stats') return <StatsPage />;
  return <Placeholder id={id} />;
}

export function App() {
  const [route, setRoute] = useState<RouteId>(() => parseRoute(location.hash));

  useEffect(() => {
    const onHash = () => {
      setRoute(parseRoute(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const current = ROUTES.find((r) => r.id === route) ?? ROUTES[0];

  return (
    <div className="shell">
      <main className="page" aria-labelledby="page-title">
        <h1 id="page-title">{current.label}</h1>
        <AppProvider>
          <Page key={route} id={route} />
        </AppProvider>
      </main>
      <nav className="tabs" aria-label="主選單">
        {ROUTES.map((r) => (
          <a key={r.id} href={`#${r.id}`} aria-current={r.id === route ? 'page' : undefined}>
            {r.label}
          </a>
        ))}
      </nav>
    </div>
  );
}
