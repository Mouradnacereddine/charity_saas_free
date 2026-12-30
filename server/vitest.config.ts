import { defineConfig } from 'vitest/config';

/**
 * Config Vitest propre au serveur.
 *
 * Pourquoi elle existe : sans ce fichier, `vitest` lancé depuis `server/` remonte
 * jusqu'à `../vite.config.ts`, qui est la config du front. Celle-ci déclare
 * `setupFiles: ['./src/test/setup.ts']` et `environment: 'jsdom'` — deux choses
 * résolues relativement à CE dossier, donc introuvables ici (`server/src/test/`
 * n'existe pas). Le script `npm test` échouait sur un `setupFiles` manquant.
 *
 * Les tests du serveur sont de la logique pure (politique de date, isolation
 * multi-tenant) : aucun DOM, aucun mock de navigateur. L'environnement `node`
 * et l'absence de `setupFiles` sont donc volontaires, pas un oubli.
 *
 * La config racine continue de collecter `server/src/**` (voir son `include`) :
 * les deux points d'entrée restent verts, celui-ci ne fait qu'isoler le serveur.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
    css: false,
  },
});
