/**
 * @module @dreamer/web3
 *
 * Server-side Web3 helper for Deno and Bun. This module defines:
 * **Web3Client** (RPC, contract read/write, blocks, transactions, signing),
 * **Web3Manager** (multi-client management, service container integration),
 * **createWeb3Client** / **createWeb3Manager** factory functions, and re-exports
 * of utility types and functions (Unit, fromWei, toWei, formatAddress, etc.).
 * Requires RPC URL and optional privateKey; uses viem with HTTP/WebSocket transport.
 */

// 导入 viem 核心模块
import {
  type Abi,
  type Address,
  type Chain,
  createPublicClient,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  type Hash,
  type Hex,
  http,
  keccak256 as viemKeccak256,
  parseAbi,
  type PublicClient,
  type TransactionReceipt,
  verifyMessage as viemVerifyMessage,
  type WalletClient,
  webSocket,
} from "viem";
// 导入 viem 账户模块（用于生成钱包）
import { privateKeyToAccount } from "viem/accounts";
// 内部工具（不对外 re-export）
import {
  asViemAbi,
  dispatchNonce,
  findMatchingFunction,
  formatAddressArgs,
  getErrorMessage,
  rememberSendNonce,
} from "./utils.ts";
// 内部合约代理（不通过 exports 暴露）
import type { ServiceContainer } from "@dreamer/service";
import { $tr } from "./i18n.ts";
import {
  buildContractsProxy,
  type ContractsProxy,
} from "./internal/contract-proxy.ts";

/**
 * 区块事件回调函数类型
 */
export type BlockListener = (
  blockNumber: number,
  block: unknown,
) => void | Promise<void>;

/**
 * 交易事件回调函数类型
 */
export type TransactionListener = (
  txHash: string,
  tx: unknown,
) => void | Promise<void>;

/**
 * 合约事件回调函数类型
 */
export type ContractEventListener = (event: unknown) => void | Promise<void>;

/**
 * 扩展的交易收据类型
 * 在 TransactionReceipt 基础上添加 success 和 error 字段
 */
export type ExtendedTransactionReceipt = TransactionReceipt & {
  /** 交易是否成功（true: 成功, false: 失败, undefined: 未知状态） */
  success?: boolean;
  /** 错误信息（如果交易失败） */
  error?: string;
  /** 错误消息（如果交易确认失败） */
  message?: string;
};

/**
 * waitForTransaction 的可选参数
 */
export interface WaitForTransactionOptions {
  /**
   * 等待超时（毫秒）。传入后，超时或等待失败时再查一次回执，
   * 仍无回执则返回 `null`（不返回 `success: false` 的占位收据）。
   */
  timeout?: number;
}

/**
 * 给 viem 交易收据补充 success / error 字段
 */
function toExtendedReceipt(
  receipt: TransactionReceipt,
): ExtendedTransactionReceipt {
  return {
    ...receipt,
    success: receipt.status === "success"
      ? true
      : receipt.status === "reverted"
      ? false
      : undefined,
    error: receipt.status === "reverted" ? "交易执行失败，已被回滚" : undefined,
  };
}

/**
 * 合约配置接口
 */
export interface ContractConfig {
  /** 合约名称（用于访问，如 "USDT"、"Node"） */
  contractName: string;
  /** 合约地址 */
  address: string;
  /** 合约 ABI */
  abi: Abi | Array<Record<string, unknown>>;
}

/**
 * Web3 配置选项
 */
export interface Web3Config {
  /** RPC 节点 URL */
  rpcUrl?: string;
  /** 链 ID */
  chainId?: number;
  /** 网络名称 */
  network?: string;
  /** 私钥（可选，用于服务端操作） */
  privateKey?: string;
  /** 合约 ABI（已废弃，使用 contracts 配置） */
  abi?: Abi;
  /** 合约地址（已废弃，使用 contracts 配置） */
  address?: string;
  /** 合约配置（单个合约对象或合约数组） */
  contracts?: ContractConfig | ContractConfig[];
  /** WebSocket URL（可选，用于事件监听；未设置时尝试从 rpcUrl 推导） */
  wssUrl?: string;
  /** 同 wssUrl，别名 */
  wss?: string;

  /** 其他配置选项 */
  [key: string]: unknown;
}

/**
 * 交易选项
 */
export interface TransactionOptions {
  /** 发送方地址 */
  from?: string;
  /** 接收方地址 */
  to: string;
  /** 交易金额（wei） */
  value?: string | bigint;
  /** Gas 限制 */
  gasLimit?: string | bigint;
  /** Gas 价格（wei） */
  gasPrice?: string | bigint;
  /** 最大费用（EIP-1559） */
  maxFeePerGas?: string | bigint;
  /** 优先费用（EIP-1559） */
  maxPriorityFeePerGas?: string | bigint;
  /** 数据 */
  data?: string;
  /** 随机数 */
  nonce?: number;
}

/**
 * 合约调用选项
 */
export interface ContractCallOptions {
  /** 合约地址（可选，如果未提供则使用配置中的 address） */
  address?: string;
  /** 函数名 */
  functionName: string;
  /** 函数参数 */
  args?: unknown[];
  /** 调用方地址 */
  from?: string;
  /** 交易金额（wei） */
  value?: string | bigint;
  /** Gas 限制 */
  gasLimit?: string | bigint;
  /** 函数签名（可选，如 "getUserInfo(address)"），如果不提供则自动推断 */
  functionSignature?: string;
  /** 完整 ABI（可选），如果提供则优先使用，如果未提供则使用配置中的 abi */
  abi?: string[] | Array<Record<string, unknown>> | Abi;
}

/**
 * 合约读取选项
 */
export interface ContractReadOptions {
  /** 合约地址（可选，如果未提供则使用配置中的 address） */
  address?: string;
  /** 函数名 */
  functionName: string;
  /** 函数参数 */
  args?: unknown[];
  /** 调用方地址 */
  from?: string;
  /** 函数签名（可选，如 "getUserInfo(address)"），如果不提供则自动推断 */
  functionSignature?: string;
  /** 完整 ABI（可选），如果提供则优先使用，如果未提供则使用配置中的 abi。可以是字符串数组或 ABI JSON 对象数组 */
  abi?: string[] | Array<Record<string, unknown>> | Abi;
  /** 返回类型（可选，默认 "uint256"）。对于 tuple 类型，格式如 "tuple(address,address,string,uint256,uint256,uint256)" */
  returnType?: string;
  /**
   * 是否将多返回值结果转换为命名对象（默认 true）
   * 如果 ABI 中定义了返回值名称，会返回 { key1: value1, key2: value2 } 格式
   * 设置为 false 则返回数组格式 [value1, value2]
   */
  returnJson?: boolean;
}

/** viem 的 PublicClient / WalletClient 在运行时可能带有 chain，类型上未必导出；用于替代 (client as any).chain，比 as any 更安全 */
type ClientWithOptionalChain = { chain?: Chain };

/**
 * Web3 操作类
 * 提供 Web3 相关的操作方法
 */
export class Web3Client {
  private config: Web3Config;
  private publicClient: PublicClient | null = null;
  private wsClient: PublicClient | null = null; // WebSocket client，用于事件监听
  private wsTransport: ReturnType<typeof webSocket> | null = null; // WebSocket transport，用于主动关闭连接
  private walletClient: WalletClient | null = null;
  private chain: Chain | null = null;
  private isDestroying: boolean = false; // 标记是否正在销毁，用于防止重复销毁
  // 合约代理对象
  public readonly contracts: ContractsProxy;
  // 事件监听器存储
  private blockListeners: Set<BlockListener> = new Set();
  private transactionListeners: Set<TransactionListener> = new Set();
  private contractEventListeners: Map<string, Set<ContractEventListener>> =
    new Map();
  // 事件监听器是否已启动
  private blockListenerStarted: boolean = false;
  private transactionListenerStarted: boolean = false;
  // viem watch 取消函数
  private blockWatchUnsubscribe?: () => void;
  private transactionWatchUnsubscribe?: () => void;
  private contractWatchUnsubscribes: Map<string, () => void> = new Map();
  // 自动重连相关
  private blockReconnectTimer?: ReturnType<typeof setTimeout>;
  private transactionReconnectTimer?: ReturnType<typeof setTimeout>;
  private contractReconnectTimers: Map<string, ReturnType<typeof setTimeout>> =
    new Map();
  private reconnectDelay: number = 3000; // 重连延迟（毫秒）
  private maxReconnectAttempts: number = 10; // 最大重连次数
  private blockReconnectAttempts: number = 0;
  private transactionReconnectAttempts: number = 0;
  private contractReconnectAttempts: Map<string, number> = new Map();

  /**
   * 创建 Web3 客户端实例（服务端版本）
   * @param config Web3 配置选项（必须包含 rpcUrl）
   */
  constructor(config: Web3Config) {
    if (!config.rpcUrl) {
      throw new Error($tr("errors.serverRpcRequired"));
    }
    this.config = config;
    // 初始化合约代理对象（使用 internal 的 buildContractsProxy）
    this.contracts = buildContractsProxy(this, config.contracts);
  }

  /**
   * 获取配置
   * @returns 当前配置
   */
  getConfig(): Web3Config {
    return { ...this.config };
  }

  /**
   * 更新配置
   * @param config 新的配置选项
   */
  updateConfig(config: Partial<Web3Config>): void {
    this.config = { ...this.config, ...config };
    // 重置客户端，以便使用新配置
    this.publicClient = null;
    this.walletClient = null;
    this.chain = null;
    // 重置 WebSocket 相关，避免 rpcUrl/wss 变更后事件监听仍用旧连接
    this.wsClient = null;
    this.wsTransport = null;
  }

