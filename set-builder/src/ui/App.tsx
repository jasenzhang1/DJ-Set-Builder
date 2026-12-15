import { useState } from 'react';
import { useAppData } from './store';
import { BuildTab } from './BuildTab';
import { TransitionsTab } from './TransitionsTab';
import { DataTab } from './DataTab';

const TABS = [
  { id: 'build', label: 'Build', icon: '◐' },
  { id: 'transitions', label: 'Transitions', icon: '⇄' },
  { id: 'data', label: 'Data', icon: '≡' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function App() {
  const data = useAppData();
  const [tab, setTab] = useState<TabId>('build');
  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>◉</span>
          <div>
            <h1>Set Builder</h1>
            <p className="muted small">Mine what the pros play · shape your energy · find the transitions</p>
          </div>
        </div>
        <nav className="tabs" aria-label="Sections">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
              <span aria-hidden>{t.icon}</span> {t.label}
            </button>
          ))}
        </nav>
      </header>
      <main>
        {tab === 'build' && <BuildTab data={data} />}
        {tab === 'transitions' && <TransitionsTab data={data} />}
        {tab === 'data' && <DataTab data={data} />}
      </main>
      {data.useDemo && (
        <footer className="muted small foot">Showing the synthetic demo dataset (fictional artists). Import real tracklists on the Data tab.</footer>
      )}
    </div>
  );
}
