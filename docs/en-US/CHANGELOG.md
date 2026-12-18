# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.3.1] - 2026-12-18

### Fixed

- **Nonce**: `sendTransaction` and `callContract` remember the next nonce for
  that account in this process. A public RPC can still return a stale
  transaction count after it has accepted a transaction. The next send uses the
  higher of the chain value and the local value. A `nonce too low` reply is
  resent with the nonce the node asked for.

## [1.3.0] - 2026-12-08

### Added

- **Relayer helpers (viem re-exports)**: `@dreamer/web3` now formally exports
  `hashTypedData`, `recoverTypedDataAddress`, `signTypedData` (private key +
  typed data), `decodeEventLog`, `getAddress`, `encodeFunctionData` (by ABI),
  `privateKeyToAccount`, `generatePrivateKey`, and the `Address` / `Hex` / `Abi`
  types. These are thin re-exports of the bundled `viem@2.46.2`, so callers
  (e.g. the MeYou Relayer) no longer need a direct `viem` dependency.
- **`waitForTransaction` timeout mode**: new optional third argument
  `{ timeout }` (`WaitForTransactionOptions`). When `timeout` (ms) is given and
  the wait times out or fails, the receipt is looked up once more with
  `eth_getTransactionReceipt`; if there is still no receipt the method returns
  `null` instead of a placeholder `success: false` receipt. Without the option,
  the previous behavior is unchanged.
- **Tests**: new `tests/relayer-exports.test.ts` (19 cases) covering the new
  exports (EIP-712 spec vector, Vault Deposit / Withdraw / Subscribe
  sign-and-recover, Vault `Deposited` / `Withdrawn` / `Subscribed` decoding, ABI
  encoding) and the `waitForTransaction` timeout mode via a local mock JSON-RPC
  server. Added to the unit test tasks and the three-runtime CI.

### Changed

- **Dependencies**: `@dreamer/i18n` ^1.1.3, `@dreamer/runtime-adapter` ^1.2.4,
  `@dreamer/test` ^1.2.5; `tsx` ^4.23.15.

### Compatibility

- Deno 2.9+ / Bun 1.3+ / Node.js 22+

---

## [1.2.0] - 2026-07-23

### Added

- **Node.js compatibility**: web3 now runs on Node 22+. `src/` uses `viem` (pure
  JS, runtime-agnostic) plus cross-runtime Web APIs; no `Deno.*` usages.
- **Node.js test infra**: Added `tsconfig.json`, `ci.yml` (9-job: 3 Deno v2.9 +
  3 Bun + 3 Node 22); `test:node` driven by `tsx --test --test-force-exit`. CI
  runs unit tests only (`utils.test.ts` + `client-mod.test.ts`); the
  `mod.test.ts` integration suite requires a local Anvil node
  (`http://127.0.0.1:8545`) and is available via `deno task test:integration`.

### Changed

- **src/mod.ts**: Reconnect timer types changed from `number` to
  `ReturnType<typeof setTimeout>` (`blockReconnectTimer`,
  `transactionReconnectTimer`, `contractReconnectTimers` Map value type) —
  resolves to `NodeJS.Timeout` on Node. Removed three `as unknown as number`
  casts on `setTimeout` assignments.
- **Dependencies**: `@dreamer/i18n` ^1.1.2, `@dreamer/runtime-adapter` ^1.2.2,
  `@dreamer/service` ^1.1.0, `@dreamer/test` ^1.2.3.
- **deno.json**: Added `minimumDependencyAge: 0`; split `test` task into `test`
  (unit) and `test:integration` (Anvil).
- **.gitignore**: Added `package-lock.json`.

### Compatibility

- Deno 2.9+ / Bun 1.3+ / Node.js 22+

---

## [1.1.1] - 2026-03-14

### Changed

- **ContractConfig**: Renamed field `name` to `contractName` (client and
  server). Aligns with common contract metadata; `ContractProxy` getter `name`
  still returns the contract name for backward compatibility.

---

## [1.1.0] - 2026-03-14

### Changed

- **Client**: `connectWallet()` now eagerly initializes `publicClient` and
  `walletClient` after a successful account request, so the client instance is
  fully ready for `readContract` / `callContract` and debuggers show non-null
  values.

---

## [1.0.10] - 2026-02-21

### Removed

- **Exports**: `./client/bundle` and `./client/bundle/external` entrypoints
  removed from package exports. Use `./client` (TypeScript source) and bundle in
  your app.

### Documentation

- **Sync**: README and client docs no longer reference pre-built bundles;
  EN/zh-CN docs aligned. Root README links to Chinese doc; Chinese doc links to
  English.
- **Changelog (README)**: Updated to reflect v1.0.10.

---

## [1.0.9] - 2026-02-20

### Changed

- **Dependencies**: Bump `@dreamer/runtime-adapter` to `^1.0.15`,
  `@dreamer/service` to `^1.0.2`, `@dreamer/test` to `^1.0.12`.
- **i18n**: `initWeb3I18n()` is no longer exported; i18n initializes
  automatically on module load. Callers no longer need to call `initWeb3I18n()`
  before using `$tr()`.
