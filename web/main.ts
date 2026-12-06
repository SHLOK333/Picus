import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeAbiParameters,
  formatUnits,
  getAddress,
  http,
  isAddress,
  keccak256,
  parseAbiParameters,
  parseUnits,
  type Address,
  type Hash,
  type PublicClient,
  type WalletClient,
} from "viem";
import { sepolia } from "viem/chains";

import { erc20Abi, hookAbi, poolSwapTestAbi, poolSwapTestManagerAbi } from "./abi";
import "./style.css";

type Eip1193Provider = {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, callback: (...args: unknown[]) => void): void;
};

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

type AppConfig = {
  hook: string;
  poolManager: string;
  swapRouter: string;
  token0: string;
  token1: string;
  fee: string;
  tickSpacing: string;
  rpcUrl: string;
};

type TokenMeta = {
  address: Address;
  symbol: string;
  decimals: number;
  balance?: bigint;
};

type PoolStrategy = {
  strategyId: Hash;
  baseLiquidity0: bigint;
  baseLiquidity1: bigint;
};

type PoolSnapshot = {
  strategy: PoolStrategy;
  mode: number;
  spreadBps: number;
  amount0: bigint;
  amount1: bigint;
  transitionCount: bigint;
  lastExecution: bigint;
};

const STORAGE_KEY = "current-uniswap-v4-config-v1";
const DEFAULT_CONFIG: AppConfig = {
  hook: "",
  poolManager: "",
  swapRouter: "",
  token0: "",
  token1: "",
  fee: "8388608",
  tickSpacing: "60",
  rpcUrl: "",
};
const MIN_SQRT_PRICE_LIMIT = 4_295_128_740n;
const MAX_SQRT_PRICE_LIMIT = 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_341n;
const MODE_NAMES = ["Normal", "Defensive", "Recovery"];

let config: AppConfig = loadConfig();
let activeAccount: Address | undefined;
let currentChainId: number | undefined;
let walletClient: WalletClient | undefined;
let publicClient: PublicClient | undefined;
let token0Meta: TokenMeta | undefined;
let token1Meta: TokenMeta | undefined;
let snapshot: PoolSnapshot | undefined;
let refreshTimer: number | undefined;
let isBusy = false;

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("App root element is missing");

