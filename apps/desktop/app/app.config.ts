// Nuxt UI theme overrides: app-wide look of components (https://ui.nuxt.com/docs/getting-started/theme/components).
// Classes here are merged onto Nuxt UI's defaults; per-page layout classes stay in the pages.
export default defineAppConfig({
  ui: {
    colors: {
      primary: 'violet',
      neutral: 'zinc',
    },
    table: {
      slots: {
        // Framed, so the scrollbar sits inside the border instead of at the window edge.
        root: 'rounded-lg border border-default',
        // Compact rows: the 45px cover sets the row height, not the padding.
        th: 'py-2.5',
        td: 'py-2',
      },
    },
  },
})
