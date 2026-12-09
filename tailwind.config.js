/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#06070b',
          900: '#0a0c12',
          850: '#0e111a',
          800: '#121623',
          700: '#1a2030',
          600: '#252d42',
          500: '#37415c',
          400: '#5a6685',
          300: '#8b96b3',
          200: '#bcc5db',
          100: '#e6eaf5',
        },
        brand: {
          50: '#f2efff',
          100: '#e4ddff',
          200: '#cbbcff',
          300: '#ac92ff',
          400: '#8c6bff',
          500: '#7048f5',
          600: '#5b2fe0',
          700: '#4a24b8',
          800: '#3c2094',
          900: '#321d77',
        },
        mint: '#5eead4',
        gold: '#f5c56b',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        display: ['"Space Grotesk"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        glow: '0 0 40px -8px rgba(140, 107, 255, 0.55)',
        'glow-sm': '0 0 24px -6px rgba(140, 107, 255, 0.5)',
        panel: '0 24px 60px -24px rgba(0,0,0,0.9)',
      },
      backgroundImage: {
        'radial-fade': 'radial-gradient(circle at center, rgba(112,72,245,0.16), transparent 65%)',
        'stage-grid': 'linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)',
      },
      backgroundSize: {
        'stage-grid': '48px 48px',
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'scale-in': {
          '0%': { opacity: '0', transform: 'scale(0.96)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
        float: {
          '0%': { opacity: '0', transform: 'translate3d(0, 20px, 0) scale(0.7)' },
          '12%': { opacity: '1', transform: 'translate3d(0, 0, 0) scale(1)' },
          '100%': { opacity: '0', transform: 'translate3d(var(--drift, 20px), -320px, 0) scale(1.15)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        'pulse-ring': {
          '0%': { transform: 'scale(0.9)', opacity: '0.7' },
          '70%': { transform: 'scale(1.25)', opacity: '0' },
          '100%': { transform: 'scale(1.25)', opacity: '0' },
        },
        'spin-slow': {
          to: { transform: 'rotate(360deg)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.45s cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-in': 'fade-in 0.3s ease both',
        'scale-in': 'scale-in 0.25s cubic-bezier(0.16, 1, 0.3, 1) both',
        float: 'float 3.4s cubic-bezier(0.2, 0.7, 0.4, 1) forwards',
        shimmer: 'shimmer 2.4s linear infinite',
        'pulse-ring': 'pulse-ring 1.8s cubic-bezier(0.2, 0.7, 0.4, 1) infinite',
        'spin-slow': 'spin-slow 5s linear infinite',
      },
    },
  },
  plugins: [],
}
