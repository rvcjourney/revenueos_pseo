import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { supabase } from './supabase.js';
import { callBridgeTool, normalizeManifest } from './mcpBridge.js';
import { setStage } from './stages.js';
import { runGithubSync } from './githubSync.js';
import { createGeminiClient, generateOneImage, extractErrorMessage, toWebp } from './geminiImage.js';

// Split out from buildPoller.js on purpose, despite this project's usual
// "own file only if shared across multiple files" rule — see the Code style
// section of CLAUDE.md for why readability won here even with one caller.
// Gemini call, aspect snapping, error unwrapping and WebP conversion live in
// geminiImage.js (shared with PSEO page images).
const IMAGE_DELAY_MS = 3000; // small delay between Gemini calls (generation + retry) to respect rate limits
const BUCKET = 'pseo-images';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// image_generation stage: sequential (not parallel) to respect rate limits,
// one retry per entry, a failed entry is recorded and skipped — never fails
// the whole loop. width/height are enforced by sharp regardless of what
// Gemini actually returns; `aspect` is only a hint to Gemini itself.
async function generateImages(generationId, manifest, tempDir) {
  if (!process.env.GEMINI_API_KEY) {
    await setStage(generationId, 'image_generation', 'failed', 'GEMINI_API_KEY not set — image generation skipped');
    return [];
  }
  // Defensive, not the primary fix: by the time this runs, `manifest` should
  // already be a real array — both storeImageManifest's ask_question path
  // and its GitHub-file fallback (buildPoller.js) already normalize before
  // storing it (see mcpBridge.js's normalizeManifest for the real incident
  // this guards against: a real generation had the Agent write
  // image-manifest.json as an object keyed by id instead of an array). This
  // only matters for a row written before this fix, or any other future
  // write path into image_manifest — coerces the same way, or fails clearly
  // instead of silently iterating zero entries via a `for...of` on a plain
  // object.
  const normalized = normalizeManifest(manifest);
  if (!normalized) {
    await setStage(
      generationId,
      'image_generation',
      'failed',
      'image_manifest was not a JSON array (or an object of manifest entries)'
    );
    return [];
  }
  await setStage(generationId, 'image_generation', 'running');
  const ai = createGeminiClient();
  const results = [];
  for (const entry of normalized) {
    let buffer = null;
    let lastError = null;
    try {
      buffer = await generateOneImage(ai, entry);
    } catch (err) {
      lastError = err;
      console.error(`[image-gen:${generationId}] entry ${entry.id} attempt 1 failed: ${extractErrorMessage(err)}`);
      await delay(IMAGE_DELAY_MS);
      try {
        buffer = await generateOneImage(ai, entry);
      } catch (err2) {
        lastError = err2;
        console.error(`[image-gen:${generationId}] entry ${entry.id} attempt 2 failed: ${extractErrorMessage(err2)}`);
      }
    }
    if (!buffer) {
      results.push({ id: entry.id, section: entry.section, path: entry.path, storage_url: null, status: 'failed', error: extractErrorMessage(lastError) });
    } else {
      const webpPath = entry.path.replace(/\.\w+$/, '.webp');
      const optimized = await toWebp(buffer, entry.width, entry.height, 82);
      await fs.writeFile(path.join(tempDir, `${entry.id}.webp`), optimized);
      results.push({ id: entry.id, section: entry.section, path: webpPath, storage_url: null, status: 'generated' });
    }
    await supabase.from('pseo_generations').update({ generated_images: results }).eq('id', generationId);
    await delay(IMAGE_DELAY_MS);
  }
  // stage_status stays 'done' even with partial failures (one bad image
  // doesn't fail the pipeline) — but a summary is still recorded so it's
  // visible without opening the generated_images JSON.
  const failed = results.filter((r) => r.status === 'failed');
  // If every failure shares the same underlying error (e.g. a quota block
  // that hits every entry identically), surface it directly in the stage
  // summary so the cause is visible without opening generated_images jsonb.
  const sameError = failed.length > 0 && failed.every((r) => r.error === failed[0].error);
  const summary =
    failed.length > 0
      ? `${failed.length} of ${normalized.length} images failed to generate${sameError ? `: ${failed[0].error}` : ''}`
      : null;
  await setStage(generationId, 'image_generation', 'done', summary);
  return results;
}

