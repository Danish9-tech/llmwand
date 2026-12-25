/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#09090B',
        surface: '#101012',
        panel: '#101012',
        card: '#16161A',
        muted: '#1F1F24',
        // Remap primary accent family globally to Signal Coral (Astryx single-accent discipline)
        cyan: {
          50: '#fff3ed',
          100: '#ffe4d6',
          200: '#ffc4a8',
          300: '#ff9b70',
          400: '#ff6b3d',
          500: '#ff521b',
          600: '#e63e0d',
          700: '#bf2e0d',
          800: '#982613',
          900: '#7a2214',
          950: '#420f08'
        },
        // Unify secondary violet utilities into crisp Titanium/Zinc neutrals + subtle warm tint
        violet: {
          50: '#fafafa',
          100: '#f4f4f5',
          200: '#e4e4e7',
          300: '#d4d4d8',
          400: '#a1a1aa',
          500: '#71717a',
          600: '#52525b',
          700: '#3f3f46',
          800: '#27272a',
          900: '#18181b',
          950: '#09090b'
        },
        // Refine Pro gold to warm Champagne Gold
        amber: {
          50: '#fefce8',
          100: '#fef3c7',
          200: '#fde68a',
          300: '#fcd34d',
          400: '#f5b742',
          500: '#d9961f',
          600: '#b47412',
          700: '#925711',
          800: '#784414',
          900: '#653816',
          950: '#3a1d08'
        }
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'Consolas', 'ui-monospace', 'monospace']
      }
    }
  },
  plugins: []
};
