import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Sparkles, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { submitContactRequest } from '../api.js';

// The homepage's "Get in touch" destination (Pricing section, since billing
// isn't real yet — see Home.jsx's own comment) — collects a visitor's
// details and stores them in lpb_pseo_contact_requests (server/routes/
// contact.js, supabase/schema.sql) for the team to follow up with directly.
// No account/session required; this is deliberately reachable by a
// signed-out visitor.
export default function Contact() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await submitContactRequest({ name, email, company, message });
      setSubmitted(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <header className="border-b border-gray-100">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center gap-8">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <span className="flex w-8 h-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Sparkles className="w-[18px] h-[18px]" />
            </span>
            <span className="font-semibold text-gray-900 tracking-tight">QuickSEO</span>
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-md">
          <Link to="/" className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900 transition-colors mb-6">
            <ArrowLeft className="w-4 h-4" /> Back to home
          </Link>

          {submitted ? (
            <div className="text-center py-10">
              <span className="flex w-12 h-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 mx-auto mb-4">
                <CheckCircle2 className="w-6 h-6" />
              </span>
              <h1 className="font-serif text-2xl text-gray-900 mb-2">Thanks — we've got it.</h1>
              <p className="text-sm text-gray-500 mb-6">
                Someone from the QuickSEO team will reach out to you soon at the email you gave us.
              </p>
              <button onClick={() => navigate('/')} className="text-sm font-medium text-blue-600 hover:underline">
                Back to home
              </button>
            </div>
          ) : (
            <>
              <h1 className="font-serif text-3xl text-gray-900 tracking-tight mb-1.5">Get in touch</h1>
              <p className="text-sm text-gray-500 mb-8">
                Tell us a bit about you and your website — the QuickSEO team will reach out soon.
              </p>

              <form onSubmit={handleSubmit} className="space-y-4">
                <label className="block">
                  <span className="block text-sm font-medium text-gray-700 mb-1.5">
                    Name <span className="text-blue-600">*</span>
                  </span>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    className="w-full rounded-lg border-gray-300 text-sm placeholder:text-gray-400 shadow-sm focus:border-blue-500 focus:ring-blue-500"
                  />
                </label>
                <label className="block">
                  <span className="block text-sm font-medium text-gray-700 mb-1.5">
                    Email <span className="text-blue-600">*</span>
                  </span>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full rounded-lg border-gray-300 text-sm placeholder:text-gray-400 shadow-sm focus:border-blue-500 focus:ring-blue-500"
                  />
                </label>
                <label className="block">
                  <span className="block text-sm font-medium text-gray-700 mb-1.5">Company (optional)</span>
                  <input
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder="Acme Corp"
                    className="w-full rounded-lg border-gray-300 text-sm placeholder:text-gray-400 shadow-sm focus:border-blue-500 focus:ring-blue-500"
                  />
                </label>
                <label className="block">
                  <span className="block text-sm font-medium text-gray-700 mb-1.5">What are you looking for? (optional)</span>
                  <textarea
                    rows={4}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Tell us about your website and what you'd like to achieve…"
                    className="w-full rounded-lg border-gray-300 text-sm placeholder:text-gray-400 shadow-sm focus:border-blue-500 focus:ring-blue-500 resize-none"
                  />
                </label>

                {error && <p className="text-sm text-red-600">{error}</p>}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? 'Sending…' : 'Send'}
                </button>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
