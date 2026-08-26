import Field from '../ui/Field.jsx';

// Shared "pick a hosting/deployment method, then fill in its credential
// fields" building block — used identically by PublishTargetsSection.jsx
// (the "Manage connections" surface) and PseoAgentSetup.jsx's combined
// initial setup form, which collects hosting/deployment credentials up
// front rather than as a later, separate step. Every field name here
// matches what the backend adapters actually read
// (server/pseo/publishers/vercelAdapter.js/vpsAdapter.js/
// wordpressAdapter.js) — see buildDeploymentConfigAndToken() below.

export const DEPLOYMENT_METHODS = [
  { value: 'vercel', label: 'Vercel' },
  { value: 'vps', label: 'VPS' },
  { value: 'wordpress', label: 'WordPress' },
];

export const EMPTY_DEPLOYMENT_FORMS = {
  vercel: { projectId: '', teamId: '', deployHookUrl: '', pageUrlTemplate: '', token: '' },
  vps: { sshHost: '', sshPort: '22', sshUsername: '', remotePath: '', hostKeyFingerprint: '', pageUrlTemplate: '', token: '' },
  // pageUrlTemplate/authorId are both optional — omitting either preserves
  // WordPress's own default behavior exactly (data.link as the canonical
  // URL; the authenticated account as the post author). See
  // server/pseo/publishers/wordpressAdapter.js for exactly how each is used.
  wordpress: { siteUrl: '', username: '', pageUrlTemplate: '', authorId: '', token: '' },
};

// Turns one method's form values into the { config, token } shape
// saveAndVerifyPublishTarget()/POST /analyze-and-run actually expect —
// mirrors server/pseo/publishTargets.js's own config field names exactly, so
// there is exactly one place (here) that has to stay in sync with the
// backend adapters' expected config shape.
export function buildDeploymentConfigAndToken(method, forms) {
  if (method === 'vercel') {
    const f = forms.vercel;
    return {
      config: {
        projectId: f.projectId.trim(),
        ...(f.teamId.trim() ? { teamId: f.teamId.trim() } : {}),
        ...(f.deployHookUrl.trim() ? { deployHookUrl: f.deployHookUrl.trim() } : {}),
        ...(f.pageUrlTemplate.trim() ? { pageUrlTemplate: f.pageUrlTemplate.trim() } : {}),
      },
      token: f.token.trim(),
    };
  }
  if (method === 'vps') {
    const f = forms.vps;
    return {
      config: {
        sshHost: f.sshHost.trim(),
        sshPort: Number(f.sshPort) || 22,
        sshUsername: f.sshUsername.trim(),
        remotePath: f.remotePath.trim(),
        hostKeyFingerprint: f.hostKeyFingerprint.trim(),
        ...(f.pageUrlTemplate.trim() ? { pageUrlTemplate: f.pageUrlTemplate.trim() } : {}),
      },
      token: f.token.trim(),
    };
  }
  const f = forms.wordpress;
  return { config: { siteUrl: f.siteUrl.trim(), username: f.username.trim() }, token: f.token.trim() };
}

// A method is "fillable" (safe to submit) once its own required fields are
// non-empty — used to gate a submit button without duplicating this list a
// third time at each call site.
export function isDeploymentFormComplete(method, forms) {
  if (method === 'vercel') return Boolean(forms.vercel.projectId.trim() && forms.vercel.token.trim());
  if (method === 'vps') {
    const f = forms.vps;
    // pageUrlTemplate is now REQUIRED, not optional — the backend
    // (vpsAdapter.js's verifyViaSftp()) refuses to connect a target without
    // one, since remotePath alone (a server-side filesystem path) can never
    // be turned into the public URL needed to verify a page actually went
    // live. A target saved without it would otherwise upload successfully
    // via SFTP and then run a guaranteed-to-fail 8-minute live-check.
    return Boolean(
      f.sshHost.trim() && f.sshUsername.trim() && f.remotePath.trim() && f.hostKeyFingerprint.trim() && f.pageUrlTemplate.trim() && f.token.trim()
    );
  }
  if (method === 'wordpress') {
    const f = forms.wordpress;
    return Boolean(f.siteUrl.trim() && f.username.trim() && f.token.trim());
  }
  return false;
}

