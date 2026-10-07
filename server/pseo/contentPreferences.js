// Per-project content presentation preferences (lpb_projects.content_preferences,
// jsonb, nullable). Same contract as wordCountTarget.js: absent/null means
// "keep the existing default behavior"; an explicit value is validated
// strictly and rejected (never clamped) when malformed.
//
// Shape (only `images` exists today):
//   { images: { mode: 'none', count: 0 } }
//   { images: { mode: 'custom', count: 1 | 2 } }
// No `images` key → default behavior (no images, exactly as before).

export const MAX_PAGE_IMAGES = 2;

export function validateContentPreferences(input) {
  if (input === undefined || input === null) return { valid: true, value: null };
  if (typeof input !== 'object' || Array.isArray(input)) return { valid: false, error: 'must be an object' };
  const unknown = Object.keys(input).filter((k) => k !== 'images');
  if (unknown.length) return { valid: false, error: `unknown field(s): ${unknown.join(', ')}` };
  if (input.images === undefined || input.images === null) return { valid: true, value: null };

  const images = input.images;
  if (typeof images !== 'object' || Array.isArray(images)) return { valid: false, error: 'images must be an object' };
  const extra = Object.keys(images).filter((k) => k !== 'mode' && k !== 'count');
  if (extra.length) return { valid: false, error: `images has unknown field(s): ${extra.join(', ')}` };
  const { mode, count } = images;
  if (!Number.isInteger(count)) return { valid: false, error: 'images.count must be an integer' };
  if (mode === 'none') {
    if (count !== 0) return { valid: false, error: 'images.count must be 0 when images.mode is "none"' };
    return { valid: true, value: { images: { mode: 'none', count: 0 } } };
  }
  if (mode === 'custom') {
    if (count < 1 || count > MAX_PAGE_IMAGES) return { valid: false, error: `images.count must be between 1 and ${MAX_PAGE_IMAGES} when images.mode is "custom"` };
    return { valid: true, value: { images: { mode: 'custom', count } } };
  }
  return { valid: false, error: 'images.mode must be "none" or "custom"' };
}

// How many images a page of this project should have, or null when the
// project never chose (default behavior). A stored value that no longer
// validates is treated as unset rather than breaking generation.
export function resolveImageCount(project) {
  const result = validateContentPreferences(project?.content_preferences ?? null);
  if (!result.valid || !result.value) return null;
  return result.value.images.count;
}
