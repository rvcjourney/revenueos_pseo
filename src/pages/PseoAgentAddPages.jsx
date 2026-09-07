import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, FilePlus2, Sparkles, Info } from 'lucide-react';
import { fetchProjects, fetchAiConfig, updateProjectAiConfig, planNextPseoBatch } from '../api.js';
import PseoAgentLayout from '../components/pseo-agent/PseoAgentLayout.jsx';
import Card from '../components/ui/Card.jsx';
import Field from '../components/ui/Field.jsx';
import Button from '../components/ui/Button.jsx';
import Skeleton from '../components/ui/Skeleton.jsx';

// Real max enforced server-side (pseoRoutes.js's POST /plans, same clamp as
// POST /analyze-and-run) — the dropdown never offers a value the backend
// would silently clamp down.
const MAX_PAGES = 20;
const PAGE_COUNT_VALUES = Array.from({ length: MAX_PAGES }, (_, i) => i + 1);

// "Existing Project -> Create New Page": the SECOND, lightweight entry point
// into the PSEO pipeline, for a project that's already set up. Deliberately
// asks for nothing about publishing — no method picker, no GitHub/VPS/
// WordPress fields, no credentials, no domain. Those already belong to this
// project (its already-verified lpb_pseo_publish_targets rows) and are
// reused automatically the moment this batch is finalized and published;
// see the plan at .claude/plans — "Existing Created Project -> Create New
// Page" shows only Keywords / AI model / Page count / Create Pages.
//
// From here on this is the EXACT SAME pipeline Mode 1 (PseoAgentSetup.jsx)
// already uses, just entered with an existing projectId instead of a new
// one: POST /plans (keyword generation when no keywords given, via the same
// analyzeUserInput()/gap-analysis branch analyze-and-run itself uses) ->
// the mandatory keyword-review gate (PseoAgentReview.jsx, unmodified) ->
// POST /finalize-keywords -> the existing sequential generate/validate/
// publish/verify engine (unmodified), which resolves this project's
// already-connected publish target on its own — nothing new is wired up
// here. POST /analyze-and-run (Mode 1) is never called and never touched.
export default function PseoAgentAddPages() {
  const { id: projectId } = useParams();
  const navigate = useNavigate();

  const [project, setProject] = useState(null); // null = loading
  const [loadError, setLoadError] = useState('');

  const [keywordInput, setKeywordInput] = useState('');
  const [pagesToGenerate, setPagesToGenerate] = useState(5);

  // Pre-filled from the project's own already-saved ai_provider/ai_model
  // (GET /api/projects already returns these — no new backend field
  // needed) so the selector shows what will actually be used if the user
  // changes nothing, not a fresh, possibly-different default.
  const [aiProviders, setAiProviders] = useState([]);
  const [aiProvider, setAiProvider] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [originalAiProvider, setOriginalAiProvider] = useState('');
  const [originalAiModel, setOriginalAiModel] = useState('');

  const [status, setStatus] = useState('idle'); // idle | loading | error
  const [serverError, setServerError] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchProjects(), fetchAiConfig().catch(() => ({ providers: [] }))])
      .then(([projects, aiConfigResult]) => {
        if (cancelled) return;
        const found = (projects || []).find((p) => p.id === projectId);
        if (!found) {
          setLoadError('Project not found.');
          return;
        }
        setProject(found);
        setAiProviders(aiConfigResult.providers || []);
        const provider = found.ai_provider || (aiConfigResult.providers || [])[0]?.id || 'openai';
        const providerEntry = (aiConfigResult.providers || []).find((p) => p.id === provider);
        const model = found.ai_model || providerEntry?.models?.[0]?.id || '';
        setAiProvider(provider);
        setAiModel(model);
        setOriginalAiProvider(provider);
        setOriginalAiModel(model);
      })
      .catch((err) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  function handleSelectAiProvider(providerId) {
    setAiProvider(providerId);
    const entry = aiProviders.find((p) => p.id === providerId);
    setAiModel(entry?.models?.[0]?.id || '');
  }
  const selectedProviderEntry = aiProviders.find((p) => p.id === aiProvider);
  const modelChanged = aiProvider !== originalAiProvider || aiModel !== originalAiModel;

  const submitting = status === 'loading';

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting) return;

    setServerError('');
    setStatus('loading');
    try {
      // Changing the model here is a permanent, project-level setting
      // (PATCH /projects/:id/ai-config), not scoped to just this batch —
      // every future generation for this project uses it too. Only written
      // if the user actually changed the pre-filled selection.
      if (modelChanged) {
        await updateProjectAiConfig(projectId, { aiProvider, aiModel });
      }

      const result = await planNextPseoBatch({
        projectId,
        keywordInput: keywordInput.trim() || undefined,
        pagesToGenerate,
      });

      // Same mandatory keyword-review gate Mode 1 uses — nothing generates
      // or publishes until the user finalizes their selection there.
      navigate(`/projects/${projectId}/review`, {
        state: { project, plan: result.plan, entries: result.entries },
      });
    } catch (err) {
      setServerError(err.message);
      setStatus('error');
    }
  }

  if (loadError) {
    return (
      <PseoAgentLayout>
        <main className="px-4 py-8">
          <div className="max-w-xl mx-auto">
            <p className="text-sm text-red-600">{loadError}</p>
            <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-indigo-600 hover:text-indigo-700 mt-3">
              <ArrowLeft className="w-4 h-4" /> Back to dashboard
            </Link>
          </div>
        </main>
      </PseoAgentLayout>
    );
  }

  return (
    <PseoAgentLayout project={project} activeTab="activity" showNewLink={false}>
      <main className="px-4 py-8">
        <div className="max-w-xl mx-auto">
          <Link
            to={`/projects/${projectId}`}
            className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700 mb-4"
          >
            <ArrowLeft className="w-4 h-4" /> Back to workflow
          </Link>

          <Card padding="lg">
            <div className="flex items-center gap-2 mb-1">
              <FilePlus2 className="w-5 h-5 text-indigo-600" />
              <h1 className="text-xl font-semibold text-slate-900">Create new pages</h1>
            </div>
            {project === null ? (
              <Skeleton className="h-4 w-40 mb-8" />
            ) : (
              <p className="text-sm text-slate-500 mb-8">
                For <span className="font-medium text-slate-700">{project.company_name}</span>. Publishing is already
                connected for this website — these pages will go through the exact same generate → validate →
                publish → verify pipeline and publish automatically using that existing connection.
              </p>
            )}

            <form onSubmit={handleSubmit} className="space-y-6" noValidate>
              <Field
                label="Keyword / topic (optional)"
                placeholder='e.g. "lead generation for manufacturing in Pune" or "how to grow a business"'
                value={keywordInput}
                onChange={(e) => setKeywordInput(e.target.value)}
                disabled={submitting || project === null}
                helperText="Leave blank to use automatic keyword discovery from your site, exactly like a new project's setup. Either way, you review and finalize the keywords before anything is generated."
              />

              <div className="border-t border-slate-100 pt-5">
                <div className="flex items-center gap-2 mb-1">
                  <Sparkles className="w-4 h-4 text-indigo-600" />
                  <span className="block text-sm font-medium text-slate-700">AI model</span>
                </div>
                <p className="text-xs text-slate-500 mb-3">Powers keyword planning, research, and content generation.</p>
                {project === null ? (
                  <Skeleton className="h-9 w-full" />
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2 mb-2">
                      {aiProviders.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          disabled={submitting}
                          onClick={() => handleSelectAiProvider(p.id)}
                          className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors disabled:opacity-50 ${
                            aiProvider === p.id
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {p.label}
                          <span className={`ml-1.5 inline-block w-1.5 h-1.5 rounded-full ${p.keyConfigured ? 'bg-emerald-400' : 'bg-slate-300'}`} />
                        </button>
                      ))}
                    </div>
                    {selectedProviderEntry?.models?.length > 1 && (
                      <div className="max-w-xs mb-2">
                        <Field as="select" label="Model" value={aiModel} onChange={(e) => setAiModel(e.target.value)} disabled={submitting}>
                          {selectedProviderEntry.models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label} — {m.description}
                            </option>
                          ))}
                        </Field>
                      </div>
                    )}
                    {/* Explicit, unmissable notice: this is a permanent,
                        project-level setting (PATCH /projects/:id/ai-config),
                        not scoped to just this batch of pages. */}
                    <p className="flex items-start gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 mt-2">
                      <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      Changing the model here updates this project's default AI model for all future page generations
                      too, not just this batch.
                    </p>
                  </>
                )}
              </div>

              <div className="border-t border-slate-100 pt-5 max-w-[12rem]">
                <Field
                  as="select"
                  label="Number of pages"
                  value={pagesToGenerate}
                  onChange={(e) => setPagesToGenerate(Number(e.target.value))}
                  disabled={submitting || project === null}
                >
                  {PAGE_COUNT_VALUES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Field>
                <p className="text-xs text-slate-400 mt-1.5">
                  Pages publish one at a time — each one confirmed live before the next starts.
                </p>
              </div>

              {status === 'error' && serverError && <p className="text-sm text-red-600">{serverError}</p>}

              <Button type="submit" size="lg" loading={submitting} disabled={submitting || project === null} fullWidth>
                {submitting ? 'Planning…' : 'Create Pages'}
              </Button>
            </form>
          </Card>
        </div>
      </main>
    </PseoAgentLayout>
  );
}