app.innerHTML = `
  <div class="ambient ambient-one"></div>
  <div class="ambient ambient-two"></div>
  <div class="app-shell">
    <aside class="sidebar">
      <a class="brand" href="#" aria-label="Current home">
        <span class="brand-mark"><span></span><span></span><span></span></span>
        <span class="brand-name">current<span class="brand-period">.</span></span>
      </a>
      <div class="side-label">WORKSPACE</div>
      <nav class="side-nav" aria-label="Main navigation">
        <a class="nav-link active" href="#overview"><span class="nav-icon grid-icon"></span>Overview</a>
        <a class="nav-link" href="#pool"><span class="nav-icon pool-icon"></span>Pool</a>
        <a class="nav-link" href="#trade"><span class="nav-icon swap-icon"></span>Swap</a>
        <a class="nav-link" href="#activity"><span class="nav-icon activity-icon"></span>Activity</a>
      </nav>
      <div class="sidebar-bottom">
        <div class="help-card">
          <div class="help-orb"><span></span></div>
          <p>Strategy first.<br /><strong>Execution, onchain.</strong></p>
          <span class="help-note">UNISWAP V4 · SEPOLIA</span>
        </div>
        <a class="side-docs" href="https://github.com/SHLOK333/liquidity-1inch" target="_blank" rel="noreferrer">
          <span class="external-icon">↗</span> Project source
        </a>
        <div class="sidebar-foot"><span class="pulse-dot"></span> CONTRACT-DRIVEN UI</div>
      </div>
    </aside>

    <main class="main-content">
      <header class="topbar">
        <div class="breadcrumb"><span>UNISWAP V4</span><i>/</i><b>STRATEGY TERMINAL</b></div>
        <div class="top-actions">
          <div class="network-pill"><span class="network-dot"></span><span>Sepolia</span><span class="chain-number">11155111</span></div>
          <button class="connect-button" id="connect-wallet" type="button">Connect wallet <span>↗</span></button>
        </div>
      </header>

      <section id="overview" class="hero-section">
        <div class="hero-copy">
          <div class="eyebrow"><span class="eyebrow-line"></span> CONDITIONAL LIQUIDITY TERMINAL</div>
          <h1>Liquidity,<br /><span>with a plan.</span></h1>
          <p>Market-aware strategy meets Uniswap v4. Read the pool, understand the limits, and swap with confidence.</p>
          <div class="hero-meta"><span class="live-badge"><i></i> LIVE ON SEPOLIA</span><span class="hero-divider"></span><span class="hero-caption">YOUR STRATEGY. YOUR RULES.</span></div>
        </div>
        <div class="hero-art" aria-hidden="true">
          <div class="art-ring ring-outer"></div><div class="art-ring ring-mid"></div><div class="art-ring ring-inner"></div>
          <div class="art-core"><div class="core-cross"></div><span class="core-dot"></span></div>
          <div class="art-label art-label-top"><span></span> RULE ENGINE <b>ACTIVE</b></div>
          <div class="art-label art-label-bottom"><span>v4</span> BEFORE SWAP <b>HOOK</b></div>
          <div class="art-orbit orbit-a"></div><div class="art-orbit orbit-b"></div>
        </div>
      </section>

      <section class="strategy-banner">
        <div class="banner-icon"><span class="shield-shape">◇</span></div>
        <div class="banner-copy"><span class="banner-kicker">VOLATILITY SHIELD</span><strong id="strategy-headline">Connect to a configured pool</strong><span id="strategy-subline">Strategy state will appear after contract configuration.</span></div>
        <div class="banner-state"><span class="state-light"></span><span id="banner-status">AWAITING CONFIG</span></div>
        <div class="banner-sparkline" aria-hidden="true"><svg viewBox="0 0 124 36" preserveAspectRatio="none"><path d="M1 27 C12 26 11 13 22 17 S34 28 44 21 S55 8 64 14 S76 30 87 18 S99 24 108 12 S117 14 123 5"/></svg></div>
      </section>

      <section class="metrics-grid" aria-label="Strategy metrics">
        <article class="metric-card">
          <div class="metric-top"><span>STRATEGY MODE</span><span class="metric-symbol mode-symbol">◈</span></div>
          <div class="metric-value" id="mode-value">—</div><div class="metric-caption" id="mode-caption">Awaiting pool data</div>
        </article>
        <article class="metric-card">
          <div class="metric-top"><span>MAX SWAP · TOKEN 0</span><span class="metric-symbol cap-symbol">⌁</span></div>
          <div class="metric-value metric-amount" id="cap0-value">—</div><div class="metric-caption" id="cap0-caption">Effective liquidity cap</div>
        </article>
        <article class="metric-card">
          <div class="metric-top"><span>MAX SWAP · TOKEN 1</span><span class="metric-symbol cap-symbol">⌁</span></div>
          <div class="metric-value metric-amount" id="cap1-value">—</div><div class="metric-caption" id="cap1-caption">Effective liquidity cap</div>
        </article>
        <article class="metric-card">
          <div class="metric-top"><span>ACTIVE SPREAD</span><span class="metric-symbol spread-symbol">⌗</span></div>
          <div class="metric-value" id="spread-value">—</div><div class="metric-caption" id="spread-caption">Dynamic fee override</div>
        </article>
      </section>

      <div class="content-grid">
        <section id="pool" class="panel pool-panel">
          <div class="panel-heading">
            <div><div class="section-kicker">ONCHAIN STATE</div><h2>Pool overview</h2></div>
            <button class="icon-button" id="refresh-button" type="button" aria-label="Refresh pool data" title="Refresh">↻</button>
          </div>
          <div class="pair-card">
            <div class="pair-art"><span class="coin coin-a">A</span><span class="coin coin-b">B</span></div>
            <div class="pair-info"><strong id="pair-name">Token 0 <i>/</i> Token 1</strong><span id="pair-addresses">Configure deployed token addresses</span></div>
            <div class="fee-tag"><span>FEE</span><b id="fee-tier">DYNAMIC</b></div>
          </div>
          <div class="pool-details">
            <div class="detail-row"><span>Pool ID</span><code id="pool-id-display">Not configured</code><button class="copy-button" id="copy-pool-id" type="button" title="Copy pool ID">▢</button></div>
            <div class="detail-row"><span>Hook</span><code id="hook-address-display">Not configured</code><a id="hook-explorer" class="detail-link" target="_blank" rel="noreferrer">↗</a></div>
            <div class="detail-row"><span>Strategy ID</span><code id="strategy-id-display">Not registered</code><button class="copy-button" id="copy-strategy-id" type="button" title="Copy strategy ID">▢</button></div>
            <div class="detail-row"><span>Last execution</span><code id="last-execution-display">—</code></div>
          </div>
          <div class="panel-foot"><span class="tiny-pulse"></span><span id="data-status">Add your Sepolia deployment addresses to begin.</span><button id="settings-open" class="text-button" type="button">Pool settings <span>↗</span></button></div>
        </section>

        <section id="trade" class="panel trade-panel">
          <div class="panel-heading">
            <div><div class="section-kicker">UNISWAP V4 · EXACT INPUT</div><h2>Swap tokens</h2></div>
            <div class="swap-label"><span></span> ROUTED THROUGH HOOK</div>
          </div>
          <div class="token-input-card">
            <div class="input-head"><label for="swap-amount">You pay</label><span id="input-balance">Balance —</span></div>
            <div class="input-row"><input id="swap-amount" type="number" inputmode="decimal" min="0" step="any" placeholder="0.00" autocomplete="off" /><select id="swap-direction" aria-label="Swap direction"><option value="0">TOKEN 0 <span>→</span> TOKEN 1</option><option value="1">TOKEN 1 <span>→</span> TOKEN 0</option></select></div>
            <div class="input-foot"><span id="input-token-name">Set token addresses in pool settings</span><button id="max-button" type="button">MAX</button></div>
          </div>
          <div class="swap-arrow"><span>↓</span><i>HOOK CHECKS CAP BEFORE EXECUTION</i></div>
          <div class="token-output-card">
            <div><span class="output-label">STRATEGY CAP · INPUT SIDE</span><strong id="swap-cap">—</strong></div>
            <span id="output-token-name" class="output-token">TOKEN 1</span>
          </div>
          <div class="swap-warning"><span>i</span><p>Transactions use the configured Uniswap <b>PoolSwapTest</b> helper. This is demo/test infrastructure, not a production router.</p></div>
          <button class="swap-submit" id="swap-button" type="button" disabled><span id="swap-button-label">Configure pool to swap</span><span class="button-arrow">↗</span></button>
          <div class="trade-caption"><span>NO CUSTODY</span><i>·</i><span>WALLET-SIGNED</span><i>·</i><span>SEPOLIA TESTNET</span></div>
        </section>
      </div>

      <section id="activity" class="panel activity-panel">
        <div class="panel-heading">
          <div><div class="section-kicker">YOUR SESSION</div><h2>Recent activity</h2></div>
          <span class="activity-count" id="activity-count">0 EVENTS</span>
        </div>
        <div id="activity-list" class="activity-list"><div class="empty-activity"><span class="empty-icon">◷</span><span>Confirmed swaps and approvals will show up here.</span></div></div>
      </section>

      <footer class="page-footer"><span>BUILT FOR UNISWAP V4</span><span>STRATEGIES, MADE EXECUTABLE.</span><a href="https://github.com/SHLOK333/liquidity-1inch" target="_blank" rel="noreferrer">VIEW SOURCE ↗</a></footer>
    </main>
  </div>

  <div class="modal-backdrop" id="settings-modal" aria-hidden="true">
    <section class="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <div class="modal-head"><div><div class="section-kicker">SEPOLIA CONFIGURATION</div><h2 id="settings-title">Connect your pool</h2></div><button id="settings-close" class="icon-button" type="button" aria-label="Close settings">×</button></div>
      <p class="modal-description">Paste the addresses printed by <code>DeployUniswapHook.s.sol</code>. Settings stay in this browser only. Never enter a private key here.</p>
      <form id="settings-form">
        <div class="form-grid">
          <label class="form-field full-field"><span>Conditional liquidity hook</span><input id="cfg-hook" name="hook" placeholder="0x…" autocomplete="off" spellcheck="false" required /></label>
          <label class="form-field"><span>PoolManager</span><input id="cfg-manager" name="poolManager" placeholder="0x…" autocomplete="off" spellcheck="false" required /></label>
          <label class="form-field"><span>PoolSwapTest helper</span><input id="cfg-router" name="swapRouter" placeholder="0x…" autocomplete="off" spellcheck="false" required /></label>
          <label class="form-field"><span>Currency 0 · lower address</span><input id="cfg-token0" name="token0" placeholder="0x…" autocomplete="off" spellcheck="false" required /></label>
          <label class="form-field"><span>Currency 1 · higher address</span><input id="cfg-token1" name="token1" placeholder="0x…" autocomplete="off" spellcheck="false" required /></label>
          <label class="form-field"><span>Fee (dynamic)</span><input id="cfg-fee" name="fee" type="number" value="8388608" min="0" max="16777215" required /></label>
          <label class="form-field"><span>Tick spacing</span><input id="cfg-spacing" name="tickSpacing" type="number" value="60" min="1" max="32767" required /></label>
          <label class="form-field full-field"><span>Sepolia RPC URL <em>optional</em></span><input id="cfg-rpc" name="rpcUrl" placeholder="Uses the default public endpoint if blank" autocomplete="off" spellcheck="false" /></label>
        </div>
        <div class="config-safety"><span>◇</span><p>Addresses are public onchain data. The optional RPC URL is saved locally in this browser. Wallet approvals and swaps require explicit confirmation.</p></div>
        <div class="modal-actions"><button class="cancel-button" id="settings-cancel" type="button">Cancel</button><button class="save-button" type="submit">Save settings <span>↗</span></button></div>
      </form>
    </section>
  </div>
  <div class="toast-stack" id="toast-stack" aria-live="polite"></div>
`;

