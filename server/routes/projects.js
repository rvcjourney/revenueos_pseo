import { supabase } from '../lib/supabase.js';
import { createRouter } from '../lib/asyncHandler.js';

const router = createRouter();

// Picks a thumbnail candidate from a generation's already-generated images —
// no separate capture/screenshot pipeline, just reuses the Gemini image
// pipeline's own output. Prefers the manifest entry whose `section` is
// "hero"; null if there's no manifest yet or nothing uploaded successfully.
function pickThumbnailUrl(generation) {
  if (!generation?.image_manifest || !generation?.generated_images) return null;
  const heroEntry = generation.image_manifest.find((m) => m.section === 'hero');
  if (!heroEntry) return null;
  const uploaded = generation.generated_images.find((g) => g.id === heroEntry.id && g.status === 'uploaded');
  return uploaded?.storage_url || null;
}

// The dashboard-list endpoint: this project's rows plus each one's latest
// generation's stage/status/thumbnail, merged in JS — not a SQL view or
// nested PostgREST select, same plain-queries-plus-merge pattern already
// used elsewhere in this codebase (e.g. generations.js's githubRepo/liveUrl
// lookup).
router.get('/', async (req, res) => {
  const { data: projects, error: projectsError } = await supabase
    .from('lpb_projects')
    .select('*')
    .eq('user_id', req.user.id)
    .order('created_at', { ascending: false });

  if (projectsError) {
    console.error('Supabase select from lpb_projects failed:', projectsError);
    return res.status(500).json({ error: projectsError.message, supabaseError: projectsError.message });
  }

  if (!projects.length) {
    return res.json([]);
  }

  const { data: generations, error: generationsError } = await supabase
    .from('lpb_generations')
    .select('id, project_id, stage, stage_status, image_manifest, generated_images, created_at')
    .in(
      'project_id',
      projects.map((p) => p.id)
    )
    .order('created_at', { ascending: false });

  if (generationsError) {
    console.error('Supabase select from lpb_generations failed:', generationsError);
    return res.status(500).json({ error: generationsError.message, supabaseError: generationsError.message });
  }

  // generations is newest-first, so the first match per project_id is its
  // latest generation.
  const latestByProject = new Map();
  for (const gen of generations) {
    if (!latestByProject.has(gen.project_id)) latestByProject.set(gen.project_id, gen);
  }

  const result = projects.map((project) => {
    const latest = latestByProject.get(project.id);
    return {
      ...project,
      stage: latest?.stage || null,
      stageStatus: latest?.stage_status || null,
      thumbnailUrl: pickThumbnailUrl(latest),
      latestGenerationId: latest?.id || null,
    };
  });

  res.json(result);
});

// Deletes a project and every dependent row under it — no `on delete
// cascade` is set on any of these foreign keys (supabase/schema.sql), so
// dependents are removed first, then the project row itself; every delete
// is scoped by user_id (or reached only via a project_id already scoped to
// this user) so an id belonging to another user 404s like a nonexistent one.
router.delete('/:id', async (req, res) => {
  const { id } = req.params;

  const { data: project, error: findError } = await supabase
    .from('lpb_projects')
    .select('id')
    .eq('id', id)
    .eq('user_id', req.user.id)
    .maybeSingle();
  if (findError) {
    console.error('Supabase select from lpb_projects failed:', findError);
    return res.status(500).json({ error: findError.message });
  }
  if (!project) {
    return res.status(404).json({ error: 'project not found' });
  }

  for (const table of ['lpb_pseo_entries', 'lpb_pseo_plans', 'lpb_pseo_publish_targets', 'lpb_pseo_schedule', 'lpb_custom_domains', 'lpb_generations']) {
    const { error } = await supabase.from(table).delete().eq('project_id', id);
    if (error) {
      console.error(`Supabase delete from ${table} failed:`, error);
      return res.status(500).json({ error: error.message });
    }
  }

  const { error: deleteError } = await supabase.from('lpb_projects').delete().eq('id', id).eq('user_id', req.user.id);
  if (deleteError) {
    console.error('Supabase delete from lpb_projects failed:', deleteError);
    return res.status(500).json({ error: deleteError.message });
  }

  res.json({ ok: true });
});

export default router;