// Every uploaded entry carries `section` (from the manifest — e.g. "hero",
// "service", "industry", "proof", "article", "og") alongside `id`/`path`, so
// this instruction can tell the Agent exactly which visible part of the
// site each image belongs to, not just a bare file path. Confirmed in real
// use that a bare curl-list-plus-"update images.ts" instruction only
// reliably gets a subset of the images actually wired (the rest stay on
// their fallback panel even though images.ts may claim otherwise) — this is
// the fix: label every image, be explicit that ALL of them (not "some") must
// end up rendering, and add a FINAL VERIFICATION checklist in the same style
// CREATE_PROMPT itself already uses, since that checklist convention is what
// forces the Agent to actually re-check its own work before reporting done.
//
// `logoUrl` (optional) is a completely separate asset from the Gemini
// manifest images above — it's the company's own uploaded brand logo
// (server/routes/generate.js, pseo_projects.logo_url), already sitting in
// Storage with a known public URL by the time this runs, never generated or
// uploaded by this pipeline. Builds its own dedicated section, independent
// of whether any manifest images exist at all — see buildLogoSection below
// for why this can't simply piggyback on the images-only path.
function getLogoExtension(logoUrl) {
  const match = /\.(png|svg)(?:[?#]|$)/i.exec(logoUrl || '');
  return match ? match[1].toLowerCase() : 'png';
}

// Deliberately public/logo.<ext> — NOT public/logos/ (plural), which
// CREATE_PROMPT's IMAGE & MEDIA DISCIPLINE already reserves for the trust-
// strip of CLIENT/partner logos. This is the company's own single brand
// mark, a different concept entirely; colliding the two paths would risk
// the Agent mixing them up.
function buildLogoSection(logoUrl) {
  const ext = getLogoExtension(logoUrl);
  const logoPath = `public/logo.${ext}`;
  return `BRAND LOGO — the company has uploaded their own real logo, which must replace the current text-based brand mark:
1. Download it: curl -L "${logoUrl}" -o ${logoPath}
2. Wire it as the site's brand mark in BOTH the header/navbar AND the footer, replacing whatever text-based brand mark treatment is there now in both places.
3. In the header, render it inside a FIXED-HEIGHT container (e.g. a fixed h-10 or h-12 box) using object-contain with width: auto, so the logo scales — up or down — to fit that fixed height exactly. The header's own height must NEVER change because of the logo, regardless of whether the logo is wide, tall, or square.
4. Use the exact same fixed-height, object-contain approach for the footer's own logo placement (its own fixed height, independent of the header's).
5. Render it at high quality — crisp, never blurry, stretched, or distorted. If it's an SVG, use it directly (it scales perfectly at any size). If it's a PNG, size its container so it always displays sharply.
6. Do NOT change or break the header's layout, navigation, spacing, or any existing structure — the logo occupies its bounded container only; nothing else may shift or resize because of it.`;
}

// Exported for server/lib/imageVerify.js's image_verification stage (self-
// healing re-injection of missing images) — reuses this exact instruction
// builder rather than a second copy.
export function buildImageInjectionInstruction(uploaded, logoUrl) {
  const sections = [];

  if (uploaded.length) {
    const count = uploaded.length;
    const lines = uploaded.map(
      (r, i) => `${i + 1}. [section: ${r.section || 'unspecified'} — id: ${r.id}] curl -L "${r.storage_url}" -o ${r.path}`
    );
    sections.push(`Images have been generated and uploaded — there are ${count} images below, and ALL ${count} of them must end up visibly rendering on the live site, not just some of them:
${lines.join('\n')}

For EACH image listed above:
1. Download it with curl into the exact path shown.
2. Update that image's own entry in src/data/images.ts (matched by its id) so that slot's source points at the new local file.
3. Confirm the specific component/section named in brackets (e.g. "hero", "service", "industry", "proof", "article", "og") actually renders this image now — not just that images.ts was edited. Remove that slot's themed fallback panel since it now has a real image.

Do not stop after wiring a handful of these — every one of the ${count} images above must be individually confirmed, not assumed to be done because images.ts was updated.`);
  }

  if (logoUrl) {
    sections.push(buildLogoSection(logoUrl));
  }

  const verificationParts = [];
  if (uploaded.length) {
    verificationParts.push(
      `for every one of the ${uploaded.length} manifest images: it is visibly rendering in its real section (not a fallback icon panel), the Network tab shows 200 for its path (zero 404s), and there are zero broken-image icons anywhere on the site`
    );
  }
  if (logoUrl) {
    verificationParts.push(
      `the real logo (not the previous text-based brand mark) renders crisply in both the header and footer, the header's height is unchanged from before, and the logo never appears stretched, blurry, or cut off at any viewport width`
    );
  }

  return `${sections.join('\n\n')}

FINAL VERIFICATION (mandatory before reporting done — claims without checks are failures): reload the app and confirm ${verificationParts.join('; and ')}. Fix anything not yet correct, then report done.`;
}

// image_injection stage: upload every successfully-generated image to
// Supabase Storage (public bucket, see CLAUDE.md §9 for how it's created),
// then one bridge call telling the Agent to curl them all in (plus the
// logo, if one exists — see buildImageInjectionInstruction above).
// `logoUrl` doesn't affect the upload loop at all (it's already uploaded,
// see generateAndInjectImages below) — it only affects whether this stage
// has SOMETHING to inject when there are zero successfully-generated
// manifest images (a real, currently-common case: Gemini billing isn't
// enabled in production today, so image_generation fails 100% of the time
// there — without this, an uploaded logo would never get a chance to be
// wired in at all).
async function injectImages(generationId, replId, results, tempDir, logoUrl) {
  const generated = results.filter((r) => r.status === 'generated');
  if (!generated.length && !logoUrl) {
    await setStage(generationId, 'image_injection', 'failed', 'No generated images to inject');
    return;
  }
  await setStage(generationId, 'image_injection', 'running');

  const updated = [...results];
  for (const entry of updated) {
    if (entry.status !== 'generated') continue;
    try {
      const fileBuffer = await fs.readFile(path.join(tempDir, `${entry.id}.webp`));
      const storagePath = `${generationId}/${entry.id}.webp`;
      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(storagePath, fileBuffer, { contentType: 'image/webp', upsert: true });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from(BUCKET).getPublicUrl(storagePath);
      entry.storage_url = urlData.publicUrl;
      entry.status = 'uploaded';
    } catch (err) {
      console.error(`Upload failed for ${entry.id}:`, err);
      entry.status = 'upload_failed';
    }
  }
  await supabase.from('pseo_generations').update({ generated_images: updated }).eq('id', generationId);

  const uploaded = updated.filter((r) => r.status === 'uploaded');
  if (!uploaded.length && !logoUrl) {
    await setStage(generationId, 'image_injection', 'failed', 'All uploads failed');
    return;
  }

  if (logoUrl) {
    console.log(`[image-injection:${generationId}] including brand logo in this run's injection instruction — ${logoUrl}`);
  }

  const bridgeResult = await callBridgeTool('update_app_using_prompt', {
    replId,
    changeDescription: buildImageInjectionInstruction(uploaded, logoUrl),
  });
  if (bridgeResult.ok) {
    await setStage(generationId, 'image_injection', 'done');
  } else {
    await setStage(generationId, 'image_injection', 'failed', bridgeResult.data?.error || 'Injection bridge call failed');
  }
}

// Looks up this generation's project and its uploaded logo (if any) — same
// "callers only have generationId/replId in scope, so this looks up
// project_id itself" pattern githubSync.js's runGithubSync() already uses,
// rather than threading project_id through buildPoller.js's own call chain
// just for this. Never throws — a lookup failure just means no logo gets
// injected this run, same as if none was ever uploaded.
async function fetchProjectLogoUrl(generationId) {
  const { data: gen, error: genError } = await supabase
    .from('pseo_generations')
    .select('project_id')
    .eq('id', generationId)
    .single();
  if (genError || !gen?.project_id) return null;
  const { data: project, error: projectError } = await supabase
    .from('pseo_projects')
    .select('logo_url')
    .eq('id', gen.project_id)
    .single();
  if (projectError) return null;
  return project?.logo_url || null;
}

// Entry point, called from buildPoller.js's storeImageManifest() right
// after image_manifest is stored. Owns the per-generation temp working dir
// end to end (created here, always cleaned up here).
export async function generateAndInjectImages(generationId, replId, manifest) {
  const tempDir = path.join(os.tmpdir(), 'pseo-images', generationId);
  await fs.mkdir(tempDir, { recursive: true });
  const logoUrl = await fetchProjectLogoUrl(generationId);
  try {
    const results = await generateImages(generationId, manifest, tempDir);
    if (results.some((r) => r.status === 'generated') || logoUrl) {
      await injectImages(generationId, replId, results, tempDir, logoUrl);
    } else {
      await setStage(generationId, 'image_injection', 'failed', 'No generated images to inject');
    }
  } catch (err) {
    console.error(`Image pipeline error for generation ${generationId}:`, err);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
  // Runs whether the image stages produced anything or not — github_sync is
  // the next step regardless (see CLAUDE.md §7).
  await runGithubSync(generationId, replId);
}