const byId = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing page element: ${id}`);
  return node as T;
};

const text = (id: string, value: string): void => {
  byId(id).textContent = value;
};

const shortAddress = (value: string): string => `${value.slice(0, 6)}…${value.slice(-4)}`;

function loadConfig(): AppConfig {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return { ...DEFAULT_CONFIG };
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== "object") throw new Error("Saved settings have an invalid format.");
    return { ...DEFAULT_CONFIG, ...(parsed as Partial<AppConfig>) };
  } catch (error) {
    localStorage.removeItem(STORAGE_KEY);
    window.setTimeout(() => notify(errorMessage(error), "error"), 0);
    return { ...DEFAULT_CONFIG };
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.replace(/^ContractFunctionExecutionError: /, "").split("\n")[0] ?? error.message;
    return message.length > 180 ? `${message.slice(0, 177)}…` : message;
  }
  return String(error);
}

function notify(message: string, kind: "success" | "error" | "info" = "info"): void {
  const toast = document.createElement("div");
  toast.className = `toast toast-${kind}`;
  toast.textContent = message;
  byId("toast-stack").append(toast);
  window.setTimeout(() => toast.classList.add("toast-out"), 3600);
  window.setTimeout(() => toast.remove(), 4100);
}

function getAddressField(value: string, label: string): Address {
  if (!isAddress(value.trim())) throw new Error(`${label} must be a valid EVM address.`);
  return getAddress(value.trim());
}

function getAddresses() {
  const hook = getAddressField(config.hook, "Hook address");
  const poolManager = getAddressField(config.poolManager, "PoolManager address");
  const swapRouter = getAddressField(config.swapRouter, "Swap helper address");
  const token0 = getAddressField(config.token0, "Currency 0 address");
  const token1 = getAddressField(config.token1, "Currency 1 address");
  if (token0.toLowerCase() >= token1.toLowerCase()) {
    throw new Error("Currency 0 must be the lower token address; currency 1 must be higher.");
  }
  const fee = Number(config.fee);
  const tickSpacing = Number(config.tickSpacing);
  if (!Number.isInteger(fee) || fee < 0 || fee > 0xffffff) throw new Error("Fee must fit in uint24.");
  if (!Number.isInteger(tickSpacing) || tickSpacing <= 0 || tickSpacing > 32767) {
    throw new Error("Tick spacing must be a positive int24.");
  }
  return { hook, poolManager, swapRouter, token0, token1, fee, tickSpacing };
}

function getPoolId(): Hash {
  const pool = getAddresses();
  const encoded = encodeAbiParameters(
    parseAbiParameters("address, address, uint24, int24, address"),
    [pool.token0, pool.token1, pool.fee, pool.tickSpacing, pool.hook],
  );
  return keccak256(encoded);
}

function getPublicClient(): PublicClient {
  if (!publicClient) {
    publicClient = createPublicClient({
      chain: sepolia,
      transport: http(config.rpcUrl.trim() || undefined),
    });
  }
  return publicClient;
}

function getWalletClient(): WalletClient {
  if (!walletClient || !activeAccount) throw new Error("Connect a wallet before continuing.");
  return walletClient;
}

function activeNetwork(): boolean {
  return !!walletClient && currentChainId === sepolia.id;
}

function explorerAddress(address: string): string {
  return `https://sepolia.etherscan.io/address/${address}`;
}

