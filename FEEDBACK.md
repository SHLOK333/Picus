# Uniswap Developer Feedback

Project: [Picus](https://github.com/SHLOK333/Picus)

This feedback is based on the implementation in this repository. Please review it before using it
as a hackathon-form response.

## What we built

We built a Uniswap v4 `beforeSwap` hook that binds a strategy to a pool, advances its shared
strategy state on swaps, enforces a per-side effective-liquidity cap, and applies a dynamic fee
override. The hook is implemented in
[`ConditionalLiquidityHook.sol`](contracts/uniswap/ConditionalLiquidityHook.sol#L46), with the
pool/strategy association in
[`HookStrategyAdapter.sol`](contracts/uniswap/HookStrategyAdapter.sol#L23). Integration tests
exercise swaps and strategy transitions against the v4 execution fixture in
[`UniswapConditionalLiquidity.t.sol`](test/integration/UniswapConditionalLiquidity.t.sol#L14).

## Developer experience

The v4 hook model provides a useful, composable point to enforce swap policies: the hook can inspect
the pool and swap parameters before execution, reject a trade without changing PoolManager
accounting, and override fees for dynamic-fee pools. Restricting the hook to the single
`beforeSwap` permission kept the implementation focused.

The implementation also surfaced areas where an end-to-end developer guide is especially valuable:
hook permission bits constrain deployable addresses, so hook deployment needs CREATE2 address
mining; and dependencies with different exact Solidity compiler versions need a clear Foundry
build/deployment pattern. The repository documents these details in
[`uniswap-v4-implementation-notes.md`](docs/uniswap-v4-implementation-notes.md).

## Suggestions

- Keep a versioned, end-to-end hook example that covers `BaseHook`, permission validation, CREATE2
  deployment, pool initialization, and a swap.
- Document supported combinations of `v4-core`, `v4-periphery`, and Solidity compiler versions,
  including how to build projects that import dependencies with exact compiler pragmas.
- Provide practical guidance for safely deriving hook-enforced limits from live pool liquidity,
  especially for pools with multiple liquidity providers and tick ranges.
- Include a concise test recipe showing how to run local PoolManager integration tests separately
  from optional RPC-backed fork tests.

## Feedback form

Submit this file’s public GitHub URL with the
[Uniswap Developer Feedback Form](https://developers.uniswap.org/hackathon-feedback). The form
submission must be completed by the project owner; adding this file to the repository does not
submit the form.
