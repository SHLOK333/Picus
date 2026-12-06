<div align="center">

# PICUS

### MARKET SHOCKS. STRATEGY RESPONDS.

**A programmable risk layer for Uniswap v4 swaps.**

Liquidity rules are compiled, registered onchain, and enforced at execution time. When the market
changes, the strategy changes the amount a trade may use and the fee it pays.

`CLF COMPILER` &nbsp; / &nbsp; `SHARED RULE ENGINE` &nbsp; / &nbsp; `UNISWAP V4 HOOK`

</div>

---

## The idea

Most liquidity controls are static. Picus makes them conditional: a maker describes a strategy in
Conditional Liquidity Functions (CLF), and the same strategy engine can enforce it through a
Uniswap v4 hook or an optional 1inch Aqua/SwapVM integration.

The included **Volatility Shield** has a hysteresis band. A sharp volatility increase immediately
shrinks the permitted trade size; liquidity returns only after a sustained calm period. Different
entry and exit thresholds help prevent rapid mode-flipping around a single boundary.

| State | Trigger | Liquidity | Spread |
| --- | --- | ---: | ---: |
| `NORMAL` | Starting state | 100% | 20 bps |
| `DEFENSIVE` | Volatility reaches 50% | 25% | 90 bps |
| `RECOVERY` | Volatility stays below 30% for 10 minutes | 50% | 50 bps |
| `NORMAL` | Recovery lasts 10 minutes | 100% | 20 bps |

If volatility reaches 50% during recovery, the strategy immediately returns to `DEFENSIVE`.

```text
NORMAL ── volatility >= 50% ──▶ DEFENSIVE
  ▲                                  │
  │                                  │ volatility < 30% for 10 min
  │                                  ▼
  └──── recovery lasts 10 min ─── RECOVERY
                  ▲                  │
                  └── volatility >= 50% ┘
```

The full example lives in [`examples/volatility-shield.clf`](examples/volatility-shield.clf).

## System map

```mermaid
flowchart TB
  subgraph AUTHORING["01 · Author and compile"]
    CLF["CLF strategy<br/>examples/*.clf"] --> CLI["Compiler CLI<br/>src/cli.ts"]
    CLI --> LEX["Lexer"] --> PARSE["Parser"] --> SEM["Semantic analysis"]
    SEM --> OPT["Optimizer"] --> ENCODE["RuleProgram backend<br/>bytecode + deterministic hash"]
  end

  subgraph RUNTIME["02 · Shared strategy runtime"]
    MAKER["Maker / deployer"] --> REG["ConditionalLiquidityRegistry<br/>definitions · bytecode · state · activation"]
    ENCODE -->|"compiled rules"| REG
    REG --> VALID["StrategyValidator<br/>token pair · bounds · program"]
    REG --> ENGINE["ConditionalLiquidityEngine<br/>preview · poke"]
    MARKET["MarketStateProvider"] -->|"market snapshot"| ENGINE
    ENGINE --> RULES["RuleProgram + RuleEngineLib<br/>deterministic state transition"]
    RULES -->|"new mode · liquidity · spread"| ENGINE
    ENGINE -->|"commitState: engine authority only"| REG
  end

  subgraph BACKENDS["03 · Two execution backends, one strategy"]
    subgraph V4["Uniswap v4"]
      TRADER["Swap caller"] --> PM["PoolManager"]
      PM -->|"beforeSwap"| HOOK["ConditionalLiquidityHook<br/>cap check · dynamic fee override"]
      HOOK -. "pool ID ↔ strategy ID" .-> ADAPTER["HookStrategyAdapter<br/>pool binding · token-side limits"]
      HOOK -->|"read active strategy"| REG
      HOOK -->|"advance with poke"| ENGINE
      HOOK -->|"allow swap or revert"| PM
    end

    subgraph AQUA["1inch Aqua / SwapVM (optional)"]
      ORDER["Aqua-backed order"] --> VM["SwapVM"]
      VM --> BAL["DynamicBalances"] --> CURVE["XYCSwap"]
      CURVE --> EXT["ConditionalLiquidityExtruction<br/>cap check · spread adjustment"]
      EXT -->|"quote: preview · swap: poke"| ENGINE
      EXT -->|"updated registers or revert"| VM
    end
  end

  subgraph APPTEST["04 · App and verification"]
    UI["Vite dashboard<br/>TypeScript + viem"] <-->|"read state via RPC"| RPC["Sepolia JSON-RPC"]
    UI <-->|"connect · approve · sign"| WALLET["Injected EIP-1193 wallet"]
    WALLET --> SWAPTEST["PoolSwapTest helper<br/>demo only"] --> PM
    TOKENS["ERC-20 tokens"] <-->|"balances and allowances"| RPC
    RPC --> HOOK
    VITEST["Vitest\ncompiler + golden tests"] -.-> ENCODE
    FOUNDRY["Foundry\nunit + integration tests"] -.-> ENGINE
    PYTHON["Python reference engine"] -. "differential vectors" .-> RULES
  end
```

### What happens on a Uniswap swap?

