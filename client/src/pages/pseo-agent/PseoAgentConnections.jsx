import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { fetchProjects } from '../../api.js';
import { AppLayout } from '../../components/layout/AppLayout.jsx';
import { TopNav } from '../../components/layout/TopNav.jsx';
import PublishTargetsSection from '../../components/PublishTargetsSection.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';

// "Manage connections" — reuses PublishTargetsSection.jsx AS-IS (CLAUDE.md:
// "Reuse the existing PublishTargetsSection.jsx inside the new PSEO Agent
// setup surface... do not duplicate the connection forms"). This is the one
// place the full GitHub/Vercel/VPS/WordPress connection UI still lives; the
// Content Plan page (PseoPlan.jsx) only links here now instead of embedding
// it directly.
export default function PseoAgentConnections() {
  const { id: projectId } = useParams();
  const [companyName, setCompanyName] = useState(null);

  useEffect(() => {
    fetchProjects()
      .then((projects) => {
        const project = projects.find((p) => p.id === projectId);
        setCompanyName(project?.company_name || projectId);
      })
      .catch(() => setCompanyName(projectId));
  }, [projectId]);

  return (
    <AppLayout>
      <TopNav
        title="Publishing connections"
        subtitle={companyName === null ? undefined : companyName}
        actions={
          <Link to={`/projects/${projectId}/pseo`} className="text-sm font-medium text-gray-500 hover:text-gray-700 whitespace-nowrap">
            Back to content plan
          </Link>
        }
      />
      <main className="flex-1 overflow-y-auto px-4 py-8">
        <div className="max-w-xl mx-auto space-y-4">
          {companyName === null && <Skeleton className="h-4 w-32" />}
          <PublishTargetsSection projectId={projectId} />
        </div>
      </main>
    </AppLayout>
  );
}