function explorerTx(hash: Hash): string {
  return `https://sepolia.etherscan.io/tx/${hash}`;
}

function formatAmount(amount: bigint, decimals: number, precision = 4): string {
  const formatted = Number(formatUnits(amount, decimals));
  if (!Number.isFinite(formatted)) return "—";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: precision }).format(formatted);
}

function setBusy(value: boolean): void {
  isBusy = value;
  byId<HTMLButtonElement>("swap-button").disabled =
    value || !activeAccount || !activeNetwork() || !snapshot || !token0Meta || !token1Meta;
  byId<HTMLButtonElement>("refresh-button").disabled = value;
  byId<HTMLButtonElement>("connect-wallet").disabled = value;
  if (value) byId("swap-button-label").textContent = "Waiting for wallet…";
  else updateSwapButton();
}

function updateWalletUi(): void {
  const button = byId<HTMLButtonElement>("connect-wallet");
  button.textContent = activeAccount ? `${shortAddress(activeAccount)}  ↗` : "Connect wallet  ↗";
  button.classList.toggle("wallet-connected", !!activeAccount);
  text("data-status", activeAccount ? (activeNetwork() ? "Wallet connected · Sepolia" : "Switch wallet to Sepolia to transact.") : "Connect a wallet, then add your Sepolia deployment addresses.");
  updateSwapButton();
}

function updateSwapButton(): void {
  const button = byId<HTMLButtonElement>("swap-button");
  if (isBusy) return;
  if (!activeAccount) {
    text("swap-button-label", "Connect wallet to swap");
    button.disabled = true;
  } else if (!activeNetwork()) {
    text("swap-button-label", "Switch to Sepolia");
    button.disabled = false;
  } else if (!snapshot) {
    text("swap-button-label", "Configure a registered pool");
    button.disabled = true;
  } else {
    const zeroForOne = byId<HTMLSelectElement>("swap-direction").value === "0";
    const inputToken = zeroForOne ? token0Meta : token1Meta;
    const cap = zeroForOne ? snapshot.amount0 : snapshot.amount1;
    const rawAmount = byId<HTMLInputElement>("swap-amount").value.trim();
    if (!inputToken || !rawAmount) {
      text("swap-button-label", "Enter an amount to swap");
      button.disabled = true;
      return;
    }
    try {
      const amount = parseUnits(rawAmount, inputToken.decimals);
      if (amount <= 0n) {
        text("swap-button-label", "Enter an amount to swap");
        button.disabled = true;
      } else if (amount > cap) {
        text("swap-button-label", "Amount exceeds strategy cap");
        button.disabled = true;
      } else if (inputToken.balance !== undefined && amount > inputToken.balance) {
        text("swap-button-label", `Insufficient ${inputToken.symbol} balance`);
        button.disabled = true;
      } else {
        text("swap-button-label", "Review swap");
        button.disabled = false;
      }
    } catch {
      text("swap-button-label", "Check swap amount");
      button.disabled = true;
    }
  }
}

function updateConfigForm(): void {
  (byId<HTMLInputElement>("cfg-hook")).value = config.hook;
  (byId<HTMLInputElement>("cfg-manager")).value = config.poolManager;
  (byId<HTMLInputElement>("cfg-router")).value = config.swapRouter;
  (byId<HTMLInputElement>("cfg-token0")).value = config.token0;
  (byId<HTMLInputElement>("cfg-token1")).value = config.token1;
  (byId<HTMLInputElement>("cfg-fee")).value = config.fee;
  (byId<HTMLInputElement>("cfg-spacing")).value = config.tickSpacing;
  (byId<HTMLInputElement>("cfg-rpc")).value = config.rpcUrl;
}

