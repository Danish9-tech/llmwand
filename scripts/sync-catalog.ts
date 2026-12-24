import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { syncGlobalCatalog } from '../src/catalogSync.js';
import { Catalog } from '../src/types.js';

async function main() {
  const catalogPath = path.resolve(process.cwd(), 'catalog.json');
  const catalog: Catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));

  console.log('Syncing LLMWand catalog with global CC0-1.0 free-LLM registry...');
  const result = await syncGlobalCatalog(catalog, catalogPath);

  if (!result.ok) {
    console.error('Catalog sync failed:', result.error);
    process.exit(1);
  }

  console.log('\nSync complete:');
  console.log(`  Source:            ${result.sourceUrl}`);
  console.log(`  Upstream Updated:  ${result.upstreamLastUpdated || 'live'}`);
  console.log(`  Providers Added:   +${result.providersAdded}`);
  console.log(`  Providers Updated: ${result.providersUpdated}`);
  console.log(`  Models Added:      +${result.modelsAdded}`);
  console.log(`  Catalog Totals:    ${result.totalProviders} providers · ${result.totalModels} models`);
}

main();
