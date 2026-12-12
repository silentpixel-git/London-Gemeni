/** @type {import('tailwindcss').Config} */
export default {
  // Touch devices fire :hover on tap and leave it stuck — only emit hover
  // styles where hovering is actually supported.
  future: { hoverOnlyWhenSupported: true },
  content: [
    './index.html',
    './components/**/*.{ts,tsx}',
    './hooks/**/*.{ts,tsx}',
    './services/**/*.{ts,tsx}',
    './*.{ts,tsx}',
  ],
  // `dark:` targets the palettes where lb-primary is a light ink color
  // (manual dark + auto's night), driven by the data-theme attribute.
  darkMode: ['variant', ['[data-theme="dark"] &', '[data-theme="night"] &']],
  theme: {
    extend: {
      // The prototype's desktop/narrow split (docs/act0-prototype.html): the
      // sidebar docks beside the game from 901px, below that it is a drawer.
      screens: { desk: '901px' },
      colors: {
        'lb-bg':      'rgb(var(--lb-bg)      / <alpha-value>)',
        'lb-paper':   'rgb(var(--lb-paper)   / <alpha-value>)',
        'lb-primary': 'rgb(var(--lb-primary) / <alpha-value>)',
        'lb-accent':  'rgb(var(--lb-accent)  / <alpha-value>)',
        // The accent as text: the plain accent is about 3:1 on the page, too faint for words.
        'lb-accent-ink': 'rgb(var(--lb-accent-ink) / <alpha-value>)',
        'lb-muted':   'rgb(var(--lb-muted)   / <alpha-value>)',
        'lb-border':  'rgb(var(--lb-border)  / <alpha-value>)',
      },
      fontFamily: {
        sans:     ['"Lato"', 'sans-serif'],
        // Headings only: titles, mastheads, panel and section headings. Never names,
        // quotes, body or status text (game-direction skill, "Typography").
        serif:    ['"Playfair Display"', 'serif'],
        // The narrator's inner voice only: thoughts and hints, in italic.
        thought:  ['"Source Serif 4"', 'Georgia', 'serif'],
      },
      // Motion vocabulary (tokens: components/motionTokens.ts).
      //   hover/controls: duration-150 ease-out
      //   dropdowns/toasts/chips: duration-200 ease-out
      //   panels/modals/sheets: duration-300 ease-out (slides may use ease-out-expo)
      //   dramatic/scene moments only: duration-500..700
      transitionTimingFunction: {
        'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
        'out-quint': 'cubic-bezier(0.23, 1, 0.32, 1)',
        'drawer': 'cubic-bezier(0.32, 0.72, 0, 1)',
      },
    },
  },
};