function renderConfig(): void {
  try {
    const pool = getAddresses();
    const poolId = getPoolId();
    text("pool-id-display", poolId);
    text("hook-address-display", shortAddress(pool.hook));
    text("pair-addresses", `${shortAddress(pool.token0)}  /  ${shortAddress(pool.token1)}`);
    text("fee-tier", pool.fee === 0x800000 ? "DYNAMIC" : `${pool.fee} PIPS`);
    const hookLink = byId<HTMLAnchorElement>("hook-explorer");
    hookLink.href = explorerAddress(pool.hook);
    hookLink.title = "View hook on Sepolia Etherscan";
    byId<HTMLButtonElement>("copy-pool-id").disabled = false;
  } catch {
    text("pool-id-display", "Not configured");
    text("hook-address-display", "Not configured");
    text("pair-addresses", "Configure deployed token addresses");
    text("fee-tier", "DYNAMIC");
    byId<HTMLAnchorElement>("hook-explorer").removeAttribute("href");
    byId<HTMLButtonElement>("copy-pool-id").disabled = true;
  }
  text("strategy-id-display", snapshot ? snapshot.strategy.strategyId : "Not registered");
  byId<HTMLButtonElement>("copy-strategy-id").disabled = !snapshot;
  if (snapshot && token0Meta && token1Meta) {
    text("pair-name", `${token0Meta.symbol} / ${token1Meta.symbol}`);
    text("cap0-value", `${formatAmount(snapshot.amount0, token0Meta.decimals)} ${token0Meta.symbol}`);
    text("cap1-value", `${formatAmount(snapshot.amount1, token1Meta.decimals)} ${token1Meta.symbol}`);
    text("cap0-caption", `${formatAmount(snapshot.strategy.baseLiquidity0, token0Meta.decimals)} ${token0Meta.symbol} declared base`);
    text("cap1-caption", `${formatAmount(snapshot.strategy.baseLiquidity1, token1Meta.decimals)} ${token1Meta.symbol} declared base`);
    const mode = MODE_NAMES[snapshot.mode] ?? `Mode ${snapshot.mode}`;
    text("mode-value", mode);
    text("mode-caption", `${snapshot.transitionCount.toString()} state transitions`);
    text("spread-value", `${(snapshot.spreadBps / 100).toFixed(2)}%`);
    text("spread-caption", `${snapshot.spreadBps.toLocaleString()} bps · dynamic fee override`);
    text("strategy-headline", `${mode} mode · ${token0Meta.symbol}/${token1Meta.symbol}`);
    text("strategy-subline", `Effective caps ${formatAmount(snapshot.amount0, token0Meta.decimals)} / ${formatAmount(snapshot.amount1, token1Meta.decimals)} · ${snapshot.spreadBps} bps spread`);
    text("banner-status", "STRATEGY ACTIVE");
    byId("banner-status").classList.add("is-active");
    byId("banner-status").parentElement?.classList.add("is-active");
    const lastExec = snapshot.lastExecution > 0n ? new Date(Number(snapshot.lastExecution) * 1000).toLocaleString() : "No swaps yet";
    text("last-execution-display", lastExec);
  } else {
    text("mode-value", "—");
    text("mode-caption", "Awaiting pool data");
    text("cap0-value", "—");
    text("cap1-value", "—");
    text("cap0-caption", "Effective liquidity cap");
    text("cap1-caption", "Effective liquidity cap");
    text("spread-value", "—");
    text("spread-caption", "Dynamic fee override");
    text("strategy-headline", "Connect to a configured pool");
    text("strategy-subline", "Strategy state will appear after contract configuration.");
    text("banner-status", "AWAITING CONFIG");
    byId("banner-status").classList.remove("is-active");
    byId("banner-status").parentElement?.classList.remove("is-active");
    text("last-execution-display", "—");
  }
  updateTradeInfo();
}

function updateTradeInfo(): void {
  const direction = byId<HTMLSelectElement>("swap-direction").value === "0";
  const inputToken = direction ? token0Meta : token1Meta;
  const outputToken = direction ? token1Meta : token0Meta;
  const cap = snapshot ? (direction ? snapshot.amount0 : snapshot.amount1) : undefined;
  text("input-token-name", inputToken ? `${inputToken.symbol} · ${shortAddress(inputToken.address)}` : "Set token addresses in pool settings");
  text("output-token-name", outputToken ? outputToken.symbol : direction ? "TOKEN 1" : "TOKEN 0");
  text("swap-cap", inputToken && cap !== undefined ? `${formatAmount(cap, inputToken.decimals)} ${inputToken.symbol}` : "—");
  text("input-balance", inputToken?.balance !== undefined ? `Balance ${formatAmount(inputToken.balance, inputToken.decimals)}` : "Balance —");
  const rawAmount = byId<HTMLInputElement>("swap-amount").value.trim();
  let isTooLarge = false;
  if (inputToken && rawAmount && cap !== undefined) {
    try {
      isTooLarge = parseUnits(rawAmount, inputToken.decimals) > cap;
    } catch {
      isTooLarge = false;
    }
  }
  byId("swap-cap").classList.toggle("cap-exceeded", isTooLarge);
  if (isTooLarge) text("swap-cap", `Limit ${formatAmount(cap ?? 0n, inputToken?.decimals ?? 18)} ${inputToken?.symbol ?? ""}`);
  updateSwapButton();
}

