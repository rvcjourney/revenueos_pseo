/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      // Reference pass 2 (seo-scale-agent.lovable.app — a Lovable mockup of
      // this exact product, the authoritative visual target per the user's
      // own "build the frontend like this"): indigo/violet is the dominant
      // brand color again (buttons, active nav, progress fills, avatars),
      // used far more liberally than the SEMrush pass's restrained black-
      // primary direction. `accent` is kept as the SAME family (not a
      // separate hue) so every component already migrated to `accent` for
      // brand-color usage (Badge/ProgressBar/SegmentedControl/etc., from the
      // SEMrush pass) picks this back up automatically with no further
      // per-component edits needed.
      colors: {
        primary: { DEFAULT: '#4f46e5', hover: '#4338ca', active: '#3730a3', soft: '#eef2ff', foreground: '#ffffff' },
        accent: { DEFAULT: '#4f46e5', hover: '#4338ca', soft: '#eef2ff', foreground: '#ffffff' },
        secondary: { DEFAULT: '#f1f5f9', foreground: '#334155' },
        success: { DEFAULT: '#059669', hover: '#047857', soft: '#d1fae5', foreground: '#ffffff' },
        warning: { DEFAULT: '#d97706', hover: '#b45309', soft: '#fef3c7', foreground: '#ffffff' },
        danger: { DEFAULT: '#dc2626', hover: '#b91c1c', soft: '#fee2e2', foreground: '#ffffff' },
        info: { DEFAULT: '#2563eb', hover: '#1d4ed8', soft: '#dbeafe', foreground: '#ffffff' },
        muted: { foreground: '#64748b' },
        subtle: { foreground: '#94a3b8' },
        ink: '#0b0f19',
        // Dark sidebar again, matching the reference's very dark navy panel
        // — `accent` here is the SOLID active-item fill (the reference fills
        // the whole active row with indigo, not a translucent wash).
        sidebar: {
          DEFAULT: '#0b0f19',
          foreground: '#94a3b8',
          border: 'rgba(255,255,255,0.08)',
          accent: '#4f46e5',
          'accent-foreground': '#ffffff',
          primary: '#6366f1',
        },
      },
      boxShadow: {
        card: '0 1px 2px 0 rgb(15 23 42 / 0.04), 0 1px 3px 0 rgb(15 23 42 / 0.06)',
        popover: '0 4px 6px -1px rgb(15 23 42 / 0.08), 0 10px 24px -6px rgb(15 23 42 / 0.12)',
      },
    },
  },
  plugins: [require('@tailwindcss/forms')],
};
