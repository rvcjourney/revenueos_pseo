import { useEffect, useState } from 'react';
import { PanelsTopLeft } from 'lucide-react';
import { startCaptureAllShells, fetchCaptureAllShells, retryFailedShellPages, checkAllPageUrls } from '../../api.js';
import Card from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import Alert from '../ui/Alert.jsx';
import SectionLabel from '../ui/SectionLabel.jsx';

const STATUS_TEXT = {
  pending: 'Working…',
  skipped: 'Skipped',
  failed: 'Failed',
};

function rowText(row, kind) {
  if (kind === 'urls') return `${row.status === 'done' ? 'Checked' : STATUS_TEXT[row.status] || row.status}${row.detail ? `: ${row.detail}` : ''}`;
  if (row.status !== 'done') return `${STATUS_TEXT[row.status] || row.status}${row.detail ? `: ${row.detail}` : ''}`;
  const pages = `${row.rerendered ?? 0}/${row.pages ?? 0} page(s) re-rendered${row.failed ? `, ${row.failed} failed` : ''}${row.skipped ? `, ${row.skipped} skipped` : ''}`;
  return kind === 'retry' ? pages : `Captured · ${pages}`;
}

// Admin: capture the header & footer of every static/VPS site, then re-render
// their published static pages (no AI, no credits), one site at a time.
export default function ShellAdminSection() {
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let timer;
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await fetchCaptureAllShells();
        if (cancelled) return;
        setJob(next);
        if (next.running) timer = setTimeout(poll, 5000);
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [job?.running]);

  async function run(start) {
    setError('');
    try {
      setJob(await start());
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Card padding="lg">
      <SectionLabel icon={PanelsTopLeft}>Admin · Headers & footers</SectionLabel>
      <p className="text-xs text-gray-500 leading-relaxed mb-3">
        Captures each website&apos;s header, footer and styles for every project that publishes static pages (GitHub static, GitHub output folder, VPS upload), then
        re-publishes their published static pages from saved content. &quot;Retry failed pages&quot; re-publishes every published page not yet on its site&apos;s
        current header & footer. &quot;Check page URLs&quot; finds which web address serves each GitHub connection&apos;s pages (or flags a
        folder the site doesn&apos;t serve) and re-checks their pages. One site at a time; projects with a running batch are skipped. No AI, no credits.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => run(startCaptureAllShells)} loading={job?.running} disabled={job?.running}>
          {job?.running ? 'Working…' : 'Capture shells for all projects'}
        </Button>
        {!job?.running && (
          <Button variant="secondary" onClick={() => run(retryFailedShellPages)}>
            Retry failed pages
          </Button>
        )}
        {!job?.running && (
          <Button variant="secondary" onClick={() => run(checkAllPageUrls)}>
            Check page URLs for all connections
          </Button>
        )}
      </div>
      {error && (
        <Alert tone="danger" className="mt-3">
          {error}
        </Alert>
      )}
      {job?.report?.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-gray-600">
          {job.report.map((row) => (
            <li key={row.projectId} className="break-words">
              <span className="font-medium text-gray-800">{row.url}</span> — {rowText(row, job.kind)}
              {row.problems?.length > 0 && (
                <ul className="mt-0.5 ml-4 list-disc text-[11px] text-amber-700">
                  {row.problems.map((p) => (
                    <li key={p.entryId} className="break-words">
                      {p.keyword || p.entryId}: {p.reason}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