async function connectWallet(): Promise<void> {
  if (!window.ethereum) {
    notify("No wallet extension found. Install MetaMask or another EIP-1193 wallet.", "error");
    return;
  }
  const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts?.[0] || !isAddress(accounts[0])) throw new Error("Wallet did not return a valid account.");
  activeAccount = getAddress(accounts[0]);
  walletClient = createWalletClient({
    account: activeAccount,
    chain: sepolia,
    transport: custom(window.ethereum),
  });
  currentChainId = await walletClient.getChainId();
  updateWalletUi();
  if (currentChainId !== sepolia.id) {
    notify("Wallet connected. Switch to Sepolia to use this deployment.", "info");
  } else {
    notify("Wallet connected on Sepolia.", "success");
    await refreshData();
  }
}

async function switchToSepolia(): Promise<void> {
  const wallet = getWalletClient();
  await wallet.switchChain({ id: sepolia.id });
  currentChainId = await wallet.getChainId();
  updateWalletUi();
  await refreshData();
}

async function refreshData(showToast = false): Promise<void> {
  snapshot = undefined;
  token0Meta = undefined;
  token1Meta = undefined;
  renderConfig();
  if (!config.hook || !config.poolManager || !config.swapRouter || !config.token0 || !config.token1) {
    text("data-status", "Add your Sepolia deployment addresses to begin.");
    return;
  }
  if (activeAccount && !activeNetwork()) {
    text("data-status", "Switch wallet to Sepolia to read this deployment.");
    return;
  }
  text("data-status", "Connecting to Sepolia contracts…");
  try {
    const pool = getAddresses();
    const id = getPoolId();
    const client = getPublicClient();
    const rpcChainId = await client.getChainId();
    if (rpcChainId !== sepolia.id) {
      throw new Error(`RPC URL is on chain ${rpcChainId}, not Sepolia (11155111).`);
    }
    const [hookCode, managerCode, routerCode, code0, code1] = await Promise.all([
      client.getCode({ address: pool.hook }),
      client.getCode({ address: pool.poolManager }),
      client.getCode({ address: pool.swapRouter }),
      client.getCode({ address: pool.token0 }),
      client.getCode({ address: pool.token1 }),
    ]);
    if (!hookCode || hookCode === "0x") throw new Error("No contract found at the hook address on Sepolia.");
    if (!managerCode || managerCode === "0x") throw new Error("No contract found at the PoolManager address on Sepolia.");
    if (!routerCode || routerCode === "0x") throw new Error("No PoolSwapTest helper found at that Sepolia address.");
    if (!code0 || code0 === "0x" || !code1 || code1 === "0x") throw new Error("One or both token addresses have no contract code.");
    const [hookManager, routerManager] = await Promise.all([
      client.readContract({ address: pool.hook, abi: hookAbi, functionName: "poolManager" }),
      client.readContract({ address: pool.swapRouter, abi: poolSwapTestManagerAbi, functionName: "manager" }),
    ]);
    if (hookManager.toLowerCase() !== pool.poolManager.toLowerCase()) {
      throw new Error("Configured PoolManager does not match the hook's immutable PoolManager.");
    }
    if (routerManager.toLowerCase() !== pool.poolManager.toLowerCase()) {
      throw new Error("Configured PoolManager does not match the PoolSwapTest helper's manager.");
    }
    const [strategy, mode, spread, caps, state, meta0, meta1] = await Promise.all([
      client.readContract({ address: pool.hook, abi: hookAbi, functionName: "getPoolStrategy", args: [id] }),
      client.readContract({ address: pool.hook, abi: hookAbi, functionName: "getCurrentMode", args: [id] }),
      client.readContract({ address: pool.hook, abi: hookAbi, functionName: "getEffectiveSpread", args: [id] }),
      client.readContract({ address: pool.hook, abi: hookAbi, functionName: "getEffectiveLiquidityBothSides", args: [id] }),
      client.readContract({ address: pool.hook, abi: hookAbi, functionName: "getRuntimeState", args: [id] }),
      readTokenMeta(client, pool.token0),
      readTokenMeta(client, pool.token1),
    ]);
    token0Meta = activeAccount
      ? { ...meta0, balance: await client.readContract({ address: pool.token0, abi: erc20Abi, functionName: "balanceOf", args: [activeAccount] }) }
      : meta0;
    token1Meta = activeAccount
      ? { ...meta1, balance: await client.readContract({ address: pool.token1, abi: erc20Abi, functionName: "balanceOf", args: [activeAccount] }) }
      : meta1;
    snapshot = {
      strategy: strategy as PoolStrategy,
      mode: Number(mode),
      spreadBps: Number(spread),
      amount0: caps[0],
      amount1: caps[1],
      transitionCount: state.transitionCount,
      lastExecution: state.lastExecution,
    };
    renderConfig();
    text("data-status", `Live Sepolia data · block ${await client.getBlockNumber()}`);
    if (showToast) notify("Pool state refreshed from Sepolia.", "success");
  } catch (error) {
    snapshot = undefined;
    renderConfig();
    text("data-status", `Could not read pool: ${errorMessage(error)}`);
    if (showToast) notify(errorMessage(error), "error");
  }
}

async function readTokenMeta(client: PublicClient, address: Address): Promise<TokenMeta> {
  const [symbol, decimals] = await Promise.all([
    client.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
  ]);
  return { address, symbol, decimals: Number(decimals) };
}

