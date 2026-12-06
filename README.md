# Picus

Conditional Liquidity is a Uniswap v4 hook that applies stateful, market-reactive liquidity
strategies to swaps. Liquidity providers can define strategies such as “reduce the allowed swap
size when volatility spikes, and restore it only after volatility has stayed low.” The hook checks
the strategy before each swap, enforces an effective-liquidity cap, and can apply a dynamic-fee
override.

## Architecture

```mermaid
flowchart TB
  subgraph AUTHORING["Strategy authoring and compilation"]
    CLF["CLF strategy source<br/>examples/*.clf"] --> CLI["Compiler CLI<br/>src/cli.ts"]
    CLI --> Lexer["Lexer<br/>source to tokens"]
    Lexer --> Parser["Parser<br/>tokens to AST"]
    Parser --> Semantics["Semantic analysis<br/>AST to validated IR"]
    Semantics --> Optimizer["Optimizer<br/>optional IR simplification"]
    Optimizer --> Encoder["RuleProgram backend<br/>bytecode and deterministic hash"]
  end

  subgraph SHARED["Shared on-chain strategy runtime"]
    Maker["Maker or deployment script"]
    Validator["StrategyValidator<br/>token, bounds, and program checks"]
    Registry["ConditionalLiquidityRegistry<br/>strategy definitions, rule bytes,<br/>runtime state, activation, authority"]
    Oracle["MarketStateProvider<br/>current market snapshot"]
    Engine["ConditionalLiquidityEngine<br/>preview and poke"]
    Rules["RuleEngineLib and RuleProgram<br/>pure state transition and config"]

    Maker -->|"register order and rule program"| Registry
    Encoder -->|"compiled rule bytes"| Registry
    Registry -->|"validate inputs"| Validator
    Registry -->|"read state and rules"| Engine
    Oracle -->|"market state"| Engine
    Engine -->|"evaluate"| Rules
    Rules -->|"next state and liquidity config"| Engine
    Engine -->|"commitState: engine only"| Registry
  end

  subgraph EXECUTION["Execution backends"]
    subgraph V4["Uniswap v4 backend"]
      Caller["Swap caller"] --> PoolManager["Uniswap v4 PoolManager"]
      PoolManager -->|"beforeSwap callback"| Hook["ConditionalLiquidityHook<br/>validate cap and return fee override"]
      Hook -. "uses pool-to-strategy binding" .-> Adapter["HookStrategyAdapter<br/>pool ID, strategy ID, side limits"]
      Hook -->|"active state and prior mode"| Registry
      Hook -->|"advance strategy with poke"| Engine
      Hook -->|"allow, revert over-cap swap,<br/>or return dynamic-fee override"| PoolManager
    end

    subgraph SWAPVM["1inch Aqua and SwapVM backend"]
      Aqua["Aqua-backed order"] --> VM["SwapVM execution"]
      VM --> Balances["DynamicBalances<br/>load order balances"]
      Balances --> Curve["XYCSwap<br/>calculate trade amounts"]
      Curve --> Extruction["ConditionalLiquidityExtruction<br/>enforce cap and spread"]
      Extruction -->|"quote uses preview;<br/>swap uses poke"| Engine
      Extruction -->|"updated registers or revert"| VM
    end
  end

  subgraph APP["Wallet app and verification"]
    Browser["Vite dashboard<br/>web/main.ts and viem"]
    Wallet["Injected EIP-1193 wallet<br/>Sepolia signer"]
    RPC["Sepolia JSON-RPC"]
    SwapTest["PoolSwapTest helper<br/>demo/test router"]
    Tokens["ERC-20 tokens"]
    Browser -->|"read pool and strategy state"| RPC
    RPC --> Hook
    RPC --> Tokens
    Browser <-->|"connect and sign"| Wallet
    Wallet -->|"approve tokens and submit swap"| SwapTest
    SwapTest --> PoolManager
    Vitest["Vitest<br/>compiler and golden tests"] --> Encoder
    Foundry["Foundry<br/>unit and integration tests"] --> Engine
    Reference["Python reference engine"] --> Vectors["Differential vectors"]
    Vectors -. "compare behavior" .-> Rules
  end
```

