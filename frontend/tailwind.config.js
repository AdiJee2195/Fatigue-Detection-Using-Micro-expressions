/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontSize: { xs: ['0.875rem', '1.5'], sm: ['1rem', '1.6'] },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: [
          'IBM Plex Mono',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'monospace',
        ],
      },
      colors: {
        slate: Object.fromEntries(
          [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((n) => [
            n,
            `rgb(var(--s${n}) / <alpha-value>)`,
          ]),
        ),
        sky: {
          100: '#dceaff',
          200: '#bdd8ff',
          300: '#a4cbff',
          400: '#72a8ff',
          500: '#4c83ed',
          600: '#345fbd',
          700: '#27458d',
        },
        // Safety status palette — every colour is paired with a text label in the UI,
        // because colour must never be the only carrier of meaning.
        state: {
          low: '#10b981',
          moderate: '#f59e0b',
          high: '#f97316',
          critical: '#ef4444',
          unknown: '#64748b',
        },
      },
    },
  },
  plugins: [],
};
