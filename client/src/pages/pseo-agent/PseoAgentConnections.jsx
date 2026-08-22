import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { fetchProjects } from '../../api.js';
import PseoAgentLayout from '../../components/pseo-agent/PseoAgentLayout.jsx';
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
    <PseoAgentLayout>
      <main className="px-4 py-8">
        <div className="max-w-xl mx-auto space-y-4">
          <Link
            to={`/projects/${projectId}/pseo`}
            className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700"
          >
            <ArrowLeft className="w-4 h-4" /> Back to content plan
          </Link>
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Publishing connections</h1>
            {companyName === null ? <Skeleton className="h-4 w-32 mt-1" /> : <p className="text-sm text-slate-500 mt-0.5">{companyName}</p>}
          </div>
          <PublishTargetsSection projectId={projectId} />
        </div>
      </main>
    </PseoAgentLayout>
  );
}
