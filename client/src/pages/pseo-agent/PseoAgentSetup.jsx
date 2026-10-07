import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, GitBranch, CheckCircle2, XCircle, Loader2, KeyRound, Server } from 'lucide-react';
import { analyzeAndRunPseo } from '../../api.js';
import { AppLayout } from '../../components/layout/AppLayout.jsx';
import { TopNav } from '../../components/layout/TopNav.jsx';
import DeploymentMethodFields, {
  DEPLOYMENT_METHODS,
  EMPTY_DEPLOYMENT_FORMS,
  buildDeploymentConfigAndToken,
  isDeploymentFormComplete,
} from '../../components/pseo-agent/DeploymentMethodFields.jsx';
import Card from '../../components/ui/Card.jsx';
import Field from '../../components/ui/Field.jsx';
import Button from '../../components/ui/Button.jsx';
import Badge from '../../components/ui/Badge.jsx';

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

const PAGE_COUNT_OPTIONS = [3, 5, 10, 15, 20, 50];
const HOSTING_OPTIONS = [{ value: 'none', label: 'GitHub only' }, ...DEPLOYMENT_METHODS];

// Word-count-selector feature. Mirrors server/pseo/wordCountTarget.js's own
// ABSOLUTE_MAX_WORDS — duplicated here (not imported) since the client and
// server are separate bundles with no shared module between them today,
// same small-duplicated-constant convention this codebase already accepts
// elsewhere (see pagePlanner.js's own comment on its local DEFAULT_WORD_RANGE).
// Kept deliberately in sync with the backend's own hard limit; the backend
// re-validates independently regardless of what this sends, so this value
// drifting would only ever produce a confusing UI error, never an
// enforcement gap.
const WORD_COUNT_ABSOLUTE_MAX = 4000;
const WORD_COUNT_PRESETS = [
  { key: '800-1200', label: '800–1,200', min: 800, max: 1200 },
  { key: '1200-1800', label: '1,200–1,800', min: 1200, max: 1800 },
  { key: '1800-2500', label: '1,800–2,500', min: 1800, max: 2500 },
];

// Page images. null (nothing chosen) = default behavior (no images); the
// server re-validates (server/pseo/contentPreferences.js). Placement is
// chosen by the pipeline, never by the user.
const IMAGE_COUNT_OPTIONS = [
  { count: 0, label: 'No images' },
  { count: 1, label: '1 image' },
  { count: 2, label: '2 images' },
];

function buildContentPreferences(imageCount) {
  if (imageCount === null) return undefined;
  return { images: imageCount === 0 ? { mode: 'none', count: 0 } : { mode: 'custom', count: imageCount } };
}

// Turns the selector's own UI state into either a validated { min, max }
// target to send, or a validation error — `null` selection (no pill
// chosen) is valid and means "use PSEO Agent's own default behavior,"
// never an error. Only the 'custom' path can actually fail validation; the
// three presets are always well-formed by construction.
function resolveWordCountSelection(option, customMin, customMax) {
  if (!option) return { value: null, error: null };
  const preset = WORD_COUNT_PRESETS.find((p) => p.key === option);
  if (preset) return { value: { min: preset.min, max: preset.max }, error: null };

  // 'custom'
  if (customMin === '' || customMax === '') {
    return { value: null, error: 'Enter both a minimum and a maximum word count.' };
  }
  const min = Number(customMin);
  const max = Number(customMax);
  if (!Number.isInteger(min) || !Number.isInteger(max)) {
    return { value: null, error: 'Minimum and maximum must be whole numbers (no decimals).' };
  }
  if (min <= 0 || max <= 0) return { value: null, error: 'Minimum and maximum must be positive.' };
  if (min < 100) return { value: null, error: 'Minimum word count must be at least 100.' };
  if (min > max) return { value: null, error: 'Minimum cannot be greater than maximum.' };
  if (min === max) return { value: null, error: 'Minimum and maximum must differ — choose a real range, not an exact word count.' };
  if (max > WORD_COUNT_ABSOLUTE_MAX) {
    return { value: null, error: `Maximum cannot exceed ${WORD_COUNT_ABSOLUTE_MAX.toLocaleString()} words.` };
  }
  return { value: { min, max }, error: null };
}

