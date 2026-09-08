import { Check } from 'lucide-react';

// Same underlying string values NewProject has always posted to the
// backend (server/routes/generate.js's THEME_INSTRUCTIONS lookup) — this is
// a visual upgrade over the old <select>, not a new option set. `swatch` is
// a small inline gradient/solid preview so each card previews its own mood
// without needing a real screenshot.
const THEMES = [
  { value: 'default', label: 'Default', description: 'Match my website', swatch: 'bg-gradient-to-br from-gray-200 to-blue-200' },
  { value: 'dark', label: 'Dark', description: 'Dark, high-contrast', swatch: 'bg-gradient-to-br from-slate-800 to-slate-950' },
  { value: 'warm', label: 'Warm', description: 'Terracotta, amber, cream', swatch: 'bg-gradient-to-br from-amber-200 to-orange-400' },
  { value: 'light', label: 'Light', description: 'Clean and minimal', swatch: 'bg-gradient-to-br from-white to-gray-100 border border-gray-200' },
];

export default function ThemeSelector({ value, onChange }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {THEMES.map((theme) => {
        const selected = value === theme.value;
        return (
          <button
            key={theme.value}
            type="button"
            onClick={() => onChange(theme.value)}
            className={`relative text-left rounded-[8px] border p-3 transition-all ${
              selected ? 'border-blue-500 ring-2 ring-blue-100' : 'border-gray-200 hover:border-gray-300'
            }`}
          >
            {selected && (
              <span className="absolute top-2 right-2 flex items-center justify-center w-4 h-4 rounded-full bg-blue-600">
                <Check className="w-2.5 h-2.5 text-white" />
              </span>
            )}
            <div className={`w-full h-10 rounded-[6px] mb-2 ${theme.swatch}`} />
            <p className="text-sm font-medium text-gray-900">{theme.label}</p>
            <p className="text-xs text-gray-400">{theme.description}</p>
          </button>
        );
      })}
    </div>
  );
}
