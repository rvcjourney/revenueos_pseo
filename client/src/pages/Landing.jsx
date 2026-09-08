import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';

const FEATURES = [
  { icon: '⚡', title: 'AI Page Generation', desc: 'Generate optimized landing pages in minutes using AI-powered content pipelines tailored to your keywords.' },
  { icon: '📊', title: 'Programmatic Scale', desc: 'Turn a website and a keyword list into a batch of unique, indexable SEO pages with zero manual effort.' },
  { icon: '🎯', title: 'SEO, GEO & AEO Angles', desc: 'Every page is planned for traditional search, AI answer engines, and voice/featured-snippet answers at once.' },
  { icon: '🔗', title: 'Internal Linking', desc: 'Generated pages link back into your site\'s own real routes — never an invented or broken path.' },
  { icon: '🛡️', title: 'Live Verification', desc: 'A page is only ever marked live once its real public URL has been independently confirmed to serve it.' },
  { icon: '🚀', title: 'One-Click Publishing', desc: 'Publish straight to GitHub, Vercel, a VPS, or WordPress — one at a time, each one confirmed before the next.' },
];

const STEPS = [
  { n: '01', title: 'Describe your site', desc: 'Tell us about your company and what you want built — we design, build, and deploy a live website for you.' },
  { n: '02', title: 'Connect a publishing target', desc: 'GitHub, Vercel, a VPS, or WordPress — wherever your pages should actually go live.' },
  { n: '03', title: 'Generate a content strategy', desc: 'A keyword-targeted content calendar, planned for SEO, GEO, and AEO.' },
  { n: '04', title: 'Publish and monitor', desc: 'Pages publish one at a time, each one verified live, with results visible from your dashboard.' },
];

const PLANS = [
  {
    name: 'Starter', price: '$79', desc: 'For small teams getting started.',
    pages: '1 site + 500 pages/mo', highlight: false,
    features: ['1 generated website', '500 pages generated/mo', 'AI generation', 'Basic analytics', 'Email support'],
  },
  {
    name: 'Growth', price: '$249', desc: 'For growing teams and agencies.',
    pages: '5,000 pages/mo', highlight: true,
    features: ['Unlimited sites', '5,000 pages generated/mo', 'All publishing targets', 'Advanced analytics', 'Custom domains', 'Priority support'],
  },
  {
    name: 'Scale', price: '$699', desc: 'For high-volume programmatic needs.',
    pages: '25,000 pages/mo', highlight: false,
    features: ['25,000 pages generated/mo', 'Unlimited everything', 'API access', 'Dedicated success manager'],
  },
];

