"use client"

import { ThemeProvider as NextThemesProvider, type ThemeProviderProps } from "next-themes"

export function ThemeProvider({ children, scriptProps, ...props }: ThemeProviderProps) {
  return (
    <NextThemesProvider
      {...props}
      // This app is client-only and bootstraps the initial theme from `index.html`
      // (`public/theme-bootstrap.js`). `next-themes` always renders its SSR `<script>` tag;
      // marking it as a data block suppresses React 19's client script warning without replacing
      // `next-themes` context used across the app and plugins.
      scriptProps={{ type: "application/json", ...scriptProps }}
    >
      {children}
    </NextThemesProvider>
  )
}
