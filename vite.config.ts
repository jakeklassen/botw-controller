import { defineConfig } from 'vite-plus'
export default defineConfig({
  // Works at localhost and under the GitHub Pages project path
  base: './',
  fmt: { semi: false, singleQuote: true, ignorePatterns: ['tmp', 'review'] },
  lint: { ignorePatterns: ['tmp', 'review'] },
  server: { watch: { ignored: ['**/tmp/**', '**/review/**'] } },
})
