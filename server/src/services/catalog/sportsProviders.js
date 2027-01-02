/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Sports provider bootstrap — keeps the list of sports scrapers in one place
 * so catalog.js only imports the aggregator + this module.
 */
import { createMethstreamsProvider } from "./providers/methstreams.js";
import { createStreameastProvider } from "./providers/streameast.js";
import { createRushstreamsProvider } from "./providers/rushstreams.js";
import { createCrackstreamsProvider } from "./providers/crackstreams.js";
import { createEspnProvider } from "./providers/espn.js";
import { createSportsAggregator } from "./sportsAggregation.js";

export function createSportsStack({ fetchText, fetchJson }) {
  const providers = [
    createMethstreamsProvider({ fetchText }),
    createStreameastProvider({ fetchText }),
    createRushstreamsProvider({ fetchText }),
    createCrackstreamsProvider({ fetchText }),
    createEspnProvider({ fetchJson }),
  ];
  return createSportsAggregator({ providers });
}