- **Client entrypoints**: `./client` now points to TypeScript source
  (`./src/client/mod.ts`) for better type-checking; pre-built bundles moved to
  `./client/bundle` and `./client/bundle/external`. Update imports from
  `jsr:@dreamer/web3/client/external` to
  `jsr:@dreamer/web3/client/bundle/external` for the smaller pre-built bundle.
- **Docs**: README and docs/zh-CN/README.md updated for new client entrypoints;
  added Entrypoints section in docs/en-US/client/README.md and
  docs/zh-CN/client/README.md. Module doc (`@module`) added to main and client
  entrypoints.

---

## [1.0.8] - 2026-02-19

### Documentation

- **Client (browser)** size clarification in README and docs: default bundle
  ~294 KB minified, **~70 KB** with Brotli; external bundle ~12–13 KB minified.
  Reduces concern over apparent bundle size.

---

## [1.0.7] - 2026-02-19

### Added

- **Client (browser)**:
  - New export `./client/external`: ESM bundle with **viem external** (~12 KB
    minified); use with import map or bundler-provided `viem` for smaller
    payload.
  - Build outputs: `dist/web3-client.esm.min.js` (full),
    `dist/web3-client.esm.external.min.js` (external), `dist/meta.json` for
    [bundle analysis](https://esbuild.github.io/analyze/).
- **Client utils**: `getErrorMessage`, `asViemAbi`, `formatAddressArgs`,
  `findMatchingFunction` added in `client/utils.ts` (from server utils) so
  client does not depend on server utils.
- **Client contract proxy**: Dedicated `client/contract-proxy.ts` (no i18n);
  server keeps `internal/contract-proxy.ts` with i18n.

### Changed

- **i18n**: Renamed translation method from `$t` to `$tr` to avoid conflict with
  global `$t`. Update existing code to use `$tr` for package messages.
- **Client build**: Minified build uses `legalComments: "none"` and
  `drop: ["debugger"]` to reduce size; `deno.json` exports
  `"./client/external"`.
- **Docs**: README “Client (browser)” section documents default entry, smaller
  bundle (external), and import map example; `docs/zh-CN/README.md` updated
  accordingly.

---

## [1.0.6] - 2026-02-18

### Added

- **Web3Manager** and **ServiceContainer** integration: `createWeb3Manager()`,
  multi-chain client registration (`registerClient`, `getClient`, etc.).
- **readProperty**: Convenience method to read contract public state (getters);
  server and client.
- **returnJson** option for `readContract`: multi-return values as named object
  (default `true`); optional array format with `returnJson: false`.
- **i18n**: Server error and warning messages in `zh-CN` and `en-US` (via
  `@dreamer/i18n`); locale from env.
- **wssUrl** configuration for WebSocket RPC; `updateConfig()` resets WS client
  when config changes.
- **ExtendedTransactionReceipt** type with `success` and error fields.
- TypeScript declaration generation in client build (`dist/*.d.ts`).

### Changed

- **License**: Switched to Apache License 2.0.
- **returnAsObject** renamed to **returnJson** (default remains `true`).
- Client export path: `./client` now points to `./dist/web3-client.esm.min.js`
  (built ESM).
- Gas estimation and transaction receipt handling: better error handling and
  revert detection.
- Contract proxy extracted to shared `internal/contract-proxy`; scan receipts
  fetched in parallel; `batchSize` configurable for block scan.

### Fixed

- **fromWei** / **toWei** precision (BigInt-based).
- Address formatting in contract call args (checksum).
- **readContract** / **callContract** function overload matching by argument
  count (view/pure, payable/nonpayable); client and server.
- Block scan: limit to recent 10k blocks; ignore missing blocks (e.g. local
  Anvil); local test error handling.
- Linter: replace `continue` with `return` in block scan loop.

### Removed

- Client contract event listening (only wallet events: accounts changed, chain
  changed).

### Documentation

- README and docs reorganized; client README and API; test report updates.
- Tests switched to Anvil local network (Chain ID 31337); config not found test
  passes in English locale (regex).

---

## [1.0.5] - 2026-01-08

### Added

- **Contract proxy**: `contracts[name]` with `readContract`, `callContract`,
  `address`, `abi`, `name`.
- **Message signing and verification**: `signMessage(message, privateKey?)`,
  `verifyMessage(message, signature, address)` on server.
- Docs split: separate server and client documentation.

---

## [1.0.4] - 2026-01-06

### Changed

- Version bump to 1.0.4; release and CI adjustments (tag-triggered workflow, dev
  branch publish).

---

## [1.0.3] - 2026-01-06

### Changed

- Release configuration and version numbering; beta publish tests.

---

## [1.0.2] - 2026-01-06

### Added

- Tag-triggered CI for pre-release (beta) publish.
- Publish allowed from dev branch.

### Changed

- Publish configuration and version handling.

---

## [1.0.1] - 2026-01-06

### Changed

- JSR publish workflow and config; initial publish tests.

---

## [1.0.0] - 2026-01-06

### Added

- Initial release.
- **Server package** (`jsr:@dreamer/web3`): Web3Client (RPC,
  chain/block/transaction/contract, balance, gas, signing), utilities (units,
  address, hash, hex, contract helpers).
- **Client package** (`jsr:@dreamer/web3/client`): Web3Client for browser
  (EIP-1193 wallet, no RPC URL), same utilities.
- Deno and Bun support; `npm:viem` dependency.
