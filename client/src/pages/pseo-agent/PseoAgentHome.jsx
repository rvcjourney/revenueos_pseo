import { useNavigate } from 'react-router-dom';
import { Search, Sparkles, GitBranch, Rocket, CheckCircle2 } from 'lucide-react';
import PseoAgentLayout from '../../components/pseo-agent/PseoAgentLayout.jsx';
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
    <PseoAgentLayout showNewLink={false}>
      <main>
        <div className="bg-gradient-to-b from-slate-950 to-slate-900 text-white">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-20 sm:py-28 text-center">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-300 bg-indigo-500/10 border border-indigo-400/20 rounded-full px-3 py-1 mb-6">
              <Sparkles className="w-3 h-3" /> Programmatic SEO, on autopilot
            </div>
            <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight mb-5">PSEO Agent</h1>
            <p className="text-lg text-slate-300 max-w-xl mx-auto mb-10">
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
                <span className="absolute top-4 right-4 text-xs font-medium text-slate-300">{i + 1}</span>
                <div className="w-9 h-9 rounded-lg bg-indigo-50 flex items-center justify-center mb-3">
                  <step.icon className="w-4.5 h-4.5 text-indigo-600" />
                </div>
                <h3 className="text-sm font-semibold text-slate-900 mb-1">{step.title}</h3>
                <p className="text-xs text-slate-500 leading-relaxed">{step.description}</p>
              </Card>
            ))}
          </div>

          <Card className="mt-6 flex items-start gap-3">
            <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 shrink-0 mt-0.5" />
            <p className="text-sm text-slate-600">
              <span className="font-medium text-slate-900">No page goes live without proof.</span> Every publish is
              independently checked at its real public URL — a page is only ever marked live once we've confirmed it
              ourselves.
            </p>
          </Card>
        </div>
      </main>
    </PseoAgentLayout>
  );
}