1. The caller routes a swap through the v4 `PoolManager`.
2. The manager invokes `ConditionalLiquidityHook.beforeSwap`.
3. The hook resolves the pool’s strategy and advances it through the shared engine.
4. The hook rejects a trade that exceeds the current input- or output-side cap.
5. If allowed, it returns a dynamic-fee override for dynamic-fee pools; it does not alter swap deltas.

The hook enables only the `beforeSwap` permission. See the [implementation notes](docs/uniswap-v4.md)
for the design details.

## Get moving

### Requirements

- Node.js 20 or newer and npm
- Foundry (`forge`); `anvil` is useful for local EVM work
- Git and internet access for the pinned npm dependencies
- Python 3 only if regenerating differential vectors

### Compile and test

```sh
npm ci
forge build --skip test
npm run compile -- examples/volatility-shield.clf
npm run test:compiler
```

`forge build --skip test` builds the production/script path without the test-only PoolManager
artifact, which requires a separate Solidity compiler version. Run the full Foundry suite with
`forge test` when its required compiler is available. `npm run test:all` runs both Foundry and
compiler tests.

### Launch the dashboard

```sh
npm run web:dev
```

Connect an injected wallet such as MetaMask and switch it to **Sepolia**. Configure the deployed
hook, PoolManager, PoolSwapTest helper, and sorted token addresses. The dashboard reads strategy
state over JSON-RPC and the wallet signs approvals and swaps. It never asks for a private key.

The swap path uses Uniswap’s `PoolSwapTest` helper, not the production Universal Router. This is a
testnet demonstration; use test tokens only.

## Deploy to Sepolia

Use a fresh, dedicated test wallet, fund it with Sepolia test ETH, and import its key into Foundry’s
local encrypted keystore. Type secrets only into the local terminal; never commit them or enter them
in the web app.

```sh
cast wallet import sepolia-deploy --interactive
export SEPOLIA_RPC_URL="https://your-sepolia-rpc"
```

### Full demo

The full script deploys demo tokens, a mock market-state provider, the strategy contracts, a new
hook-enabled pool, and demo liquidity. If `POOL_MANAGER` is unset, it also deploys the pinned
PoolManager artifact; that path requires the matching compiler to be installed.

```sh
forge script script/DeployUniswapHook.s.sol:DeployUniswapHook \
  --rpc-url "$SEPOLIA_RPC_URL" \
  --account sepolia-deploy \
  --broadcast
```

For an existing PoolManager, set `POOL_MANAGER` and build/run with `--skip test` to avoid compiling
the isolated test-only PoolManager artifact:

```sh
export POOL_MANAGER="0xYourSepoliaPoolManager"
forge build --skip test
forge script script/DeployUniswapHook.s.sol:DeployUniswapHook \
  --rpc-url "$SEPOLIA_RPC_URL" \
  --account sepolia-deploy \
  --broadcast \
  --skip test
```

### Minimal existing-infrastructure deploy

[`DeployUniswapHookMinimal.s.sol`](script/DeployUniswapHookMinimal.s.sol) deploys the validator,
registry, engine, and hook against existing infrastructure. Configure these values in `.env`:

| Variable | Meaning |
| --- | --- |
| `POOL_MANAGER` | Deployed compatible Uniswap v4 PoolManager |
| `TOKEN0`, `TOKEN1` | Deployed ERC-20s, sorted so `TOKEN0 < TOKEN1` |
| `MARKET_STATE_PROVIDER` | Deployed provider that serves the new strategy ID |
| `BASE_LIQUIDITY0`, `BASE_LIQUIDITY1` | Per-side ceilings in raw token units |
| `INITIAL_SQRT_PRICE_X96` | Optional initial price; defaults to 1:1 |

This initializes a new hook-enabled pool and registers the sample strategy. It does not deploy the
manager, tokens, provider, test router, or liquidity. Add liquidity separately.

```sh
forge build --skip test
forge script script/DeployUniswapHookMinimal.s.sol:DeployUniswapHookMinimal \
  --rpc-url "$SEPOLIA_RPC_URL" \
  --account sepolia-deploy \
  --broadcast \
  --skip test
```

## Inside the repository

| Path | Responsibility |
| --- | --- |
| `src/compiler/` | CLF lexer, parser, semantics, optimizer, bytecode backend |
| `contracts/core/` | Strategy registry, validation, shared types |
| `contracts/engine/` | Stateful strategy evaluation shell |
| `contracts/libraries/` | Rule bytecode, pure rule evaluation, fixed-point math |
| `contracts/uniswap/` | Uniswap v4 hook and pool/strategy adapter |
| `contracts/swapvm/` | Optional 1inch SwapVM integration |
| `web/` | Wallet-connected Sepolia dashboard |
| `test/` | Unit, integration, differential, fork, gas, compiler tests |
| `sim/` | Python reference engine and vector generator |
| `docs/` | Integration and design notes |

## Boundaries, plainly stated

- The example deployment uses a mock market-state provider; production needs a trusted provider.
- Liquidity ceilings are maker-declared, not derived from live pool reserves.
- Pool-to-strategy binding is immutable in this MVP.
- The optional Aqua/SwapVM path and the Uniswap path share strategy logic, not execution plumbing.
- Fork tests need `RPC_URL`; `FORK_BLOCK` is optional and may require an archive endpoint.

## License

MIT