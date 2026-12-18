/**
 * @module @dreamer/web3/utils
 *
 * @fileoverview Web3 工具函数
 *
 * 提供 Web3 相关的工具函数，如单位转换、地址处理、十六进制转换等。
 */

// 导入 viem 核心模块
import {
  type Abi,
  type Address,
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  type Hex,
  http,
  isAddress as viemIsAddress,
  keccak256 as viemKeccak256,
  parseAbi,
} from "viem";
// 导入 viem 账户模块（用于生成钱包）
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { $tr } from "./i18n.ts";

// ==================== 内部工具（供 mod / client 使用，不对外 re-export） ====================

/**
 * 从 Error 或 unknown 中提取错误信息
 * @param err 错误对象
 * @returns 错误信息字符串
 */
export function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const sendNonceNext = new Map<string, number>();
const sendNonceTail = new Map<string, Promise<void>>();

function nonceKey(address: string): string {
  return address.toLowerCase();
}

/** 同一地址的发送排队。上一笔失败后下一笔仍要继续。 */
export function lockSendNonce<T>(
  address: string,
  task: () => Promise<T>,
): Promise<T> {
  const key = nonceKey(address);
  const tail = sendNonceTail.get(key) ?? Promise.resolve();
  const run = tail.then(task);
  sendNonceTail.set(key, run.then(() => undefined, () => undefined));
  return run;
}

/**
 * 公共节点的 pending nonce 经常落后于本进程刚发出去的交易。
 * 用 max(链上值, 本进程下一笔)。
 */
export function takeSendNonce(address: string, chainNonce: number): number {
  const key = nonceKey(address);
  const held = sendNonceNext.get(key);
  const nonce = held === undefined ? chainNonce : Math.max(chainNonce, held);
  sendNonceNext.set(key, nonce + 1);
  return nonce;
}

/** 这笔没被节点收下时，把预占的 nonce 还回去。 */
export function undoSendNonce(address: string, nonce: number): void {
  const key = nonceKey(address);
  if (sendNonceNext.get(key) === nonce + 1) sendNonceNext.set(key, nonce);
}

export function rememberSendNonce(address: string, nextNonce: number): void {
  const key = nonceKey(address);
  const held = sendNonceNext.get(key);
  if (held === undefined || nextNonce > held) sendNonceNext.set(key, nextNonce);
}

/** viem 把节点原文放在 details / cause，不在 message 里。 */
export function errorText(err: unknown, depth = 0): string {
  if (depth > 5 || err == null) return "";
  if (typeof err !== "object") return String(err);
  const record = err as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof record.message === "string") parts.push(record.message);
  if (typeof record.shortMessage === "string") parts.push(record.shortMessage);
  if (typeof record.details === "string") parts.push(record.details);
  if (record.cause) parts.push(errorText(record.cause, depth + 1));
  return parts.join("\n");
}

/** 节点拒绝时给出的下一笔 nonce。没有就是别的错误。 */
export function readTooLowNonce(text: string): number | undefined {
  const matched = text.match(/next nonce\s+(\d+)/i) ??
    text.match(/expected nonce to be\s+(\d+)/i) ??
    text.match(/state:\s*(\d+)/i);
  if (!matched) return undefined;
  const value = Number(matched[1]);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * 连续发交易时分配 nonce。链上计数偏旧就沿用本进程的值。
 * 节点回 nonce too low 时，改用它给的下一笔再发，最多三次。
 */
export async function dispatchNonce<T>(
  address: string,
  readChainNonce: () => Promise<number>,
  send: (nonce: number) => Promise<T>,
): Promise<T> {
  return await lockSendNonce(address, async () => {
    let chain = await readChainNonce();
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      const nonce = takeSendNonce(address, chain);
      try {
        return await send(nonce);
      } catch (error) {
        last = error;
        const hinted = readTooLowNonce(errorText(error));
        undoSendNonce(address, nonce);
        if (hinted === undefined) throw error;
        rememberSendNonce(address, hinted);
        chain = hinted;
      }
    }
    throw last;
  });
}

