import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";
import { politicaCsp } from "./src/lib/politicaCsp";

// CSP como <meta> sólo en el build de producción (en desarrollo rompería la recarga en caliente)
function cspProduccion(supabaseUrl?: string): Plugin {
  return {
    name: "csp-produccion",
    apply: "build",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: politicaCsp(supabaseUrl) }, injectTo: "head-prepend" },
    ],
  };
}

export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [
    react(),
    cspProduccion(loadEnv(mode, process.cwd(), "VITE_").VITE_SUPABASE_URL),
    mode === "development" && componentTagger(),
    // Service worker de la app instalable. El manifiesto vive en public/manifest.json
    // y el registro se hace en main.tsx (nunca en la vista previa de Lovable).
    VitePWA({
      manifest: false,
      injectRegister: null,
      registerType: "autoUpdate",
      workbox: {
        // Al tocar un aviso del sistema se abre la pantalla correspondiente
        importScripts: ["/sw-avisos.js"],
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        // Los modelos de reconocimiento facial (~7 MB) se cachean sólo cuando se usan
        globIgnores: ["models/**", "**/face-api*.js"],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/~oauth/, /^\/functions\//, /^\/models\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/models/") || /\/assets\/face-api.*\.js$/.test(url.pathname),
            handler: "CacheFirst",
            options: { cacheName: "modelos-faciales", expiration: { maxEntries: 10 } },
          },
        ],
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Las bibliotecas base casi no cambian entre publicaciones: en archivos aparte quedan
        // guardadas en el navegador y una actualización sólo baja el código propio.
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/[\\/]node_modules[\\/]@supabase[\\/]/.test(id)) return "base-supabase";
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|@remix-run)[\\/]/.test(id)) return "base-react";
          if (/[\\/]node_modules[\\/]@tanstack[\\/]/.test(id)) return "base-query";
          return undefined;
        },
      },
    },
  },
}));