// The PSEO Agent's combined initial setup screen (CLAUDE.md: "deployment
// setup happens during initial setup," not a later, separate step). Collects
// EVERYTHING the whole workflow needs — website, company, hosting/deployment
// credentials, GitHub source, page count — behind one "Analyze Website"
// action. Supersedes the old, github-only PseoNew.jsx: this is the one and
// only entry point into the PSEO Agent workflow now (see App.jsx/
// Dashboard.jsx).
export default function PseoAgentSetup() {
  const navigate = useNavigate();
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('');
  const [token, setToken] = useState('');
  const [pagesToGenerate, setPagesToGenerate] = useState(5);
  // Word-count-selector feature — `null` means no explicit choice, which
  // the server treats as "use its own existing default range" (never an
  // error, never a forced selection).
  const [wordCountOption, setWordCountOption] = useState(null);
  const [customMinWords, setCustomMinWords] = useState('');
  const [customMaxWords, setCustomMaxWords] = useState('');
  const [imageCount, setImageCount] = useState(null);

  const [hostingMethod, setHostingMethod] = useState('none');
  const [deployForms, setDeployForms] = useState(EMPTY_DEPLOYMENT_FORMS);
  function handleDeployFieldChange(method, field, value) {
    setDeployForms((prev) => ({ ...prev, [method]: { ...prev[method], [field]: value } }));
  }

  const [fieldErrors, setFieldErrors] = useState({});
  const [connectionState, setConnectionState] = useState('idle'); // idle | verifying | connected | failed
  const [status, setStatus] = useState('idle'); // idle | loading | success | error
  const [serverError, setServerError] = useState('');

  const submitting = status === 'loading' || status === 'success';

  function validate() {
    const errors = {};
    const urlError = validateUrl(websiteUrl);
    if (urlError) errors.websiteUrl = urlError;
    if (!owner.trim()) errors.owner = 'Repository owner/org is required';
    if (!repo.trim()) errors.repo = 'Repository name is required';
    if (!token.trim()) errors.token = 'A GitHub personal access token is required';
    if (hostingMethod !== 'none' && !isDeploymentFormComplete(hostingMethod, deployForms)) {
      errors.hosting = 'Fill in every required field for the selected hosting/deployment method, or choose "GitHub only".';
    }
    // Backend validation is mandatory regardless of this check (the server
    // independently re-validates via wordCountTarget.js) — this is purely a
    // fast, friendly UX check so a malformed custom range never even makes
    // it to the network.
    const wc = resolveWordCountSelection(wordCountOption, customMinWords, customMaxWords);
    if (wordCountOption && wc.error) errors.wordCount = wc.error;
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
      let deploymentFields = {};
      if (hostingMethod !== 'none') {
        const { config: deploymentConfig, token: deploymentToken } = buildDeploymentConfigAndToken(hostingMethod, deployForms);
        deploymentFields = { deploymentMethod: hostingMethod, deploymentConfig, deploymentToken };
      }

      const { value: wordCountTarget } = resolveWordCountSelection(wordCountOption, customMinWords, customMaxWords);

      const result = await analyzeAndRunPseo({
        websiteUrl: websiteUrl.trim(),
        companyName: companyName.trim(),
        method: 'github',
        config: { owner: owner.trim(), repo: repo.trim(), ...(branch.trim() ? { branch: branch.trim() } : {}) },
        token: token.trim(),
        pagesToGenerate,
        wordCountTarget,
        contentPreferences: buildContentPreferences(imageCount),
        ...deploymentFields,
      });
      if (!result?.project?.id) throw new Error('Analysis started but no project was created — check the server logs.');
      setConnectionState('connected');
      setStatus('success');
      // Tokens never need to be held in this component's state again —
      // they've already been sent, verified, encrypted, and stored server-side.
      setToken('');
      navigate(`/pseo-agent/projects/${result.project.id}`, { state: { warnings: result.warnings || [] } });
    } catch (err) {
      setServerError(err.message);
      setStatus('error');
      // A failure could be the GitHub verification itself, or a later step
      // (project creation, saving the target) — either way there's no
      // confirmed working connection yet, so the badge reads as failed
      // rather than guessing which stage broke.
      setConnectionState('failed');
    }
  }

  return (
    <AppLayout>
      <TopNav title="Start a PSEO Strategy" />
      <main className="flex-1 overflow-y-auto px-4 py-8">
        <div className="max-w-xl mx-auto">
          <Card padding="lg">
            <div className="flex items-center gap-2 mb-1">
              <Search className="w-5 h-5 text-blue-600" />
              <h1 className="text-xl font-semibold text-gray-900">Start a PSEO Strategy</h1>
            </div>
            <p className="text-sm text-gray-500 mb-8">
              Enter your website, connect where pages get published, and pick a page count. Once you click Analyze,
              we read your site, plan a batch of keyword-targeted pages, generate all of them, then publish them
              automatically — one at a time, no further clicks needed.
            </p>

            <form onSubmit={handleSubmit} className="space-y-6" noValidate>
              <div className="space-y-5">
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
                  helperText="The site we'll analyze to build your content strategy."
                />
                {fieldErrors.websiteUrl && <p className="text-sm text-red-600 -mt-3">{fieldErrors.websiteUrl}</p>}

                <Field
                  label="Company name (optional)"
                  placeholder="Acme Corp"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  disabled={submitting}
                  helperText="Leave blank and we'll use your site's own title."
                />
              </div>

              <div className="border-t border-gray-100 pt-5">
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-2">
                    <GitBranch className="w-4 h-4 text-gray-700" />
                    <h2 className="text-sm font-semibold text-gray-900">Publishing source (GitHub)</h2>
                  </div>
                  <ConnectionBadge state={connectionState} />
                </div>
                <p className="text-xs text-gray-500 mb-4">
                  Where generated pages get committed. Connect a repository you have write access to — we verify
                  access when you click Analyze, before anything is saved.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                    {fieldErrors.owner && <p className="text-xs text-red-600 mt-1">{fieldErrors.owner}</p>}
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
                    {fieldErrors.repo && <p className="text-xs text-red-600 mt-1">{fieldErrors.repo}</p>}
                  </div>
                </div>

                <div className="mt-3">
                  <Field
                    label="Branch (optional)"
                    placeholder="main"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    disabled={submitting}
                    helperText="Leave blank to use the repository's default branch."
                  />
                </div>

                <div className="mt-3">
                  <Field
                    label="GitHub personal access token"
                    type="password"
                    autoComplete="off"
                    placeholder="ghp_…"
                    value={token}
                    onChange={(e) => {
                      setToken(e.target.value);
                      if (fieldErrors.token) setFieldErrors((f) => ({ ...f, token: '' }));
                    }}
                    disabled={submitting}
                    helperText="Needs Contents: Read and write on this repository. Stored encrypted, never shown again."
                  />
                  {fieldErrors.token && <p className="text-xs text-red-600 mt-1">{fieldErrors.token}</p>}
                </div>
                <p className="flex items-center gap-1.5 text-xs text-gray-400 mt-2">
                  <KeyRound className="w-3.5 h-3.5" /> Your token is encrypted on our server and is never sent back to
                  any browser once saved.
                </p>
              </div>

              <div className="border-t border-gray-100 pt-5">
                <div className="flex items-center gap-2 mb-1">
                  <Server className="w-4 h-4 text-gray-700" />
                  <h2 className="text-sm font-semibold text-gray-900">Hosting / Deployment</h2>
                </div>
                <p className="text-xs text-gray-500 mb-3">
                  Optional. Pick a separate host that makes pages live — Vercel, a VPS, or WordPress. Leave "GitHub
                  only" selected if your repository already deploys itself (e.g. a site this app already built).
                </p>
                <div className="flex flex-wrap gap-2 mb-3">
                  {HOSTING_OPTIONS.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      disabled={submitting}
                      onClick={() => setHostingMethod(m.value)}
                      className={`px-3 py-1.5 rounded-[6px] text-sm font-medium border transition-colors disabled:opacity-50 ${
                        hostingMethod === m.value
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {hostingMethod !== 'none' && (
                  <DeploymentMethodFields
                    method={hostingMethod}
                    onMethodChange={setHostingMethod}
                    forms={deployForms}
                    onFieldChange={handleDeployFieldChange}
                    disabled={submitting}
                    showMethodPicker={false}
                  />
                )}
                {fieldErrors.hosting && <p className="text-xs text-red-600 mt-2">{fieldErrors.hosting}</p>}
              </div>

              <div className="border-t border-gray-100 pt-5">
                <span className="block text-sm font-medium text-gray-700 mb-1.5">Pages to generate</span>
                <div className="flex flex-wrap gap-2">
                  {PAGE_COUNT_OPTIONS.map((n) => (
                    <button
                      type="button"
                      key={n}
                      disabled={submitting}
                      onClick={() => setPagesToGenerate(n)}
                      className={`px-3 py-1.5 rounded-[6px] text-sm font-medium border transition-colors disabled:opacity-50 ${
                        pagesToGenerate === n
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-gray-400 mt-1.5">
                  All pages generate together first. Once every page is generated, they publish one at a time — each
                  one confirmed live before the next starts.
                </p>
              </div>

              <div className="border-t border-gray-100 pt-5">
                <span className="block text-sm font-medium text-gray-700 mb-1.5">Word count</span>
                <div className="flex flex-wrap gap-2">
                  {WORD_COUNT_PRESETS.map((p) => (
                    <button
                      type="button"
                      key={p.key}
                      disabled={submitting}
                      onClick={() => setWordCountOption(wordCountOption === p.key ? null : p.key)}
                      className={`px-3 py-1.5 rounded-[6px] text-sm font-medium border transition-colors disabled:opacity-50 ${
                        wordCountOption === p.key
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setWordCountOption(wordCountOption === 'custom' ? null : 'custom')}
                    className={`px-3 py-1.5 rounded-[6px] text-sm font-medium border transition-colors disabled:opacity-50 ${
                      wordCountOption === 'custom'
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    Custom range
                  </button>
                </div>

                {wordCountOption === 'custom' && (
                  <div className="mt-3 grid grid-cols-2 gap-3 max-w-xs">
                    <Field
                      label="Minimum"
                      type="number"
                      inputMode="numeric"
                      min={100}
                      max={WORD_COUNT_ABSOLUTE_MAX}
                      step={1}
                      placeholder="800"
                      value={customMinWords}
                      onChange={(e) => setCustomMinWords(e.target.value)}
                      disabled={submitting}
                    />
                    <Field
                      label="Maximum"
                      type="number"
                      inputMode="numeric"
                      min={100}
                      max={WORD_COUNT_ABSOLUTE_MAX}
                      step={1}
                      placeholder="4000"
                      value={customMaxWords}
                      onChange={(e) => setCustomMaxWords(e.target.value)}
                      disabled={submitting}
                    />
                  </div>
                )}
                {fieldErrors.wordCount && <p className="text-xs text-red-600 mt-2">{fieldErrors.wordCount}</p>}
                <p className="text-xs text-gray-400 mt-1.5">
                  {wordCountOption
                    ? 'A target range for each generated page — not an exact word-count promise.'
                    : `Defaults to a concise ~1,000–1,200 words per page. Maximum allowed: ${WORD_COUNT_ABSOLUTE_MAX.toLocaleString()} words.`}
                </p>
              </div>

              <div className="border-t border-gray-100 pt-5">
                <span className="block text-sm font-medium text-gray-700 mb-1.5">Images</span>
                <div className="flex flex-wrap gap-2">
                  {IMAGE_COUNT_OPTIONS.map((o) => (
                    <button
                      type="button"
                      key={o.count}
                      disabled={submitting}
                      onClick={() => setImageCount(imageCount === o.count ? null : o.count)}
                      className={`px-3 py-1.5 rounded-[6px] text-sm font-medium border transition-colors disabled:opacity-50 ${
                        imageCount === o.count
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-gray-400 mt-1.5">
                  {imageCount
                    ? 'Images are placed automatically where they fit the article best.'
                    : 'Defaults to no images per page.'}
                </p>
              </div>

              {status === 'error' && serverError && <p className="text-sm text-red-600">{serverError}</p>}

              <Button type="submit" size="lg" loading={status === 'loading'} disabled={submitting} fullWidth>
                {status === 'loading' ? 'Analyzing…' : 'Analyze Website'}
              </Button>

              {status === 'loading' && (
                <p className="text-xs text-gray-400 text-center">
                  Verifying your connections, then starting page generation — this page will move on automatically.
                </p>
              )}
            </form>
          </Card>
        </div>
      </main>
    </AppLayout>
  );
}