/**
 * 将 ABI  shaped 的值断言为 viem 的 Abi 类型（边界处集中断言，避免业务逻辑中多处 as unknown as Abi）
 * @param v 已解析或可传给 viem 的 ABI 值（如 [matched]、abiSource、parseAbi 结果等）
 * @returns viem Abi 类型
 */
export function asViemAbi<T>(v: T): Abi {
  return v as unknown as Abi;
}

/**
 * 格式化 args 中形如以太坊地址的参数为校验和格式（viem 要求）
 * @param args 参数数组
 * @returns 格式化后的数组；若无需格式化或 args 为空，返回原数组或 undefined
 */
export function formatAddressArgs(args?: unknown[]): unknown[] | undefined {
  if (!args || args.length === 0) return args;
  return args.map((arg) => {
    if (
      typeof arg === "string" &&
      arg.startsWith("0x") &&
      arg.length === 42
    ) {
      try {
        return getAddress(arg);
      } catch {
        return arg;
      }
    }
    return arg;
  });
}

/**
 * 从 ABI 中查找匹配的函数（支持函数重载）
 * 根据函数名、参数数量、stateMutability（view/pure 或 payable/nonpayable）匹配
 * @param abi ABI 数组
 * @param functionName 函数名
 * @param argsCount 参数数量
 * @param isView 是否只读（true: view/pure；false: payable/nonpayable）
 * @returns 匹配的 ABI 项，未找到则 null
 */
export function findMatchingFunction(
  abi: Abi | Array<Record<string, unknown>>,
  functionName: string,
  argsCount: number,
  isView: boolean = true,
): unknown | null {
  if (!Array.isArray(abi)) return null;

  const matchingFunctions = abi.filter((item) => {
    if (typeof item === "object" && item !== null) {
      const abiItem = item as Record<string, unknown>;
      if (abiItem.type === "function" && abiItem.name === functionName) {
        if (isView) {
          return (
            abiItem.stateMutability === "view" ||
            abiItem.stateMutability === "pure"
          );
        }
        return (
          abiItem.stateMutability === "payable" ||
          abiItem.stateMutability === "nonpayable"
        );
      }
    }
    return false;
  }) as Array<Record<string, unknown>>;

  if (matchingFunctions.length === 0) return null;
  if (matchingFunctions.length === 1) return matchingFunctions[0];

  for (const func of matchingFunctions) {
    const inputs = func.inputs;
    if (Array.isArray(inputs)) {
      if (inputs.length === argsCount) return func;
    } else if (argsCount === 0) return func;
  }

  return matchingFunctions[0];
}

// ==================== 对外工具 ====================

/**
 * 以太坊单位枚举
 */
export enum Unit {
  wei = "wei",
  kwei = "kwei",
  mwei = "mwei",
  gwei = "gwei",
  szabo = "szabo",
  finney = "finney",
  ether = "ether",
}

/**
 * 单位转换表（相对于 wei 的倍数）
 */
const UNIT_MAP: Record<string, bigint> = {
  wei: BigInt(1),
  kwei: BigInt(1000),
  mwei: BigInt(1000000),
  gwei: BigInt(1000000000),
  szabo: BigInt(1000000000000),
  finney: BigInt(1000000000000000),
  ether: BigInt(1000000000000000000),
};

/**
 * 从 wei 转换为其他单位
 * @param value wei 值（字符串或 bigint）
 * @param unit 目标单位（默认 'ether'）
 * @returns 转换后的值（字符串）
 *
 * @example
 * fromWei('1000000000000000000', 'ether') // '1.0'
 * fromWei('1000000000', 'gwei') // '1.0'
 */
