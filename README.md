# Conditional Liquidity

Stateful, market-reactive liquidity strategies compiled onto [1inch SwapVM/Aqua](https://github.com/1inch) and [Uniswap v4](https://github.com/Uniswap/v4-core).

Liquidity providers write strategies as small state machines — "pull back when volatility spikes, restore only after calm has held" — in a domain-specific language called **CLF** (Conditional Liquidity Functions). A compiler turns that into an on-chain rule program, which an execution engine evaluates against live market state to decide how liquidity should be positioned.

## How it fits together

```
strategy.clf  --[compiler]-->  RuleProgram bytecode  --[engine]-->  on-chain execution
                                                                       |
                                                    market state <-----+
                                                  (price, volatility, time)
```

- **CLF compiler** (`src/compiler/`) — lexer, parser, semantic analysis, and an optimizer that lower a `.clf` strategy file into `RuleProgram` bytecode. Run it with `npm run compile`.
- **Rule engine** (`contracts/libraries/RuleEngineLib.sol`, `contracts/libraries/RuleProgram.sol`) — evaluates compiled rule programs on-chain against current market conditions.
- **Core** (`contracts/core/`) — `ConditionalLiquidityRegistry` (registers strategies) and `StrategyValidator` (validates them before they go live).
- **Engine** (`contracts/engine/`) — `ConditionalLiquidityEngine`, the contract that ties a registered strategy to live execution.
- **SwapVM integration** (`contracts/swapvm/`) — adapts conditional liquidity strategies to run as 1inch SwapVM/Aqua programs.
- **Uniswap v4 integration** (`contracts/uniswap/`) — a v4 hook (`ConditionalLiquidityHook.sol`) and adapter that let the same strategies drive a Uniswap v4 pool.

See `examples/volatility-shield.clf` for a complete example strategy, and `docs/` for background notes on the Aqua/SwapVM and Uniswap v4 integrations.

## Getting started

Requires [Foundry](https://book.getfoundry.sh/) and Node.js >= 20.

```bash
npm install
npm run build          # forge build
npm run compile        # compile a .clf strategy (src/cli.ts)
```

Copy `.env.example` to `.env` and fill in an RPC URL if you plan to run fork tests.

## Testing

```bash
npm test               # forge test (Solidity unit/integration tests)
npm run test:compiler  # vitest (TypeScript compiler tests)
npm run test:all       # both
npm run test:fork      # mainnet fork tests (needs RPC_URL in .env)
```

There's also a Python reference implementation of the rule engine under `sim/`, used to generate differential test vectors (`test/differential/`) that check the Solidity engine and the TypeScript compiler agree with each other.

## Project layout

```
contracts/
  core/          registry + strategy validation
  engine/        execution engine
  libraries/     fixed-point math, rule engine, rule program encoding
  swapvm/        1inch SwapVM/Aqua integration
  uniswap/       Uniswap v4 hook integration
  mocks/         test doubles (ERC20, WETH, market state provider)
src/
  compiler/      CLF lexer/parser/semantics/optimizer + bytecode backend
  cli.ts         compiler CLI entrypoint
test/            Foundry + Vitest test suites (unit, integration, differential, fork, gas)
sim/             Python reference engine used for differential testing
examples/        sample .clf strategies
docs/            integration notes
```

## License

MIT
