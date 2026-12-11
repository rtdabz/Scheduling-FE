# React + TypeScript + Vite

## Demo on the main domain

With `VITE_DEMO_URL=/demo` in `.env.production`, the standard production build serves both the landing page and the demo. In RepoHive, deploy `dist` from `npm run build` to `tccsched.site`. Include `dist/.htaccess`, which serves `index.html` for `/demo` and its workspace routes. For hosts that ignore `.htaccess`, configure the equivalent SPA fallback for `/demo` only.

On Hostinger, provision a separate copy of the Laravel backend outside `public_html`. Use the [backend demo setup](https://github.com/rtdabz/Scheduling-BE#wicars-demo-access) with its own SQLite file, application key, and queue. Set `APP_ENV=demo`, `APP_URL=https://tccsched.site/demo-api`, `FRONTEND_URL=https://tccsched.site`, `CORS_ALLOWED_ORIGINS=https://tccsched.site`, and `SESSION_PATH=/demo-api`. The demo environment example already supplies the demo cookie name.

Mount only the demo backend's `public` directory at `public_html/demo-api`. On Hostinger with SSH and symlink support, run this from the main site's `public_html`, using the actual absolute path to the demo backend's `public` directory. [Hostinger symlink setup](https://www.hostinger.com/support/1583694-how-to-create-a-symlink-at-hostinger/)

```sh
ln -s /absolute/path/to/scheduling-demo-backend/public demo-api
```

Route `/demo-api/` to Laravel before any catch-all SPA fallback. If RepoHive replaces the entire web root, restore the mount after each deployment. Check that `https://tccsched.site/demo-api/api/demo/workspaces` returns JSON before using **Demo access**. The frontend keeps demo credentials, cached data, and draft state under separate browser storage keys. The regular app continues to use `VITE_API_BASE_URL`.

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