export function fromWei(
  value: string | bigint,
  unit: string = "ether",
): string {
  const weiValue = typeof value === "string" ? BigInt(value) : value;
  const unitMultiplier = UNIT_MAP[unit.toLowerCase()];

  if (!unitMultiplier) {
    throw new Error($tr("errors.unknownUnit", { unit }));
  }

  // 使用 BigInt 进行精确的整数除法
  const quotient = weiValue / unitMultiplier;
  const remainder = weiValue % unitMultiplier;

  // 如果没有余数，直接返回整数部分
  if (remainder === BigInt(0)) {
    return quotient.toString();
  }

  // 计算小数部分：将余数转换为小数
  // 例如：remainder = 500000000000000000, unitMultiplier = 1000000000000000000
  // 小数部分 = 500000000000000000 / 1000000000000000000 = 0.5
  const unitStr = unitMultiplier.toString();
  const unitDecimals = unitStr.length - 1; // 单位的小数位数（例如 ether 是 18）

  // 将余数转换为字符串并填充到单位的小数位数
  const remainderStr = remainder.toString().padStart(unitDecimals, "0");

  // 移除小数部分末尾的零
  let decimalPart = remainderStr;
  while (
    decimalPart.length > 0 && decimalPart[decimalPart.length - 1] === "0"
  ) {
    decimalPart = decimalPart.slice(0, -1);
  }

  // 如果小数部分为空，只返回整数部分
  if (decimalPart === "" || decimalPart === "0") {
    return quotient.toString();
  }

  // 返回整数部分 + 小数部分
  return `${quotient.toString()}.${decimalPart}`;
}

/**
 * 转换为 wei
 * @param value 数值（字符串或数字）
 * @param unit 源单位（默认 'ether'）
 * @returns wei 值（字符串）
 *
 * @example
 * toWei('1', 'ether') // '1000000000000000000'
 * toWei('1', 'gwei') // '1000000000'
 */
export function toWei(value: string | number, unit: string = "ether"): string {
  const unitMultiplier = UNIT_MAP[unit.toLowerCase()];

  if (!unitMultiplier) {
    throw new Error($tr("errors.unknownUnit", { unit }));
  }

  // 将输入值转换为字符串进行处理，避免精度丢失
  const valueStr = typeof value === "string" ? value : value.toString();

  // 处理负号
  const isNegative = valueStr.startsWith("-");
  const cleanValue = isNegative ? valueStr.slice(1) : valueStr;

  // 分离整数部分和小数部分
  const [integerPart, decimalPart = ""] = cleanValue.split(".");

  // 将整数部分转换为 wei
  const integerWei = BigInt(integerPart) * unitMultiplier;

  // 如果没有小数部分，直接返回
  if (!decimalPart || decimalPart === "") {
    return isNegative ? `-${integerWei.toString()}` : integerWei.toString();
  }

  // 处理小数部分：将小数部分转换为 wei
  // 例如：0.5 ether = 0.5 * 10^18 = 5 * 10^17
  const unitStr = unitMultiplier.toString();
  const unitDecimals = unitStr.length - 1; // 单位的小数位数（例如 ether 是 18）

  // 如果小数位数超过单位支持的小数位数，截断
  const decimalDigits = decimalPart.length > unitDecimals
    ? decimalPart.slice(0, unitDecimals)
    : decimalPart.padEnd(unitDecimals, "0");

  // 将小数部分转换为 BigInt
  const decimalWei = BigInt(decimalDigits);

  // 计算总 wei 值
  const totalWei = integerWei + decimalWei;

  return isNegative ? `-${totalWei.toString()}` : totalWei.toString();
}

/**
 * 验证以太坊地址格式（包含校验和验证）
 * @param address 地址字符串
 * @returns 是否为有效地址
 *
 * @example
 * isAddress('0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb') // true
 * isAddress('0x742d35cc6634c0532925a3b844bc9e7595f0beb') // true
 */
