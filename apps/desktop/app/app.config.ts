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
        // Edge to edge in its panel: the panel's borders frame it.
        root: '',
        // Header row stays readable above the scrolling rows.
        thead: 'bg-default/90 backdrop-blur',
        // Compact rows: the 45px cover sets the row height, not the padding.
        th: 'py-2.5',
        td: 'py-2',
      },
    },
    // The library's filter panel: several small groups side by side.
    checkboxGroup: {
      defaultVariants: { size: 'sm' },
    },
  },
})
