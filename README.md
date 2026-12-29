# 42 Benchmark

Static benchmark page with a Cloudflare Pages Function and D1-backed online rankings.

## Deploy to Cloudflare Pages

The project name `42-benchmark` produces `https://42-benchmark.pages.dev` if that Pages subdomain is available.

1. Authenticate Wrangler and create the Pages project:

   ```sh
   npx wrangler@latest login
   npx wrangler@latest pages project create 42-benchmark --production-branch main
   ```

2. Create the D1 database. Replace `database_id` in `wrangler.toml` with the ID returned by this command:

   ```sh
   npx wrangler@latest d1 create 42-benchmark-ranking
   ```

3. Apply the database migrations:

   ```sh
   npx wrangler@latest d1 migrations apply 42-benchmark-ranking --remote
   ```

4. Deploy the site and API:

   ```sh
   npx wrangler@latest pages deploy ./public --project-name=42-benchmark --project-directory=.
   ```

For Git-connected deployments, set the build output directory to `public` and bind the D1 database as `DB` in the Pages project settings.

The benchmark range N can be set from 1 to 50,000. Single-thread and multi-thread rankings are kept separately for each N, with the top 50 scores per mode and range. CPU names and submitted scores are public. Scores are measured in the browser and are not tamper-proof.