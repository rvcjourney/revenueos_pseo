import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Globe, ExternalLink, FileText } from 'lucide-react';
import { fetchProjects, fetchPublishedPages } from '../api.js';
import { formatExactTimestamp } from '../lib/formatTimestamp.js';
import PseoAgentLayout from '../components/pseo-agent/PseoAgentLayout.jsx';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';
import Skeleton from '../components/ui/Skeleton.jsx';
import PageHeader from '../components/ui/PageHeader.jsx';

// Same label/tone convention PseoAgentRun.jsx's STATUS_META already uses for
// these two exact generation_status values — kept in sync deliberately
// rather than importing that file's much larger map (this page only ever
// needs these two, see the backend route's own 'live'/'committed' filter).
const PAGE_STATUS_META = {
  live: { label: 'Live', tone: 'live' },
  committed: { label: 'Committed — not confirmed live', tone: 'approved' },
};

// "Published Pages" — every page a publish has actually completed for this
// project, across all of its plans/batches (not just the most recent run;
// see Sidebar.jsx/App.jsx). Deliberately read-only: no publish/regenerate
// actions live here, only a list + "View Live Page" — that's what
// PseoAgentRun.jsx (in-progress work) and PseoAgentReview.jsx (keyword
// review) already own.
export default function PseoAgentPublishedPages() {
  const { id: projectId } = useParams();
  const [project, setProject] = useState(null); // null = loading
  const [pages, setPages] = useState(null); // null = loading
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchProjects()
      .then((projects) => {
        if (cancelled) return;
        const found = (projects || []).find((p) => p.id === projectId);
        setProject(found || { id: projectId, company_name: projectId });
      })
      .catch(() => !cancelled && setProject({ id: projectId, company_name: projectId }));

    fetchPublishedPages(projectId)
      .then((data) => !cancelled && setPages(data.pages || []))
      .catch((err) => !cancelled && setLoadError(err.message));

    return () => {
      cancelled = true;
    };
  }, [projectId]);

  return (
    <PseoAgentLayout project={project} activeTab="published">
      <main className="px-4 py-8">
        <div className="max-w-4xl mx-auto space-y-4">
          <PageHeader
            backTo={`/projects/${projectId}`}
            icon={Globe}
            title="Published pages"
            subtitle={project?.company_name}
            subtitleLoading={project === null}
          />

          {loadError && <p className="text-sm text-red-600">{loadError}</p>}

          {pages === null && !loadError && (
            <Card>
              <div className="space-y-3">
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-3/4" />
              </div>
            </Card>
          )}

          {pages !== null && pages.length === 0 && (
            <Card className="text-center py-10">
              <FileText className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-700">No pages published yet.</p>
              <p className="text-xs text-slate-400 mt-1">
                Once pages finish publishing and are confirmed, they'll show up here.
              </p>
            </Card>
          )}

          {pages !== null && pages.length > 0 && (
            <Card padding="none">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-medium text-slate-500">
                      <th className="px-4 py-3">Page</th>
                      <th className="px-4 py-3">Keyword</th>
                      <th className="px-4 py-3">Published</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Live page</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pages.map((page) => {
                      const meta = PAGE_STATUS_META[page.generationStatus] || { label: page.generationStatus, tone: 'neutral' };
                      const publishedLabel = formatExactTimestamp(page.datePublished);
                      return (
                        <tr key={page.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                          <td className="px-4 py-3 max-w-xs">
                            <p className="font-medium text-slate-900 truncate">{page.title}</p>
                            {page.pageType && <p className="text-xs text-slate-400 mt-0.5">{page.pageType}</p>}
                          </td>
                          <td className="px-4 py-3 text-slate-600 max-w-[14rem] truncate">{page.keyword}</td>
                          <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                            {publishedLabel || <span className="text-slate-300">Not yet confirmed</span>}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={meta.tone}>{meta.label}</Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {page.liveUrl ? (
                              <a
                                href={page.liveUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-700"
                              >
                                View Live Page <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            ) : (
                              <span className="text-xs text-slate-300">Not live yet</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      </main>
    </PseoAgentLayout>
  );
}
