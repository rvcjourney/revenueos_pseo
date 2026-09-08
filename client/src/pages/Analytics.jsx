import { useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line, PieChart, Pie, Cell } from 'recharts';
import { AppLayout } from '../components/layout/AppLayout.jsx';
import { TopNav } from '../components/layout/TopNav.jsx';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';

// Mock-only screen — real rank/traffic tracking would need a Google Search
// Console / GA4 integration this backend doesn't have yet (see the
// Integrations page). Every number and chart below is illustrative, same
// status as Templates/Keywords/Settings/Integrations.
const trafficData = [
  { date: 'Mar', clicks: 1240, impressions: 18400 },
  { date: 'Apr', clicks: 2100, impressions: 29600 },
  { date: 'May', clicks: 3800, impressions: 48200 },
  { date: 'Jun', clicks: 6200, impressions: 74800 },
  { date: 'Jul', clicks: 9400, impressions: 108000 },
  { date: 'Aug', clicks: 14800, impressions: 162000 },
];

const rankData = [
  { date: 'Apr', top3: 12, top10: 34, top20: 78 },
  { date: 'May', top3: 28, top10: 67, top20: 142 },
  { date: 'Jun', top3: 45, top10: 112, top20: 218 },
  { date: 'Jul', top3: 67, top10: 178, top20: 312 },
  { date: 'Aug', top3: 94, top10: 243, top20: 408 },
];

const scoreDistribution = [
  { name: '90-100', value: 74, fill: '#10b981' },
  { name: '70-89', value: 124, fill: '#2563eb' },
  { name: '50-69', value: 32, fill: '#f59e0b' },
  { name: '<50', value: 17, fill: '#ef4444' },
];

const topPages = [
  { title: 'Asana vs Jira: Full Comparison', clicks: 2841, ctr: 8.4, position: 2.1 },
  { title: 'Monday.com vs Asana: Full Comparison', clicks: 2104, ctr: 7.2, position: 2.8 },
  { title: 'Linear vs Jira for Engineering', clicks: 1842, ctr: 9.1, position: 1.9 },
  { title: 'CRM Software Chicago', clicks: 1620, ctr: 5.8, position: 3.4 },
  { title: 'B2B SaaS for Healthcare', clicks: 1203, ctr: 6.3, position: 4.1 },
];

const DATE_RANGES = ['Last 7 days', 'Last 30 days', 'Last 90 days', 'Last 6 months', 'Last year'];

function StatCard({ label, value, sub }) {
  return (
    <Card className="p-5">
      <p className="text-sm text-gray-500 font-medium">{label}</p>
      <p className="text-2xl font-semibold text-gray-900 mt-1">{value}</p>
      {sub && <p className="text-xs text-emerald-600 mt-1.5">{sub}</p>}
    </Card>
  );
}

