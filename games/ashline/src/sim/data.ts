import frontierJson from '../data/frontier.json' with { type: 'json' };
import {
  frontierCatalogSchema,
  tuningSchema,
  type FrontierCatalogData,
  type TuningData,
} from '../data/schemas.ts';
import tuningJson from '../data/tuning.json' with { type: 'json' };

export const DEFAULT_TUNING: TuningData = tuningSchema.parse(tuningJson);
export const DEFAULT_FRONTIER: FrontierCatalogData = frontierCatalogSchema.parse(frontierJson);
