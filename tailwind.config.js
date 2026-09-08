/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['DM Sans', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        serif: ['DM Serif Display', 'Georgia', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      // Reference pass 3 — the Figma export supplied directly by the user
      // (the authoritative visual target, superseding both the SEMrush pass
      // and the seo-scale-agent.lovable.app pass above): a single, solid
      // blue-600 accent, a WHITE sidebar (not dark navy), and `rounded-[6px]`
      // /`rounded-[8px]` radii rather than Tailwind's defaults. `accent` is
      // kept as the SAME family as `primary` (unchanged from before this
      // pass) so every component already using `accent` for brand-color
      // usage (Badge/ProgressBar/SegmentedControl/etc.) picks this up with
      // no further per-component edits needed.
      colors: {
        primary: { DEFAULT: '#2563eb', hover: '#1d4ed8', active: '#1e40af', soft: '#eff6ff', foreground: '#ffffff' },
        accent: { DEFAULT: '#2563eb', hover: '#1d4ed8', soft: '#eff6ff', foreground: '#ffffff' },
        secondary: { DEFAULT: '#f3f4f6', foreground: '#374151' },
        success: { DEFAULT: '#059669', hover: '#047857', soft: '#d1fae5', foreground: '#ffffff' },
        warning: { DEFAULT: '#d97706', hover: '#b45309', soft: '#fef3c7', foreground: '#ffffff' },
        danger: { DEFAULT: '#dc2626', hover: '#b91c1c', soft: '#fee2e2', foreground: '#ffffff' },
        info: { DEFAULT: '#2563eb', hover: '#1d4ed8', soft: '#dbeafe', foreground: '#ffffff' },
        muted: { foreground: '#6b7280' },
        subtle: { foreground: '#9ca3af' },
        ink: '#0b0f19',
        // A light sidebar per the Figma reference — `accent`/`accent-
        // foreground` still give the active nav item a solid blue fill with
        // white text (unchanged shape, just the new blue instead of indigo);
        // `primary` is the logo tile's own background.
        sidebar: {
          DEFAULT: '#ffffff',
          foreground: '#4b5563',
          border: '#e5e7eb',
          accent: '#2563eb',
          'accent-foreground': '#ffffff',
          primary: '#2563eb',
        },
      },
      borderRadius: {
        lg: '6px',
        xl: '8px',
        '2xl': '8px',
      },
      boxShadow: {
        card: '0 1px 2px 0 rgb(15 23 42 / 0.04), 0 1px 3px 0 rgb(15 23 42 / 0.06)',
        popover: '0 4px 6px -1px rgb(15 23 42 / 0.08), 0 10px 24px -6px rgb(15 23 42 / 0.12)',
      },
    },
  },
  plugins: [require('@tailwindcss/forms')],
};