export function isAddress(address: string): boolean {
  if (!address || typeof address !== "string") {
    return false;
  }

  // 先尝试使用 viem 的 isAddress（如果地址是校验和格式，会直接通过）
  try {
    if (viemIsAddress(address)) {
      return true;
    }
  } catch {
    // 如果 viem 抛出异常，继续使用自己的实现
  }

  // 规范化地址：确保有 0x 前缀，转换为小写
  const normalized = address.startsWith("0x")
    ? address.toLowerCase()
    : ("0x" + address.toLowerCase());

  // 移除 0x 前缀
  const addr = normalized.slice(2);

  // 检查长度（40 个十六进制字符）
  if (addr.length !== 40) {
    return false;
  }

  // 检查是否为有效的十六进制字符串
  if (!/^[0-9a-f]{40}$/.test(addr)) {
    return false;
  }

  // 如果原始地址包含大小写混合，验证校验和（EIP-55）
  const originalAddr = address.startsWith("0x") ? address.slice(2) : address;
  const hasMixedCase = /[a-f]/.test(originalAddr) && /[A-F]/.test(originalAddr);
  if (hasMixedCase) {
    return checkAddressChecksum(address);
  }

  // 对于小写地址，格式验证已经通过（40个十六进制字符）
  // viem 的 getAddress 要求校验和格式，但小写地址在以太坊中也是有效的
  // 所以如果格式正确，直接返回 true
  return true;
}

/**
 * 验证地址校验和（EIP-55）
 * @param address 地址字符串
 * @returns 校验和是否正确
 *
 * @example
 * checkAddressChecksum('0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb') // true
 */
export function checkAddressChecksum(address: string): boolean {
  if (!address || typeof address !== "string") {
    return false;
  }

  // 移除 0x 前缀并转为小写
  const addr = address.startsWith("0x")
    ? address.slice(2).toLowerCase()
    : address.toLowerCase();

  if (addr.length !== 40 || !/^[0-9a-f]{40}$/.test(addr)) {
    return false;
  }

  // 使用 toChecksumAddress 计算正确的校验和地址，然后比较
  try {
    const checksummed = toChecksumAddress("0x" + addr);
    return checksummed === address;
  } catch {
    return false;
  }
}

/**
 * 转换为校验和地址（EIP-55）
 * @param address 地址字符串
 * @returns 校验和地址
 *
 * @example
 * toChecksumAddress('0x742d35cc6634c0532925a3b844bc9e7595f0beb')
 * // '0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb'
 */
export function toChecksumAddress(address: string): string {
  // 先使用我们自己的 isAddress 验证
  if (!isAddress(address)) {
    throw new Error($tr("errors.invalidAddress", { address }));
  }

  // 移除 0x 前缀并转为小写
  const addr = address.startsWith("0x")
    ? address.slice(2).toLowerCase()
    : address.toLowerCase();

  // 使用 viem 的 getAddress 生成校验和地址
  try {
    return getAddress("0x" + addr);
  } catch (_error) {
    // 如果失败，返回规范化地址
    return "0x" + addr;
  }
}

/**
 * Keccak-256 哈希（使用 viem）
 * @param data 要哈希的数据
 * @returns 哈希值（十六进制字符串）
 *
 * @example
 * await keccak256('hello world') // '0x...'
 */
