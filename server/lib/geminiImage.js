import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Gemini image generation + WebP processing, shared by the website builder's
// image pipeline (imagePipeline.js) and PSEO page images (pseo/pageImages.js).
// Moved here unchanged from imagePipeline.js so both use one implementation.

const require = createRequire(import.meta.url);

export const GEMINI_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
const GEMINI_IMAGE_RESOLUTION = process.env.GEMINI_IMAGE_RESOLUTION || '2K';

// imageConfig.imageSize is confirmed present in @google/genai@2.13.0's own
// type definitions (checked directly against the installed package) —
// there's no live-API feature-detection available without an extra round
// trip, so an installed-version check is the deterministic proxy for
// "does this SDK support it." An older/unexpected installed version (or any
// failure reading its package.json) degrades to skipping the field and
// logging once at startup, rather than risking an unrecognized-field error
// from the API on every single image call.
const MIN_SDK_VERSION_FOR_IMAGE_SIZE = '2.13.0';

function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// require('@google/genai/package.json') is blocked by that package's own
// "exports" map (subpath not defined) — so the installed version is instead
// found by resolving the package's real entry file and walking up the
// filesystem to its package.json, the same technique tools like
// read-pkg-up use. Confirmed directly against the installed package here.
function readGenaiPackageJson() {
  let dir = path.dirname(require.resolve('@google/genai'));
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, 'package.json');
    if (existsSync(candidate)) {
      const pkg = JSON.parse(readFileSync(candidate, 'utf8'));
      if (pkg.name === '@google/genai') return pkg;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break; // reached filesystem root without finding it
    dir = parent;
  }
  throw new Error('could not locate @google/genai package.json');
}

function detectImageSizeSupport() {
  try {
    const { version } = readGenaiPackageJson();
    const supported = compareVersions(version, MIN_SDK_VERSION_FOR_IMAGE_SIZE) >= 0;
    if (!supported) {
      console.warn(
        `[image-gen] @google/genai@${version} is older than ${MIN_SDK_VERSION_FOR_IMAGE_SIZE} — imageConfig.imageSize is not known to be supported, skipping GEMINI_IMAGE_RESOLUTION (requesting default resolution only)`
      );
    }
    return supported;
  } catch (err) {
    console.warn(`[image-gen] Could not determine @google/genai version — skipping imageConfig.imageSize: ${err.message}`);
    return false;
  }
}

const IMAGE_SIZE_SUPPORTED = detectImageSizeSupport();

export function createGeminiClient() {
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

// Gemini's SDK throws an ApiError whose .message is itself a JSON string
// (`{"error":{"code":...,"message":"..."}}`) — unwrap it so the stored/logged
// text is the actual quota/auth/validation reason, not a wall of raw JSON.
export function extractErrorMessage(err) {
  if (!err) return 'unknown error';
  const raw = err?.message || String(err);
  let text = raw;
  try {
    const parsed = JSON.parse(raw);
    text = parsed?.error?.message || raw;
  } catch {
    // not JSON — use raw as-is
  }
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

// Gemini's imageConfig.aspectRatio only accepts this fixed enum — a manifest
// entry's free-text "aspect" field (Claude's own wording, e.g. the standard
// "1.91:1" og-image convention) can easily fall outside it, and Gemini
// rejects the whole call rather than rounding. Confirmed as a real failure:
// og-image's manifest entry ({ width: 1200, height: 630, aspect: "1.91:1" })
// failed both attempts with "aspect_ratio must be one of '1:1', '1:4', ...".
const GEMINI_ALLOWED_ASPECTS = ['1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'];
const GEMINI_ASPECT_VALUES = GEMINI_ALLOWED_ASPECTS.map((label) => {
  const [w, h] = label.split(':').map(Number);
  return { label, value: w / h };
});

// Derives the aspect from width/height rather than trusting the manifest's
// own "aspect" string — width/height are always numeric and are already the
// authoritative target sharp resizes to afterward (fit: 'cover'), so
// snapping the Gemini REQUEST to the nearest valid enum changes nothing
// about the final image's dimensions/crop, it only stops Gemini rejecting
// the call outright for an aspect it doesn't support.
export function snapToNearestGeminiAspect(width, height) {
  const target = width && height ? width / height : 1;
  let best = GEMINI_ASPECT_VALUES[0];
  let bestDiff = Infinity;
  for (const candidate of GEMINI_ASPECT_VALUES) {
    const diff = Math.abs(candidate.value - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return best.label;
}

// `entry` is { prompt, width, height }. Returns the raw image Buffer; throws
// on any failure (callers own retry/skip policy).
export async function generateOneImage(ai, entry) {
  const aspect = snapToNearestGeminiAspect(entry.width, entry.height);
  const imageConfig = { aspectRatio: aspect };
  if (IMAGE_SIZE_SUPPORTED) {
    imageConfig.imageSize = GEMINI_IMAGE_RESOLUTION;
  }
  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: entry.prompt,
    config: { responseModalities: ['IMAGE'], imageConfig },
  });
  const part = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
  if (!part) throw new Error('No image data in Gemini response');
  return Buffer.from(part.inlineData.data, 'base64');
}

// width/height are enforced by sharp regardless of what Gemini returns.
export function toWebp(buffer, width, height, quality = 82) {
  return sharp(buffer).resize(width, height, { fit: 'cover', withoutEnlargement: true }).webp({ quality }).toBuffer();
}
