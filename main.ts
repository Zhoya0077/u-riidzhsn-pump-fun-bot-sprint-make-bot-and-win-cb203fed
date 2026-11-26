// Pump.fun Bot Sprint entry: snipe-and-scalp on the pump.fun replay.
//
// The strategy lives in strategy.ts; this file only wires it to the
// harness shim. Run under Node 22+ with type stripping:
//   node main.ts

import { runBot } from './vendor/makefun-bot.ts';
import { DEFAULT_PARAMS, createStrategy, validateParams } from './strategy.ts';

// Fail fast on a bad parameter set before the harness ever sees us.
validateParams(DEFAULT_PARAMS);

await runBot(createStrategy(DEFAULT_PARAMS));
