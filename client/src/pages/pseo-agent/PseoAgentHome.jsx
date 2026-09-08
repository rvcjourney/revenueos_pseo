import { useNavigate } from 'react-router-dom';
import { Search, Sparkles, GitBranch, Rocket, CheckCircle2 } from 'lucide-react';
import { AppLayout } from '../../components/layout/AppLayout.jsx';
import { TopNav } from '../../components/layout/TopNav.jsx';
import Button from '../../components/ui/Button.jsx';
import Card from '../../components/ui/Card.jsx';

const STEPS = [
  {
    icon: Search,
    title: 'Analyze your website',
    description: 'We read your site and figure out what it does, who it serves, and where it already ranks.',
  },
  {
    icon: Sparkles,
    title: 'Build a PSEO strategy',
    description: 'A keyword-targeted content calendar — SEO, GEO (AI answer engines), and AEO angles for every page.',
  },
  {
    icon: GitBranch,
    title: 'Generate every page',
    description: 'All requested pages are written and validated as one batch before anything goes live.',
  },
  {
    icon: Rocket,
    title: 'Publish, one at a time',
    description: 'Each page is published, deployed, and confirmed live before the next one starts.',
  },
];

// The PSEO Agent's own front door — a real, focused landing page (CLAUDE.md's
// PSEO Agent spec: "This is the PSEO Agent," not a screen inside the main
// app). Deliberately minimal: one hero, one primary CTA, a short "how it
// works" strip — no over-designed marketing page, this is an internal tool
// that happens to deserve its own front door.
export default function PseoAgentHome() {
  const navigate = useNavigate();

  return (
    <AppLayout>
      <TopNav title="PSEO Agent" />
      <main className="flex-1 overflow-y-auto">
        <div className="bg-gray-900 text-white">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-20 sm:py-28 text-center">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-300 bg-blue-500/10 border border-blue-400/20 rounded-full px-3 py-1 mb-6">
              <Sparkles className="w-3 h-3" /> Programmatic SEO, on autopilot
            </div>
            <h1 className="font-serif text-4xl sm:text-5xl tracking-tight mb-5">PSEO Agent</h1>
            <p className="text-lg text-gray-300 max-w-xl mx-auto mb-10">
              Analyze your website, build a programmatic SEO strategy, generate a batch of keyword-targeted pages, and
              publish them automatically — one at a time, each one verified live before the next begins.
            </p>
            <Button size="lg" onClick={() => navigate('/pseo-agent/new')}>
              <Search className="w-4 h-4" /> Help Me Generate PSEO Pages
            </Button>
          </div>
        </div>

        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-14">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {STEPS.map((step, i) => (
              <Card key={step.title} className="relative">
                <span className="absolute top-4 right-4 text-xs font-medium text-gray-300">{i + 1}</span>
                <div className="w-9 h-9 rounded-[6px] bg-blue-50 flex items-center justify-center mb-3">
                  <step.icon className="w-[18px] h-[18px] text-blue-600" />
                </div>
                <h3 className="text-sm font-semibold text-gray-900 mb-1">{step.title}</h3>
                <p className="text-xs text-gray-500 leading-relaxed">{step.description}</p>
              </Card>
            ))}
          </div>

          <Card className="mt-6 flex items-start gap-3">
            <CheckCircle2 className="w-[18px] h-[18px] text-emerald-600 shrink-0 mt-0.5" />
            <p className="text-sm text-gray-600">
              <span className="font-medium text-gray-900">No page goes live without proof.</span> Every publish is
              independently checked at its real public URL — a page is only ever marked live once we've confirmed it
              ourselves.
            </p>
          </Card>
        </div>
      </main>
    </AppLayout>
  );
}
