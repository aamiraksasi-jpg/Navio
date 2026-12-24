/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: 'rgb(var(--navio-navy-950, 7 13 26) / <alpha-value>)',
          900: 'rgb(var(--navio-navy-900, 10 17 33) / <alpha-value>)',
          850: 'rgb(var(--navio-navy-850, 13 23 41) / <alpha-value>)',
          800: 'rgb(var(--navio-navy-800, 17 29 51) / <alpha-value>)',
          750: 'rgb(var(--navio-navy-750, 21 36 62) / <alpha-value>)',
          700: 'rgb(var(--navio-navy-700, 26 44 74) / <alpha-value>)',
          600: 'rgb(var(--navio-navy-600, 36 64 95) / <alpha-value>)',
          500: 'rgb(var(--navio-navy-500, 50 82 119) / <alpha-value>)',
        },
        cyan: {
          glow: 'rgb(var(--navio-accent-glow, 34 211 238) / <alpha-value>)',
          50: 'rgb(var(--navio-accent-50, 236 254 255) / <alpha-value>)',
          100: 'rgb(var(--navio-accent-100, 207 250 254) / <alpha-value>)',
          200: 'rgb(var(--navio-accent-200, 165 243 252) / <alpha-value>)',
          300: 'rgb(var(--navio-accent-300, 103 232 249) / <alpha-value>)',
          400: 'rgb(var(--navio-accent-400, 34 211 238) / <alpha-value>)',
          500: 'rgb(var(--navio-accent-500, 6 182 212) / <alpha-value>)',
          600: 'rgb(var(--navio-accent-600, 8 145 178) / <alpha-value>)',
          700: 'rgb(var(--navio-accent-700, 14 116 144) / <alpha-value>)',
        },
        gray: {
          100: 'rgb(var(--navio-text-100, 243 244 246) / <alpha-value>)',
          200: 'rgb(var(--navio-text-200, 229 231 235) / <alpha-value>)',
          300: 'rgb(var(--navio-text-300, 209 213 219) / <alpha-value>)',
          400: 'rgb(var(--navio-text-400, 156 163 175) / <alpha-value>)',
          500: 'rgb(var(--navio-text-500, 107 114 128) / <alpha-value>)',
          600: 'rgb(var(--navio-text-600, 75 85 99) / <alpha-value>)',
          700: 'rgb(var(--navio-text-700, 55 65 81) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: ['Cairo', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
        card: 'var(--navio-shadow-card, 0 2px 12px rgba(0,0,0,0.35))',
        glow: 'var(--navio-shadow-glow, 0 0 16px rgba(34,211,238,0.25))',
      },
    },
  },
  plugins: [],
};
