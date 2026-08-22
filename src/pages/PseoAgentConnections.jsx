import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { fetchProjects } from '../api.js';
import PseoAgentLayout from '../components/pseo-agent/PseoAgentLayout.jsx';
import PublishTargetsSection from '../components/PublishTargetsSection.jsx';
import Skeleton from '../components/ui/Skeleton.jsx';

// "Manage connections" — reuses PublishTargetsSection.jsx as-is. The one
// place the full GitHub/Vercel/VPS/WordPress connection UI lives.
export default function PseoAgentConnections() {
  const { id: projectId } = useParams();
  const [project, setProject] = useState(null);

  useEffect(() => {
    fetchProjects()
      .then((projects) => {
        const found = projects.find((p) => p.id === projectId);
        setProject(found || { id: projectId, company_name: projectId });
      })
      .catch(() => setProject({ id: projectId, company_name: projectId }));
  }, [projectId]);

  return (
    <PseoAgentLayout project={project} activeTab="publishing">
      <main className="px-4 py-8">
        <div className="max-w-xl mx-auto space-y-4">
          <Link
            to={`/projects/${projectId}`}
            className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700"
          >
            <ArrowLeft className="w-4 h-4" /> Back to workflow
          </Link>
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Publishing connections</h1>
            {project === null ? <Skeleton className="h-4 w-32 mt-1" /> : <p className="text-sm text-slate-500 mt-0.5">{project.company_name}</p>}
          </div>
          <PublishTargetsSection projectId={projectId} />
        </div>
      </main>
    </PseoAgentLayout>
  );
}