async function executeSwap(): Promise<void> {
  if (!activeAccount) {
    await connectWallet();
    return;
  }
  if (!activeNetwork()) {
    await switchToSepolia();
    await refreshData();
    return;
  }
  if (!snapshot || !token0Meta || !token1Meta) throw new Error("Configure and load a registered pool before swapping.");
  const pool = getAddresses();
  const zeroForOne = byId<HTMLSelectElement>("swap-direction").value === "0";
  const inputToken = zeroForOne ? token0Meta : token1Meta;
  const cap = zeroForOne ? snapshot.amount0 : snapshot.amount1;
  const amountText = byId<HTMLInputElement>("swap-amount").value.trim();
  if (!amountText) throw new Error("Enter an exact-input amount.");
  const amount = parseUnits(amountText, inputToken.decimals);
  if (amount <= 0n) throw new Error("Swap amount must be greater than zero.");
  if (amount > cap) throw new Error(`Amount exceeds the strategy cap of ${formatAmount(cap, inputToken.decimals)} ${inputToken.symbol}.`);
  if (inputToken.balance !== undefined && amount > inputToken.balance) {
    throw new Error(`Insufficient ${inputToken.symbol} balance for this exact-input swap.`);
  }

  setBusy(true);
  try {
    const client = getPublicClient();
    const wallet = getWalletClient();
    const allowance = await client.readContract({
      address: inputToken.address,
      abi: erc20Abi,
      functionName: "allowance",
      args: [activeAccount, pool.swapRouter],
    });
    if (allowance < amount) {
      text("swap-button-label", "Confirm token approval…");
      const approveHash = await wallet.writeContract({
        account: activeAccount,
        chain: sepolia,
        address: inputToken.address,
        abi: erc20Abi,
        functionName: "approve",
        args: [pool.swapRouter, amount],
      });
      addActivity("Token approval", approveHash, `Approve ${formatAmount(amount, inputToken.decimals)} ${inputToken.symbol}`);
      text("swap-button-label", "Waiting for approval…");
      const approvalReceipt = await client.waitForTransactionReceipt({ hash: approveHash });
      if (approvalReceipt.status !== "success") {
        updateActivityLabel(approveHash, "Approval reverted");
        throw new Error(`Token approval reverted: ${explorerTx(approveHash)}`);
      }
      updateActivityLabel(approveHash, "Approval confirmed");
    }

    const key = {
      currency0: pool.token0,
      currency1: pool.token1,
      fee: pool.fee,
      tickSpacing: pool.tickSpacing,
      hooks: pool.hook,
    };
    const params = {
      zeroForOne,
      amountSpecified: -amount,
      sqrtPriceLimitX96: zeroForOne ? MIN_SQRT_PRICE_LIMIT : MAX_SQRT_PRICE_LIMIT,
    };
    text("swap-button-label", "Confirm swap in wallet…");
    const simulation = await client.simulateContract({
      account: activeAccount,
      address: pool.swapRouter,
      abi: poolSwapTestAbi,
      functionName: "swap",
      args: [key, params, { takeClaims: false, settleUsingBurn: false }, "0x"],
    });
    const hash = await wallet.writeContract(simulation.request);
    addActivity("Swap submitted", hash, `${formatAmount(amount, inputToken.decimals)} ${inputToken.symbol} exact input`);
    text("swap-button-label", "Waiting for confirmation…");
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") {
      updateActivityLabel(hash, "Swap reverted");
      throw new Error(`Swap reverted: ${explorerTx(hash)}`);
    }
    updateActivityLabel(hash, "Swap confirmed");
    notify("Swap confirmed on Sepolia.", "success");
    await refreshData();
  } catch (error) {
    throw error;
  } finally {
    setBusy(false);
  }
}

type ActivityEntry = { title: string; detail: string; hash: Hash; status: string };
const activityEntries: ActivityEntry[] = [];

function addActivity(title: string, hash: Hash, detail: string): void {
  activityEntries.unshift({ title, detail, hash, status: "Submitted" });
  renderActivity();
}

function updateActivityLabel(hash: Hash, status: string): void {
  const entry = activityEntries.find((item) => item.hash === hash);
  if (entry) {
    entry.status = status;
    renderActivity();
  }
}

function renderActivity(): void {
  const list = byId<HTMLDivElement>("activity-list");
  text("activity-count", `${activityEntries.length} EVENT${activityEntries.length === 1 ? "" : "S"}`);
  if (activityEntries.length === 0) {
    list.innerHTML = `<div class="empty-activity"><span class="empty-icon">◷</span><span>Confirmed swaps and approvals will show up here.</span></div>`;
    return;
  }
  list.replaceChildren();
  for (const entry of activityEntries.slice(0, 5)) {
    const row = document.createElement("div");
    row.className = "activity-row";
    const mark = document.createElement("span");
    mark.className = "activity-mark";
    mark.textContent = entry.title.startsWith("Swap") ? "↗" : "✓";
    const body = document.createElement("div");
    body.className = "activity-body";
    const title = document.createElement("strong");
    title.textContent = entry.title;
    const detail = document.createElement("span");
    detail.textContent = entry.detail;
    body.append(title, detail);
    const status = document.createElement("span");
    status.className = "activity-status";
    status.textContent = entry.status;
    const link = document.createElement("a");
    link.className = "activity-link";
    link.href = explorerTx(entry.hash);
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = `${shortAddress(entry.hash)} ↗`;
    row.append(mark, body, status, link);
    list.append(row);
  }
}

