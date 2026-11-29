import type { Database } from '@/core/db/database';
import { ChallengeCatalogRepository } from '@/core/db/repositories/otherRepositories';

export async function loadCatalog(db: Database) {
  const repo = new ChallengeCatalogRepository(db);
  const [levels, challenges] = await Promise.all([repo.listLevels(), repo.listChallenges()]);
  return { levels, challenges };
}
