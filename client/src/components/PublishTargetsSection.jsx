import { useEffect, useState } from 'react';
import { GitBranch, Rocket, CheckCircle2, XCircle, Trash2 } from 'lucide-react';
import { fetchPublishTargets, savePublishTarget, deletePublishTarget } from '../api.js';
import Card from './ui/Card.jsx';
import Field from './ui/Field.jsx';
import Button from './ui/Button.jsx';
import Badge from './ui/Badge.jsx';
import Skeleton from './ui/Skeleton.jsx';
import DeploymentMethodFields, { EMPTY_DEPLOYMENT_FORMS, buildDeploymentConfigAndToken } from './pseo-agent/DeploymentMethodFields.jsx';

// PSEO publishing connections — "Final Stage: Deployment Integration"
// multi-connection support. A project can hold up to two independent
// connections at once: a 'github' SOURCE (commits pages) and a SEPARATE
// 'vercel'/'vps'/'wordpress' DEPLOYMENT (makes them live) — see
// server/pseo/publishTargets.js's pickSourceTarget()/pickDeploymentTarget().
// Mirrors two existing patterns rather than inventing new ones:
// the PSEO Agent's ConnectionBadge 4-state chip + credential-field layout,
// and CustomDomainsSection.jsx's per-row two-step-confirm disconnect. The
// deployment method field groups (Vercel/VPS/WordPress) live in
// DeploymentMethodFields.jsx, shared with the PSEO Agent's own combined
// initial-setup form (pages/pseo-agent/PseoAgentSetup.jsx) so the exact same
// fields never have to be maintained in two places.

function ConnectionBadge({ status }) {
  if (status === 'verified') {
    return (
      <Badge tone="live">
        <CheckCircle2 className="w-3 h-3 mr-1 inline" /> Connected
      </Badge>
    );
  }
  if (status === 'failed') {
    return (
      <Badge tone="failed">
        <XCircle className="w-3 h-3 mr-1 inline" /> Connection failed
      </Badge>
    );
  }
  return <Badge tone="neutral">Pending</Badge>;
}

function targetSummary(target) {
  const c = target.config || {};
  if (target.method === 'github') return `${c.owner}/${c.repo}${c.branch ? ` (${c.branch})` : ''}`;
  if (target.method === 'nextjs') return `Next.js — ${c.owner}/${c.repo}${c.branch ? ` (${c.branch})` : ''}`;
  if (target.method === 'vercel') return `Vercel — ${c.projectName || c.projectId}`;
  if (target.method === 'vps') return c.sshHost ? `VPS (SFTP) — ${c.sshHost}` : `VPS (webhook) — ${c.host || 'configured'}`;
  if (target.method === 'wordpress') return `WordPress — ${c.siteUrl}`;
  return target.method;
}

function ConnectedRow({ target, disconnecting, confirming, onStartDisconnect, onCancelDisconnect, onDisconnect, rowError }) {
  return (
    <div>
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-sm text-gray-700 flex-1 min-w-0 truncate">{targetSummary(target)}</span>
        <ConnectionBadge status={target.status} />
        {!confirming ? (
          <button type="button" onClick={onStartDisconnect} title="Disconnect" className="text-gray-400 hover:text-red-600 shrink-0">
            <Trash2 className="w-4 h-4" />
          </button>
        ) : (
          <span className="flex items-center gap-2 text-xs shrink-0">
            <span className="text-gray-500">Disconnect?</span>
            <button type="button" onClick={onDisconnect} disabled={disconnecting} className="text-red-600 font-medium hover:underline">
              {disconnecting ? 'Removing…' : 'Yes'}
            </button>
            <button type="button" onClick={onCancelDisconnect} className="text-gray-500 hover:underline">
              Cancel
            </button>
          </span>
        )}
      </div>
      {rowError && <p className="text-xs text-red-600 mt-1.5">{rowError}</p>}
    </div>
  );
}

