import { useNavigate } from 'react-router-dom';
import { Search, GitBranch, Rocket, Sparkles, ListChecks, LayoutDashboard, CheckCircle2 } from 'lucide-react';

// The public marketing homepage — "/" for a signed-out visitor (App.jsx
// branches "/" on auth state: this page when signed out, Dashboard when
// signed in). Every feature listed here is real, already-shipped
// functionality (see the actual pipeline: PseoAgentSetup -> Review ->
// AddPages -> Run -> Connections/PublishedPages) — nothing invented. The
// "Pricing" section deliberately shows no dollar figures: there is no real
// billing system yet (same honesty rule CreditsBadge.jsx already follows),
// so this says so plainly instead of making up numbers on a live site real
// visitors will see.
const FEATURES = [
  { icon: Search, title: 'Analyzes your real website', desc: 'Reads your site to understand what it does, who it serves, and where it already ranks — no manual brief required.' },
  { icon: ListChecks, title: 'You review every keyword first', desc: 'Nothing generates until you finalize the keyword list yourself — automatic discovery or your own topic, either way you approve it.' },
  { icon: Sparkles, title: 'SEO, GEO & AEO in one pass', desc: 'Every page is planned for traditional search, AI answer engines, and voice/featured-snippet answers at once.' },
  { icon: GitBranch, title: 'Written, validated, rendered', desc: 'Each page is generated and checked as a real batch before anything is published.' },
  { icon: Rocket, title: 'Published one page at a time', desc: 'Every publish is independently verified live at its real public URL before the next page starts.' },
  { icon: LayoutDashboard, title: 'One dashboard, every website', desc: 'Manage all of your connected websites, activity, and published pages from a single place.' },
];

const STEPS = [
  { n: '01', title: 'Add your website', desc: 'Enter your site URL — a topic or keyword if you have one, or let QuickSEO find opportunities automatically.' },
  { n: '02', title: 'Review the keyword list', desc: 'See exactly what will be generated and finalize your keyword selection before anything is created.' },
  { n: '03', title: 'Pages generate and validate', desc: 'Every page is written and checked as one batch, section by section.' },
  { n: '04', title: 'Publish, verified live', desc: 'Pages go live one at a time — each one confirmed reachable at its real URL before the next begins.' },
];

