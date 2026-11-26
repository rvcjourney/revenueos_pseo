import { useCallback, useEffect, useRef, useState } from 'react';
import { PanelsTopLeft, RefreshCw, Check } from 'lucide-react';
import { fetchSiteShell, fetchSiteShellPreview, refreshSiteShell, approveSiteShell } from '../../api.js';
import { formatExactTimestamp } from '../../lib/formatTimestamp.js';
import Card from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import Alert from '../ui/Alert.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import SectionLabel from '../ui/SectionLabel.jsx';

const DESKTOP_WIDTH = 1440;
const PREVIEW_HEIGHT = 900;

// The site's real header & footer that static pages are wrapped in: a
// desktop-size preview (scaled down), "Refresh header & footer" and "Approve".
export default function SiteShellCard({ projectId }) {
  const [shell, setShell] = useState(undefined); // undefined = loading, null = none yet
  const [previewHtml, setPreviewHtml] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [scale, setScale] = useState(0.4);
  const frameBox = useRef(null);

  const loadPreview = useCallback(async () => {
    try {
      setPreviewHtml(await fetchSiteShellPreview(projectId));
    } catch (err) {
      setError(err.message);
    }
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    fetchSiteShell(projectId)
      .then(({ shell: s }) => {
        if (cancelled) return;
        setShell(s);
        if (s) loadPreview();
      })
      .catch((err) => {
        if (cancelled) return;
        setShell(null);
        setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, loadPreview]);

  useEffect(() => {
    const box = frameBox.current;
    if (!box) return undefined;
    const fit = () => setScale(box.clientWidth / DESKTOP_WIDTH);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [shell]);

  async function handleRefresh() {
    setBusy('refresh');
    setError('');
    setNote('');
    try {
      const result = await refreshSiteShell(projectId);
      setShell(result.shell);
      await loadPreview();
      if (result.rerenderingPages) {
        setNote(`Updating ${result.rerenderingPages} published page(s) with the new header & footer in the background. No credits are used.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function handleApprove() {
    setBusy('approve');
    setError('');
    try {
      setShell((await approveSiteShell(projectId, shell.hash)).shell);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <Card padding="lg">
      <SectionLabel icon={PanelsTopLeft}>Header & footer</SectionLabel>
      <p className="text-xs text-gray-500 leading-relaxed mb-3">
        Your pages are wrapped in your website&apos;s own header, footer and styles, copied once from one of your pages. Check that it looks like your
        site.
      </p>

      {shell === undefined && <Skeleton className="h-48 w-full" />}

      {shell === null && (
        <p className="text-sm text-gray-600 mb-1">
          Not captured yet. It is captured automatically in the background after setup (and before your first page is published); you can also capture it now.
        </p>
      )}

      {shell && (
        <>
          <div ref={frameBox} className="relative w-full overflow-hidden rounded-lg border border-gray-200 bg-white" style={{ height: PREVIEW_HEIGHT * scale }}>
            {previewHtml ? (
              <iframe
                title="Header and footer preview"
                sandbox=""
                srcDoc={previewHtml}
                style={{ width: DESKTOP_WIDTH, height: PREVIEW_HEIGHT, transform: `scale(${scale})`, transformOrigin: '0 0', border: 0 }}
              />
            ) : (
              <Skeleton className="h-full w-full" />
            )}
          </div>
          <p className="text-[11px] text-gray-400 mt-1.5 break-words">
            Copied from {shell.pageUrl} on {formatExactTimestamp(shell.capturedAt)}
            {shell.approvedAt ? ` · Approved ${formatExactTimestamp(shell.approvedAt)}` : ''}
          </p>
          {shell.warnings?.length > 0 && <p className="text-[11px] text-amber-600 mt-1 break-words">{shell.warnings.join(' · ')}</p>}
        </>
      )}

      {error && (
        <Alert tone="danger" className="mt-3">
          {error}
        </Alert>
      )}
      {note && <p className="text-xs text-gray-600 mt-3">{note}</p>}

      <div className="flex flex-wrap gap-2 mt-3">
        <Button variant="secondary" loading={busy === 'refresh'} disabled={Boolean(busy)} onClick={handleRefresh}>
          {busy !== 'refresh' && <RefreshCw className="w-4 h-4" />}
          {busy === 'refresh' ? 'Capturing… (up to a minute)' : shell ? 'Refresh header & footer' : 'Capture header & footer'}
        </Button>
        {shell && (
          <Button loading={busy === 'approve'} disabled={Boolean(busy) || Boolean(shell.approvedAt)} onClick={handleApprove}>
            {busy !== 'approve' && <Check className="w-4 h-4" />}
            {shell.approvedAt ? 'Approved' : 'Approve'}
          </Button>
        )}
      </div>
    </Card>
  );
}
