/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#070d1a',
          900: '#0a1121',
          850: '#0d1729',
          800: '#111d33',
          750: '#15243e',
          700: '#1a2c4a',
          600: '#24405f',
        },
        cyan: {
          glow: '#22d3ee',
        },
      },
      fontFamily: {
        sans: ['Cairo', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
        card: '0 2px 12px rgba(0,0,0,0.35)',
        glow: '0 0 16px rgba(34,211,238,0.25)',
      },
    },
  },
  plugins: [],
};
