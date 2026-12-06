/**
 * The social API gateway's kit, as names: the client, its key, its vendor token and its prices.
 * A table of contents, re-exporting names and never modules, so what the two short-video adapters
 * take from here stays a list somebody can read (client.ts says why the kit is shared).
 */
export { DEFAULT_GATE_BASE_URL, GATE_ENDPOINTS, GATE_KEY, GATE_PRICES, GATE_VENDOR, gateClient, gateCredentials, lastGateBalance } from './client.ts';
export type { GateAnswer, GateBalance, GateClient, GateConfig } from './client.ts';
