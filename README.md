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

3. Apply the schema and set the production submission-rate secret:

   ```sh
   npx wrangler@latest d1 migrations apply 42-benchmark-ranking --remote
   ```

   In the Cloudflare dashboard, open the Pages project, then **Settings → Variables and Secrets**. Add a production secret named `RATE_LIMIT_SECRET` with a randomly generated value of at least 32 characters.

4. Deploy the site and API:

   ```sh
   npx wrangler@latest pages deploy ./public --project-name=42-benchmark --project-directory=.
   ```

For Git-connected deployments, set the build output directory to `public` and bind the D1 database as `DB` in the Pages project settings. Keep `RATE_LIMIT_SECRET` configured as a secret, not a plain-text variable.

The ranking endpoint accepts only the fixed single (`N=20,000`, one thread) and multi (`N=20,000`) presets. It keeps the top 50 scores per mode, limits each IP to one submission every five minutes, and stores only a keyed hash of the IP for up to 24 hours to enforce that limit. CPU names and submitted scores are public. Scores are measured in the browser and are not tamper-proof.