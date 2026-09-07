import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Rocket } from 'lucide-react';
import { fetchProjects } from '../api.js';
import PseoAgentLayout from '../components/pseo-agent/PseoAgentLayout.jsx';
import PublishTargetsSection from '../components/PublishTargetsSection.jsx';
import PageHeader from '../components/ui/PageHeader.jsx';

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
      <main className="px-4 py-10">
        <div className="max-w-xl mx-auto space-y-4">
          <PageHeader
            backTo={`/projects/${projectId}`}
            icon={Rocket}
            title="Publishing connections"
            subtitle={project?.company_name}
            subtitleLoading={project === null}
          />
          <PublishTargetsSection projectId={projectId} />
        </div>
      </main>
    </PseoAgentLayout>
  );
}
