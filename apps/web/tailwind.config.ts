import type { Config } from 'tailwindcss';

/**
 * Netlens design tokens. Dark-first. All colors are exposed as CSS variables
 * (see app/globals.css) so light/dark themes swap without a rebuild. HSL triples
 * are stored bare (e.g. "240 6% 10%") and wrapped with hsl(var(--x)) here.
 */
const config: Config = {
  darkMode: ['class'],
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
  ],
  theme: {
    container: {
      center: true,
      padding: '1.5rem',
    },
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        surface: {
          DEFAULT: 'hsl(var(--surface))',
          raised: 'hsl(var(--surface-raised))',
          overlay: 'hsl(var(--surface-overlay))',
        },
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        // Semantic HTTP palette (methods / statuses / protocols)
        method: {
          get: 'hsl(var(--method-get))',
          post: 'hsl(var(--method-post))',
          put: 'hsl(var(--method-put))',
          patch: 'hsl(var(--method-patch))',
          delete: 'hsl(var(--method-delete))',
          other: 'hsl(var(--method-other))',
        },
        status: {
          info: 'hsl(var(--status-info))',
          success: 'hsl(var(--status-success))',
          redirect: 'hsl(var(--status-redirect))',
          clientError: 'hsl(var(--status-client-error))',
          serverError: 'hsl(var(--status-server-error))',
        },
      },
      borderRadius: {
        xl: 'calc(var(--radius) + 4px)',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '0.875rem' }],
      },
      boxShadow: {
        glass: '0 1px 0 0 hsl(var(--glass-highlight) / 0.06) inset, 0 8px 32px -8px rgb(0 0 0 / 0.4)',
        'glass-sm': '0 1px 0 0 hsl(var(--glass-highlight) / 0.05) inset, 0 2px 12px -4px rgb(0 0 0 / 0.3)',
        glow: '0 0 0 1px hsl(var(--primary) / 0.4), 0 0 24px -4px hsl(var(--primary) / 0.5)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'slide-up': {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        'pulse-ring': {
          '0%': { boxShadow: '0 0 0 0 hsl(var(--status-success) / 0.5)' },
          '70%': { boxShadow: '0 0 0 6px hsl(var(--status-success) / 0)' },
          '100%': { boxShadow: '0 0 0 0 hsl(var(--status-success) / 0)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 0.2s ease-out',
        'slide-up': 'slide-up 0.24s cubic-bezier(0.16, 1, 0.3, 1)',
        shimmer: 'shimmer 1.6s infinite',
        'pulse-ring': 'pulse-ring 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
      },
    },
  },
  plugins: [],
};

export default config;
