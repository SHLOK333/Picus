// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import { Script } from "forge-std/Script.sol";
import { console } from "forge-std/console.sol";

import { IPoolManager } from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import { PoolKey } from "@uniswap/v4-core/src/types/PoolKey.sol";
import { PoolId, PoolIdLibrary } from "@uniswap/v4-core/src/types/PoolId.sol";
import { Currency } from "@uniswap/v4-core/src/types/Currency.sol";
import { IHooks } from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import { Hooks } from "@uniswap/v4-core/src/libraries/Hooks.sol";
import { LPFeeLibrary } from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import { ISwapVM } from "@1inch/swap-vm/src/interfaces/ISwapVM.sol";
import { MakerTraitsLib } from "@1inch/swap-vm/src/libs/MakerTraits.sol";
import { HookMiner } from "@uniswap/v4-periphery/src/utils/HookMiner.sol";

import { ConditionalLiquidityRegistry } from "../contracts/core/ConditionalLiquidityRegistry.sol";
import { StrategyValidator } from "../contracts/core/StrategyValidator.sol";
import { IMarketStateProvider } from "../contracts/core/interfaces/IMarketStateProvider.sol";
import { ConditionalLiquidityEngine } from "../contracts/engine/ConditionalLiquidityEngine.sol";
import { ConditionalLiquidityHook } from "../contracts/uniswap/ConditionalLiquidityHook.sol";
import { StrategyFixtures } from "../test/utils/StrategyFixtures.sol";

contract DeployUniswapHookMinimal is Script {
    using PoolIdLibrary for PoolKey;

    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    int24 internal constant TICK_SPACING = 60;

    function run() external returns (IPoolManager manager, ConditionalLiquidityHook hook, PoolId poolId, bytes32 strategyId) {
        manager = IPoolManager(vm.envAddress("POOL_MANAGER"));
        address token0 = vm.envAddress("TOKEN0");
        address token1 = vm.envAddress("TOKEN1");
        IMarketStateProvider oracle = IMarketStateProvider(vm.envAddress("MARKET_STATE_PROVIDER"));
        uint256 baseLiquidity0 = vm.envUint("BASE_LIQUIDITY0");
        uint256 baseLiquidity1 = vm.envUint("BASE_LIQUIDITY1");
        uint160 initialSqrtPriceX96 = uint160(vm.envOr("INITIAL_SQRT_PRICE_X96", uint256(1) << 96));

        require(address(manager).code.length != 0, "POOL_MANAGER must be deployed");
        require(token0.code.length != 0 && token1.code.length != 0, "tokens must be deployed");
        require(token0 < token1, "TOKEN0 and TOKEN1 must be sorted");
        require(address(oracle).code.length != 0, "MARKET_STATE_PROVIDER must be deployed");
        require(baseLiquidity0 != 0 && baseLiquidity1 != 0, "base liquidity must be nonzero");

        vm.startBroadcast();
        (, address broadcaster,) = vm.readCallers();
        address owner = vm.envOr("OWNER", broadcaster);
        address maker = vm.envOr("MAKER", broadcaster);
        require(owner == broadcaster, "OWNER must match the broadcast signer");
        require(maker == broadcaster, "MAKER must match the broadcast signer");

        StrategyValidator validator = new StrategyValidator();
        ConditionalLiquidityRegistry registry = new ConditionalLiquidityRegistry(validator, owner);
        ConditionalLiquidityEngine engine = new ConditionalLiquidityEngine(registry, oracle);
        registry.setStateAuthority(address(engine));

        bytes memory constructorArgs = abi.encode(manager, engine, registry);
        (address predicted, bytes32 salt) = HookMiner.find(
            CREATE2_DEPLOYER, uint160(Hooks.BEFORE_SWAP_FLAG), type(ConditionalLiquidityHook).creationCode, constructorArgs
        );
        hook = new ConditionalLiquidityHook{ salt: salt }(manager, engine, registry);
        require(address(hook) == predicted, "hook address mismatch");

        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(token0),
            currency1: Currency.wrap(token1),
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(hook))
        });
        poolId = key.toId();
        manager.initialize(key, initialSqrtPriceX96);

        MakerTraitsLib.Args memory args;
        args.maker = maker;
        args.tokenA = token0;
        args.tokenB = token1;
        args.useAquaInsteadOfSignature = true;
        args.program = hex"5000";
        ISwapVM.Order memory order = MakerTraitsLib.build(args);
        strategyId = registry.registerStrategy(
            order, StrategyFixtures.NORMAL_LIQ, StrategyFixtures.NORMAL_SPREAD, StrategyFixtures.volatilityShield()
        );
        hook.registerPoolStrategy(key, strategyId, baseLiquidity0, baseLiquidity1);

        vm.stopBroadcast();

        console.log("PoolManager: ", address(manager));
        console.log("Hook:        ", address(hook));
        console.log("PoolId:");
        console.logBytes32(PoolId.unwrap(poolId));
        console.log("StrategyId:");
        console.logBytes32(strategyId);
        console.log("Token0:      ", token0);
        console.log("Token1:      ", token1);
        console.log("Registry:    ", address(registry));
        console.log("Engine:      ", address(engine));
        console.log("Market state provider:", address(oracle));
        console.log("Maker:       ", maker);
        console.log("Owner:       ", owner);
    }
}