const EMPTY_SOURCE_FORM = { owner: '', repo: '', branch: '', token: '', nextjs: false };
const SOURCE_METHODS = ['github', 'nextjs'];

export default function PublishTargetsSection({ projectId }) {
  const [targets, setTargets] = useState(null); // null = still loading
  const [loadError, setLoadError] = useState('');

  const [sourceForm, setSourceForm] = useState(EMPTY_SOURCE_FORM);
  const [sourceConnecting, setSourceConnecting] = useState(false);
  const [sourceError, setSourceError] = useState('');

  const [deployMethod, setDeployMethod] = useState('vercel');
  const [deployForms, setDeployForms] = useState(EMPTY_DEPLOYMENT_FORMS);
  const [deployConnecting, setDeployConnecting] = useState(false);
  const [deployError, setDeployError] = useState('');

  function handleDeployFieldChange(method, field, value) {
    setDeployForms((prev) => ({ ...prev, [method]: { ...prev[method], [field]: value } }));
  }

  const [disconnectingId, setDisconnectingId] = useState(null);
  const [confirmDisconnectId, setConfirmDisconnectId] = useState(null);
  const [rowErrors, setRowErrors] = useState({});

  useEffect(() => {
    fetchPublishTargets(projectId)
      .then(setTargets)
      .catch((err) => setLoadError(err.message));
  }, [projectId]);

  const sourceTarget = targets?.find((t) => SOURCE_METHODS.includes(t.method)) || null;
  const deploymentTarget = targets?.find((t) => !SOURCE_METHODS.includes(t.method)) || null;

  async function handleConnectSource(e) {
    e.preventDefault();
    if (sourceConnecting) return;
    setSourceConnecting(true);
    setSourceError('');
    try {
      const result = await savePublishTarget({
        projectId,
        method: sourceForm.nextjs ? 'nextjs' : 'github',
        config: {
          owner: sourceForm.owner.trim(),
          repo: sourceForm.repo.trim(),
          ...(sourceForm.branch.trim() ? { branch: sourceForm.branch.trim() } : {}),
        },
        token: sourceForm.token.trim(),
      });
      setTargets((prev) => [...(prev || []).filter((t) => !SOURCE_METHODS.includes(t.method)), result]);
      // The token never needs to be held in this component's state again —
      // it's already been sent, verified, encrypted, and stored server-side.
      setSourceForm(EMPTY_SOURCE_FORM);
    } catch (err) {
      setSourceError(err.message);
    } finally {
      setSourceConnecting(false);
    }
  }

  async function handleConnectDeployment(e) {
    e.preventDefault();
    if (deployConnecting) return;
    setDeployConnecting(true);
    setDeployError('');
    try {
      const { config, token } = buildDeploymentConfigAndToken(deployMethod, deployForms);
      const result = await savePublishTarget({ projectId, method: deployMethod, config, token });
      setTargets((prev) => [...(prev || []).filter((t) => SOURCE_METHODS.includes(t.method)), result]);
      // Tokens never need to be held in this component's state again.
      setDeployForms((prev) => ({ ...prev, [deployMethod]: EMPTY_DEPLOYMENT_FORMS[deployMethod] }));
    } catch (err) {
      setDeployError(err.message);
    } finally {
      setDeployConnecting(false);
    }
  }

  async function handleDisconnect(id) {
    setDisconnectingId(id);
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      await deletePublishTarget(id);
      setTargets((prev) => (prev || []).filter((t) => t.id !== id));
      setConfirmDisconnectId(null);
    } catch (err) {
      setRowErrors((prev) => ({ ...prev, [id]: err.message }));
    } finally {
      setDisconnectingId(null);
    }
  }

  function connectedRowProps(target) {
    return {
      target,
      disconnecting: disconnectingId === target.id,
      confirming: confirmDisconnectId === target.id,
      onStartDisconnect: () => setConfirmDisconnectId(target.id),
      onCancelDisconnect: () => setConfirmDisconnectId(null),
      onDisconnect: () => handleDisconnect(target.id),
      rowError: rowErrors[target.id],
    };
  }

  return (
    <Card>
      <div className="flex items-center gap-2 mb-1">
        <Rocket className="w-4 h-4 text-blue-600" />
        <h2 className="font-semibold text-gray-900">Publishing connections</h2>
      </div>
      <p className="text-sm text-gray-500 mb-4">
        Connect where generated pages get committed (source) and, optionally, a separate place they actually deploy
        to (deployment). A normal generated site already deploys automatically and doesn't need either of these.
      </p>

      {loadError && <p className="text-sm text-red-600 mb-3">{loadError}</p>}
      {targets === null && !loadError && <Skeleton className="h-20 rounded-[6px] mb-4" />}

      {targets !== null && (
        <div className="space-y-5">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <GitBranch className="w-3.5 h-3.5 text-gray-500" />
              <h3 className="text-sm font-medium text-gray-800">Source (GitHub)</h3>
            </div>
            {sourceTarget ? (
              <ConnectedRow {...connectedRowProps(sourceTarget)} />
            ) : (
              <form onSubmit={handleConnectSource} className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Field
                    label="Owner / org"
                    placeholder="acme-inc"
                    value={sourceForm.owner}
                    onChange={(e) => setSourceForm((f) => ({ ...f, owner: e.target.value }))}
                    disabled={sourceConnecting}
                  />
                  <Field
                    label="Repository"
                    placeholder="acme-website"
                    value={sourceForm.repo}
                    onChange={(e) => setSourceForm((f) => ({ ...f, repo: e.target.value }))}
                    disabled={sourceConnecting}
                  />
                </div>
                <Field
                  label="Branch (optional)"
                  placeholder="main"
                  value={sourceForm.branch}
                  onChange={(e) => setSourceForm((f) => ({ ...f, branch: e.target.value }))}
                  disabled={sourceConnecting}
                />
                <Field
                  label="Personal access token"
                  type="password"
                  autoComplete="off"
                  placeholder="ghp_…"
                  value={sourceForm.token}
                  onChange={(e) => setSourceForm((f) => ({ ...f, token: e.target.value }))}
                  disabled={sourceConnecting}
                  helperText="Needs Contents: Read and write on this repository."
                />
                <label className="flex items-start gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    className="mt-0.5 rounded"
                    checked={sourceForm.nextjs}
                    onChange={(e) => setSourceForm((f) => ({ ...f, nextjs: e.target.checked }))}
                    disabled={sourceConnecting}
                  />
                  <span>
                    This repo is a Next.js app
                    <span className="block text-xs text-gray-500">
                      Pages are added as native routes (clean URLs like /pseo/your-page) and deployed by your site's own pipeline.
                    </span>
                  </span>
                </label>
                {sourceError && <p className="text-xs text-red-600">{sourceError}</p>}
                <Button
                  type="submit"
                  size="md"
                  loading={sourceConnecting}
                  disabled={!sourceForm.owner.trim() || !sourceForm.repo.trim() || !sourceForm.token.trim()}
                >
                  Connect
                </Button>
              </form>
            )}
          </div>

          <div className="border-t border-gray-100" />

          <div>
            <div className="flex items-center gap-2 mb-2">
              <Rocket className="w-3.5 h-3.5 text-gray-500" />
              <h3 className="text-sm font-medium text-gray-800">Deployment</h3>
            </div>
            {deploymentTarget ? (
              <ConnectedRow {...connectedRowProps(deploymentTarget)} />
            ) : (
              <form onSubmit={handleConnectDeployment} className="space-y-3">
                <DeploymentMethodFields
                  method={deployMethod}
                  onMethodChange={setDeployMethod}
                  forms={deployForms}
                  onFieldChange={handleDeployFieldChange}
                  disabled={deployConnecting}
                />
                {deployError && <p className="text-xs text-red-600">{deployError}</p>}
                <Button type="submit" size="md" loading={deployConnecting}>
                  Connect
                </Button>
              </form>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