**Uniswap v4 is the primary execution venue and focus of this repository.** The 1inch Aqua/SwapVM
backend is an additional integration that reuses the same strategy engine; it is not required to
build, test, or use the Uniswap hook.

## Uniswap v4 integration

The Uniswap path uses the real v4 `PoolManager` and a `BaseHook` implementation:

1. Register a strategy and bind it to an initialized pool using the hook.
2. On each swap, `beforeSwap` advances the strategy state through the shared engine.
3. The hook rejects swaps above the current liquidity cap and returns a dynamic-fee override when
   the pool uses dynamic fees.
4. Strategy transitions, caps, and spread are emitted as hook events.

The hook enables **only** the `beforeSwap` permission and does not use custom accounting or modify
swap deltas.

### Start here in the code

- [`ConditionalLiquidityHook`](contracts/uniswap/ConditionalLiquidityHook.sol#L46) — Uniswap v4
  hook, with permission declaration at
  [`getHookPermissions`](contracts/uniswap/ConditionalLiquidityHook.sol#L60), pool registration at
  [`registerPoolStrategy`](contracts/uniswap/ConditionalLiquidityHook.sol#L82), and swap
  enforcement in
  [`_beforeSwap`](contracts/uniswap/ConditionalLiquidityHook.sol#L90).
- [`HookStrategyAdapter`](contracts/uniswap/HookStrategyAdapter.sol#L23) — associates a v4 pool
  with a strategy, validates the maker/tokens, and exposes strategy and effective-liquidity reads.
- [`UniswapConditionalLiquidityTest`](test/integration/UniswapConditionalLiquidity.t.sol#L14) —
  integration tests using the project’s real Uniswap v4 execution fixture, covering valid swaps,
  defensive liquidity caps, rejected oversized swaps, and the full recovery cycle.
- [`UniswapMainnetForkTest`](test/fork/UniswapMainnetFork.t.sol#L98) — optional checks against
  Ethereum mainnet’s deployed v4 `PoolManager`; requires `RPC_URL`.
- [Uniswap v4 design and implementation notes](docs/uniswap-v4.md) — architecture, design choices,
  setup, and known limitations.
- [FEEDBACK.md](FEEDBACK.md) — Uniswap developer feedback for the hackathon submission.

## Project layout

- `contracts/uniswap/` — Uniswap v4 hook and pool/strategy adapter.
- `contracts/core/`, `contracts/engine/`, `contracts/libraries/` — strategy registry, runtime
  engine, and shared rule evaluation used by the hook.
- `src/compiler/` — CLF strategy-language compiler.
- `contracts/swapvm/` — optional 1inch SwapVM integration.
- `test/integration/`, `test/unit/`, `test/fork/` — local, unit, and optional fork tests.
- `examples/` — sample `.clf` strategies.

## Requirements

- Node.js 20 or newer and npm.
- [Foundry](https://book.getfoundry.sh/) (`forge`); `anvil` is useful for local deployment.
- Git and internet access to install the pinned npm dependencies, including GitHub dependencies.
- Python 3 is only needed to regenerate differential-test vectors (`python sim/generate_vectors.py`);
  the script uses the standard library only.

## Build, compile, and test

From the repository root:

```powershell
npm ci
npm run build
npm run compile -- examples/volatility-shield.clf
npm run test:all
```

Additional commands:

```powershell
npm run typecheck
npm run test:compiler
npm test
```

## Web app

The wallet-connected Uniswap v4 dashboard is served locally with Vite:

```powershell
npm run web:dev
```

Open the local URL printed by Vite. Connect an injected EIP-1193 wallet (such as MetaMask) and
switch it to **Sepolia**. Open **Pool settings** and enter the deployed hook, PoolManager,
PoolSwapTest helper, and sorted token addresses. The app reads the strategy state and enforces the
displayed input-side cap before simulating a swap. Token approvals and swaps are signed by the
connected wallet; the website never accepts or stores private keys. Settings (including an optional
RPC URL) are saved to this browser's local storage.

The swap control uses Uniswap v4's `PoolSwapTest` test helper from the pinned `v4-core` dependency,
not the production Universal Router. Use this testnet app only with test tokens.

## Sepolia demo deployment

Install Foundry and fund a **fresh, dedicated Sepolia test account** with test ETH. Import its key
into Foundry's local encrypted keystore (do not paste a private key into chat, source code, or the
website):

```powershell
cast wallet import sepolia-demo
$env:SEPOLIA_RPC_URL = "https://your-sepolia-rpc"
forge script script/DeployUniswapHook.s.sol:DeployUniswapHook --rpc-url $env:SEPOLIA_RPC_URL --account sepolia-demo --broadcast
```

### Minimal deployment with an existing PoolManager

Use `script/DeployUniswapHookMinimal.s.sol` when deploying against an existing PoolManager and
already-deployed tokens and market-state provider. Set `POOL_MANAGER`, `TOKEN0`, `TOKEN1`,
`MARKET_STATE_PROVIDER`, and the two base-liquidity limits (raw token units) in `.env`. The token
addresses must be sorted (`TOKEN0 < TOKEN1`). This deploys the validator, registry, engine, and hook,
then initializes a new hook-enabled pool and registers the sample strategy. It does not deploy a
PoolManager, tokens, test routers, or liquidity. Add liquidity separately, and ensure the market
state provider can return state for the printed strategy ID.

The legacy PoolManager compiler artifact comes from an unreferenced test-only helper. Exclude it
with `--skip test` rather than deleting or moving the test helper:

```powershell
forge build --skip test
forge script script/DeployUniswapHookMinimal.s.sol:DeployUniswapHookMinimal --rpc-url $env:SEPOLIA_RPC_URL --account sepolia-demo --broadcast --skip test
```

The deployment logs the hook, PoolManager, PoolSwapTest, tokens, pool ID, and strategy ID. If
`POOL_MANAGER` is unset, the script deploys the pinned Uniswap v4 `PoolManager` itself to create an
isolated, self-contained Sepolia demo pool; set `POOL_MANAGER` only when intentionally targeting a
verified, compatible existing v4 manager. This is not a deployment to a canonical Uniswap-hosted
Sepolia pool. Paste the printed addresses into the web app's pool settings.

Build the static site for hosting with `npm run web:build`; output is written to `dist/`.

## Optional mainnet fork tests

Set `RPC_URL` in `.env` (see [.env.example](.env.example)) to run the fork suites. Without an RPC
URL, fork tests skip; local build and test commands do not need one.

```powershell
npm run test:fork
npm run test:fork:aqua
```

`FORK_BLOCK` is optional and requires an archive-capable RPC if set. Free public endpoints may only
support forking the latest block.

## Deployment

Foundry deployment scripts are in [`script/`](script/). The Uniswap v4 deployment example is
[`DeployUniswapHook.s.sol`](script/DeployUniswapHook.s.sol); it deploys a demo pool, hook, strategy,
and seeded liquidity. A local Anvil chain can be used without a mainnet RPC. Broadcasting to a
remote chain requires an RPC endpoint and a funded deployment account. Keep deployment keys private
and out of `.env.example` and version control.

## Scope and limitations

The current hook uses maker-declared base-liquidity ceilings rather than deriving caps from live
pool reserves. The deploy script uses a mock market-state provider as a demonstration; production
use needs a trusted market-state provider. Pool-to-strategy binding is immutable in this MVP. See
the [Uniswap v4 design notes](docs/uniswap-v4.md) for details.

## License

MIT
