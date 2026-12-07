import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Search, GitBranch, CheckCircle2, XCircle, Loader2, KeyRound, Server, ArrowLeft, Sparkles, Rocket, Globe, ListOrdered } from 'lucide-react';
import { analyzeAndRunPseo, fetchAiConfig } from '../api.js';
import PseoAgentLayout from '../components/pseo-agent/PseoAgentLayout.jsx';
import DeploymentMethodFields, {
  DEPLOYMENT_METHODS,
  EMPTY_DEPLOYMENT_FORMS,
  buildDeploymentConfigAndToken,
  isDeploymentFormComplete,
} from '../components/pseo-agent/DeploymentMethodFields.jsx';
import Card from '../components/ui/Card.jsx';
import Field from '../components/ui/Field.jsx';
import Button from '../components/ui/Button.jsx';
import Badge from '../components/ui/Badge.jsx';
import Alert, { InlineError } from '../components/ui/Alert.jsx';
import SegmentedControl from '../components/ui/SegmentedControl.jsx';
import SectionLabel from '../components/ui/SectionLabel.jsx';

// Same "http(s), well-formed" bar as the backend's own intakeWebsiteUrl()
// (server/pseo/websiteUrlIntake.js) — a UX nicety only (a fast, friendly
// error before ever hitting the network), not the source of truth; the
// backend re-validates independently and is what actually decides.
function validateUrl(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'Enter a website URL';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Enter a valid URL, including https://';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'URL must start with http:// or https://';
  }
  if (!parsed.hostname.includes('.')) {
    return 'Enter a valid website URL';
  }
  return '';
}

function ConnectionBadge({ state }) {
  if (state === 'verifying') {
    return (
      <Badge tone="running">
        <Loader2 className="w-3 h-3 animate-spin mr-1 inline" /> Verifying…
      </Badge>
    );
  }
  if (state === 'connected') {
    return (
      <Badge tone="live">
        <CheckCircle2 className="w-3 h-3 mr-1 inline" /> Connected
      </Badge>
    );
  }
  if (state === 'failed') {
    return (
      <Badge tone="failed">
        <XCircle className="w-3 h-3 mr-1 inline" /> Connection failed
      </Badge>
    );
  }
  return <Badge tone="neutral">Not connected</Badge>;
}

// The 4 publishing destinations — the user picks exactly ONE. GitHub is
// listed alongside the 3 deployment methods rather than being a separate,
// always-required "source" the others sit on top of — only the SELECTED
// method's credentials are collected/required (server/pseo/pseoRoutes.js's
// POST /analyze-and-run validates the same way: GitHub's owner/repo/token
// are only required when method === 'github').
const PUBLISH_METHOD_OPTIONS = [{ value: 'github', label: 'GitHub' }, ...DEPLOYMENT_METHODS];

// Real max enforced server-side (pseoRoutes.js's
// `Math.min(20, Math.max(1, Number(pagesToGenerate) || 5))`) — the dropdown
// never offers a value the backend would silently clamp down.
const MAX_PAGES = 20;
const PAGE_COUNT_VALUES = Array.from({ length: MAX_PAGES }, (_, i) => i + 1);

