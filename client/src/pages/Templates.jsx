import { useState } from 'react';
import { Plus } from 'lucide-react';
import { AppLayout } from '../components/layout/AppLayout.jsx';
import { TopNav } from '../components/layout/TopNav.jsx';
import Button from '../components/ui/Button.jsx';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';

// Mock-only screen — no backend behind this yet. A template library isn't
// something the real generation pipeline supports today (pages are written
// section-by-section from a page blueprint, not from a fixed template), so
// every card here is presentation only, same status as Keywords/Analytics/
// Settings/Integrations.
const TEMPLATES = [
  { name: 'Software Comparison', tag: 'SaaS', sections: 7, desc: 'Side-by-side product comparisons optimized for "X vs Y" commercial keywords. Includes feature table, pricing, pros/cons, and verdict CTA.', uses: 1240 },
  { name: 'City / Location Page', tag: 'Local SEO', sections: 5, desc: 'Geo-targeted service pages for local lead generation. Structured for Google Local Pack inclusion with schema markup.', uses: 892 },
  { name: 'B2B Industry Vertical', tag: 'B2B', sections: 6, desc: 'Industry-specific landing pages for B2B lead generation. Feature use cases, social proof, and gated content CTAs.', uses: 643 },
  { name: 'Product Feature Page', tag: 'Product', sections: 4, desc: 'Highlight specific product capabilities targeting feature-intent search queries. Clean layout with screenshots and FAQs.', uses: 521 },
  { name: 'Service Landing Page', tag: 'Service', sections: 8, desc: 'Full-funnel service pages with hero, benefits, process, testimonials, and conversion-focused CTAs.', uses: 388 },
  { name: 'Alternative / Competitor', tag: 'SaaS', sections: 6, desc: 'Capture "best alternative to X" search traffic. Positioned to convert searchers actively evaluating competitors.', uses: 774 },
  { name: 'FAQ / Informational', tag: 'Blog', sections: 3, desc: 'Long-form informational content for top-of-funnel keyword clusters. Optimized for featured snippets and PAA boxes.', uses: 312 },
  { name: 'Pricing Comparison', tag: 'SaaS', sections: 5, desc: 'Transparent pricing comparison pages targeting "X pricing" keywords. Include pricing tables, FAQs, and trial CTAs.', uses: 209 },
];

const CATEGORIES = ['All', 'SaaS', 'Local SEO', 'B2B', 'Product', 'Service', 'Blog'];

export default function Templates() {
  const [category, setCategory] = useState('All');
  const filtered = category === 'All' ? TEMPLATES : TEMPLATES.filter((t) => t.tag === category);

  return (
    <AppLayout>
      <TopNav title="Templates" subtitle="Start from a proven page structure" />
      <main className="flex-1 overflow-y-auto p-6">
        <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
          <div className="flex items-center gap-1 bg-gray-100 rounded-[8px] p-1">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                onClick={() => setCategory(c)}
                className={`px-3 py-1.5 text-xs font-medium rounded-[6px] transition-all ${
                  category === c ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
          <Button variant="secondary" size="sm">
            <Plus className="w-3.5 h-3.5" /> Build Custom Template
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((t) => (
            <Card key={t.name} padding="none" className="flex flex-col overflow-hidden">
              <div className="h-36 bg-gradient-to-br from-gray-50 to-gray-100 border-b border-gray-100 p-4 relative overflow-hidden">
                <div className="w-full bg-white rounded border border-gray-200 p-2 shadow-sm">
                  <div className="h-2 bg-blue-600 rounded mb-1.5 w-3/4" />
                  <div className="h-1.5 bg-gray-200 rounded mb-1 w-full" />
                  <div className="h-1.5 bg-gray-200 rounded mb-2 w-5/6" />
                  <div className="flex gap-1 mb-1.5">
                    {Array.from({ length: t.sections }).map((_, i) => (
                      <div key={i} className="flex-1 h-1 bg-gray-100 rounded" style={{ opacity: 1 - i * 0.1 }} />
                    ))}
                  </div>
                  <div className="h-4 bg-blue-50 border border-blue-100 rounded w-1/2" />
                </div>
                <div className="absolute top-2 right-2">
                  <span className="text-xs px-2 py-0.5 bg-white border border-gray-200 rounded-full text-gray-500 font-medium shadow-sm">
                    {t.sections} sections
                  </span>
                </div>
              </div>

              <div className="p-4 flex flex-col flex-1">
                <div className="flex items-start justify-between mb-2">
                  <h3 className="font-semibold text-gray-900 text-sm">{t.name}</h3>
                  <Badge tone="neutral">{t.tag}</Badge>
                </div>
                <p className="text-xs text-gray-500 leading-relaxed flex-1 mb-3">{t.desc}</p>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-gray-400 font-mono">{t.uses.toLocaleString()} uses</span>
                  <Button size="sm">Use Template</Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </main>
    </AppLayout>
  );
}
