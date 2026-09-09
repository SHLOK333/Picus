# Part 5 implementation notes (Step 1)

Findings from reading the actual installed source (`node_modules/@uniswap/v4-core@1.0.2`,
`node_modules/@uniswap/v4-periphery@1.0.3`) before writing any hook code. Nothing below is from
memory or a template; every claim was verified against the installed `.sol` files.

## How PoolManager invokes beforeSwap/afterSwap

All state-changing pool interactions (`swap`, `modifyLiquidity`, `donate`) require the caller to go
through `PoolManager.unlock(data)`, which calls back into `IUnlockCallback(msg.sender).unlockCallback(data)`.
Inside that callback the caller invokes `manager.swap(key, params, hookData)`. `PoolManager.swap`
internally calls `Hooks.beforeSwap(...)` and `Hooks.afterSwap(...)` (library functions in
`v4-core/src/libraries/Hooks.sol`), which:

- Only call the hook if the corresponding permission bit is set in the hook's own address
  (`self.hasPermission(BEFORE_SWAP_FLAG)`); otherwise the call is skipped entirely.
- Perform a raw `call` (not `staticcall`) to `IHooks.beforeSwap(sender, key, params, hookData)` and
  require exactly 96 bytes of return data (`bytes4` selector + 32-byte delta + 32-byte fee, matching
  the 3-tuple return type). `BaseHook` handles this encoding automatically; a hook author only
  overrides the internal `_beforeSwap`.
- There is no separate "quote" hook path in v4 the way SwapVM has `quote()` vs `swap()`. V4's
  off-chain quoting works by simulating the real `swap()` call and catching its revert data. So a
  hook has exactly one execution path — there is no static/non-static branch to handle, unlike
  `ConditionalLiquidityExtruction`, which had to branch on `isStaticContext`.

## Exact IHooks return values (installed version)

```solidity
function beforeSwap(address, PoolKey calldata, SwapParams calldata, bytes calldata)
    external returns (bytes4, BeforeSwapDelta, uint24);
function afterSwap(address, PoolKey calldata, SwapParams calldata, BalanceDelta, bytes calldata)
    external returns (bytes4, int128);
```

`BaseHook` (from `v4-periphery`) implements the external `beforeSwap`/`afterSwap` with an
`onlyPoolManager` guard and forwards to internal `_beforeSwap`/`_afterSwap`, which revert
`HookNotImplemented()` unless overridden.

## BeforeSwapDelta (installed version)

`type BeforeSwapDelta is int256`, upper 128 bits = delta in the *specified* currency, lower 128 bits
= delta in the *unspecified* currency. It exists so a hook can adjust the swap's accounting (custom
curve, partial fill, hook-collected fee taken in-kind). Using it requires the
`beforeSwapReturnDelta` permission AND the hook doing its own `take`/`settle` accounting against
`PoolManager` for the delta it claims.

**We do not use it.** Our enforcement is a hard cap with a revert — exactly the behavior
`ConditionalLiquidityExtruction` already has on the SwapVM side (`ExceedsEffectiveLiquidity`).
Returning `BeforeSwapDeltaLibrary.ZERO_DELTA` keeps swap accounting untouched when we allow a trade
through, and reverting keeps a rejected trade from touching accounting at all. This is a deliberate
choice, not a missed feature: it is what makes the two backends behave the same way (reject the
oversized trade outright) instead of the V4 path silently truncating a trade that the Aqua path
would have refused.

## Dynamic LP fee override — available, and how

Confirmed in `Hooks.beforeSwap`:

```solidity
if (key.fee.isDynamicFee()) lpFeeOverride = result.parseFee();
```

A pool created with `fee = LPFeeLibrary.DYNAMIC_FEE_FLAG` (`0x800000`) accepts a per-swap fee
override from `beforeSwap`'s third return value, if that value has `LPFeeLibrary.OVERRIDE_FEE_FLAG`
(`0x400000`) set. Fee units are hundredths of a bip (`MAX_LP_FEE = 1_000_000` = 100%), so our
`spreadBps` (10_000 = 100%) converts as `feePips = spreadBps * 100`. If the pool is *not* dynamic,
the returned value is parsed but never applied — harmless to return unconditionally. This lets
effective spread be enforced without any custom accounting.

## Custom accounting requirement for our design

None. We never call `take`/`settle`/`mint`/`burn` from the hook. The only state we touch is our own
(`RuleEngineLib` via the existing `ConditionalLiquidityEngine`).

## Hook permissions required

Only `beforeSwap`. Verified against `Hooks.Permissions` (14 booleans) — nothing else is needed for
"gate a trade before it executes and optionally override its fee." Enabling
`beforeSwapReturnDelta`/`afterSwap`/etc. would be unused surface area the acceptance criteria
explicitly warn against ("do not enable every permission unnecessarily").

## Hook address permission bits (installed version)

`Hooks.sol`: the bottom 14 bits of the hook's own address encode which callbacks fire
(`BEFORE_SWAP_FLAG = 1 << 7`). `BaseHook`'s constructor calls
`Hooks.validateHookPermissions(this, getHookPermissions())`, which reverts
`HookAddressNotValid` if the deployed address's bits don't match the declared permissions.
Therefore the hook cannot be deployed with a plain `new`; it must be deployed via `CREATE2` at a
mined address.

## HookMiner / deployment (installed version)

`@uniswap/v4-periphery/src/utils/HookMiner.sol` (published in `src/`, so it's part of the supported
public API, not a private test helper):

```solidity
function find(address deployer, uint160 flags, bytes memory creationCode, bytes memory constructorArgs)
    internal view returns (address hookAddress, bytes32 salt);
```

Linearly scans salts (cap 160,444) until `computeAddress(deployer, salt, creationCodeWithArgs)` has
the desired low 14 bits and no existing code, then the caller deploys with
`new ConditionalLiquidityHook{salt: salt}(...)`. In `forge test`, `deployer` is the pranking/test
contract address; in `forge script`, it must be the CREATE2 deployer proxy
(`0x4e59b44847b379578588920cA78FbF26c0B4956C`).

## Official test infrastructure used (not reimplemented)

- `PoolManager` (`v4-core/src/PoolManager.sol`) — the real contract, `new PoolManager(owner)`.
- `PoolSwapTest` / `PoolModifyLiquidityTest` (`v4-core/src/test/*.sol`) — Uniswap's own official
  unlock-callback routers, used by Uniswap's own test suite. We use these instead of writing a
  bespoke `IUnlockCallback` implementation.
- `TickMath.minUsableTick`/`maxUsableTick`/`getSqrtPriceAtTick` for a full-range position and
  initial price — no invented tick math.
- `StateLibrary.getSlot0` to confirm a pool is actually initialized before letting a strategy be
  registered against it.

## Pinned versions

`@uniswap/v4-core@1.0.2`, `@uniswap/v4-periphery@1.0.3` — the latest versions actually published to
the npm registry at the time of writing (verified via `registry.npmjs.org`, not a cached search
result). `v4-periphery`'s repo HEAD reports package.json version `1.0.4`, which has not been
published to npm; pinning to the published `1.0.3` keeps the dependency resolvable the same way
`@1inch/aqua`/`@1inch/swap-vm` are pinned to consumable commits rather than unreleased `main`.
