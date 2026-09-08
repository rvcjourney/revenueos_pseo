import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AppLayout } from '../components/layout/AppLayout.jsx';
import { TopNav } from '../components/layout/TopNav.jsx';
import Button from '../components/ui/Button.jsx';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';

// Mock-only browsing page for third-party integrations (Webflow, Shopify,
// Google Search Console/Analytics, Notion, Zapier, a generic Custom API) —
// none of these are wired to anything real yet. This is deliberately
// separate from the REAL per-project publishing connections (GitHub/Vercel/
// VPS/WordPress), which stay exactly where they already were — reached from
// inside a project's own Content Plan → "Manage connections" flow
// (pages/pseo-agent/PseoAgentConnections.jsx) — so this page never claims to
// control something that's actually already live and working.
const INTEGRATIONS = [
  { name: 'Webflow', desc: 'Push generated pages to Webflow CMS collections. Supports rich text, images, and custom fields.', icon: '🌐', category: 'CMS' },
  { name: 'Shopify', desc: 'Generate and publish product and collection pages to your Shopify storefront automatically.', icon: '🛍️', category: 'E-commerce' },
  { name: 'Google Search Console', desc: 'Connect GSC to track indexing status, clicks, impressions, and keyword rankings for generated pages.', icon: '🔍', category: 'Analytics' },
  { name: 'Google Analytics', desc: 'Sync GA4 traffic and conversion data into the Analytics page.', icon: '📊', category: 'Analytics' },
  { name: 'Custom API', desc: 'Use a REST API to publish pages to any platform or trigger generation from your own infrastructure.', icon: '🔌', category: 'Developer' },
  { name: 'Notion', desc: 'Export page content and outlines to Notion databases for editorial review before publishing.', icon: '📓', category: 'Productivity' },
  { name: 'Zapier', desc: 'Connect to 5,000+ apps via Zapier. Trigger automations on page generation, publishing, or failure.', icon: '⚡', category: 'Automation' },
];

const CATEGORIES = ['All', 'CMS', 'Analytics', 'E-commerce', 'Developer', 'Automation', 'Productivity'];

export default function Integrations() {
  const [category, setCategory] = useState('All');
  const filtered = category === 'All' ? INTEGRATIONS : INTEGRATIONS.filter((i) => i.category === category);

  return (
    <AppLayout>
      <TopNav title="Integrations" subtitle="Browse tools you can connect" />
      <main className="flex-1 overflow-y-auto p-6">
        <Card className="mb-6 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-sm text-gray-600">
            Looking for GitHub, Vercel, a VPS, or WordPress? Those are configured per-project from that project's
            Content Plan.
          </p>
          <Link to="/" className="text-sm font-medium text-blue-600 hover:underline whitespace-nowrap">
            Go to a project →
          </Link>
        </Card>

        <div className="flex items-center gap-1 bg-gray-100 rounded-[8px] p-1 mb-6 overflow-x-auto w-fit">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={`px-3 py-1.5 text-xs font-medium rounded-[6px] transition-all whitespace-nowrap ${
                category === c ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((int) => (
            <Card key={int.name} className="p-5 flex flex-col">
              <div className="flex items-start justify-between mb-3">
                <div className="text-3xl">{int.icon}</div>
                <Badge tone="neutral">Not connected</Badge>
              </div>
              <h3 className="font-semibold text-gray-900 mb-1">{int.name}</h3>
              <p className="text-xs text-gray-500 leading-relaxed flex-1 mb-4">{int.desc}</p>
              <Button variant="secondary" size="sm" className="w-full justify-center" disabled>
                Coming soon
              </Button>
            </Card>
          ))}
        </div>
      </main>
    </AppLayout>
  );
}