  /**
   * 获取或创建 PublicClient（懒加载）
   * 服务端版本：使用 rpcUrl 创建 HTTP transport
   * @returns PublicClient 实例
   */
  private getPublicClient(): PublicClient {
    if (this.publicClient) {
      return this.publicClient;
    }

    // 检查是否配置了 rpcUrl
    if (!this.config.rpcUrl) {
      throw new Error($tr("errors.rpcNotConfigured"));
    }

    // 使用 HTTP transport 创建 PublicClient
    try {
      this.publicClient = createPublicClient({
        transport: http(this.config.rpcUrl),
      });
      return this.publicClient;
    } catch (error) {
      throw new Error(
        $tr("errors.createPublicClientFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取或创建 WebSocket PublicClient（懒加载）
   * 用于事件监听，提供实时推送
   * @returns PublicClient 实例（使用 WebSocket transport）
   */
  private getWsClient(): PublicClient {
    if (this.wsClient) {
      return this.wsClient;
    }

    // 优先使用 wssUrl，如果没有则尝试从 rpcUrl 转换，或使用 wss 配置
    const wssUrl = this.config.wssUrl ??
      this.config.wss ??
      (this.config.rpcUrl?.replace(/^http:/, "ws:").replace(/^https:/, "wss:"));

    if (!wssUrl) {
      // 如果没有 WebSocket URL，回退到 HTTP client（不推荐，但兼容）
      console.warn($tr("warnings.wsNotConfigured"));
      return this.getPublicClient();
    }

    // 使用 WebSocket transport 创建 PublicClient
    try {
      // 保存 transport 引用，以便后续可以关闭连接
      this.wsTransport = webSocket(wssUrl, { keepAlive: { interval: 10000 } });
      this.wsClient = createPublicClient({
        transport: this.wsTransport,
      });
      return this.wsClient;
    } catch (error) {
      console.warn(
        $tr("warnings.wsCreateFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      // 如果 WebSocket 创建失败，回退到 HTTP
      return this.getPublicClient();
    }
  }

  /**
   * 获取或创建 WalletClient（懒加载）
   * 服务端版本：需要 privateKey 创建账户
   * @returns WalletClient 实例
   */
  private getWalletClient(): WalletClient {
    if (this.walletClient) {
      return this.walletClient;
    }

    // 检查是否配置了 rpcUrl 和 privateKey
    if (!this.config.rpcUrl || !this.config.privateKey) {
      throw new Error($tr("errors.rpcOrPrivateKeyNotConfigured"));
    }

    // 注意：viem 的 WalletClient 主要用于浏览器钱包
    // 服务端环境需要使用 privateKey 创建账户，但 viem 的 WalletClient 不支持直接使用 privateKey
    // 这里抛出错误，提示用户使用其他方式（如直接使用 viem 的账户功能）
    throw new Error($tr("errors.serverNeedPrivateKey"));
  }

  /**
   * 获取账户余额
   * @param address 账户地址
   * @returns 余额（wei，字符串格式）
   */
  async getBalance(address: string): Promise<string> {
    const client = this.getPublicClient();
    try {
      const balance = await client.getBalance({
        address: address as Address,
      });
      return balance.toString();
    } catch (error) {
      throw new Error(
        $tr("errors.getBalanceFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取交易计数（nonce）
   * @param address 账户地址
   * @returns nonce 值
   */
  async getTransactionCount(address: string): Promise<number> {
    const client = this.getPublicClient();
    try {
      const count = await client.getTransactionCount({
        address: address as Address,
      });
      return count;
    } catch (error) {
      throw new Error(
        $tr("errors.getTransactionCountFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /** pending 计数。公共节点不认 pending 时退回 latest。 */
  private async pendingNonce(address: string): Promise<number> {
    const client = this.getPublicClient();
    try {
      return Number(
        await client.getTransactionCount({
          address: address as Address,
          blockTag: "pending",
        }),
      );
    } catch {
      return Number(
        await client.getTransactionCount({
          address: address as Address,
          blockTag: "latest",
        }),
      );
    }
  }

  /**
   * 发送交易（服务端版本，使用 sendRawTransaction）
   * @param options 交易选项
   * @returns 交易哈希
   */
  async sendTransaction(options: TransactionOptions): Promise<string> {
    // 检查是否配置了私钥
    if (!this.config.privateKey) {
      throw new Error($tr("errors.privateKeyNotConfigured"));
    }

    try {
      // 确保私钥有 0x 前缀
      const formattedPrivateKey = this.config.privateKey.startsWith("0x")
        ? this.config.privateKey
        : ("0x" + this.config.privateKey);
      // 使用私钥创建账户
      const account = privateKeyToAccount(formattedPrivateKey as Hex);
      const client = this.getPublicClient();

      // 获取链 ID（用于 EIP-155 签名）
      const chainId = await client.getChainId();

      // 获取 gas 价格（如果未提供）
      let gasPrice: bigint | undefined;
      let maxFeePerGas: bigint | undefined;
      let maxPriorityFeePerGas: bigint | undefined;

      if (options.maxFeePerGas) {
        // EIP-1559 交易
        maxFeePerGas = BigInt(options.maxFeePerGas.toString());
        maxPriorityFeePerGas = options.maxPriorityFeePerGas
          ? BigInt(options.maxPriorityFeePerGas.toString())
          : undefined;
      } else if (options.gasPrice) {
        // Legacy 交易
        gasPrice = BigInt(options.gasPrice.toString());
      } else {
        // 自动获取 gas 价格
        try {
          const feeData = await this.getFeeData();
          if (feeData.maxFeePerGas) {
            // 使用 EIP-1559
            maxFeePerGas = BigInt(feeData.maxFeePerGas);
            maxPriorityFeePerGas = feeData.maxPriorityFeePerGas
              ? BigInt(feeData.maxPriorityFeePerGas)
              : undefined;
          } else if (feeData.gasPrice) {
            // 使用 Legacy
            gasPrice = BigInt(feeData.gasPrice);
          }
        } catch (error) {
          // 如果获取失败，使用默认值
          console.warn(
            $tr("warnings.getGasPriceFallback", {
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
      }

      // 构建交易对象
      const transaction: any = {
        to: options.to as Address,
        value: options.value ? BigInt(options.value.toString()) : undefined,
        data: options.data as Hex | undefined,
        gas: options.gasLimit ? BigInt(options.gasLimit.toString()) : undefined,
        chainId,
      };

      // 添加 gas 价格信息
      if (maxFeePerGas) {
        transaction.maxFeePerGas = maxFeePerGas;
        if (maxPriorityFeePerGas) {
          transaction.maxPriorityFeePerGas = maxPriorityFeePerGas;
        }
      } else if (gasPrice) {
        transaction.gasPrice = gasPrice;
      }

      const sendSigned = async (nonce: number): Promise<string> => {
        const signedTransaction = await account.signTransaction({
          ...transaction,
          nonce,
        });
        return await client.sendRawTransaction({
          serializedTransaction: signedTransaction,
        });
      };

      // 调用方指定了 nonce 就按它发，并让后续自动分配接在后面
      if (options.nonce !== undefined) {
        const hash = await sendSigned(options.nonce);
        rememberSendNonce(account.address, options.nonce + 1);
        return hash;
      }
      return await dispatchNonce(
        account.address,
        () => this.pendingNonce(account.address),
        sendSigned,
      );
    } catch (error) {
      throw new Error(
        $tr("errors.sendTransactionFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 等待交易确认
   *
   * 默认行为不变：等待失败时返回 `success: false` 的占位收据。
   * 传入 `options.timeout` 时启用「无占位收据」模式（对齐 Relayer）：
   * 超时或失败后用 `eth_getTransactionReceipt` 再查一次，仍没有回执则返回 `null`，
   * 不会把「尚未确认」伪装成 `success: false`。
   *
   * @param txHash 交易哈希
   * @param confirmations 确认数（默认 1）
   * @param options 可选；`timeout` 为等待超时（毫秒）
   * @returns 扩展的交易收据（包含 success 和 error 字段）；启用 timeout 模式且无回执时为 null
   */
  waitForTransaction(
    txHash: string,
    confirmations?: number,
  ): Promise<ExtendedTransactionReceipt>;
  waitForTransaction(
    txHash: string,
    confirmations: number | undefined,
    options: WaitForTransactionOptions & { timeout: number },
  ): Promise<ExtendedTransactionReceipt | null>;
  async waitForTransaction(
    txHash: string,
    confirmations: number = 1,
    options?: WaitForTransactionOptions,
  ): Promise<ExtendedTransactionReceipt | null> {
    const client = this.getPublicClient();
    const timeoutMode = options?.timeout !== undefined;
    try {
      const receipt = await client.waitForTransactionReceipt({
        hash: txHash as Hash,
        confirmations,
        ...(timeoutMode ? { timeout: options!.timeout } : {}),
      });

      return toExtendedReceipt(receipt);
    } catch (error) {
      if (timeoutMode) {
        // 超时/失败后再查一次回执；没有就返回 null
        try {
          const receipt = await client.getTransactionReceipt({
            hash: txHash as Hash,
          });
          return receipt ? toExtendedReceipt(receipt) : null;
        } catch {
          return null;
        }
      }
      // 如果等待交易确认失败，返回包含错误信息的对象
      return {
        success: false,
        error: "交易确认失败",
        message: error instanceof Error ? error.message : String(error),
      } as ExtendedTransactionReceipt;
    }
  }

  /**
   * 调用合约方法（写入操作，服务端版本，使用 sendRawTransaction）
   * @param options 合约调用选项
   * @param waitForConfirmation 是否等待交易确认（默认 true）
   * @returns 如果 waitForConfirmation 为 true，返回扩展的交易收据；否则返回交易哈希
   */
  async callContract(
    options: ContractCallOptions,
    waitForConfirmation: boolean = true,
  ): Promise<ExtendedTransactionReceipt | Hash> {
    // 检查是否配置了私钥
    if (!this.config.privateKey) {
      throw new Error($tr("errors.privateKeyNotConfigured"));
    }

    try {
      // 从配置或选项中获取合约地址
      const contractAddress = options.address || this.config.address;
      if (!contractAddress) {
        throw new Error($tr("errors.contractAddressRequired"));
      }

      let parsedAbi: Abi;

      // 优先使用 options.abi，如果没有则使用配置中的 abi
      const abiSource = options.abi || this.config.abi;

      // 如果提供了完整 ABI JSON 对象数组，尝试匹配函数重载
      if (
        abiSource &&
        Array.isArray(abiSource) &&
        abiSource.length > 0 &&
        typeof abiSource[0] === "object" &&
        abiSource[0] !== null &&
        !Array.isArray(abiSource[0])
      ) {
        // 如果提供了函数签名，直接使用完整 ABI（viem 会自动处理重载）
        if (options.functionSignature) {
          parsedAbi = asViemAbi(abiSource);
        } else {
          // 尝试根据参数数量匹配函数重载
          const argsCount = options.args?.length || 0;
          const matchedFunction = findMatchingFunction(
            abiSource as Abi | Array<Record<string, unknown>>,
            options.functionName,
            argsCount,
            false, // callContract 使用非 view 函数（payable/nonpayable）
          );

          if (matchedFunction) {
            parsedAbi = asViemAbi([matchedFunction]);
          } else {
            parsedAbi = asViemAbi(abiSource);
          }
        }
      } // 如果提供了字符串数组格式的 ABI
      else if (
        abiSource &&
        Array.isArray(abiSource) &&
        abiSource.length > 0 &&
        typeof abiSource[0] === "string"
      ) {
        // 字符串数组格式的 ABI
        parsedAbi = parseAbi(abiSource as string[]);
      } // 如果提供了函数签名，使用它
      else if (options.functionSignature) {
        parsedAbi = parseAbi(
          [`function ${options.functionSignature}`] as readonly string[],
        );
      } // 否则根据参数自动推断类型
      else {
        const paramTypes = options.args?.map((arg) => this.inferArgType(arg)) ||
          [];
        parsedAbi = parseAbi([
          `function ${options.functionName}(${paramTypes.join(",")})`,
        ]);
      }

      // 确保私钥有 0x 前缀
      const formattedPrivateKey = this.config.privateKey.startsWith("0x")
        ? this.config.privateKey
        : ("0x" + this.config.privateKey);
      // 使用私钥创建账户
      const account = privateKeyToAccount(formattedPrivateKey as Hex);
      const client = this.getPublicClient();

      // 获取链 ID（用于 EIP-155 签名）
      const chainId = await client.getChainId();

      // 地址与 args 中的地址统一格式化为校验和
      const formattedAddress = getAddress(contractAddress) as Address;
      const formattedArgs = formatAddressArgs(options.args) ?? options.args;

      // 编码函数调用数据
      const data = encodeFunctionData({
        abi: parsedAbi,
        functionName: options.functionName,
        args: formattedArgs as readonly unknown[] | undefined,
      });

      // 获取 gas 价格（如果未提供）
      let gasPrice: bigint | undefined;
      let maxFeePerGas: bigint | undefined;
      let maxPriorityFeePerGas: bigint | undefined;

      try {
        const feeData = await this.getFeeData();
        if (feeData.maxFeePerGas) {
          // 使用 EIP-1559
          maxFeePerGas = BigInt(feeData.maxFeePerGas);
          maxPriorityFeePerGas = feeData.maxPriorityFeePerGas
            ? BigInt(feeData.maxPriorityFeePerGas)
            : undefined;
        } else if (feeData.gasPrice) {
          // 使用 Legacy
          gasPrice = BigInt(feeData.gasPrice);
        }
      } catch (error) {
        // 如果获取失败，使用默认值
        console.warn(
          $tr("warnings.getGasPriceFallback", {
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }

      // 估算 gas（如果未提供）
      let gasLimit: bigint;
      if (options.gasLimit) {
        gasLimit = BigInt(options.gasLimit.toString());
      } else {
        try {
          const estimatedGas = await client.estimateGas({
            to: formattedAddress,
            data: data as Hex,
            value: options.value ? BigInt(options.value.toString()) : undefined,
            account: account.address,
          });
          // 增加 20% 的缓冲
          gasLimit = (estimatedGas * BigInt(120)) / BigInt(100);
        } catch (error) {
          // 检查是否是执行 revert 错误（合约执行会失败）
          const errorMessage = getErrorMessage(error);
          const isExecutionRevert = errorMessage.includes("revert") ||
            errorMessage.includes("Execution reverted") ||
            errorMessage.includes("execution reverted");

          if (isExecutionRevert) {
            // 如果是执行 revert，直接抛出错误，不要发送交易
            // 因为交易发送后也会 revert，浪费 gas
            throw new Error(
              $tr("errors.contractExecuteWillFail", { error: errorMessage }),
            );
          }

          // 其他 Gas 估算失败（例如网络问题），使用默认值
          console.warn(
            $tr("warnings.estimateGasFallback", {
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          gasLimit = BigInt(100000); // 默认 100k gas
        }
      }

      // 构建交易对象
      const transaction: any = {
        to: formattedAddress,
        data: data as Hex,
        value: options.value ? BigInt(options.value.toString()) : undefined,
        gas: gasLimit,
        chainId,
      };

      // 添加 gas 价格信息
      if (maxFeePerGas) {
        transaction.maxFeePerGas = maxFeePerGas;
        if (maxPriorityFeePerGas) {
          transaction.maxPriorityFeePerGas = maxPriorityFeePerGas;
        }
      } else if (gasPrice) {
        transaction.gasPrice = gasPrice;
      }

      const hash = await dispatchNonce(
        account.address,
        () => this.pendingNonce(account.address),
        async (nonce) => {
          const signedTransaction = await account.signTransaction({
            ...transaction,
            nonce,
          });
          return await client.sendRawTransaction({
            serializedTransaction: signedTransaction,
          });
        },
      );

      // 如果不需要等待确认，直接返回交易哈希
      if (!waitForConfirmation) {
        return hash;
      }

      // 等待交易确认并检查状态
      const publicClient = this.getPublicClient();
      try {
        await publicClient.waitForTransactionReceipt({
          hash: hash as Hash,
          confirmations: 1,
        });

        // 直接调用 getTransactionReceipt 获取格式化的收据
        return await this.getTransactionReceipt(hash);
      } catch (receiptError) {
        return {
          success: false,
          error: "交易确认失败",
          message: getErrorMessage(receiptError),
        } as ExtendedTransactionReceipt;
      }
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      if (
        // 这里不能写 i18n 翻译
        errorMessage.includes("User rejected") ||
        errorMessage.includes("user rejected") ||
        errorMessage.includes("用户取消") ||
        errorMessage.includes("用户拒绝")
      ) {
        throw new Error($tr("errors.transactionCancelled"));
      }
      throw new Error(
        $tr("errors.callContractFailed", { error: errorMessage }),
      );
    }
  }

  /**
   * 推断参数类型（根据参数值自动推断）
   * @param arg 参数值
   * @returns Solidity 类型
   */
  private inferArgType(arg: unknown): string {
    if (typeof arg === "string") {
      // 检查是否是地址格式（0x 开头，42 字符）
      if (arg.startsWith("0x") && arg.length === 42) {
        return "address";
      }
      // 检查是否是十六进制数字
      if (arg.startsWith("0x")) {
        return "uint256";
      }
      // 其他字符串可能是 bytes 或 string
      return "string";
    }
    if (typeof arg === "number" || typeof arg === "bigint") {
      return "uint256";
    }
    if (typeof arg === "boolean") {
      return "bool";
    }
    // 默认返回 uint256
    return "uint256";
  }

  /**
   * 从 ABI 中获取函数的返回值名称列表
   * @param abi ABI 数组
   * @param functionName 函数名
   * @returns 返回值名称数组，如果没有找到则返回 null
   */
  private getOutputNamesFromAbi(
    abi: Abi,
    functionName: string,
  ): string[] | null {
    // 遍历 ABI 查找匹配的函数
    for (const item of abi) {
      if (
        item.type === "function" &&
        item.name === functionName &&
        item.outputs &&
        item.outputs.length > 0
      ) {
        // 提取所有返回值的名称
        return item.outputs.map((output) => output.name || "");
      }
    }
    return null;
  }

  /**
   * 读取合约数据（只读操作）
   * @param options 合约读取选项
   * @returns 函数返回值
   */
  async readContract(options: ContractReadOptions): Promise<unknown> {
    const client = this.getPublicClient();
    // 从配置或选项中获取合约地址（在 try 块外定义，以便在 catch 中使用）
    const contractAddress = options.address || this.config.address;
    if (!contractAddress) {
      throw new Error($tr("errors.contractAddressRequired"));
    }

    try {
      let parsedAbi: Abi;

      // 优先使用 options.abi，如果没有则使用配置中的 abi
      const abiSource = options.abi || this.config.abi;

      // 如果提供了完整 ABI JSON 对象数组，尝试匹配函数重载
      if (
        abiSource &&
        Array.isArray(abiSource) &&
        abiSource.length > 0 &&
        typeof abiSource[0] === "object" &&
        abiSource[0] !== null &&
        !Array.isArray(abiSource[0])
      ) {
        // 如果提供了函数签名，直接使用完整 ABI（viem 会自动处理重载）
        if (options.functionSignature) {
          parsedAbi = asViemAbi(abiSource);
        } else {
          // 尝试根据参数数量匹配函数重载
          const argsCount = options.args?.length || 0;
          const matchedFunction = findMatchingFunction(
            abiSource as Abi | Array<Record<string, unknown>>,
            options.functionName,
            argsCount,
            true, // readContract 使用 view 函数
          );

          if (matchedFunction) {
            parsedAbi = asViemAbi([matchedFunction]);
          } else {
            parsedAbi = asViemAbi(abiSource);
          }
        }
      } // 如果提供了 returnType 且是 tuple 类型，构建 ABI
      else if (options.returnType && options.returnType.startsWith("tuple")) {
        const paramTypes = options.args?.map((arg) => this.inferArgType(arg)) ||
          [];
        const functionSignature = options.functionSignature ||
          `${options.functionName}(${paramTypes.join(",")})`;
        const returnType = options.returnType;
        parsedAbi = parseAbi(
          [
            `function ${functionSignature} view returns (${returnType})`,
          ] as readonly string[],
        );
      } // 其他情况：使用字符串格式的 ABI
      else {
        // 如果提供了函数签名，使用它
        if (options.functionSignature) {
          const returnType = options.returnType || "uint256";
          parsedAbi = parseAbi(
            [
              `function ${options.functionSignature} view returns (${returnType})`,
            ] as readonly string[],
          );
        } // 否则根据参数自动推断类型
        else {
          const paramTypes = options.args?.map((arg) =>
            this.inferArgType(arg)
          ) ||
            [];
          // 如果没有指定返回类型，默认使用 uint256
          // 注意：如果返回的是 tuple（结构体），必须通过 returnType 或 abi 指定
          const returnType = options.returnType || "uint256";
          parsedAbi = parseAbi(
            [
              `function ${options.functionName}(${
                paramTypes.join(",")
              }) view returns (${returnType})`,
            ] as readonly string[],
          );
        }
      }

      // 使用 viem 的 readContract（地址与 args 中的地址统一格式化为校验和）
      const formattedAddress = getAddress(contractAddress) as Address;
      const formattedArgs = formatAddressArgs(options.args) ?? options.args;
      const result = await client.readContract({
        address: formattedAddress,
        abi: parsedAbi,
        functionName: options.functionName,
        args: (formattedArgs ?? undefined) as readonly unknown[] | undefined,
        account: options.from as Address | undefined,
      });

      // 如果启用了 returnJson（默认 true）且结果是数组，尝试转换为命名对象
      if (options.returnJson !== false && Array.isArray(result)) {
        // 从 ABI 中查找函数的返回值名称
        const outputNames = this.getOutputNamesFromAbi(
          parsedAbi,
          options.functionName,
        );

        // 如果找到了返回值名称，转换为对象
        if (outputNames && outputNames.length === result.length) {
          const resultObj: Record<string, unknown> = {};
          for (let i = 0; i < outputNames.length; i++) {
            // 使用返回值名称作为键，如果没有名称则使用索引
            const key = outputNames[i] || `output${i}`;
            resultObj[key] = result[i];
          }
          return resultObj;
        }
      }

      // 如果只有一个返回值，直接返回；如果有多个，返回数组
      return result;
    } catch (error: unknown) {
      const errorMessage = getErrorMessage(error);
      // 检查是否是空数据或 revert 错误
      if (
        errorMessage.includes("revert") ||
        errorMessage.includes("execution reverted") ||
        errorMessage.includes('value="0x"') ||
        errorMessage.includes("BAD_DATA")
      ) {
        throw new Error(
          $tr("errors.readContractRevertReasons", {
            contractAddress,
            functionName: options.functionName,
            args: JSON.stringify(options.args),
            error: errorMessage,
          }),
        );
      }
      throw new Error(
        $tr("errors.readContractFailed", { error: errorMessage }),
      );
    }
  }

  /**
   * 获取 Gas 价格
   * @returns Gas 价格（wei）
   */
  async getGasPrice(): Promise<string> {
    const client = this.getPublicClient();
    try {
      const gasPrice = await client.getGasPrice();
      return gasPrice.toString();
    } catch (error) {
      throw new Error(
        $tr("errors.getGasPriceFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 估算 Gas 消耗
   * @param options 交易选项
   * @returns 估算的 Gas 数量
   */
  async estimateGas(options: TransactionOptions): Promise<string> {
    const client = this.getPublicClient();
    try {
      const gasEstimate = await client.estimateGas({
        to: options.to as Address,
        value: options.value ? BigInt(options.value.toString()) : undefined,
        data: options.data as Hex | undefined,
        account: options.from as Address | undefined,
      });
      return gasEstimate.toString();
    } catch (error) {
      throw new Error(
        $tr("errors.estimateGasFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取区块信息
   * @param blockNumber 区块号（可选，默认最新区块）
   * @returns 区块信息
   */
  async getBlock(blockNumber?: number): Promise<unknown> {
    const client = this.getPublicClient();
    try {
      const block = await client.getBlock({
        blockNumber: blockNumber ? BigInt(blockNumber) : undefined,
      });
      return block;
    } catch (error) {
      throw new Error(
        $tr("errors.getBlockFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取交易信息
   * @param txHash 交易哈希
   * @returns 交易信息
   */
  async getTransaction(txHash: string): Promise<unknown> {
    const client = this.getPublicClient();
    try {
      const tx = await client.getTransaction({
        hash: txHash as Hash,
      });
      return tx;
    } catch (error) {
      throw new Error(
        $tr("errors.getTransactionFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取交易收据（不等待，直接查询）
   * @param txHash 交易哈希
   * @returns 扩展的交易收据（包含 success、error、message 字段）
   *
   * @example
   * // 查询交易收据
   * const receipt = await web3.getTransactionReceipt('0x...');
   * if (receipt.success) {
   *   console.log('交易成功');
   * } else {
   *   console.log('交易失败:', receipt.error, receipt.message);
   * }
   */
  async getTransactionReceipt(
    txHash: string,
  ): Promise<ExtendedTransactionReceipt> {
    const client = this.getPublicClient();
    try {
      const receipt = await client.getTransactionReceipt({
        hash: txHash as Hash,
      });

      // 如果没有收据，返回失败状态
      if (!receipt) {
        return {
          success: false,
          error: "交易未确认",
          message: "交易收据未找到，可能尚未确认",
        } as ExtendedTransactionReceipt;
      }

      // 创建扩展的交易收据
      const extendedReceipt: ExtendedTransactionReceipt = {
        ...receipt,
        success: receipt.status === "success"
          ? true
          : receipt.status === "reverted"
          ? false
          : undefined,
        error: receipt.status === "reverted"
          ? "交易执行失败，已被回滚"
          : undefined,
      };

      return extendedReceipt;
    } catch (error) {
      // 如果交易未找到或未确认，返回失败状态
      const errorMessage = error instanceof Error
        ? error.message
        : String(error);
      if (
        errorMessage.includes("could not be found") ||
        errorMessage.includes("not found") ||
        errorMessage.includes("Transaction receipt with hash")
      ) {
        return {
          success: false,
          error: "交易未找到",
          message: errorMessage,
        } as ExtendedTransactionReceipt;
      }
      // 其他错误也返回失败状态
      return {
        success: false,
        error: "获取交易收据失败",
        message: errorMessage,
      } as ExtendedTransactionReceipt;
    }
  }

  // ==================== 事件监听方法 ====================

  /**
   * 监听新区块
   * @param callback 回调函数，接收区块号和区块信息
   * @returns 取消监听的函数
   */
  onBlock(callback: BlockListener): () => void {
    this.blockListeners.add(callback);

    // 如果还没有启动监听，则启动
    if (!this.blockListenerStarted) {
      this.startBlockListener();
    }

    // 返回取消监听的函数
    return () => {
      this.blockListeners.delete(callback);
      // 如果没有监听器了，停止监听
      if (this.blockListeners.size === 0) {
        this.stopBlockListener();
      }
    };
  }

  /**
   * 启动区块监听
   */
  private startBlockListener(): void {
    if (this.blockListenerStarted) {
      return;
    }

    this.blockListenerStarted = true;
    this.blockReconnectAttempts = 0;
    // 使用 WebSocket client 进行区块监听，提供实时推送
    const client = this.getWsClient();

    try {
      // 使用 viem 的 watchBlocks 监听新区块
      this.blockWatchUnsubscribe = client.watchBlocks({
        onBlock: async (block) => {
          try {
            // 重置重连计数（成功接收到区块）
            this.blockReconnectAttempts = 0;
            const blockNumber = Number(block.number);
            // 调用所有监听器
            for (const listener of this.blockListeners) {
              try {
                await Promise.resolve(listener(blockNumber, block));
              } catch (error) {
                console.error(
                  $tr("warnings.blockListenerError", {
                    error: error instanceof Error
                      ? error.message
                      : String(error),
                  }),
                );
              }
            }
          } catch (error) {
            console.error(
              $tr("warnings.processBlockFailed", {
                error: error instanceof Error ? error.message : String(error),
              }),
            );
            // 如果处理区块失败，可能是连接问题，触发重连
            this.handleBlockListenerError();
          }
        },
        onError: (error) => {
          console.error(
            $tr("warnings.blockListenError", {
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          this.handleBlockListenerError();
        },
      });
    } catch (error) {
      console.error(
        $tr("warnings.startBlockListenFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      this.blockListenerStarted = false;
      this.scheduleBlockReconnect();
    }
  }

  /**
   * 停止区块监听
   */
  private stopBlockListener(): void {
    if (!this.blockListenerStarted) {
      return;
    }

    // 清除重连定时器
    if (this.blockReconnectTimer) {
      clearTimeout(this.blockReconnectTimer);
      this.blockReconnectTimer = undefined;
    }

    try {
      // 取消 viem watch
      if (this.blockWatchUnsubscribe) {
        this.blockWatchUnsubscribe();
        this.blockWatchUnsubscribe = undefined;
      }
      this.blockListenerStarted = false;
      this.blockReconnectAttempts = 0;
    } catch (error) {
      console.error(
        $tr("warnings.stopBlockListenFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 取消所有区块监听
   */
  offBlock(): void {
    this.blockListeners.clear();
    this.stopBlockListener();
  }

  /**
   * 处理区块监听错误并安排重连
   */
  private handleBlockListenerError(): void {
    if (this.blockReconnectAttempts >= this.maxReconnectAttempts) {
      console.error(
        $tr("warnings.blockReconnectMaxReached", {
          max: String(this.maxReconnectAttempts),
        }),
      );
      return;
    }

    this.blockListenerStarted = false;
    this.scheduleBlockReconnect();
  }

  /**
   * 安排区块监听重连
   */
  private scheduleBlockReconnect(): void {
    // 清除之前的重连定时器
    if (this.blockReconnectTimer) {
      clearTimeout(this.blockReconnectTimer);
    }

    // 如果已经没有监听器了，不重连
    if (this.blockListeners.size === 0) {
      return;
    }

    this.blockReconnectAttempts++;
    const delay = this.reconnectDelay * this.blockReconnectAttempts; // 指数退避

    this.blockReconnectTimer = setTimeout(() => {
      try {
        // 重置 publicClient，强制重新创建连接
        this.publicClient = null;
        this.startBlockListener();
      } catch (error) {
        console.error(
          $tr("warnings.blockReconnectFailed", {
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        this.scheduleBlockReconnect();
      }
    }, delay);
  }

  /**
   * 监听交易
   * @param callback 回调函数，接收交易哈希和交易信息
   * @returns 取消监听的函数
   */
  onTransaction(callback: TransactionListener): () => void {
    this.transactionListeners.add(callback);

    // 如果还没有启动监听，则启动
    if (!this.transactionListenerStarted) {
      this.startTransactionListener();
    }

    // 返回取消监听的函数
    return () => {
      this.transactionListeners.delete(callback);
      // 如果没有监听器了，停止监听
      if (this.transactionListeners.size === 0) {
        this.stopTransactionListener();
      }
    };
  }

  /**
   * 启动交易监听
   */
  private startTransactionListener(): void {
    if (this.transactionListenerStarted) {
      return;
    }

    this.transactionListenerStarted = true;
    this.transactionReconnectAttempts = 0;
    // 使用 WebSocket client 进行交易监听，提供实时推送
    const client = this.getWsClient();

    try {
      // 使用 viem 的 watchPendingTransactions 监听待处理交易
      this.transactionWatchUnsubscribe = client.watchPendingTransactions({
        onTransactions: async (txHashes) => {
          try {
            // 重置重连计数（成功接收到交易）
            this.transactionReconnectAttempts = 0;
            // 获取每个交易的详细信息
            for (const txHash of txHashes) {
              try {
                const tx = await client.getTransaction({ hash: txHash });
                // 调用所有监听器
                for (const listener of this.transactionListeners) {
                  try {
                    await Promise.resolve(listener(txHash, tx));
                  } catch (error) {
                    console.error(
                      $tr("warnings.transactionListenerError", {
                        error: error instanceof Error
                          ? error.message
                          : String(error),
                      }),
                    );
                  }
                }
              } catch (error) {
                console.error(
                  $tr("warnings.getTransactionInfoFailed", {
                    error: error instanceof Error
                      ? error.message
                      : String(error),
                  }),
                );
              }
            }
          } catch (error) {
            console.error(
              $tr("warnings.processTransactionFailed", {
                error: error instanceof Error ? error.message : String(error),
              }),
            );
            // 如果处理交易失败，可能是连接问题，触发重连
            this.handleTransactionListenerError();
          }
        },
        onError: (error) => {
          console.error(
            $tr("warnings.transactionListenError", {
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          this.handleTransactionListenerError();
        },
      });
    } catch (error) {
      console.error(
        $tr("warnings.startTransactionListenFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      this.transactionListenerStarted = false;
      this.scheduleTransactionReconnect();
    }
  }

  /**
   * 处理交易监听错误并安排重连
   */
  private handleTransactionListenerError(): void {
    if (this.transactionReconnectAttempts >= this.maxReconnectAttempts) {
      console.error(
        $tr("warnings.transactionReconnectMaxReached", {
          max: String(this.maxReconnectAttempts),
        }),
      );
      return;
    }

    this.transactionListenerStarted = false;
    this.scheduleTransactionReconnect();
  }

  /**
   * 安排交易监听重连
   */
  private scheduleTransactionReconnect(): void {
    // 清除之前的重连定时器
    if (this.transactionReconnectTimer) {
      clearTimeout(this.transactionReconnectTimer);
    }

    // 如果已经没有监听器了，不重连
    if (this.transactionListeners.size === 0) {
      return;
    }

    this.transactionReconnectAttempts++;
    const delay = this.reconnectDelay * this.transactionReconnectAttempts; // 指数退避

    this.transactionReconnectTimer = setTimeout(() => {
      try {
        // 重置 publicClient，强制重新创建连接
        this.publicClient = null;
        this.startTransactionListener();
      } catch (error) {
        console.error(
          $tr("warnings.transactionReconnectFailed", {
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        this.scheduleTransactionReconnect();
      }
    }, delay);
  }

  /**
   * 停止交易监听
   */
  private stopTransactionListener(): void {
    if (!this.transactionListenerStarted) {
      return;
    }

    // 清除重连定时器
    if (this.transactionReconnectTimer) {
      clearTimeout(this.transactionReconnectTimer);
      this.transactionReconnectTimer = undefined;
    }

    try {
      // 取消 viem watch
      if (this.transactionWatchUnsubscribe) {
        this.transactionWatchUnsubscribe();
        this.transactionWatchUnsubscribe = undefined;
      }
      this.transactionListenerStarted = false;
      this.transactionReconnectAttempts = 0;
    } catch (error) {
      console.error(
        $tr("warnings.stopTransactionListenFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 取消所有交易监听
   */
  offTransaction(): void {
    this.transactionListeners.clear();
    this.stopTransactionListener();
  }

  /**
   * 监听合约事件
   * @param contractAddress 合约地址
   * @param eventName 事件名称（如 'Transfer'）
   * @param callback 回调函数，接收事件数据
   * @param options 监听选项
   * @param options.abi 合约 ABI（可选，如果提供则使用，否则使用默认 ABI）
   * @param options.fromBlock 起始区块号（可选，如果指定则先扫描历史事件，然后继续监听新事件）
   * @param options.toBlock 结束区块号（可选，仅在 fromBlock 指定时有效，用于限制历史扫描范围）
   * @returns 取消监听的函数
   *
   * @example
   * // 只监听新事件（从当前区块开始）
   * const off = web3.onContractEvent("0x...", "Transfer", (event) => {
   *   console.log("新事件:", event);
   * });
   *
   * // 从指定区块开始监听（先扫描历史，然后监听新事件）
   * const off = web3.onContractEvent(
   *   "0x...",
   *   "Transfer",
   *   (event) => {
   *     console.log("事件:", event);
   *   },
   *   {
   *     fromBlock: 1000, // 从区块 1000 开始
   *     abi: ["event Transfer(address indexed from, address indexed to, uint256 value)"],
   *   }
   * );
   */
  onContractEvent(
    contractAddress: string,
    eventName: string,
    callback: ContractEventListener,
    options?: {
      abi?: string[];
      fromBlock?: number;
      toBlock?: number;
    },
  ): () => void {
    const key = `${contractAddress}:${eventName}`;
    if (!this.contractEventListeners.has(key)) {
      this.contractEventListeners.set(key, new Set());
    }
    const listeners = this.contractEventListeners.get(key)!;
    listeners.add(callback);

    // 如果指定了 fromBlock，先扫描历史事件
    if (options?.fromBlock !== undefined) {
      this.scanHistoricalContractEvents(
        contractAddress,
        eventName,
        callback,
        options.fromBlock,
        options.toBlock,
        options.abi,
      ).catch((error) => {
        console.error(
          $tr("warnings.scanContractEventsFailedLog", {
            contractAddress,
            eventName,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      });
    }

    // 启动合约事件监听（监听新事件）
    this.startContractEventListener(contractAddress, eventName, options?.abi);

    // 返回取消监听的函数
    return () => {
      listeners.delete(callback);
      // 如果没有监听器了，停止监听
      if (listeners.size === 0) {
        this.stopContractEventListener(contractAddress, eventName);
        this.contractEventListeners.delete(key);
      }
    };
  }

  /**
   * 扫描历史合约事件
   * @private
   */
  private async scanHistoricalContractEvents(
    contractAddress: string,
    eventName: string,
    callback: ContractEventListener,
    fromBlock: number,
    toBlock?: number,
    abi?: string[],
  ): Promise<void> {
    try {
      const client = this.getPublicClient();
      const currentBlock = toBlock ?? await this.getBlockNumber();
      const startBlock = Math.max(fromBlock, 0);

      // 查询历史事件日志
      // 如果提供了 ABI，尝试解析事件；否则使用通用事件查询
      let logs;
      if (abi && abi.length > 0) {
        const parsedAbi = typeof abi[0] === "string"
          ? parseAbi(abi as string[])
          : (abi as unknown as Abi);
        // 尝试从 ABI 中找到对应的事件
        const eventItem = parsedAbi.find(
          (item: any) => item.type === "event" && item.name === eventName,
        );
        if (eventItem) {
          logs = await client.getLogs({
            address: contractAddress as Address,
            event: eventItem as any,
            fromBlock: BigInt(startBlock),
            toBlock: BigInt(currentBlock),
          });
        } else {
          // 如果找不到，使用通用查询
          logs = await client.getLogs({
            address: contractAddress as Address,
            fromBlock: BigInt(startBlock),
            toBlock: BigInt(currentBlock),
          });
        }
      } else {
        // 没有提供 ABI，使用通用查询
        logs = await client.getLogs({
          address: contractAddress as Address,
          fromBlock: BigInt(startBlock),
          toBlock: BigInt(currentBlock),
        });
      }

      // 按区块号和时间戳排序（从旧到新）
      logs.sort((a: any, b: any) => {
        if (a.blockNumber !== b.blockNumber) {
          return Number(a.blockNumber) - Number(b.blockNumber);
        }
        return (a.logIndex || 0) - (b.logIndex || 0);
      });

      // 调用回调函数处理每个历史事件
      for (const log of logs) {
        try {
          await Promise.resolve(callback(log));
        } catch (error) {
          console.warn(
            $tr("warnings.parseHistoryEventFailed", {
              contractAddress,
              eventName,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
      }
    } catch (error) {
      throw new Error(
        $tr("errors.scanContractEventsFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 启动合约事件监听
   */
  private startContractEventListener(
    contractAddress: string,
    eventName: string,
    abi?: string[],
  ): void {
    const key = `${contractAddress}:${eventName}`;

    // 初始化重连计数
    if (!this.contractReconnectAttempts.has(key)) {
      this.contractReconnectAttempts.set(key, 0);
    }

    try {
      // 使用 WebSocket client 进行合约事件监听，提供实时推送
      const client = this.getWsClient();

      // 构建 ABI（如果提供了则使用，否则使用默认的事件 ABI）
      const eventAbi = abi
        ? (typeof abi[0] === "string"
          ? parseAbi(abi as string[])
          : (abi as unknown as Abi))
        : parseAbi([`event ${eventName}()`] as readonly string[]);

      // 使用 viem 的 watchContractEvent 监听合约事件
      const unsubscribe = client.watchContractEvent({
        address: contractAddress as Address,
        abi: eventAbi,
        eventName: eventName,
        onLogs: async (logs) => {
          const listeners = this.contractEventListeners.get(key);
          if (listeners) {
            try {
              // 重置重连计数（成功接收到事件）
              this.contractReconnectAttempts.set(key, 0);
              // 处理每个事件日志
              for (const log of logs) {
                for (const listener of listeners) {
                  try {
                    await Promise.resolve(listener(log));
                  } catch (error) {
                    console.error(
                      $tr("warnings.contractEventListenerError", {
                        error: error instanceof Error
                          ? error.message
                          : String(error),
                      }),
                    );
                  }
                }
              }
            } catch (error) {
              console.error(
                $tr("warnings.processContractEventFailed", {
                  error: error instanceof Error ? error.message : String(error),
                }),
              );
              // 如果处理事件失败，可能是连接问题，触发重连
              this.handleContractEventListenerError(contractAddress, eventName);
            }
          }
        },
        onError: (error) => {
          console.error(
            $tr("warnings.contractEventListenError", {
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          this.handleContractEventListenerError(contractAddress, eventName);
        },
      });

      // 保存取消函数
      this.contractWatchUnsubscribes.set(key, unsubscribe);
    } catch (error) {
      console.error(
        $tr("warnings.startContractEventListenFailed", {
          contractAddress,
          eventName,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      this.scheduleContractReconnect(contractAddress, eventName, abi);
    }
  }

  /**
   * 处理合约事件监听错误并安排重连
   */
  private handleContractEventListenerError(
    contractAddress: string,
    eventName: string,
  ): void {
    const key = `${contractAddress}:${eventName}`;
    const attempts = this.contractReconnectAttempts.get(key) || 0;

    if (attempts >= this.maxReconnectAttempts) {
      console.error(
        $tr("warnings.contractEventReconnectMaxReached", {
          max: String(this.maxReconnectAttempts),
          key,
        }),
      );
      return;
    }

    this.scheduleContractReconnect(contractAddress, eventName);
  }

  /**
   * 安排合约事件监听重连
   */
  private scheduleContractReconnect(
    contractAddress: string,
    eventName: string,
    abi?: string[],
  ): void {
    const key = `${contractAddress}:${eventName}`;

    // 清除之前的重连定时器
    const existingTimer = this.contractReconnectTimers.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    // 如果已经没有监听器了，不重连
    const listeners = this.contractEventListeners.get(key);
    if (!listeners || listeners.size === 0) {
      return;
    }

    const attempts = (this.contractReconnectAttempts.get(key) || 0) + 1;
    this.contractReconnectAttempts.set(key, attempts);
    const delay = this.reconnectDelay * attempts; // 指数退避

    const timer = setTimeout(() => {
      try {
        // 重置 publicClient，强制重新创建连接
        this.publicClient = null;
        this.startContractEventListener(contractAddress, eventName, abi);
      } catch (error) {
        console.error(
          $tr("warnings.contractEventReconnectFailed", {
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        this.scheduleContractReconnect(contractAddress, eventName, abi);
      }
    }, delay);

    this.contractReconnectTimers.set(key, timer);
  }

  /**
   * 停止合约事件监听
   */
  private async stopContractEventListener(
    contractAddress: string,
    eventName: string,
  ): Promise<void> {
    const key = `${contractAddress}:${eventName}`;

    // 清除重连定时器
    const timer = this.contractReconnectTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.contractReconnectTimers.delete(key);
    }

    // 清除重连计数
    this.contractReconnectAttempts.delete(key);

    try {
      // 取消 viem watch（这会关闭 WebSocket 订阅）
      const unsubscribe = this.contractWatchUnsubscribes.get(key);
      if (unsubscribe) {
        unsubscribe();
        this.contractWatchUnsubscribes.delete(key);
        // 等待一小段时间，确保 unsubscribe 完全执行
        // 注意：viem 的 unsubscribe 可能是异步的，但返回的是同步函数
        // 这里给一些时间让内部清理完成
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    } catch (error) {
      console.error(
        $tr("warnings.stopContractEventListenFailed", {
          contractAddress,
          eventName,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 关闭所有连接（清理资源）
   * 用于测试或应用关闭时清理资源
   * @param waitForCleanup 是否等待资源完全清理（默认 false，用于测试环境）
   */
  async destroy(waitForCleanup: boolean = false): Promise<void> {
    // 防止重复销毁
    if (this.isDestroying) {
      return;
    }
    this.isDestroying = true;

    // 停止所有事件监听
    this.offBlock();
    this.offTransaction();

    // 停止所有合约事件监听（异步等待所有监听器停止完成）
    const stopPromises: Promise<void>[] = [];
    for (const key of this.contractEventListeners.keys()) {
      const [contractAddress, eventName] = key.split(":");
      stopPromises.push(
        this.stopContractEventListener(contractAddress, eventName),
      );
    }
    // 等待所有监听器停止完成
    if (waitForCleanup) {
      await Promise.all(stopPromises);
    }
    this.contractEventListeners.clear();

    // 清理所有重连定时器
    if (this.blockReconnectTimer) {
      clearTimeout(this.blockReconnectTimer);
      this.blockReconnectTimer = undefined;
    }
    if (this.transactionReconnectTimer) {
      clearTimeout(this.transactionReconnectTimer);
      this.transactionReconnectTimer = undefined;
    }
    for (const timer of this.contractReconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.contractReconnectTimers.clear();

    // 主动关闭 WebSocket 连接
    if (this.wsClient) {
      try {
        // viem 的 webSocket transport 提供了 getSocket() 方法来获取底层 WebSocket 连接
        const client = this.wsClient as any;
        const transport = client.transport || client._transport;
        if (transport && typeof transport.getSocket === "function") {
          const socket = transport.getSocket();
          if (socket && typeof socket.close === "function") {
            // 检查连接状态，只有在未关闭时才关闭
            if (socket.readyState !== 3) { // WebSocket.CLOSED = 3
              socket.close(1000, "正常关闭");

              // 如果需要在测试环境中等待，等待连接完全关闭
              if (waitForCleanup) {
                // 等待 WebSocket 连接状态变为 CLOSED（最多等待 1 秒）
                const maxWait = 1000;
                const startTime = Date.now();
                while (
                  socket.readyState !== 3 && (Date.now() - startTime) < maxWait
                ) {
                  await new Promise((resolve) => setTimeout(resolve, 10));
                }
              }
            }
          }
        }
      } catch (_error) {
        // 忽略关闭时的错误（连接可能已经关闭）
        // console.warn("[Web3Client] 关闭 WebSocket 连接时出错:", error);
      }
    }

    // 清理 transport 引用
    if (this.wsTransport) {
      this.wsTransport = null;
    }

    // 清理 WebSocket 客户端（viem 会自动处理连接关闭）
    // 注意：viem 的 unsubscribe 函数会关闭 WebSocket 连接
    this.wsClient = null;
    this.publicClient = null;
    this.walletClient = null;

    // 如果需要在测试环境中等待，给一些时间让所有异步操作完成
    if (waitForCleanup) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  /**
   * 取消合约事件监听
   * @param contractAddress 合约地址
   * @param eventName 事件名称（可选，如果不提供则取消该合约的所有事件监听）
   */
  offContractEvent(contractAddress: string, eventName?: string): void {
    if (eventName) {
      const key = `${contractAddress}:${eventName}`;
      this.contractEventListeners.delete(key);
      this.stopContractEventListener(contractAddress, eventName);
    } else {
      // 取消该合约的所有事件监听
      for (const [key, listeners] of this.contractEventListeners.entries()) {
        if (key.startsWith(`${contractAddress}:`)) {
          const eventName = key.split(":")[1];
          this.stopContractEventListener(contractAddress, eventName);
          listeners.clear();
          this.contractEventListeners.delete(key);
        }
      }
    }
  }

  /**
   * 设置重连配置
   * @param delay 重连延迟（毫秒，默认 3000）
   * @param maxAttempts 最大重连次数（默认 10）
   */
  setReconnectConfig(delay?: number, maxAttempts?: number): void {
    if (delay !== undefined) {
      this.reconnectDelay = delay;
    }
    if (maxAttempts !== undefined) {
      this.maxReconnectAttempts = maxAttempts;
    }
  }

  // ==================== 其他常用方法 ====================

  /**
   * 获取当前区块号
   * @returns 当前区块号
   */
  async getBlockNumber(): Promise<number> {
    const client = this.getPublicClient();
    try {
      const blockNumber = await client.getBlockNumber();
      return Number(blockNumber);
    } catch (error) {
      throw new Error(
        $tr("errors.getBlockNumberFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取网络信息
   * @returns 网络信息（包含 chainId、name 等）
   */
  async getNetwork(): Promise<{ chainId: number; name: string }> {
    const client = this.getPublicClient();
    try {
      // viem 的 getChainId 返回链 ID
      const chainId = await client.getChainId();

      // 尝试获取链名称（如果 chain 配置可用）
      let name = `chain-${chainId}`;
      if (this.chain) {
        name = this.chain.name;
      } else {
        // 尝试从客户端获取链信息
        try {
          const chain = (client as ClientWithOptionalChain).chain;
          if (chain && chain.name) {
            name = chain.name;
            this.chain = chain;
          }
        } catch {
          // 如果无法获取链名称，使用默认格式
        }
      }

      return {
        chainId: Number(chainId),
        name,
      };
    } catch (error) {
      const errorMessage = error instanceof Error
        ? error.message
        : String(error);
      throw new Error(
        $tr("errors.getNetworkInfoFailed", { error: errorMessage }),
      );
    }
  }

  /**
   * 获取链 ID
   * @returns 链 ID
   */
  async getChainId(): Promise<number> {
    const network = await this.getNetwork();
    return network.chainId;
  }

  /**
   * 签名消息（服务端版本，使用私钥）
   * @param message 要签名的消息
   * @param privateKey 私钥（可选，如果未提供则使用配置中的 privateKey）
   * @returns 签名结果
   */
  async signMessage(message: string, privateKey?: string): Promise<string> {
    const key = privateKey || this.config.privateKey;
    if (!key) {
      throw new Error($tr("errors.privateKeyRequired"));
    }

    try {
      // 确保私钥有 0x 前缀
      const formattedKey = key.startsWith("0x") ? key : ("0x" + key);
      // 使用 viem 的 privateKeyToAccount 创建账户
      const account = privateKeyToAccount(formattedKey as Hex);

      // 使用账户签名消息
      const signature = await account.signMessage({ message });
      return signature;
    } catch (error) {
      throw new Error(
        $tr("errors.signMessageFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 验证消息签名
   * @param message 原始消息
   * @param signature 签名
   * @param address 签名者地址
   * @returns 是否验证通过
   */
  async verifyMessage(
    message: string,
    signature: string,
    address: string,
  ): Promise<boolean> {
    try {
      const isValid = await viemVerifyMessage({
        address: address as Address,
        message,
        signature: signature as Hex,
      });
      return isValid;
    } catch (error) {
      throw new Error(
        $tr("errors.verifySignatureFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取 Gas 限制
   * @param blockNumber 区块号（可选，默认最新区块）
   * @returns Gas 限制
   */
  async getGasLimit(blockNumber?: number): Promise<string> {
    const client = this.getPublicClient();
    try {
      const block = await client.getBlock({
        blockNumber: blockNumber ? BigInt(blockNumber) : undefined,
      });
      return block.gasLimit.toString();
    } catch (error) {
      throw new Error(
        $tr("errors.getBlockGasLimitFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取费用数据（EIP-1559）
   * @returns 费用数据（包含 gasPrice、maxFeePerGas、maxPriorityFeePerGas）
   */
  async getFeeData(): Promise<{
    gasPrice: string | null;
    maxFeePerGas: string | null;
    maxPriorityFeePerGas: string | null;
  }> {
    const client = this.getPublicClient();
    try {
      // viem 使用 estimateFeesPerGas 获取 EIP-1559 费用
      const fees = await client.estimateFeesPerGas();
      return {
        gasPrice: fees.gasPrice ? String(fees.gasPrice) : null,
        maxFeePerGas: fees.maxFeePerGas ? String(fees.maxFeePerGas) : null,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas
          ? String(fees.maxPriorityFeePerGas)
          : null,
      };
    } catch (error) {
      throw new Error(
        $tr("errors.getFeeDataFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 批量获取账户余额
   * @param addresses 地址数组
   * @returns 余额数组（wei，字符串格式）
   */
  async getBalances(addresses: string[]): Promise<string[]> {
    const client = this.getPublicClient();
    try {
      const balances = await Promise.all(
        addresses.map((address) =>
          client.getBalance({ address: address as Address })
        ),
      );
      return balances.map((balance) => balance.toString());
    } catch (error) {
      throw new Error(
        $tr("errors.getBalancesFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取区块中的交易
   * @param blockNumber 区块号
   * @param includeTransactions 是否包含完整交易信息（默认 false，只返回交易哈希）
   * @returns 交易数组
   */
  async getBlockTransactions(
    blockNumber: number,
    includeTransactions: boolean = false,
  ): Promise<unknown[]> {
    const client = this.getPublicClient();
    try {
      const block = await client.getBlock({
        blockNumber: BigInt(blockNumber),
        includeTransactions,
      });
      return block.transactions || [];
    } catch (error) {
      throw new Error(
        $tr("errors.getBlockTransactionsFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 获取地址的交易历史（通过区块扫描）
   * @param address 地址
   * @param fromBlock 起始区块号（可选）
   * @param toBlock 结束区块号（可选，默认最新区块）
   * @param options 可选配置，如 batchSize（默认 50，遇 RPC 限流可调小）
   * @returns 交易数组
   */
  async getAddressTransactions(
    address: string,
    fromBlock?: number,
    toBlock?: number,
    options?: { batchSize?: number },
  ): Promise<unknown[]> {
    const client = this.getPublicClient();
    try {
      const currentBlock = toBlock ?? await this.getBlockNumber();
      const startBlock = fromBlock ?? Math.max(0, currentBlock - 1000); // 默认查询最近 1000 个区块
      const addressLower = address.toLowerCase();
      const batchSize = options?.batchSize ?? 50;

      // 方法1：查询该地址作为 from 或 to 的交易（通过扫描区块）
      // 方法2：查询该地址相关的所有日志（包括事件日志中的 from/to）
      const transactions: unknown[] = [];
      const txHashes = new Set<string>();

      // 方法1：扫描区块，查找该地址作为 from 或 to 的交易
      // 使用可配置的批次大小，避免并发过多导致超时或 RPC 限流
      for (
        let blockNum = startBlock;
        blockNum <= currentBlock;
        blockNum += batchSize
      ) {
        const endBlock = Math.min(blockNum + batchSize - 1, currentBlock);
        const blockPromises: Promise<void>[] = [];

        for (let i = blockNum; i <= endBlock; i++) {
          blockPromises.push(
            (async () => {
              try {
                // 直接获取区块，不添加超时控制（避免创建过多定时器）
                // 如果单个区块查询失败，会被 catch 捕获并继续扫描下一个区块
                const block = await client.getBlock({
                  blockNumber: BigInt(i),
                  includeTransactions: true,
                });

                if (block.transactions && Array.isArray(block.transactions)) {
                  for (const tx of block.transactions) {
                    const txObj = tx as any;
                    const txHash = txObj.hash;
                    if (
                      txHash &&
                      !txHashes.has(txHash) &&
                      (txObj.from?.toLowerCase() === addressLower ||
                        txObj.to?.toLowerCase() === addressLower)
                    ) {
                      txHashes.add(txHash);
                      transactions.push(txObj);
                    }
                  }
                }
              } catch (error) {
                // 忽略单个区块的错误，继续扫描
                console.warn(
                  $tr("warnings.scanBlockFailed", {
                    index: String(i),
                    error: error instanceof Error
                      ? error.message
                      : String(error),
                  }),
                );
              }
            })(),
          );
        }

        await Promise.all(blockPromises);
      }

      // 方法2：查询该地址相关的所有日志（包括事件日志）
      // 注意：这里查询所有日志，然后过滤出包含该地址的日志
      try {
        // 查询所有日志（不指定 address，因为我们要查找事件中的 from/to）
        // 但这样会查询太多日志，效率较低
        // 更好的方法是查询已知合约的事件日志，然后过滤
        // 这里先跳过，因为需要知道哪些合约可能包含该地址的事件
      } catch (error) {
        // 日志查询失败不影响主要结果
        console.warn(
          $tr("warnings.queryAddressLogsFailed", {
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }

      // 按区块号和时间戳排序（从新到旧）
      transactions.sort((a: any, b: any) => {
        const blockA = a.blockNumber || 0;
        const blockB = b.blockNumber || 0;
        return Number(blockB) - Number(blockA);
      });

      return transactions;
    } catch (error) {
      throw new Error(
        $tr("errors.getAddressTransactionHistoryFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 扫描合约指定方法的交易信息
   * @param contractAddress 合约地址
   * @param functionSignature 函数签名（如 'register(address,string)'）
   * @param options 扫描选项
   * @returns 交易信息数组和总数
   *
   * @example
   * // 扫描 register 方法的所有调用
   * const result = await web3.scanContractMethodTransactions(
   *   "0x...",
   *   "register(address,string)",
   *   {
   *     fromBlock: 1000,
   *     toBlock: 2000,
   *   }
   * );
   * // result: { transactions: [...], total: 100 }
   */
  async scanContractMethodTransactions(
    contractAddress: string,
    functionSignature: string,
    options: {
      fromBlock?: number;
      toBlock?: number;
      abi?: string[]; // 可选：完整 ABI，用于解析参数
      batchSize?: number; // 可选：区块扫描批次大小，默认 50，遇 RPC 限流可调小
    } = {},
  ): Promise<{
    transactions: Array<{
      hash: string;
      from: string;
      to: string;
      blockNumber: number;
      blockHash: string;
      timestamp?: number;
      gasUsed?: string;
      gasPrice?: string;
      value: string;
      data: string;
      args?: unknown[]; // 解析后的函数参数
      receipt?: unknown; // 交易收据（可选）
    }>;
    total: number;
  }> {
    const client = this.getPublicClient();
    try {
      // 获取函数选择器（内联实现：计算函数签名的 Keccak-256 哈希的前 4 字节）
      const hash = viemKeccak256(functionSignature as Hex);
      const functionSelector = hash.slice(0, 10); // 前 4 字节（8 个十六进制字符 + 0x）
      const selectorLower = functionSelector.toLowerCase();

      // 设置默认值
      const currentBlock = options.toBlock ?? await this.getBlockNumber();
      const startBlock = options.fromBlock ?? Math.max(0, currentBlock - 10000); // 默认查询最近 10000 个区块

      // 扫描区块范围
      const allTransactions: Array<{
        hash: string;
        from: string;
        to: string;
        blockNumber: number;
        blockHash: string;
        timestamp?: number;
        gasUsed?: string;
        gasPrice?: string;
        value: string;
        data: string;
        args?: unknown[];
        receipt?: unknown;
      }> = [];

      // 批量扫描区块，batchSize 可配置（默认 50），遇 RPC 限流可调小
      const batchSize = options.batchSize ?? 50;
      for (
        let blockNum = startBlock;
        blockNum <= currentBlock;
        blockNum += batchSize
      ) {
        const endBlock = Math.min(blockNum + batchSize - 1, currentBlock);
        const blockPromises: Promise<void>[] = [];

        for (let i = blockNum; i <= endBlock; i++) {
          blockPromises.push(
            (async () => {
              try {
                // 直接获取区块，不添加超时控制（避免创建过多定时器）
                // 如果单个区块查询失败，会被 catch 捕获并继续扫描下一个区块
                const block = await client.getBlock({
                  blockNumber: BigInt(i),
                  includeTransactions: true,
                });

                if (block.transactions && Array.isArray(block.transactions)) {
                  for (const tx of block.transactions) {
                    const txObj = tx as any;
                    // 检查是否调用了目标合约和方法
                    // 注意：viem 返回的交易对象可能使用 'input' 或 'data' 字段
                    const txData = txObj.input || txObj.data;
                    if (
                      txObj.to &&
                      txObj.to.toLowerCase() ===
                        contractAddress.toLowerCase() &&
                      txData &&
                      txData.toLowerCase().startsWith(selectorLower)
                    ) {
                      // 解析函数参数（如果提供了 ABI）
                      let args: unknown[] | undefined;
                      if (options.abi) {
                        try {
                          const abi = typeof options.abi[0] === "string"
                            ? parseAbi(options.abi as string[])
                            : (options.abi as unknown as Abi);
                          const functionName = functionSignature.split("(")[0];
                          // 从 ABI 中找到对应的函数
                          const func = abi.find(
                            (item: any) =>
                              item.type === "function" &&
                              item.name === functionName,
                          );
                          if (func && txData) {
                            // 确保 txData 存在且是有效的 Hex 字符串
                            try {
                              const decoded = decodeFunctionData({
                                abi,
                                data: txData as Hex,
                              });
                              args = Array.from(decoded.args || []);
                            } catch (decodeError) {
                              // 解码失败，忽略参数（可能是数据格式问题）
                              console.warn(
                                $tr("warnings.decodeTxParamsFailed", {
                                  hash: txObj.hash,
                                  error: decodeError instanceof Error
                                    ? decodeError.message
                                    : String(decodeError),
                                }),
                              );
                            }
                          }
                        } catch (error) {
                          // 解析失败，忽略参数
                          console.warn(
                            $tr("warnings.parseTxParamsFailed", {
                              hash: txObj.hash,
                              error: error instanceof Error
                                ? error.message
                                : String(error),
                            }),
                          );
                        }
                      }

                      // 先收集交易信息，收据在区块扫描结束后并行批量拉取
                      allTransactions.push({
                        hash: txObj.hash,
                        from: txObj.from,
                        to: txObj.to,
                        blockNumber: i,
                        blockHash: block.hash,
                        timestamp: Number(block.timestamp),
                        gasUsed: undefined as string | undefined,
                        gasPrice: txObj.gasPrice?.toString(),
                        value: txObj.value?.toString() || "0",
                        data: txObj.data,
                        args,
                        receipt: undefined as unknown | undefined,
                      });
                    }
                  }
                }
              } catch (error) {
                // 忽略不存在的区块（本地网络可能没有那么多区块）
                const errorMessage = error instanceof Error
                  ? error.message
                  : String(error);
                if (
                  errorMessage.includes("BlockNotFoundError") ||
                  errorMessage.includes("could not be found") ||
                  errorMessage.includes("block not found")
                ) {
                  // 本地网络中，某些区块可能不存在，这是正常的，直接跳过
                  return; // 跳过这个区块的处理
                }
                // 其他错误才记录警告
                console.warn(
                  $tr("warnings.scanBlockFailed", {
                    index: String(i),
                    error: errorMessage,
                  }),
                );
              }
            })(),
          );
        }

        // 等待当前批次完成
        await Promise.all(blockPromises);
      }

      // 区块扫描结束后，并行批量拉取交易收据（替代循环内串行 await，减少总等待时间）
      const hashes = allTransactions.map((t) => t.hash);
      const receipts = await Promise.all(
        hashes.map((h) =>
          this.getTransactionReceipt(h).catch(() => null as unknown)
        ),
      );
      for (let i = 0; i < allTransactions.length; i++) {
        const r = receipts[i] as { gasUsed?: bigint } | null;
        if (r) {
          allTransactions[i].receipt = r;
          allTransactions[i].gasUsed = r.gasUsed?.toString();
        }
      }

      // 按区块号和时间戳倒序排序（最新的在前）
      allTransactions.sort((a, b) => {
        if (b.blockNumber !== a.blockNumber) {
          return b.blockNumber - a.blockNumber;
        }
        return (b.timestamp || 0) - (a.timestamp || 0);
      });

      // 返回所有交易
      const total = allTransactions.length;

      return {
        transactions: allTransactions,
        total,
      };
    } catch (error) {
      throw new Error(
        $tr("errors.scanContractMethodTransactionsFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  /**
   * 检查地址是否为合约地址
   * @param address 地址
   * @returns 是否为合约地址
   */
  /**
   * 获取合约代码
   * @param address 合约地址
   * @returns 合约代码（十六进制字符串）
   */
  async getCode(address: string): Promise<string> {
    const client = this.getPublicClient();
    try {
      const code = await client.getCode({
        address: address as Address,
      });
      return code || "0x";
    } catch (error) {
      throw new Error(
        $tr("errors.getContractCodeFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  async isContract(address: string): Promise<boolean> {
    const client = this.getPublicClient();
    try {
      const code = await client.getCode({
        address: address as Address,
      });
      return code !== undefined && code !== "0x" && code.length > 2;
    } catch (error) {
      throw new Error(
        $tr("errors.checkContractAddressFailed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
}

/**
 * 创建 Web3 客户端实例（便捷函数）
 * @param config Web3 配置选项
 * @returns Web3 客户端实例
 */
export function createWeb3Client(config: Web3Config = {}): Web3Client {
  return new Web3Client(config);
}

// ==================== Web3 工具函数 ====================
// 从 utils.ts 导入并重新导出工具函数
export {
  addHexPrefix,
  bytesToHex,
  checkAddressChecksum,
  computeContractAddress,
  decodeEventLog,
  encodeFunctionCall,
  encodeFunctionData,
  formatAddress,
  fromWei,
  generatePrivateKey,
  generateWallet,
  getAddress,
  getCode,
  getFunctionSelector,
  hashTypedData,
  hexToBytes,
  hexToNumber,
  isAddress,
  isPrivateKey,
  isTxHash,
  keccak256,
  numberToHex,
  padLeft,
  padRight,
  privateKeyToAccount,
  recoverAddress,
  recoverTypedDataAddress,
  shortenAddress,
  signTypedData,
  solidityKeccak256,
  stripHexPrefix,
  toChecksumAddress,
  toWei,
  Unit,
} from "./utils.ts";
export type { Abi, Address, Hex } from "./utils.ts";

/**
 * Web3 管理器配置选项
 */
export interface Web3ManagerOptions {
  /** 管理器名称（用于服务容器识别） */
  name?: string;
  /** 默认 Web3 配置 */
  defaultConfig?: Web3Config;
}

/**
 * Web3 管理器
 *
 * 管理多个 Web3Client 实例，支持不同的链和配置
 */
export class Web3Manager {
  /** Web3 客户端实例映射表 */
  private clients: Map<string, Web3Client> = new Map();
  /** 客户端配置映射表 */
  private configs: Map<string, Web3Config> = new Map();
  /** 默认配置 */
  private defaultConfig?: Web3Config;
  /** 服务容器实例 */
  private container?: ServiceContainer;
  /** 管理器名称 */
  private readonly managerName: string;

  /**
   * 创建 Web3 管理器实例
   * @param options 管理器配置选项
   */
  constructor(options: Web3ManagerOptions = {}) {
    this.managerName = options.name || "default";
    this.defaultConfig = options.defaultConfig;
  }

  /**
   * 获取管理器名称
   * @returns 管理器名称
   */
  getName(): string {
    return this.managerName;
  }

  /**
   * 设置服务容器
   * @param container 服务容器实例
   */
  setContainer(container: ServiceContainer): void {
    this.container = container;
  }

  /**
   * 获取服务容器
   * @returns 服务容器实例，如果未设置则返回 undefined
   */
  getContainer(): ServiceContainer | undefined {
    return this.container;
  }

  /**
   * 从服务容器创建 Web3Manager 实例
   * @param container 服务容器实例
   * @param name 管理器名称（默认 "default"）
   * @returns 关联了服务容器的 Web3Manager 实例
   */
  static fromContainer(
    container: ServiceContainer,
    name = "default",
  ): Web3Manager | undefined {
    const serviceName = `web3:${name}`;
    return container.tryGet<Web3Manager>(serviceName);
  }

  /**
   * 注册 Web3 客户端配置
   * @param name 客户端名称（如 "ethereum", "polygon", "bsc"）
   * @param config Web3 配置
   */
  registerClient(name: string, config: Web3Config): void {
    this.configs.set(name, config);
  }

  /**
   * 获取或创建 Web3 客户端
   * @param name 客户端名称
   * @returns Web3Client 实例
   * @throws {Error} 如果未注册配置且没有默认配置
   */
  getClient(name: string): Web3Client {
    let client = this.clients.get(name);
    if (!client) {
      const config = this.configs.get(name) || this.defaultConfig;
      if (!config) {
        throw new Error($tr("errors.configNotFound", { name }));
      }
      client = new Web3Client(config);
      this.clients.set(name, client);
    }
    return client;
  }

  /**
   * 检查是否存在指定名称的客户端
   * @param name 客户端名称
   * @returns 是否存在
   */
  hasClient(name: string): boolean {
    return this.clients.has(name) || this.configs.has(name);
  }

  /**
   * 移除客户端
   * @param name 客户端名称
   */
  async removeClient(name: string): Promise<void> {
    const client = this.clients.get(name);
    if (client) {
      await client.destroy();
      this.clients.delete(name);
    }
    this.configs.delete(name);
  }

  /**
   * 获取所有客户端名称
   * @returns 客户端名称数组
   */
  getClientNames(): string[] {
    const names = new Set([
      ...this.clients.keys(),
      ...this.configs.keys(),
    ]);
    return Array.from(names);
  }

  /**
   * 关闭所有客户端
   */
  async close(): Promise<void> {
    for (const client of this.clients.values()) {
      await client.destroy();
    }
    this.clients.clear();
  }
}

/**
 * 创建 Web3Manager 的工厂函数
 * 用于服务容器注册
 * @param options Web3 管理器配置选项
 * @returns Web3Manager 实例
 */
export function createWeb3Manager(
  options?: Web3ManagerOptions,
): Web3Manager {
  return new Web3Manager(options);
}
