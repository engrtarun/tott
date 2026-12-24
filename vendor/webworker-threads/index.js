// natural probes the optional `webworker-threads` package inside a try/catch
// for parallel classifier training. We only use its TF-IDF/tokenizer code via
// content-based-recommender, so the module is never called. Installing this
// inert shim keeps the probe resolvable when esbuild bundles the server for
// Cloudflare Workers, where a failed dynamic require would otherwise be
// rethrown (its error has no `code: 'MODULE_NOT_FOUND'`) and crash module
// evaluation at startup.
module.exports = {};