function openSettings(): void {
  updateConfigForm();
  const modal = byId("settings-modal");
  modal.classList.add("modal-open");
  modal.setAttribute("aria-hidden", "false");
  byId<HTMLInputElement>("cfg-hook").focus();
}

function closeSettings(): void {
  const modal = byId("settings-modal");
  modal.classList.remove("modal-open");
  modal.setAttribute("aria-hidden", "true");
}

function bindEvents(): void {
  byId("connect-wallet").addEventListener("click", async () => {
    try {
      if (activeAccount && !activeNetwork()) await switchToSepolia();
      else if (activeAccount) {
        activeAccount = undefined;
        currentChainId = undefined;
        walletClient = undefined;
        updateWalletUi();
        await refreshData();
      } else await connectWallet();
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  });
  byId("settings-open").addEventListener("click", openSettings);
  byId("settings-close").addEventListener("click", closeSettings);
  byId("settings-cancel").addEventListener("click", closeSettings);
  byId("settings-modal").addEventListener("click", (event) => {
    if (event.target === byId("settings-modal")) closeSettings();
  });
  byId("settings-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const nextConfig: AppConfig = {
      hook: String(form.get("hook") ?? "").trim(),
      poolManager: String(form.get("poolManager") ?? "").trim(),
      swapRouter: String(form.get("swapRouter") ?? "").trim(),
      token0: String(form.get("token0") ?? "").trim(),
      token1: String(form.get("token1") ?? "").trim(),
      fee: String(form.get("fee") ?? "").trim(),
      tickSpacing: String(form.get("tickSpacing") ?? "").trim(),
      rpcUrl: String(form.get("rpcUrl") ?? "").trim(),
    };
    const previous = config;
    config = nextConfig;
    try {
      getAddresses();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
      publicClient = undefined;
      snapshot = undefined;
      token0Meta = undefined;
      token1Meta = undefined;
      closeSettings();
      renderConfig();
      void refreshData();
    } catch (error) {
      config = previous;
      notify(errorMessage(error), "error");
    }
  });
  byId("refresh-button").addEventListener("click", () => void refreshData(true));
  byId("swap-direction").addEventListener("change", updateTradeInfo);
  byId("swap-amount").addEventListener("input", updateTradeInfo);
  byId("max-button").addEventListener("click", () => {
    const direction = byId<HTMLSelectElement>("swap-direction").value === "0";
    const inputToken = direction ? token0Meta : token1Meta;
    const cap = direction ? snapshot?.amount0 : snapshot?.amount1;
    if (!inputToken || cap === undefined) return;
    const amount = inputToken.balance !== undefined && inputToken.balance < cap ? inputToken.balance : cap;
    byId<HTMLInputElement>("swap-amount").value = formatUnits(amount, inputToken.decimals);
    updateTradeInfo();
  });
  byId("swap-button").addEventListener("click", async () => {
    try {
      await executeSwap();
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  });
  byId("copy-pool-id").addEventListener("click", () => void copyToClipboard(getPoolId()));
  byId("copy-strategy-id").addEventListener("click", () => {
    if (snapshot) void copyToClipboard(snapshot.strategy.strategyId);
  });
  if (window.ethereum?.on) {
    window.ethereum.on("accountsChanged", (accounts) => {
      const list = accounts as string[];
      activeAccount = list[0] && isAddress(list[0]) ? getAddress(list[0]) : undefined;
      walletClient = activeAccount && window.ethereum ? createWalletClient({ account: activeAccount, chain: sepolia, transport: custom(window.ethereum) }) : undefined;
      if (walletClient) {
        void walletClient.getChainId().then((chainId) => {
          currentChainId = chainId;
          updateWalletUi();
          return refreshData();
        }).catch((error: unknown) => notify(errorMessage(error), "error"));
      } else {
        currentChainId = undefined;
        updateWalletUi();
        void refreshData();
      }
    });
    window.ethereum.on("chainChanged", () => {
      publicClient = undefined;
      if (walletClient) {
        void walletClient.getChainId().then((chainId) => {
          currentChainId = chainId;
          updateWalletUi();
          return refreshData();
        }).catch((error: unknown) => notify(errorMessage(error), "error"));
      }
    });
  }
}

async function copyToClipboard(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    notify("Copied to clipboard.", "success");
  } catch (error) {
    notify(`Clipboard unavailable: ${errorMessage(error)}`, "error");
  }
}

function init(): void {
  renderConfig();
  renderActivity();
  updateWalletUi();
  bindEvents();
  updateConfigForm();
  if (window.ethereum) {
    void window.ethereum
      .request({ method: "eth_accounts" })
      .then((accounts) => {
        const list = accounts as string[];
        if (list[0] && isAddress(list[0]) && window.ethereum) {
          activeAccount = getAddress(list[0]);
          walletClient = createWalletClient({ account: activeAccount, chain: sepolia, transport: custom(window.ethereum) });
          void walletClient.getChainId().then((chainId) => {
            currentChainId = chainId;
            updateWalletUi();
            return refreshData();
          }).catch((error: unknown) => notify(errorMessage(error), "error"));
        }
      })
      .catch((error: unknown) => notify(`Could not check connected wallet: ${errorMessage(error)}`, "error"));
  }
  if (config.hook) void refreshData();
  if (refreshTimer) window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => {
    if (snapshot && !isBusy) void refreshData();
  }, 45_000);
}

init();
