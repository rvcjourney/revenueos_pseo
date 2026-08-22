export async function intakeWebsiteUrl(input = {}) {
  const websiteUrl = input?.websiteUrl?.trim();

  if (!websiteUrl) {
    return {
      status: 'failed',
      data: null,
      warnings: [],
      errors: ['websiteUrl is required'],
    };
  }

  try {
    const parsed = new URL(websiteUrl);
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    const normalizedUrl = `${parsed.origin}${pathname}`;

    return {
      status: 'success',
      data: {
        normalizedUrl,
        host: parsed.host,
        hostname: parsed.hostname,
        protocol: parsed.protocol,
      },
      warnings: [],
      errors: [],
    };
  } catch (error) {
    return {
      status: 'failed',
      data: null,
      warnings: [],
      errors: ['websiteUrl is invalid'],
    };
  }
}
