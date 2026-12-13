# Development and verification workflows

Check the root and workspace manifests before relying on a command; scripts evolve. The repository uses Yarn 4.5 workspaces and Turborepo.

## Setup and local development

1. Use a supported Node.js version. Root declares Node `>=18`; the admin package declares `>=22.12.0`, so Node 22.12+ satisfies the strictest current package requirement.
2. Enable Corepack if needed and install dependencies from the repository root with `yarn install`.
3. Use `yarn start:dev` to run the public tennis site, admin app, and Worker together. Root scripts configure their local ports: public site `8080`, admin `4321`, API `8787`.
4. `yarn setup:local` applies the local site-settings SQL operation. It is a local database write; inspect the script/config before using it if local state matters.

The public site, admin, and API packages also have their own `dev` scripts. See the [root manifest](../../package.json) and each workspace manifest for current commands. Avoid running remote D1, deploy, publish, or other external-impact commands without explicit authorization.

## Quality and tests

- `yarn build` — build workspaces through Turbo.
- `yarn build:site` — build the public site through the `tennis-stringing-site` Turbo filter.
- `yarn build:admin` — build the admin through the `admin` Turbo filter.
- `yarn lint` — lint JavaScript, CSS, and HTML under the admin and tennis-stringing workspaces; it does not comprehensively lint Astro or TypeScript.
- `yarn lint:css` — lint CSS in packages, admin, and tennis-stringing.
- `yarn lint:html` — lint HTML under admin and tennis-stringing.
- `yarn format:check` / `yarn format` — check formatting or format with Prettier. Prefer the check during validation.
- `yarn test --run` — run Vitest tests discovered by the root config.
- `yarn test:e2e` — run Playwright tests; see [Playwright config](../../playwright.config.ts) and tennis E2E tests.
- `yarn test:e2e:admin` — run admin browser tests with the admin-specific [Playwright config](../../playwright.admin.config.ts).

Run the narrowest relevant test first, then affected workspace builds and formatting. Tests can have side effects or require browser setup; inspect configuration and report skipped checks accurately.

## Diagnosing dependency-install failures

CI uses Yarn 4.5.0 with an immutable lockfile. CI and public-PR preview jobs explicitly enable Yarn hardened mode, which checks locked package references against the registry; do not disable it to get around a package-resolution error. To reproduce that install locally from the repository root:

- PowerShell: `$env:YARN_ENABLE_HARDENED_MODE = 'true'; yarn install --immutable`
- Bash: `YARN_ENABLE_HARDENED_MODE=true yarn install --immutable`

If install fails during **Resolution**, record the exact `YN` code and package/version. Check whether that version still exists in the configured registry (`yarn config get npmRegistryServer`) before changing the lockfile. A missing registry reference can indicate a yanked or quarantined package, not just transient network trouble. For example, npm quarantined `stylelint-standard`; this repository now uses the maintained `stylelint-config-standard` package instead. Replace affected dependencies with maintained, verified packages; never disable hardened mode or blindly regenerate the lockfile. CI and public preview logs print Node, Yarn, registry, and hardened-mode settings before install to make these failures easier to reproduce.

For GitHub Actions failures, open the failed job and copy the first failing step’s log (including the Yarn error code); later skipped steps are not evidence of a source build failure. If the GitHub log API is inaccessible, use the rendered step log in the Actions job page.

## CI and deployment

The current [CI workflow](../../.github/workflows/ci.yml) runs `yarn format:check`, `yarn lint`, and `yarn build`; it does not run Vitest or Playwright. Prettier uses automatic line-ending detection and ignores generated Astro `.astro/` output so Windows checkouts and local builds do not create false formatting failures. A lightweight scope-detection job skips checks for pull requests that change only `sites/radio/**` and/or `db/migrations/radio/**`; mixed pull requests still run CI, but radio paths are excluded from root Prettier and lint globs. The root build runs registered Yarn/Turbo workspaces only; `sites/radio` is not a configured workspace. Deployment workflows are separate: [public Pages](../../.github/workflows/deploy-cloudflare.yml), [admin Pages](../../.github/workflows/deploy-admin.yml), [Worker](../../.github/workflows/deploy-workers.yml), plus preview and npm publishing workflows. Read the applicable workflow before documenting or triggering deployment.

The public Pages workflow currently uploads `sites/tennis-stringing` after building rather than the apparent Astro `dist` output directory. Do not assume the deployed artifact configuration is correct or describe the target as settled without verifying Cloudflare project settings and workflow intent. This documentation records observed configuration, not a deployment fix.