export default function Landing() {
  const navigate = useNavigate();
  const [billingAnnual, setBillingAnnual] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="min-h-full bg-white text-gray-900">
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-gray-100">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center gap-8">
          <a href="#" className="flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 bg-blue-600 rounded-[6px] flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-white" />
            </div>
            <span className="font-semibold text-gray-900">QuickSEO</span>
          </a>
          <nav className="hidden md:flex items-center gap-6 flex-1">
            {['Features', 'How It Works', 'Pricing'].map((item) => (
              <a key={item} href={`#${item.toLowerCase().replace(/\s+/g, '-')}`} className="text-sm text-gray-600 hover:text-gray-900 transition-colors font-medium">
                {item}
              </a>
            ))}
          </nav>
          <div className="hidden md:flex items-center gap-3 ml-auto">
            <button onClick={() => navigate('/login')} className="text-sm font-medium text-gray-600 hover:text-gray-900 transition-colors">
              Log in
            </button>
            <button onClick={() => navigate('/login')} className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-[6px] hover:bg-blue-700 transition-colors shadow-sm">
              Start Generating
            </button>
          </div>
          <button className="md:hidden ml-auto text-gray-600" onClick={() => setMobileMenuOpen((o) => !o)} aria-label="Toggle menu">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        </div>
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-gray-100 bg-white px-6 py-4 flex flex-col gap-3">
            {['Features', 'How It Works', 'Pricing'].map((item) => (
              <a key={item} href={`#${item.toLowerCase().replace(/\s+/g, '-')}`} className="text-sm text-gray-700 font-medium">
                {item}
              </a>
            ))}
            <button onClick={() => navigate('/login')} className="mt-2 w-full py-2 bg-blue-600 text-white text-sm font-medium rounded-[6px]">
              Start Generating
            </button>
          </div>
        )}
      </header>

      <section className="pt-20 pb-16 px-6 max-w-6xl mx-auto">
        <div className="text-center mb-12">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-blue-50 rounded-full border border-blue-100 text-blue-700 text-xs font-medium mb-6">
            <span className="w-1.5 h-1.5 bg-blue-600 rounded-full animate-pulse" />
            AI-built websites, with programmatic SEO built in
          </div>
          <h1 className="font-serif text-5xl md:text-6xl text-gray-900 leading-[1.1] mb-6 max-w-3xl mx-auto">
            From one description to a<br />
            <span className="text-blue-600">Live, SEO-Ready</span> Website
          </h1>
          <p className="text-lg text-gray-500 max-w-xl mx-auto mb-8 leading-relaxed">
            Describe your company and we design, build, and deploy a real website — then grow it with a
            keyword-targeted content strategy, published one verified page at a time.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button onClick={() => navigate('/login')} className="px-6 py-3 bg-blue-600 text-white font-medium rounded-[6px] hover:bg-blue-700 transition-colors shadow-sm text-base">
              Start Generating — Free
            </button>
            <a href="#how-it-works" className="px-6 py-3 border border-gray-200 bg-white text-gray-700 font-medium rounded-[6px] hover:bg-gray-50 transition-colors text-base flex items-center gap-2">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                <polygon points="5 3 19 12 5 21 5 3" />
              </svg>
              See How It Works
            </a>
          </div>
          <p className="text-xs text-gray-400 mt-3">No credit card required</p>
        </div>
      </section>

      <section id="features" className="py-20 px-6 max-w-6xl mx-auto">
        <div className="text-center mb-14">
          <h2 className="font-serif text-4xl text-gray-900 mb-3">Everything for programmatic SEO</h2>
          <p className="text-gray-500 max-w-lg mx-auto">
            QuickSEO handles every stage of the workflow — from the first draft of your site to a
            growing library of ranked pages.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {FEATURES.map((f) => (
            <div key={f.title} className="p-5 border border-gray-200 rounded-[8px] bg-white hover:border-blue-200 hover:shadow-sm transition-all duration-150">
              <div className="text-2xl mb-3">{f.icon}</div>
              <h3 className="font-semibold text-gray-900 text-sm mb-2">{f.title}</h3>
              <p className="text-sm text-gray-500 leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="how-it-works" className="py-20 px-6 bg-gray-50/60 border-y border-gray-100">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-14">
            <h2 className="font-serif text-4xl text-gray-900 mb-3">From description to ranked pages</h2>
            <p className="text-gray-500 max-w-lg mx-auto">A simple four-step process, from your first prompt to a growing library of live pages.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6 relative">
            {STEPS.map((s, i) => (
              <div key={s.n} className="relative">
                <div className="bg-white border border-gray-200 rounded-[8px] p-5 h-full hover:shadow-sm transition-shadow">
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
        </div>
      </section>

      <section id="pricing" className="py-20 px-6 max-w-5xl mx-auto">
        <div className="text-center mb-10">
          <h2 className="font-serif text-4xl text-gray-900 mb-3">Simple, transparent pricing</h2>
          <p className="text-gray-500 mb-6">Scale up or down as your site and content strategy grow.</p>
          <div className="inline-flex items-center gap-2 bg-gray-100 rounded-full p-1">
            {['Monthly', 'Annual'].map((t) => (
              <button
                key={t}
                onClick={() => setBillingAnnual(t === 'Annual')}
                className={`px-4 py-1.5 text-sm font-medium rounded-full transition-all ${
                  (t === 'Annual') === billingAnnual ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'
                }`}
              >
                {t} {t === 'Annual' && <span className="text-blue-600 font-semibold">-20%</span>}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {PLANS.map((plan) => {
            const price = billingAnnual ? `$${Math.round(parseInt(plan.price.slice(1), 10) * 0.8)}` : plan.price;
            return (
              <div
                key={plan.name}
                className={`rounded-[10px] border p-6 flex flex-col ${
                  plan.highlight ? 'border-blue-600 shadow-lg shadow-blue-100 relative' : 'border-gray-200 bg-white'
                }`}
              >
                {plan.highlight && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 bg-blue-600 text-white text-xs font-semibold rounded-full">
                    Most Popular
                  </div>
                )}
                <div className={`rounded-[8px] p-5 mb-5 ${plan.highlight ? 'bg-blue-600' : 'bg-gray-50'}`}>
                  <h3 className={`font-semibold mb-1 ${plan.highlight ? 'text-white' : 'text-gray-900'}`}>{plan.name}</h3>
                  <p className={`text-xs mb-3 ${plan.highlight ? 'text-blue-100' : 'text-gray-500'}`}>{plan.desc}</p>
                  <div className="flex items-baseline gap-1">
                    <span className={`font-serif text-3xl ${plan.highlight ? 'text-white' : 'text-gray-900'}`}>{price}</span>
                    <span className={`text-sm ${plan.highlight ? 'text-blue-200' : 'text-gray-400'}`}>/mo</span>
                  </div>
                  <div className={`text-xs font-mono mt-1 ${plan.highlight ? 'text-blue-200' : 'text-gray-400'}`}>{plan.pages}</div>
                </div>
                <ul className="flex flex-col gap-2.5 flex-1 mb-5">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-2.5 text-sm text-gray-700">
                      <svg className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                      </svg>
                      {f}
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => navigate('/login')}
                  className={`w-full py-2.5 rounded-[6px] text-sm font-semibold transition-colors ${
                    plan.highlight ? 'bg-white text-blue-600 hover:bg-blue-50' : 'bg-blue-600 text-white hover:bg-blue-700'
                  }`}
                >
                  Get Started
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <section className="py-20 px-6 bg-gray-900">
        <div className="max-w-2xl mx-auto text-center">
          <h2 className="font-serif text-4xl text-white mb-4">Ready to build and grow your site?</h2>
          <p className="text-gray-400 mb-8 text-lg">Describe your company and see a live, deployed website in minutes.</p>
          <button onClick={() => navigate('/login')} className="px-8 py-3 bg-blue-600 text-white font-semibold rounded-[6px] hover:bg-blue-500 transition-colors text-base shadow-lg">
            Start Generating
          </button>
        </div>
      </section>

      <footer className="border-t border-gray-200 py-10 px-6">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-blue-600 rounded flex items-center justify-center">
              <Sparkles className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="font-semibold text-sm text-gray-900">QuickSEO</span>
          </div>
          <p className="text-xs text-gray-400">© 2026 QuickSEO. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