export default function Analytics() {
  const [range, setRange] = useState('Last 6 months');

  return (
    <AppLayout>
      <TopNav title="Analytics" subtitle="SEO performance across all projects" />
      <main className="flex-1 overflow-y-auto p-6">
        <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
          <h2 className="font-semibold text-gray-900">Performance Overview</h2>
          <div className="flex items-center gap-1 bg-gray-100 rounded-[8px] p-1">
            {DATE_RANGES.map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`px-3 py-1.5 text-xs font-medium rounded-[6px] transition-all whitespace-nowrap ${
                  range === r ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <StatCard label="Organic Clicks" value="14,800" sub="+58% vs prev" />
          <StatCard label="Impressions" value="162K" sub="+92% vs prev" />
          <StatCard label="Avg. CTR" value="9.1%" sub="+1.4pp vs prev" />
          <StatCard label="Avg. Position" value="4.2" sub="Up from 7.8" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
          <Card className="p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-semibold text-gray-900 text-sm">Organic Traffic</h3>
                <p className="text-xs text-gray-400">Clicks and impressions over time</p>
              </div>
              <Badge tone="live">↑58% growth</Badge>
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={trafficData} margin={{ top: 0, right: 0, bottom: 0, left: -20 }}>
                <defs>
                  <linearGradient id="gClicks" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.15} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ border: '1px solid #e5e7eb', borderRadius: 6, fontSize: 12 }} />
                <Area type="monotone" dataKey="clicks" stroke="#2563eb" strokeWidth={2} fill="url(#gClicks)" name="Clicks" />
              </AreaChart>
            </ResponsiveContainer>
          </Card>

          <Card className="p-5">
            <div className="mb-4">
              <h3 className="font-semibold text-gray-900 text-sm">Keyword Rankings</h3>
              <p className="text-xs text-gray-400">Pages in top positions over time</p>
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={rankData} margin={{ top: 0, right: 0, bottom: 0, left: -20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ border: '1px solid #e5e7eb', borderRadius: 6, fontSize: 12 }} />
                <Line type="monotone" dataKey="top3" stroke="#10b981" strokeWidth={2} dot={false} name="Top 3" />
                <Line type="monotone" dataKey="top10" stroke="#2563eb" strokeWidth={2} dot={false} name="Top 10" />
                <Line type="monotone" dataKey="top20" stroke="#9ca3af" strokeWidth={2} dot={false} name="Top 20" strokeDasharray="4 4" />
              </LineChart>
            </ResponsiveContainer>
            <div className="flex items-center gap-4 mt-3">
              {[['#10b981', 'Top 3'], ['#2563eb', 'Top 10'], ['#9ca3af', 'Top 20']].map(([c, l]) => (
                <div key={l} className="flex items-center gap-1.5 text-xs text-gray-500">
                  <div className="w-3 h-0.5 rounded" style={{ background: c }} />
                  {l}
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-5 lg:col-span-2">
            <h3 className="font-semibold text-gray-900 text-sm mb-4">Top Performing Pages</h3>
            <div className="flex flex-col divide-y divide-gray-50">
              <div className="grid grid-cols-4 text-xs font-medium text-gray-400 uppercase tracking-wide pb-2">
                <span className="col-span-2">Page</span>
                <span>Clicks</span>
                <span>Position</span>
              </div>
              {topPages.map((p, i) => (
                <div key={i} className="grid grid-cols-4 items-center py-3 hover:bg-gray-50 -mx-5 px-5 transition-colors">
                  <div className="col-span-2">
                    <span className="text-sm text-gray-900 font-medium line-clamp-1 block">{p.title}</span>
                    <span className="text-xs text-gray-400">CTR: {p.ctr}%</span>
                  </div>
                  <span className="font-mono text-sm text-gray-700">{p.clicks.toLocaleString()}</span>
                  <div className="flex items-center gap-2">
                    <span className={`font-mono text-sm font-semibold ${p.position <= 3 ? 'text-emerald-600' : p.position <= 5 ? 'text-blue-600' : 'text-gray-700'}`}>
                      {p.position}
                    </span>
                    {p.position <= 3 && <Badge tone="live">Top 3</Badge>}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5">
            <h3 className="font-semibold text-gray-900 text-sm mb-4">SEO Score Distribution</h3>
            <ResponsiveContainer width="100%" height={160}>
              <PieChart>
                <Pie data={scoreDistribution} cx="50%" cy="50%" innerRadius={40} outerRadius={70} paddingAngle={2} dataKey="value">
                  {scoreDistribution.map((entry, i) => (
                    <Cell key={i} fill={entry.fill} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ border: '1px solid #e5e7eb', borderRadius: 6, fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="flex flex-col gap-2 mt-3">
              {scoreDistribution.map((d) => (
                <div key={d.name} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full" style={{ background: d.fill }} />
                    <span className="text-gray-600">Score {d.name}</span>
                  </div>
                  <span className="font-mono font-medium text-gray-900">{d.value} pages</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </main>
    </AppLayout>
  );
}