export async function keccak256(data: string | Uint8Array): Promise<string> {
  try {
    // viem 的 keccak256 接受 Hex 或 Bytes
    const dataHex = typeof data === "string"
      ? (data.startsWith("0x") ? data as Hex : ("0x" + data) as Hex)
      : (data as Uint8Array);
    return viemKeccak256(dataHex);
  } catch {
    // 如果 viem 不可用，使用 Web Crypto API 的 SHA-256 作为替代
    const encoder = new TextEncoder();
    const dataBytes = typeof data === "string"
      ? encoder.encode(data)
      : new Uint8Array(data);
    const hashBuffer = await crypto.subtle.digest("SHA-256", dataBytes.buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return "0x" +
      hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  }
}

/**
 * Solidity Keccak-256 哈希（处理 ABI 编码）
 * @param types 类型数组
 * @param values 值数组
 * @returns 哈希值（十六进制字符串）
 *
 * @example
 * await solidityKeccak256(['address', 'uint256'], ['0x...', '100'])
 */
export async function solidityKeccak256(
  types: string[],
  values: unknown[],
): Promise<string> {
  try {
    // viem 使用 encodePacked 和 keccak256
    const packed = encodeAbiParameters(
      types.map((t) => ({ type: t } as any)),
      values,
    );
    return viemKeccak256(packed);
  } catch {
    // 如果 viem 不可用，简化实现
    const encoded = types.map((type, i) => {
      const value = values[i];
      if (type === "address") {
        return (value as string).toLowerCase().replace("0x", "");
      }
      if (type.startsWith("uint") || type.startsWith("int")) {
        return BigInt(value as string | number).toString(16).padStart(64, "0");
      }
      return String(value);
    }).join("");
    return await keccak256(encoded);
  }
}

/**
 * 十六进制字符串转字节数组
 * @param hex 十六进制字符串
 * @returns 字节数组
 *
 * @example
 * hexToBytes('0x48656c6c6f') // Uint8Array([72, 101, 108, 108, 111])
 */
export function hexToBytes(hex: string): Uint8Array {
  const cleanHex = hex.startsWith("0x") ? hex.slice(2) : hex;
  const bytes = new Uint8Array(cleanHex.length / 2);

  for (let i = 0; i < cleanHex.length; i += 2) {
    bytes[i / 2] = parseInt(cleanHex.substr(i, 2), 16);
  }

  return bytes;
}

/**
 * 字节数组转十六进制字符串
 * @param bytes 字节数组
 * @returns 十六进制字符串
 *
 * @example
 * bytesToHex(new Uint8Array([72, 101, 108, 108, 111])) // '0x48656c6c6f'
 */
export function bytesToHex(bytes: Uint8Array): string {
  return "0x" + Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * 十六进制字符串转数字
 * @param hex 十六进制字符串
 * @returns 数字
 *
 * @example
 * hexToNumber('0xff') // 255
 */
export function hexToNumber(hex: string): number {
  const cleanHex = hex.startsWith("0x") ? hex.slice(2) : hex;
  return parseInt(cleanHex, 16);
}

/**
 * 数字转十六进制字符串
 * @param value 数字
 * @returns 十六进制字符串
 *
 * @example
 * numberToHex(255) // '0xff'
 */
export function numberToHex(value: number | bigint): string {
  if (typeof value === "bigint") {
    return "0x" + value.toString(16);
  }
  return "0x" + value.toString(16);
}

/**
 * 移除 0x 前缀
 * @param hex 十六进制字符串
 * @returns 移除前缀后的字符串
 *
 * @example
 * stripHexPrefix('0xff') // 'ff'
 */
export function stripHexPrefix(hex: string): string {
  return hex.startsWith("0x") ? hex.slice(2) : hex;
}

/**
 * 添加 0x 前缀
 * @param hex 十六进制字符串
 * @returns 添加前缀后的字符串
 *
 * @example
 * addHexPrefix('ff') // '0xff'
 */
export function addHexPrefix(hex: string): string {
  return hex.startsWith("0x") ? hex : "0x" + hex;
}

/**
 * 左填充（padLeft）
 * @param value 值
 * @param length 目标长度
 * @param padChar 填充字符（默认 '0'）
 * @returns 填充后的字符串
 *
 * @example
 * padLeft('ff', 4) // '00ff'
 */
export function padLeft(
  value: string,
  length: number,
  padChar: string = "0",
): string {
  return value.padStart(length, padChar);
}

/**
 * 右填充（padRight）
 * @param value 值
 * @param length 目标长度
 * @param padChar 填充字符（默认 '0'）
 * @returns 填充后的字符串
 *
 * @example
 * padRight('ff', 4) // 'ff00'
 */
export function padRight(
  value: string,
  length: number,
  padChar: string = "0",
): string {
  return value.padEnd(length, padChar);
}

/**
 * 生成新的钱包地址和私钥
 * @returns 包含钱包地址和私钥的对象
 *
 * @example
 * const wallet = generateWallet();
 * console.log(wallet.address); // '0x...'
 * console.log(wallet.privateKey); // '0x...'
 */
export function generateWallet(): {
  address: string;
  privateKey: string;
} {
  // 生成随机私钥
  const privateKey = generatePrivateKey();

  // 从私钥派生钱包地址
  const account = privateKeyToAccount(privateKey as Hex);

  return {
    address: account.address,
    privateKey: privateKey,
  };
}

/**
 * 验证私钥格式
 * @param privateKey 私钥字符串
 * @returns 是否为有效私钥
 *
 * @example
 * isPrivateKey('0x...') // true
 */
export function isPrivateKey(privateKey: string): boolean {
  if (!privateKey || typeof privateKey !== "string") {
    return false;
  }

  const key = privateKey.startsWith("0x") ? privateKey.slice(2) : privateKey;

  // 私钥应该是 64 个十六进制字符（32 字节）
  return /^[0-9a-fA-F]{64}$/.test(key);
}

/**
 * 验证交易哈希格式
 * @param txHash 交易哈希
 * @returns 是否为有效交易哈希
 *
 * @example
 * isTxHash('0x...') // true
 */
export function isTxHash(txHash: string): boolean {
  if (!txHash || typeof txHash !== "string") {
    return false;
  }

  const hash = txHash.startsWith("0x") ? txHash.slice(2) : txHash;

  // 交易哈希应该是 64 个十六进制字符（32 字节）
  return /^[0-9a-fA-F]{64}$/.test(hash);
}

/**
 * 格式化地址（添加 0x 前缀，转换为校验和地址）
 * @param address 地址字符串
 * @returns 格式化后的地址（校验和格式）
 *
 * @example
 * formatAddress('742d35cc6634c0532925a3b844bc9e7595f0beb')
 * // '0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb'
 */
export function formatAddress(address: string): string {
  // 先使用我们自己的 isAddress 验证
  if (!isAddress(address)) {
    throw new Error($tr("errors.invalidAddress", { address }));
  }

  // 确保有 0x 前缀，转换为小写（viem 的 getAddress 需要小写地址）
  const addrWithPrefix = address.startsWith("0x")
    ? address.toLowerCase()
    : ("0x" + address.toLowerCase());

  // 使用 viem 的 getAddress 生成校验和地址
  try {
    return getAddress(addrWithPrefix);
  } catch (_error) {
    // 如果失败，使用 toChecksumAddress
    return toChecksumAddress(addrWithPrefix);
  }
}

/**
 * 缩短地址显示（用于 UI）
 * @param address 地址字符串
 * @param startLength 开头保留长度（默认 6）
 * @param endLength 结尾保留长度（默认 4）
 * @returns 缩短后的地址
 *
 * @example
 * shortenAddress('0x742d35cc6634c0532925a3b844bc9e7595f0beb')
 * // '0x742d...0beb'
 */
export function shortenAddress(
  address: string,
  startLength: number = 6,
  endLength: number = 4,
): string {
  if (!isAddress(address)) {
    return address;
  }

  const addr = address.startsWith("0x") ? address.slice(2) : address;
  const start = addr.slice(0, startLength);
  const end = addr.slice(-endLength);

  return `0x${start}...${end}`;
}

/**
 * 计算合约地址（CREATE）
 * @param deployerAddress 部署者地址
 * @param nonce 部署者 nonce
 * @returns 合约地址
 *
 * @example
 * await computeContractAddress('0x...', 0)
 */
export async function computeContractAddress(
  deployerAddress: string,
  nonce: number,
): Promise<string> {
  // 简化实现：使用 RLP 编码和 Keccak-256
  // 实际应该使用完整的 RLP 编码：RLP([deployerAddress, nonce])
  // 注意：这是简化实现，实际应使用 ethers 的 RLP 编码功能
  const data = formatAddress(deployerAddress) + numberToHex(nonce).slice(2);
  const hash = await keccak256(data);
  return "0x" + hash.slice(-40);
}

/**
 * 获取合约代码
 * @param address 合约地址
 * @param rpcUrl RPC 节点 URL（可选，如果不提供则需要通过 createWeb3Client 创建客户端）
 * @returns 合约代码（十六进制字符串）
 *
 * @example
 * const code = await getCode('0x...', 'https://mainnet.infura.io/v3/YOUR_PROJECT_ID')
 */
export async function getCode(
  address: string,
  rpcUrl?: string,
): Promise<string> {
  if (!viemIsAddress(address)) {
    throw new Error($tr("errors.invalidAddress", { address }));
  }

  const formattedAddress = formatAddress(address);

  // 如果提供了 rpcUrl，创建临时客户端
  if (rpcUrl) {
    const publicClient = createPublicClient({
      transport: http(rpcUrl),
    });
    const code = await publicClient.getCode({
      address: formattedAddress as Address,
    });
    return code || "0x";
  }

  // 如果没有提供 rpcUrl，抛出错误
  throw new Error($tr("errors.getCodeRpcRequired"));
}

/**
 * 获取函数选择器（函数签名的前 4 字节）
 * @param functionSignature 函数签名，如 "transfer(address,uint256)"
 * @returns 函数选择器（十六进制字符串，如 "0xa9059cbb"）
 *
 * @example
 * getFunctionSelector('transfer(address,uint256)') // '0xa9059cbb'
 */
export function getFunctionSelector(functionSignature: string): string {
  if (!functionSignature || typeof functionSignature !== "string") {
    throw new Error($tr("errors.functionSignatureEmpty"));
  }

  // 计算函数签名的 Keccak-256 哈希
  const hash = viemKeccak256(functionSignature as Hex);

  // 返回前 4 字节（8 个十六进制字符 + 0x 前缀）
  return hash.slice(0, 10); // "0x" + 8 个字符
}

/**
 * 编码函数调用数据
 * @param functionSignature 函数签名，如 "transfer(address,uint256)"
 * @param args 函数参数数组
 * @returns 编码后的函数调用数据（十六进制字符串）
 *
 * @example
 * encodeFunctionCall('transfer(address,uint256)', ['0x...', '1000000000000000000'])
 * // '0xa9059cbb000000000000000000000000...'
 */
export function encodeFunctionCall(
  functionSignature: string,
  args: unknown[] = [],
): string {
  if (!functionSignature || typeof functionSignature !== "string") {
    throw new Error($tr("errors.functionSignatureEmpty"));
  }

  try {
    // 提取函数名（函数签名格式：functionName(param1,param2)）
    const functionName = functionSignature.split("(")[0].trim();

    // 解析函数签名
    const abi = parseAbi(
      [`function ${functionSignature}`] as readonly string[],
    );

    // 使用 viem 的 encodeFunctionData 编码
    return encodeFunctionData({
      abi,
      functionName: functionName,
      args: args as any[],
    });
  } catch (error) {
    throw new Error(
      $tr("errors.encodeFunctionCallFailed", {
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

// ==================== viem 再导出（Relayer：EIP-712 验签、事件解码、账户） ====================
// viem 只作为本包内部依赖；调用方从 @dreamer/web3 导入这些符号，无需直接依赖 viem。
export {
  decodeEventLog,
  encodeFunctionData,
  getAddress,
  hashTypedData,
  recoverAddress,
  recoverTypedDataAddress,
} from "viem";
export type { Abi, Address, Hex } from "viem";
export {
  generatePrivateKey,
  privateKeyToAccount,
  signTypedData,
} from "viem/accounts";
