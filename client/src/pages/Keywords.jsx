import { useState } from 'react';
import { Search, Upload, Plus } from 'lucide-react';
import { AppLayout } from '../components/layout/AppLayout.jsx';
import { TopNav } from '../components/layout/TopNav.jsx';
import Button from '../components/ui/Button.jsx';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';

// Mock-only screen — the real app's own keyword/entry management already
// exists per-project on the Content Plan page (PseoPlan.jsx), driven by real
// keyword/topic/page_type entries. This is a different, cross-project idea
// (SEO-tool-style volume/difficulty/clustering data this app's backend
// doesn't fetch from anywhere) — no backend behind it yet, same status as
// Templates/Analytics/Integrations/Settings.
const KEYWORDS = [
  { kw: 'asana vs jira', cluster: 'PM Comparisons', intent: 'Commercial', volume: 14800, difficulty: 62, page: '/asana-vs-jira', status: 'Mapped' },
  { kw: 'monday vs asana', cluster: 'PM Comparisons', intent: 'Commercial', volume: 9900, difficulty: 58, page: '/monday-vs-asana', status: 'Mapped' },
  { kw: 'best crm for small business', cluster: 'CRM', intent: 'Commercial', volume: 27100, difficulty: 74, page: null, status: 'Unmapped' },
  { kw: 'project management software', cluster: 'PM Tools', intent: 'Commercial', volume: 40500, difficulty: 81, page: null, status: 'Unmapped' },
  { kw: 'clickup vs monday', cluster: 'PM Comparisons', intent: 'Commercial', volume: 5400, difficulty: 55, page: '/clickup-vs-monday', status: 'Draft' },
  { kw: 'linear vs jira', cluster: 'PM Comparisons', intent: 'Commercial', volume: 3600, difficulty: 48, page: '/linear-vs-jira', status: 'Mapped' },
  { kw: 'crm software denver', cluster: 'Local CRM', intent: 'Local', volume: 720, difficulty: 28, page: '/crm-denver', status: 'Mapped' },
  { kw: 'notion vs confluence', cluster: 'Knowledge Mgmt', intent: 'Commercial', volume: 8100, difficulty: 61, page: '/notion-vs-confluence', status: 'Mapped' },
  { kw: 'project management for marketing', cluster: 'PM Verticals', intent: 'Informational', volume: 4400, difficulty: 52, page: null, status: 'Unmapped' },
  { kw: 'saas project management tools', cluster: 'PM Tools', intent: 'Informational', volume: 6600, difficulty: 67, page: null, status: 'Unmapped' },
];

const intentTone = (i) => (i === 'Commercial' ? 'approved' : i === 'Local' ? 'live' : 'neutral');
const statusTone = (s) => (s === 'Mapped' ? 'live' : s === 'Draft' ? 'running' : 'failed');
const diffColor = (d) => (d >= 70 ? 'text-red-600' : d >= 50 ? 'text-amber-600' : 'text-emerald-600');

export default function Keywords() {
  const [search, setSearch] = useState('');
  const [clusterFilter, setClusterFilter] = useState('All');

  const clusters = ['All', ...Array.from(new Set(KEYWORDS.map((k) => k.cluster)))];
  const filtered = KEYWORDS.filter((k) => {
    const matchCluster = clusterFilter === 'All' || k.cluster === clusterFilter;
    const matchSearch = !search || k.kw.includes(search.toLowerCase());
    return matchCluster && matchSearch;
  });

  return (
    <AppLayout>
      <TopNav title="Keywords" subtitle="Manage and cluster your keyword targets" />
      <main className="flex-1 overflow-y-auto p-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {[
            ['Total Keywords', '1,243'],
            ['Mapped', '847'],
            ['Avg. Difficulty', '58'],
            ['Monthly Volume', '284K'],
          ].map(([l, v]) => (
            <Card key={l} className="p-4">
              <p className="text-xs text-gray-500">{l}</p>
              <p className="text-xl font-semibold text-gray-900 mt-1 font-mono">{v}</p>
            </Card>
          ))}
        </div>

        <Card padding="none">
          <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <input
                placeholder="Search keywords…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-[6px] bg-gray-50 text-gray-700 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 w-48 transition-all"
              />
            </div>
            <select
              value={clusterFilter}
              onChange={(e) => setClusterFilter(e.target.value)}
              className="border border-gray-200 rounded-[6px] bg-white text-gray-700 text-xs px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {clusters.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <div className="ml-auto flex items-center gap-2">
              <Button variant="secondary" size="sm">
                <Upload className="w-3.5 h-3.5" /> Import CSV
              </Button>
              <Button size="sm">
                <Plus className="w-3.5 h-3.5" /> Add Keywords
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100">
                  {['Keyword', 'Cluster', 'Intent', 'Volume', 'Difficulty', 'Mapped Page', 'Status', ''].map((h) => (
                    <th key={h} className="text-left py-3 px-4 text-xs font-medium text-gray-500 uppercase tracking-wide">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtered.map((k, i) => (
                  <tr key={i} className="hover:bg-gray-50/80 transition-colors">
                    <td className="py-3 px-4"><span className="font-mono text-sm text-gray-900">{k.kw}</span></td>
                    <td className="py-3 px-4"><span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded font-medium">{k.cluster}</span></td>
                    <td className="py-3 px-4"><Badge tone={intentTone(k.intent)}>{k.intent}</Badge></td>
                    <td className="py-3 px-4"><span className="font-mono text-sm">{k.volume.toLocaleString()}</span></td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <div className="w-16 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${k.difficulty}%`, background: k.difficulty >= 70 ? '#ef4444' : k.difficulty >= 50 ? '#f59e0b' : '#10b981' }}
                          />
                        </div>
                        <span className={`font-mono text-xs font-medium ${diffColor(k.difficulty)}`}>{k.difficulty}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      {k.page ? <span className="font-mono text-xs text-blue-600">{k.page}</span> : <span className="text-xs text-gray-300">—</span>}
                    </td>
                    <td className="py-3 px-4"><Badge tone={statusTone(k.status)}>{k.status}</Badge></td>
                    <td className="py-3 px-4">
                      <button className="text-xs text-blue-600 font-medium hover:text-blue-700 transition-colors">
                        {k.status === 'Unmapped' ? 'Create page' : 'View'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </main>
    </AppLayout>
  );
}
