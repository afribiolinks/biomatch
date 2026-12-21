// BioMatch "verified register" theme: Afribiolink navy on white, green only for the verified mark.
module.exports = {
  content: ['../web/index.html', '../web/app.js', '../web/demo-data.js'],
  theme: {
    extend: {
      fontFamily: {
        serif: ['"Source Serif 4"', 'Georgia', 'serif'],
        sans: ['"Public Sans"', 'system-ui', 'sans-serif'],
      },
      colors: {
        navy: '#0A2563',      // Afribiolink brand: headings, primary actions
        ink: '#1B2433',       // body text
        muted: '#5A6577',     // secondary text
        line: '#D9DFE7',      // rules and borders
        surface: '#F3F6F9',   // quiet background bands
        teal: '#0F5C6E',      // links
        verified: '#2F7A12',  // "checked by a reviewer" text
        mark: '#4CB81B',      // brand green, used only for the check mark
        soon: '#A15C07',      // deadline within 7 days
      },
      maxWidth: { page: '72rem' },
    },
  },
};