export default function Home() {
  const navigate = useNavigate();

  return (
    <div className="min-h-full bg-white text-gray-900">
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-gray-100">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center gap-8">
          <a href="#" className="flex items-center gap-2.5 shrink-0">
            <span className="flex w-8 h-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Sparkles className="w-[18px] h-[18px]" />
            </span>
            <span className="font-semibold text-gray-900 tracking-tight">QuickSEO</span>
          </a>
          <nav className="hidden md:flex items-center gap-6 flex-1">
            <a href="#features" className="text-sm text-gray-600 hover:text-gray-900 transition-colors font-medium">Features</a>
            <a href="#how-it-works" className="text-sm text-gray-600 hover:text-gray-900 transition-colors font-medium">How It Works</a>
            <a href="#pricing" className="text-sm text-gray-600 hover:text-gray-900 transition-colors font-medium">Pricing</a>
          </nav>
          <div className="flex items-center gap-3 ml-auto">
            <button onClick={() => navigate('/login')} className="text-sm font-medium text-gray-600 hover:text-gray-900 transition-colors">
              Log in
            </button>
            <button onClick={() => navigate('/login')} className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors shadow-sm">
              Get Started
            </button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="pt-20 pb-16 px-6 max-w-6xl mx-auto">
        <div className="text-center mb-16">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-blue-50 rounded-full border border-blue-100 text-blue-700 text-xs font-medium mb-6">
            <span className="w-1.5 h-1.5 bg-blue-600 rounded-full animate-pulse" />
            Programmatic SEO, run by an agent that verifies its own work
          </div>
          <h1 className="font-serif text-5xl md:text-6xl text-gray-900 leading-[1.1] mb-6 max-w-3xl mx-auto">
            Turn one website into a<br />
            <span className="text-blue-600">Growing Library</span> of Ranked Pages
          </h1>
          <p className="text-lg text-gray-500 max-w-xl mx-auto mb-8 leading-relaxed">
            QuickSEO analyzes your website, plans a keyword-targeted content strategy across SEO, GEO and AEO, then
            writes, validates, and publishes pages one at a time — each one confirmed live before the next begins.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button onClick={() => navigate('/login')} className="px-6 py-3 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors shadow-sm text-base">
              Start Generating
            </button>
            <a href="#how-it-works" className="px-6 py-3 border border-gray-200 bg-white text-gray-700 font-medium rounded-lg hover:bg-gray-50 transition-colors text-base">
              See How It Works
            </a>
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="py-20 px-6 max-w-6xl mx-auto">
        <div className="text-center mb-14">
          <h2 className="font-serif text-4xl text-gray-900 mb-3">Everything for programmatic SEO</h2>
          <p className="text-gray-500 max-w-lg mx-auto">From keyword discovery to a verified-live page — QuickSEO handles the whole workflow.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {FEATURES.map((f) => (
            <div key={f.title} className="p-5 border border-gray-200 rounded-lg bg-white hover:border-blue-200 hover:shadow-sm transition-all duration-150">
              <div className="w-9 h-9 rounded-lg bg-blue-50 flex items-center justify-center mb-3">
                <f.icon className="w-[18px] h-[18px] text-blue-600" />
              </div>
              <h3 className="font-semibold text-gray-900 text-sm mb-2">{f.title}</h3>
              <p className="text-sm text-gray-500 leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="py-20 px-6 bg-gray-50/60 border-y border-gray-100">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-14">
            <h2 className="font-serif text-4xl text-gray-900 mb-3">From website to ranked pages</h2>
            <p className="text-gray-500 max-w-lg mx-auto">A simple four-step process — you're in control of the keyword list at every step.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6 relative">
            {STEPS.map((s, i) => (
              <div key={s.n} className="relative">
                <div className="bg-white border border-gray-200 rounded-lg p-5 h-full hover:shadow-sm transition-shadow">
                  <div className="font-mono text-xs font-bold text-blue-600 mb-3">{s.n}</div>
                  <h3 className="font-semibold text-gray-900 mb-2 text-sm">{s.title}</h3>
                  <p className="text-sm text-gray-500 leading-relaxed">{s.desc}</p>
                </div>
                {i < STEPS.length - 1 && (
                  <div className="hidden md:flex absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 z-10 w-5 h-5 bg-white border border-gray-200 rounded-full items-center justify-center text-gray-400">
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="mt-8 flex items-center justify-center gap-2 text-sm text-gray-500">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            No page goes live without proof — every publish is independently checked at its real public URL.
          </div>
        </div>
      </section>

      {/* Pricing — honest: there's no self-serve billing yet, so this
          doesn't claim it's free, it routes to a real "get in touch" form
          (Contact.jsx) instead of inventing a price. */}
      <section id="pricing" className="py-20 px-6 max-w-3xl mx-auto text-center">
        <h2 className="font-serif text-4xl text-gray-900 mb-3">Pricing</h2>
        <p className="text-gray-500 max-w-lg mx-auto mb-8">
          QuickSEO isn't self-serve yet — pricing depends on your website and how many pages you need. Tell us a bit
          about what you're looking for and we'll follow up with you directly.
        </p>
        <div className="border border-gray-200 rounded-lg p-8 bg-gray-50/60">
          <p className="text-gray-700 font-medium mb-2">Get in touch and we'll reach out soon.</p>
          <p className="text-sm text-gray-500 mb-6">Leave your details and the QuickSEO team will contact you directly.</p>
          <button onClick={() => navigate('/contact')} className="px-6 py-2.5 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors shadow-sm text-sm">
            Contact Us
          </button>
        </div>
      </section>

      {/* CTA */}
      <section className="py-20 px-6 bg-gray-900">
        <div className="max-w-2xl mx-auto text-center">
          <h2 className="font-serif text-4xl text-white mb-4">Ready to grow your organic traffic?</h2>
          <p className="text-gray-400 mb-8 text-lg">Add your website and see your first keyword strategy in minutes.</p>
          <button onClick={() => navigate('/login')} className="px-8 py-3 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-500 transition-colors text-base shadow-lg">
            Start Generating
          </button>
        </div>
      </section>

      <footer className="border-t border-gray-200 py-10 px-6">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="flex w-6 h-6 items-center justify-center rounded bg-blue-600 text-white">
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <span className="font-semibold text-sm text-gray-900">QuickSEO</span>
          </div>
          <p className="text-xs text-gray-400">© 2026 QuickSEO. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