// The PSEO Agent's combined setup screen — the one and only entry point
// into the workflow (besides the home page's CTA). Only the selected
// publishing method's fields are ever shown or required; switching methods
// clears the credentials already entered rather than continuing to hold
// onto/potentially submit fields for a method that's no longer selected.
export default function PseoAgentSetup() {
  const navigate = useNavigate();
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [keywordInput, setKeywordInput] = useState('');
  // Resource-Based CTA feature, Phase 1 — optional. Crawled once server-side
  // at submit time and stored on the project; no CTA generation happens
  // from this yet (see pseoRoutes.js's POST /analyze-and-run).
  const [resourcePageUrl, setResourcePageUrl] = useState('');

  const [publishMethod, setPublishMethod] = useState('github');
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('');
  const [pseoOutputFolder, setPseoOutputFolder] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [deployForms, setDeployForms] = useState(EMPTY_DEPLOYMENT_FORMS);
  function handleDeployFieldChange(method, field, value) {
    setDeployForms((prev) => ({ ...prev, [method]: { ...prev[method], [field]: value } }));
  }

  const [pagesToGenerate, setPagesToGenerate] = useState(5);
  // Word-count-selector feature — no selection means "use the server's own
  // existing default range," never an error or a forced choice.

  // AI provider/model — a per-project choice the user makes (server/lib/
  // aiProvider.js's AI_MODELS registry, fetched fresh so this list never
  // drifts from what the backend supports). The server reports which
  // providers have a key and its default model; the form preselects a
  // provider that is configured, and warns if the user picks one that isn't.
  const [aiProviders, setAiProviders] = useState([]);
  const [aiProvider, setAiProvider] = useState('openai');
  const [aiModel, setAiModel] = useState('gpt-5.6-terra');
  useEffect(() => {
    fetchAiConfig()
      .then(({ providers }) => {
        setAiProviders(providers || []);
        // If OpenAI's key isn't actually configured on this server, don't
        // default to a selection that would just fail — fall back to
        // whichever provider genuinely has a key present, if any.
        const openaiEntry = (providers || []).find((p) => p.id === 'openai');
        if (openaiEntry?.keyConfigured) {
          // Preselect the model the server is configured for (OPENAI_MODEL).
          setAiModel(openaiEntry.defaultModel || openaiEntry.models?.[0]?.id || '');
        } else {
          const firstConfigured = (providers || []).find((p) => p.keyConfigured);
          if (firstConfigured) {
            setAiProvider(firstConfigured.id);
            setAiModel(firstConfigured.defaultModel || firstConfigured.models?.[0]?.id || '');
          }
        }
      })
      .catch(() => {
        // Non-fatal — the backend still applies its own env-based default if
        // aiProvider/aiModel end up omitted from the request entirely; this
        // selector is a UX nicety, not the source of truth.
      });
  }, []);
  function handleSelectAiProvider(providerId) {
    setAiProvider(providerId);
    const entry = aiProviders.find((p) => p.id === providerId);
    setAiModel(entry?.defaultModel || entry?.models?.[0]?.id || '');
  }
  const selectedProviderEntry = aiProviders.find((p) => p.id === aiProvider);
  const providerKeyMissing = Boolean(selectedProviderEntry && !selectedProviderEntry.keyConfigured);
  const aiProviderOptions = aiProviders.map((p) => ({ value: p.id, label: p.label, dot: p.keyConfigured ? 'bg-emerald-400' : 'bg-gray-300' }));

  const [fieldErrors, setFieldErrors] = useState({});
  const [connectionState, setConnectionState] = useState('idle'); // idle | verifying | connected | failed
  const [status, setStatus] = useState('idle'); // idle | loading | success | error
  const [serverError, setServerError] = useState('');

  const submitting = status === 'loading' || status === 'success';

  function handleSelectMethod(method) {
    if (method === publishMethod) return;
    setPublishMethod(method);
    setFieldErrors({});
    setConnectionState('idle');
  }

  function validate() {
    const errors = {};
    const urlError = validateUrl(websiteUrl);
    if (urlError) errors.websiteUrl = urlError;

    if (publishMethod === 'github') {
      if (!owner.trim()) errors.owner = 'Repository owner/org is required';
      if (!repo.trim()) errors.repo = 'Repository name is required';
      if (!githubToken.trim()) errors.token = 'A GitHub personal access token is required';
    } else if (!isDeploymentFormComplete(publishMethod, deployForms)) {
      errors.method = 'Fill in every required field for the selected publishing method.';
    }
    return errors;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting) return; // guards against a double-click/double-Enter firing two submits

    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setServerError('');
    setConnectionState('verifying');
    setStatus('loading');

    try {
      let config;
      let token;
      if (publishMethod === 'github') {
        config = {
          owner: owner.trim(),
          repo: repo.trim(),
          ...(branch.trim() ? { branch: branch.trim() } : {}),
          ...(pseoOutputFolder.trim() ? { pseoOutputFolder: pseoOutputFolder.trim() } : {}),
        };
        token = githubToken.trim();
      } else {
        ({ config, token } = buildDeploymentConfigAndToken(publishMethod, deployForms));
      }

      const result = await analyzeAndRunPseo({
        websiteUrl: websiteUrl.trim(),
        companyName: companyName.trim(),
        method: publishMethod,
        config,
        token,
        pagesToGenerate,
        keywordInput: keywordInput.trim() || undefined,
        aiProvider,
        aiModel,
        resourcePageUrl: resourcePageUrl.trim() || undefined,
      });
      if (!result?.project?.id) throw new Error('Analysis started but no project was created — check the server logs.');
      setConnectionState('connected');
      setStatus('success');
      // Credentials never need to be held in this component's state again —
      // they've already been sent, verified, encrypted, and stored server-side.
      setGithubToken('');
      setDeployForms(EMPTY_DEPLOYMENT_FORMS);
      // Connection verified → Content Preferences → keyword review →
      // finalize (the only action that starts generation). Never straight
      // to the run/progress page. Candidate keywords are passed via router
      // state (forwarded by the preferences page) for an instant first
      // render; the review page re-fetches them (they're already real,
      // persisted rows) if this state is ever missing, e.g. after a reload.
      navigate(`/projects/${result.project.id}/preferences`, {
        state: {
          project: result.project,
          plan: result.plan,
          entries: result.entries,
          inputAnalysis: result.inputAnalysis,
          warnings: result.warnings || [],
        },
      });
    } catch (err) {
      setServerError(err.message);
      setStatus('error');
      // A failure could be the credential verification itself, or a later
      // step (project creation, saving the target) — either way there's no
      // confirmed working connection yet, so the badge reads as failed
      // rather than guessing which stage broke.
      setConnectionState('failed');
    }
  }

  return (
    <PseoAgentLayout showNewLink={false}>
      <main className="px-4 sm:px-6 lg:px-8 py-8">
        <div className="max-w-6xl mx-auto">
          <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900 mb-4 transition-colors">
            <ArrowLeft className="w-4 h-4" /> Back to dashboard
          </Link>

          <div className="flex items-start gap-3 mb-6">
            <span className="flex w-10 h-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft">
              <Search className="w-5 h-5 text-accent" />
            </span>
            <div>
              <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Start a PSEO Strategy</h1>
              <p className="text-sm text-gray-500 mt-1">
                Tell us about your website and where pages should be published. You review the keyword plan before
                anything is generated.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} noValidate className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            {/* ---- Main column: website + publishing ---- */}
            <div className="lg:col-span-2 space-y-6">
              <Card padding="md">
                <SectionLabel icon={Globe}>Website</SectionLabel>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Field
                      label="Website URL"
                      required
                      type="url"
                      inputMode="url"
                      placeholder="https://example.com"
                      value={websiteUrl}
                      onChange={(e) => {
                        setWebsiteUrl(e.target.value);
                        if (fieldErrors.websiteUrl) setFieldErrors((f) => ({ ...f, websiteUrl: '' }));
                      }}
                      disabled={submitting}
                    />
                    <InlineError>{fieldErrors.websiteUrl}</InlineError>
                  </div>
                  <Field
                    label="Company name (optional)"
                    placeholder="Acme Corp"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    disabled={submitting}
                    helperText="Blank = your site's own title."
                  />
                  <div className="md:col-span-2">
                    <Field
                      label="Keyword / topic (optional)"
                      placeholder='e.g. "lead generation for manufacturing in Pune"'
                      value={keywordInput}
                      onChange={(e) => setKeywordInput(e.target.value)}
                      disabled={submitting}
                      helperText="Leave blank and we discover keywords from your site automatically."
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Field
                      label="Resource page URL (optional)"
                      type="url"
                      inputMode="url"
                      placeholder="https://example.com/resources"
                      value={resourcePageUrl}
                      onChange={(e) => setResourcePageUrl(e.target.value)}
                      disabled={submitting}
                      helperText="A page listing your guides or tools. We link relevant ones from generated pages."
                    />
                  </div>
                </div>
              </Card>

              <Card padding="md">
                <div className="flex items-center justify-between gap-3 mb-3">
                  <SectionLabel icon={Rocket}>Publishing method</SectionLabel>
                  <ConnectionBadge state={connectionState} />
                </div>
                <SegmentedControl options={PUBLISH_METHOD_OPTIONS} value={publishMethod} onChange={handleSelectMethod} disabled={submitting} />

                <div className="mt-5">
                  {publishMethod === 'github' && (
                    <div>
                      <p className="flex items-center gap-2 text-xs text-gray-500 mb-4">
                        <GitBranch className="w-4 h-4 text-gray-700 shrink-0" />
                        Pages are committed to this repository. We check access when you click Analyze.
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <Field
                            label="Repository owner / org"
                            placeholder="acme-inc"
                            value={owner}
                            onChange={(e) => {
                              setOwner(e.target.value);
                              if (fieldErrors.owner) setFieldErrors((f) => ({ ...f, owner: '' }));
                            }}
                            disabled={submitting}
                          />
                          <InlineError>{fieldErrors.owner}</InlineError>
                        </div>
                        <div>
                          <Field
                            label="Repository name"
                            placeholder="acme-website"
                            value={repo}
                            onChange={(e) => {
                              setRepo(e.target.value);
                              if (fieldErrors.repo) setFieldErrors((f) => ({ ...f, repo: '' }));
                            }}
                            disabled={submitting}
                          />
                          <InlineError>{fieldErrors.repo}</InlineError>
                        </div>
                        <Field
                          label="Branch (optional)"
                          placeholder="main"
                          value={branch}
                          onChange={(e) => setBranch(e.target.value)}
                          disabled={submitting}
                          helperText="Blank = the repository's default branch."
                        />
                        <Field
                          label="Output folder (optional)"
                          placeholder="pseo-pages"
                          value={pseoOutputFolder}
                          onChange={(e) => setPseoOutputFolder(e.target.value)}
                          disabled={submitting}
                          helperText="Usually leave empty: we pick a folder your site already serves."
                        />
                        <div className="md:col-span-2">
                          <Field
                            label="GitHub personal access token"
                            type="password"
                            autoComplete="off"
                            placeholder="ghp_…"
                            value={githubToken}
                            onChange={(e) => {
                              setGithubToken(e.target.value);
                              if (fieldErrors.token) setFieldErrors((f) => ({ ...f, token: '' }));
                            }}
                            disabled={submitting}
                            helperText="Needs Contents: Read and write on this repository."
                          />
                          <InlineError>{fieldErrors.token}</InlineError>
                        </div>
                      </div>
                    </div>
                  )}

                  {publishMethod !== 'github' && (
                    <div>
                      <p className="flex items-center gap-2 text-xs text-gray-500 mb-4">
                        <Server className="w-4 h-4 text-gray-700 shrink-0" />
                        Pages are published directly to this destination.
                      </p>
                      <DeploymentMethodFields
                        method={publishMethod}
                        onMethodChange={setPublishMethod}
                        forms={deployForms}
                        onFieldChange={handleDeployFieldChange}
                        disabled={submitting}
                        showMethodPicker={false}
                      />
                    </div>
                  )}
                  {fieldErrors.method && <p className="text-xs text-danger mt-2">{fieldErrors.method}</p>}

                  <p className="flex items-center gap-1.5 text-xs text-gray-400 mt-4">
                    <KeyRound className="w-3.5 h-3.5 shrink-0" /> Credentials are stored encrypted and never shown again.
                  </p>
                </div>
              </Card>
            </div>

            {/* ---- Sidebar: AI, pages, submit (stays in view on desktop) ---- */}
            <aside className="space-y-6 lg:sticky lg:top-6">
              <Card padding="md">
                <SectionLabel icon={Sparkles}>AI model</SectionLabel>
                <SegmentedControl options={aiProviderOptions} value={aiProvider} onChange={handleSelectAiProvider} disabled={submitting} />
                {providerKeyMissing && (
                  <p className="text-xs text-warning mt-2.5">
                    This provider's API key isn't set on the server, so generation will fail. Pick another provider or
                    add the key.
                  </p>
                )}
                {selectedProviderEntry?.models?.length > 1 && (
                  <div className="mt-4">
                    <Field as="select" label="Model" value={aiModel} onChange={(e) => setAiModel(e.target.value)} disabled={submitting}>
                      {selectedProviderEntry.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} — {m.description}
                        </option>
                      ))}
                    </Field>
                  </div>
                )}
                <p className="text-xs text-gray-400 mt-2">You can change this later in the project's connections.</p>
              </Card>

              <Card padding="md">
                <SectionLabel icon={ListOrdered}>Pages</SectionLabel>
                <Field
                  as="select"
                  label="Number of pages to generate"
                  value={pagesToGenerate}
                  onChange={(e) => setPagesToGenerate(Number(e.target.value))}
                  disabled={submitting}
                >
                  {PAGE_COUNT_VALUES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Field>

                <ol className="mt-4 space-y-1.5 text-xs text-gray-500 list-decimal list-inside">
                  <li>We analyze your site and plan keywords</li>
                  <li>You review and finalize the keyword list</li>
                  <li>Pages publish one at a time, each confirmed live</li>
                </ol>

                {status === 'error' && serverError && (
                  <div className="mt-4">
                    <Alert tone="danger">{serverError}</Alert>
                  </div>
                )}

                <div className="mt-5">
                  <Button type="submit" size="lg" loading={status === 'loading'} disabled={submitting} fullWidth>
                    {status === 'loading' ? 'Analyzing…' : 'Analyze Website'}
                  </Button>
                </div>
                {status === 'loading' && (
                  <p className="text-xs text-gray-400 text-center mt-2">
                    Checking your connection — this page moves on automatically.
                  </p>
                )}
              </Card>
            </aside>
          </form>
        </div>
      </main>
    </PseoAgentLayout>
  );
}
