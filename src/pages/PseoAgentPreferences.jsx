import { useEffect, useState } from 'react';
import { useParams, useLocation, useNavigate, Link } from 'react-router-dom';
import { SlidersHorizontal, Image as ImageIcon, ListTree, MousePointerClick, FileText, ArrowLeft, ChartColumn } from 'lucide-react';
import { fetchContentPreferences, saveContentPreferences, estimateCredits } from '../api.js';
import PseoAgentLayout from '../components/pseo-agent/PseoAgentLayout.jsx';
import Card from '../components/ui/Card.jsx';
import Field from '../components/ui/Field.jsx';
import Button from '../components/ui/Button.jsx';
import Skeleton from '../components/ui/Skeleton.jsx';
import Alert, { InlineError } from '../components/ui/Alert.jsx';
import SegmentedControl from '../components/ui/SegmentedControl.jsx';
import SectionLabel from '../components/ui/SectionLabel.jsx';
import SiteShellCard from '../components/pseo-agent/SiteShellCard.jsx';
import {
  WORD_COUNT_ABSOLUTE_MAX,
  WORD_COUNT_OPTIONS,
  IMAGE_MODE_OPTIONS,
  IMAGE_COUNT_OPTIONS,
  TOC_OPTIONS,
  CTA_PLACEMENT_OPTIONS,
  CTA_MODE_OPTIONS,
  TOC_WARNING,
  BELOW_TOC_NEEDS_SIDEBAR,
  DEFAULT_FORM,
  formFromPreferences,
  unsupportedReason,
  buildContentPreferences,
  optionsWithCredits,
  STATS_TITLE,
  STATS_DESCRIPTION,
  statsOptions,
  statsChargeNote,
  showStatsOption,
} from '../lib/contentPreferences.js';

const METHOD_LABEL = { github: 'GitHub', vercel: 'Vercel', vps: 'VPS', wordpress: 'WordPress' };

