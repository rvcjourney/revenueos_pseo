/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      // Named semantic tokens on top of the existing indigo/slate/emerald/
      // amber/red palette already used throughout the app — no new colors
      // introduced, just consistent names so components read the same way
      // regardless of which literal shade backs them. Added for the
      // Lovable-reference visual redesign (PSEO Agent, incremental):
      // extends the design system in place rather than replacing it.
      colors: {
        primary: { DEFAULT: '#4f46e5', hover: '#4338ca', soft: '#eef2ff', foreground: '#ffffff' },
        secondary: { DEFAULT: '#f1f5f9', foreground: '#334155' },
        success: { DEFAULT: '#059669', soft: '#d1fae5', foreground: '#ffffff' },
        warning: { DEFAULT: '#d97706', soft: '#fef3c7', foreground: '#ffffff' },
        danger: { DEFAULT: '#dc2626', soft: '#fee2e2', foreground: '#ffffff' },
        info: { DEFAULT: '#2563eb', soft: '#dbeafe', foreground: '#ffffff' },
        muted: { foreground: '#64748b' },
        subtle: { foreground: '#94a3b8' },
        sidebar: {
          DEFAULT: '#020617',
          foreground: '#94a3b8',
          border: 'rgba(255,255,255,0.08)',
          accent: 'rgba(255,255,255,0.1)',
          'accent-foreground': '#ffffff',
          primary: '#6366f1',
        },
      },
    },
  },
  plugins: [require('@tailwindcss/forms')],
};