export default function DeploymentMethodFields({ method, onMethodChange, forms, onFieldChange, disabled, showMethodPicker = true }) {
  const set = (m, field) => (e) => onFieldChange(m, field, e.target.value);

  return (
    <div className="space-y-3">
      {showMethodPicker && (
        <div className="flex flex-wrap gap-2">
          {DEPLOYMENT_METHODS.map((m) => (
            <button
              key={m.value}
              type="button"
              disabled={disabled}
              onClick={() => onMethodChange(m.value)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors disabled:opacity-50 ${
                method === m.value
                  ? 'bg-indigo-600 border-indigo-600 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      )}

      {method === 'vercel' && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Field label="Project ID" placeholder="prj_xxx" value={forms.vercel.projectId} onChange={set('vercel', 'projectId')} disabled={disabled} />
            <Field label="Team ID (optional)" placeholder="team_xxx" value={forms.vercel.teamId} onChange={set('vercel', 'teamId')} disabled={disabled} />
          </div>
          <Field
            label="Deploy Hook URL (optional)"
            placeholder="https://api.vercel.com/v1/hooks/…"
            value={forms.vercel.deployHookUrl}
            onChange={set('vercel', 'deployHookUrl')}
            disabled={disabled}
            helperText="Only used as a fallback when no GitHub source is connected."
          />
          <Field
            label="Page URL template (optional)"
            placeholder="https://mysite.com/insights/{slug}"
            value={forms.vercel.pageUrlTemplate}
            onChange={set('vercel', 'pageUrlTemplate')}
            disabled={disabled}
            helperText="Lets us confirm the specific page went live, not just the deployment."
          />
          <Field
            label="Vercel API token"
            type="password"
            autoComplete="off"
            value={forms.vercel.token}
            onChange={set('vercel', 'token')}
            disabled={disabled}
          />
        </div>
      )}

      {method === 'vps' && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Field label="SSH host" placeholder="1.2.3.4 or myhost.com" value={forms.vps.sshHost} onChange={set('vps', 'sshHost')} disabled={disabled} />
            <Field label="SSH port" placeholder="22" value={forms.vps.sshPort} onChange={set('vps', 'sshPort')} disabled={disabled} />
          </div>
          <Field label="SSH username" placeholder="deploy" value={forms.vps.sshUsername} onChange={set('vps', 'sshUsername')} disabled={disabled} />
          <Field
            label="Remote path"
            placeholder="/var/www/pseo-pages"
            value={forms.vps.remotePath}
            onChange={set('vps', 'remotePath')}
            disabled={disabled}
            helperText="The server-side FILESYSTEM directory pages are uploaded to via SFTP — not a URL. Set the public URL separately below."
          />
          <Field
            label="Host key fingerprint"
            placeholder="SHA256:…"
            value={forms.vps.hostKeyFingerprint}
            onChange={set('vps', 'hostKeyFingerprint')}
            disabled={disabled}
            helperText="Get this with: ssh-keyscan <host> | ssh-keygen -lf -"
          />
          <Field
            label="Page URL template"
            placeholder="https://mysite.com/{filename}"
            value={forms.vps.pageUrlTemplate}
            onChange={set('vps', 'pageUrlTemplate')}
            disabled={disabled}
            helperText='Required. This is the PUBLIC BROWSER URL the page is actually served at — never the same as "Remote path" above, which is only the server-side filesystem location the file is uploaded to. Use {filename} for the exact uploaded file (e.g. "my-page.html"), or {slug} for the bare slug with no extension.'
          />
          <Field
            label="SSH private key"
            as="textarea"
            rows={4}
            className="font-mono text-xs"
            autoComplete="off"
            placeholder="-----BEGIN OPENSSH PRIVATE KEY-----…"
            value={forms.vps.token}
            onChange={set('vps', 'token')}
            disabled={disabled}
            helperText="Use a dedicated, passphrase-less deploy key — never your personal key."
          />
        </div>
      )}

      {method === 'wordpress' && (
        <div className="space-y-2">
          <Field label="Site URL" placeholder="https://myshop.com" value={forms.wordpress.siteUrl} onChange={set('wordpress', 'siteUrl')} disabled={disabled} />
          <Field label="Username" value={forms.wordpress.username} onChange={set('wordpress', 'username')} disabled={disabled} />
          <Field
            label="Application password"
            type="password"
            autoComplete="off"
            value={forms.wordpress.token}
            onChange={set('wordpress', 'token')}
            disabled={disabled}
            helperText="Create one under WordPress Admin → Users → Profile → Application Passwords."
          />
        </div>
      )}
    </div>
  );
}