// Step 2 of the workflow: Setup (connection verified) → Content Preferences
// → Keyword review → Generate. Saving here never starts generation — only
// "Finalize Keywords" on the review page does. Preferences are stored on the
// project (server: pseo_projects.content_preferences), so returning to this
// page later shows what was saved. Router state from Setup (plan/entries)
// is passed through to the review page untouched.
export default function PseoAgentPreferences() {
  const { id: projectId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const [form, setForm] = useState(DEFAULT_FORM);
  const [capabilities, setCapabilities] = useState(null);
  // Credits per page for the current selections, worked out by the server
  // (server/routes/credits.js) — the same rules used when pages are generated.
  const [credits, setCredits] = useState(null);
  const [publishMethod, setPublishMethod] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState({ field: '', message: '' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchContentPreferences(projectId);
        if (cancelled) return;
        setForm(formFromPreferences(data.contentPreferences));
        setCapabilities(data.capabilities);
        setPublishMethod(data.publishMethod);
      } catch (err) {
        if (!cancelled) setLoadError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (loading) return;
    const { value, error: formError } = buildContentPreferences(form, capabilities);
    if (formError) return;
    let cancelled = false;
    estimateCredits(projectId, { contentPreferences: value })
      // Credits switched off: show no credit costs at all.
      .then((c) => !cancelled && setCredits(c?.mode === 'off' ? null : c))
      .catch(() => !cancelled && setCredits(null));
    return () => {
      cancelled = true;
    };
  }, [projectId, form, capabilities, loading]);

  const set = (key) => (value) => {
    // The CTA below the TOC needs a sidebar TOC: switching the TOC back to
    // Default moves that CTA to the end of the article.
    setForm((f) => ({ ...f, [key]: value, ...(key === 'toc' && !['left', 'right'].includes(value) && f.ctaPlacement === 'below-toc' ? { ctaPlacement: 'end' } : {}) }));
    if (error.message) setError({ field: '', message: '' });
  };

  const withAvailability = (options, group) =>
    options.map((o) => {
      const reason =
        unsupportedReason(capabilities, group, o.value) ||
        (group === 'ctaPlacement' && o.value === 'below-toc' && !['left', 'right'].includes(form.toc) ? BELOW_TOC_NEEDS_SIDEBAR : null);
      return reason ? { ...o, disabled: true, title: reason } : o;
    });

  async function handleContinue() {
    const { value, error: formError, field } = buildContentPreferences(form, capabilities);
    if (formError) {
      setError({ field, message: formError });
      return;
    }
    setSaving(true);
    setError({ field: '', message: '' });
    try {
      await saveContentPreferences(projectId, value);
      navigate(`/projects/${projectId}/review`, { state: location.state || undefined });
    } catch (err) {
      setError({ field: 'save', message: err.message });
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <PseoAgentLayout>
        <main className="px-4 py-10">
          <div className="max-w-2xl mx-auto space-y-4">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-96 w-full" />
          </div>
        </main>
      </PseoAgentLayout>
    );
  }

  if (loadError) {
    return (
      <PseoAgentLayout>
        <main className="px-4 py-10">
          <div className="max-w-2xl mx-auto">
            <Card padding="lg">
              <Alert tone="danger">{loadError}</Alert>
            </Card>
          </div>
        </main>
      </PseoAgentLayout>
    );
  }

  const floatingReason = unsupportedReason(capabilities, 'ctaPlacement', 'floating');

  return (
    <PseoAgentLayout>
      <main className="px-4 py-10">
        <div className="max-w-2xl mx-auto space-y-5">
          <Card padding="lg">
            <div className="flex items-center gap-2 mb-1.5">
              <span className="flex w-8 h-8 items-center justify-center rounded-lg bg-accent-soft">
                <SlidersHorizontal className="w-4 h-4 text-accent" />
              </span>
              <h1 className="text-xl font-bold text-gray-900 tracking-tight">Content Preferences</h1>
            </div>
            <p className="text-sm text-gray-500 leading-relaxed pl-10">
              Your publishing connection is verified{publishMethod ? ` (${METHOD_LABEL[publishMethod] || publishMethod})` : ''}. Choose how each page
              should look, then review your keywords. Nothing is generated until you finalize the keywords. Leave anything on
              Default to keep the standard behavior.
            </p>
          </Card>

          <Card padding="lg">
            <div className="space-y-7">
              <div>
                <SectionLabel icon={ImageIcon}>Images</SectionLabel>
                <SegmentedControl options={IMAGE_MODE_OPTIONS} value={form.imageMode} onChange={set('imageMode')} disabled={saving} />
                {form.imageMode === 'custom' && (
                  <div className="mt-3">
                    <span className="block text-xs font-medium text-gray-600 mb-1.5">Images per page</span>
                    <SegmentedControl options={optionsWithCredits(IMAGE_COUNT_OPTIONS, 'imageCount', credits?.componentCredits)} value={form.imageCount} onChange={set('imageCount')} disabled={saving} />
                  </div>
                )}
                {error.field === 'images' && <InlineError>{error.message}</InlineError>}
                <p className="text-xs text-gray-400 mt-1.5 leading-relaxed">
                  {form.imageMode === 'custom'
                    ? 'The first image represents the keyword and industry; any others illustrate key ideas from the article. Placement is chosen automatically. Each image adds roughly 30–60 seconds of generation time per page.'
                    : form.imageMode === 'none'
                      ? 'Pages are generated without images.'
                      : 'Default keeps the standard behavior (no generated images).'}
                </p>
              </div>

              <div className="border-t border-gray-100 pt-6">
                <SectionLabel icon={ListTree}>Table of contents</SectionLabel>
                <SegmentedControl options={optionsWithCredits(withAvailability(TOC_OPTIONS, 'toc'), 'toc', credits?.componentCredits)} value={form.toc} onChange={set('toc')} disabled={saving} />
                {error.field === 'toc' && <InlineError>{error.message}</InlineError>}
                <Alert tone="warning" className="mt-3">
                  {TOC_WARNING}
                </Alert>
              </div>

              <div className="border-t border-gray-100 pt-6">
                <SectionLabel icon={MousePointerClick}>CTA placement</SectionLabel>
                <SegmentedControl options={optionsWithCredits(withAvailability(CTA_PLACEMENT_OPTIONS, 'ctaPlacement'), 'ctaPlacement', credits?.componentCredits)} value={form.ctaPlacement} onChange={set('ctaPlacement')} disabled={saving} />
                {error.field === 'ctaPlacement' && <InlineError>{error.message}</InlineError>}
                {floatingReason && <p className="text-xs text-gray-400 mt-1.5">Sticky floating CTA is unavailable: {floatingReason}</p>}
                {form.ctaPlacement === 'below-toc' && (
                  <p className="text-xs text-gray-400 mt-1.5 leading-relaxed">
                    A CTA button stays under the TOC while readers scroll, and the full CTA stays at the end of the article. On phones only the end CTA is shown.
                  </p>
                )}

                <span className="block text-xs font-medium text-gray-600 mt-4 mb-1.5">CTA type</span>
                <SegmentedControl options={optionsWithCredits(CTA_MODE_OPTIONS, 'ctaMode', credits?.componentCredits)} value={form.ctaMode} onChange={set('ctaMode')} disabled={saving} />
                <p className="text-xs text-gray-400 mt-1.5 leading-relaxed">
                  {form.ctaMode === 'interactive'
                    ? "Adds a few questions based on the article and your company's verified services; every answer opens your website's contact page. If we can't verify your services or find your contact page, the standard CTA is used instead."
                    : 'The standard call to action with your configured message and destination.'}
                </p>
              </div>

              {showStatsOption(capabilities) && (
                <div className="border-t border-gray-100 pt-6">
                  <SectionLabel icon={ChartColumn}>{STATS_TITLE}</SectionLabel>
                  <SegmentedControl options={optionsWithCredits(statsOptions(capabilities), 'stats', credits?.componentCredits)} value={form.stats} onChange={set('stats')} disabled={saving} />
                  {error.field === 'stats' && <InlineError>{error.message}</InlineError>}
                  <p className="text-xs text-gray-400 mt-1.5 leading-relaxed">
                    {STATS_DESCRIPTION}
                    {!capabilities.stats.available ? ` ${capabilities.stats.reason}` : ''}
                  </p>
                </div>
              )}

              <div className="border-t border-gray-100 pt-6">
                <SectionLabel icon={FileText}>Word count</SectionLabel>
                <SegmentedControl
                  options={WORD_COUNT_OPTIONS}
                  value={form.wordCountOption}
                  onChange={(v) => set('wordCountOption')(form.wordCountOption === v ? null : v)}
                  disabled={saving}
                />
                {form.wordCountOption === 'custom' && (
                  <div className="grid grid-cols-2 gap-3 mt-3 max-w-xs">
                    <Field
                      label="Minimum"
                      type="number"
                      inputMode="numeric"
                      min={100}
                      max={WORD_COUNT_ABSOLUTE_MAX}
                      step={1}
                      placeholder="800"
                      value={form.customMinWords}
                      onChange={(e) => set('customMinWords')(e.target.value)}
                      disabled={saving}
                    />
                    <Field
                      label="Maximum"
                      type="number"
                      inputMode="numeric"
                      min={100}
                      max={WORD_COUNT_ABSOLUTE_MAX}
                      step={1}
                      placeholder="4000"
                      value={form.customMaxWords}
                      onChange={(e) => set('customMaxWords')(e.target.value)}
                      disabled={saving}
                    />
                  </div>
                )}
                {error.field === 'wordCount' && <InlineError>{error.message}</InlineError>}
                <p className="text-xs text-gray-400 mt-1.5 leading-relaxed">
                  {form.wordCountOption
                    ? 'A target range for each generated page — not an exact word-count promise.'
                    : `Defaults to a concise ~1,000–1,200 words per page. Maximum allowed: ${WORD_COUNT_ABSOLUTE_MAX.toLocaleString()} words.`}
                </p>
              </div>
            </div>
          </Card>

          {/* Only static HTML pages (VPS upload, GitHub static files) use the stored header & footer. */}
          {(publishMethod === 'vps' || publishMethod === 'github') && <SiteShellCard projectId={projectId} />}

          <Card padding="lg">
            {credits && (
              <div className="mb-4 text-sm text-gray-600">
                <p>
                  Credits per page: <span className="font-semibold text-gray-900 tabular-nums">{credits.perPage}</span>
                </p>
                <p className="text-xs text-gray-400 mt-0.5">{credits.breakdown.map((b) => `${b.label} ${b.credits}`).join(' + ')}</p>
                {statsChargeNote(credits) && <p className="text-xs text-gray-400 mt-0.5">{statsChargeNote(credits)}</p>}
              </div>
            )}
            {error.field === 'save' && <Alert tone="danger" className="mb-3">{error.message}</Alert>}
            <Button size="lg" fullWidth loading={saving} disabled={saving} onClick={handleContinue}>
              {saving ? 'Saving…' : 'Continue to keyword review'}
            </Button>
            <p className="text-xs text-gray-400 mt-2 text-center">Nothing is generated yet — you'll review and finalize your keywords next.</p>
            <div className="mt-3 text-center">
              <Link to="/" className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-gray-600">
                <ArrowLeft className="w-3.5 h-3.5" /> Back to projects
              </Link>
            </div>
          </Card>
        </div>
      </main>
    </PseoAgentLayout>
  );
}
