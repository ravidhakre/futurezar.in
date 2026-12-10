/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          sky: '#159BD7',
          'sky-dark': '#0F82B8',
          'sky-light': '#EAF7FF',
          orange: '#FF8A35',
          'orange-dark': '#E67420',
          navy: '#16324F',
          'navy-deep': '#0E2238',
          surface: '#F5F8FA',
          border: '#E5EAF0',
          muted: '#64748B',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Manrope', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['Manrope', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
        card: '0 2px 12px -2px rgba(22, 50, 79, 0.06), 0 1px 3px 0 rgba(22, 50, 79, 0.04)',
        'card-hover': '0 12px 28px -6px rgba(22, 50, 79, 0.12), 0 4px 10px -2px rgba(22, 50, 79, 0.05)',
        soft: '0 4px 20px rgba(21, 155, 215, 0.08)',
      },
    },
  },
  plugins: [],
};
