/**
 * @fileoverview Relayer 所需 viem 再导出与 waitForTransaction 超时模式测试
 *
 * 覆盖：getAddress、hashTypedData、recoverTypedDataAddress、signTypedData、
 * privateKeyToAccount、generatePrivateKey、decodeEventLog（Vault 的
 * Deposited / Withdrawn / Subscribed）、encodeFunctionData，以及
 * Web3Client.waitForTransaction 的 timeout 模式（本地 mock JSON-RPC，不依赖 Anvil）。
 */

import { describe, expect, it } from "@dreamer/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type Abi,
  type Address,
  decodeEventLog,
  encodeFunctionData,
  generatePrivateKey,
  getAddress,
  hashTypedData,
  type Hex,
  privateKeyToAccount,
  recoverTypedDataAddress,
  signTypedData,
  Web3Client,
} from "../src/mod.ts";

// ==================== 测试夹具 ====================

/** Anvil 默认账户 #0 的私钥与地址（公开测试向量） */
const ANVIL_KEY_0: Hex =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ANVIL_ADDR_0: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

const VAULT: Address = "0x1111111111111111111111111111111111111111";
const RECIPIENT: Address = "0x2222222222222222222222222222222222222222";

/** 与 MeYou Vault 合约 EIP712("MeYouVault", "1") 一致 */
const vaultDomain = {
  name: "MeYouVault",
  version: "1",
  chainId: 97,
  verifyingContract: VAULT,
} as const;

const vaultEip712Types = {
  Deposit: [
    { name: "user", type: "address" },
    { name: "usdtAmount", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  Withdraw: [
    { name: "user", type: "address" },
    { name: "goldAmount", type: "uint256" },
    { name: "recipient", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  Subscribe: [
    { name: "user", type: "address" },
    { name: "plan", type: "uint8" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

const depositMessage = {
  user: ANVIL_ADDR_0,
  usdtAmount: 10n * 10n ** 18n,
  nonce: 0n,
  deadline: 2_000_000_000n,
};

/** Vault 事件与 WithSignature 函数（取自 MeYou testnet Vault ABI） */
const vaultAbi = [
  {
    type: "function",
    name: "depositWithSignature",
    inputs: [
      { name: "user", type: "address" },
      { name: "usdtAmount", type: "uint256" },
      { name: "deadline", type: "uint256" },
      { name: "v", type: "uint8" },
      { name: "r", type: "bytes32" },
      { name: "s", type: "bytes32" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "subscribeWithSignature",
    inputs: [
      { name: "user", type: "address" },
      { name: "plan", type: "uint8" },
      { name: "deadline", type: "uint256" },
      { name: "v", type: "uint8" },
      { name: "r", type: "bytes32" },
      { name: "s", type: "bytes32" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "withdrawWithSignature",
    inputs: [
      { name: "user", type: "address" },
      { name: "goldAmount", type: "uint256" },
      { name: "recipient", type: "address" },
      { name: "deadline", type: "uint256" },
      { name: "v", type: "uint8" },
      { name: "r", type: "bytes32" },
      { name: "s", type: "bytes32" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "event",
    name: "Deposited",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "usdtAmount", type: "uint256", indexed: false },
      { name: "goldAmount", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "Subscribed",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "plan", type: "uint8", indexed: true },
      { name: "tier", type: "uint8", indexed: true },
      { name: "price", type: "uint256", indexed: false },
      { name: "expiresAt", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "Withdrawn",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "recipient", type: "address", indexed: true },
      { name: "goldAmount", type: "uint256", indexed: false },
      { name: "usdtGross", type: "uint256", indexed: false },
      { name: "usdtFee", type: "uint256", indexed: false },
      { name: "usdtNet", type: "uint256", indexed: false },
    ],
    anonymous: false,
  },
] as const satisfies Abi;

const word = (v: bigint | number) => BigInt(v).toString(16).padStart(64, "0");
const topicAddr = (a: string) =>
  ("0x" + a.slice(2).toLowerCase().padStart(64, "0")) as Hex;

/** keccak256 of Vault event signatures (computed with viem keccak256) */
const TOPIC_DEPOSITED =
  "0x73a19dd210f1a7f902193214c0ee91dd35ee5b4d920cba8d519eca65a7b488ca" as Hex;
const TOPIC_WITHDRAWN =
  "0xfabb9e7afa4ef595f60e1ae9041b2b311b4acb27aeaed4b11b6f2abf689af10a" as Hex;
const TOPIC_SUBSCRIBED =
  "0xfcf95381264fce3d0acbb5d4a40f00c77c48d9cf3e842ad7fe58ef9f7f28278a" as Hex;

// ==================== 地址 ====================

describe("getAddress", () => {
  it("returns the EIP-55 checksum address", () => {
    expect(getAddress("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed")).toBe(
      "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
    );
    expect(getAddress(ANVIL_ADDR_0.toLowerCase())).toBe(ANVIL_ADDR_0);
  });

  it("throws on an invalid checksum or malformed address", () => {
    expect(() => getAddress("0x5aAeb6053f3E94C9b9A09f33669435E7Ef1BeAed"))
      .toThrow();
    expect(() => getAddress("0x1234")).toThrow();
  });
});

// ==================== 账户 ====================

describe("privateKeyToAccount / generatePrivateKey", () => {
  it("derives the known address from the Anvil #0 private key", () => {
    expect(privateKeyToAccount(ANVIL_KEY_0).address).toBe(ANVIL_ADDR_0);
  });

  it("generates a 32-byte private key that derives a valid address", () => {
    const key = generatePrivateKey();
    expect(/^0x[0-9a-f]{64}$/.test(key)).toBe(true);
    const account = privateKeyToAccount(key);
    expect(/^0x[0-9a-fA-F]{40}$/.test(account.address)).toBe(true);
    expect(getAddress(account.address)).toBe(account.address);
  });
});

// ==================== EIP-712 ====================

describe("EIP-712 typed data", () => {
  it("hashTypedData matches the EIP-712 specification example", () => {
    const hash = hashTypedData({
      domain: {
        name: "Ether Mail",
        version: "1",
        chainId: 1,
        verifyingContract: "0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC",
      },
      types: {
        Person: [
          { name: "name", type: "string" },
          { name: "wallet", type: "address" },
        ],
        Mail: [
          { name: "from", type: "Person" },
          { name: "to", type: "Person" },
          { name: "contents", type: "string" },
        ],
      },
      primaryType: "Mail",
      message: {
        from: {
          name: "Cow",
          wallet: "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826",
        },
        to: {
          name: "Bob",
          wallet: "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB",
        },
        contents: "Hello, Bob!",
      },
    });
    expect(hash).toBe(
      "0xbe609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2",
    );
  });

  it("signTypedData + recoverTypedDataAddress round-trips Vault Deposit", async () => {
    const signature = await signTypedData({
      privateKey: ANVIL_KEY_0,
      domain: vaultDomain,
      types: vaultEip712Types,
      primaryType: "Deposit",
      message: depositMessage,
    });
    expect(signature.length).toBe(132);

    const signer = await recoverTypedDataAddress({
      domain: vaultDomain,
      types: vaultEip712Types,
      primaryType: "Deposit",
      message: depositMessage,
      signature,
    });
    expect(signer).toBe(ANVIL_ADDR_0);
  });

  it("recovers a different signer when the Deposit message is tampered", async () => {
    const signature = await signTypedData({
      privateKey: ANVIL_KEY_0,
      domain: vaultDomain,
      types: vaultEip712Types,
      primaryType: "Deposit",
      message: depositMessage,
    });
    const signer = await recoverTypedDataAddress({
      domain: vaultDomain,
      types: vaultEip712Types,
      primaryType: "Deposit",
      message: { ...depositMessage, usdtAmount: 11n * 10n ** 18n },
      signature,
    });
    expect(signer).not.toBe(ANVIL_ADDR_0);
  });

  it("round-trips Vault Withdraw and Subscribe", async () => {
    const withdraw = {
      user: ANVIL_ADDR_0,
      goldAmount: 5_000n * 10n ** 18n,
      recipient: RECIPIENT,
      nonce: 1n,
      deadline: 2_000_000_000n,
    };
    const subscribe = {
      user: ANVIL_ADDR_0,
      plan: 1,
      nonce: 2n,
      deadline: 2_000_000_000n,
    };
    const withdrawSignature = await signTypedData({
      privateKey: ANVIL_KEY_0,
      domain: vaultDomain,
      types: vaultEip712Types,
      primaryType: "Withdraw",
      message: withdraw,
    });
    expect(
      await recoverTypedDataAddress({
        domain: vaultDomain,
        types: vaultEip712Types,
        primaryType: "Withdraw",
        message: withdraw,
        signature: withdrawSignature,
      }),
    ).toBe(ANVIL_ADDR_0);

    const subscribeSignature = await signTypedData({
      privateKey: ANVIL_KEY_0,
      domain: vaultDomain,
      types: vaultEip712Types,
      primaryType: "Subscribe",
      message: subscribe,
    });
    expect(
      await recoverTypedDataAddress({
        domain: vaultDomain,
        types: vaultEip712Types,
        primaryType: "Subscribe",
        message: subscribe,
        signature: subscribeSignature,
      }),
    ).toBe(ANVIL_ADDR_0);
  });

  it("hashTypedData differs across chains for the same Vault message", () => {
    const base = {
      types: vaultEip712Types,
      primaryType: "Deposit",
      message: depositMessage,
    } as const;
    const h97 = hashTypedData({
      ...base,
      domain: { ...vaultDomain, chainId: 97 },
    });
    const h56 = hashTypedData({
      ...base,
      domain: { ...vaultDomain, chainId: 56 },
    });
    expect(h97).not.toBe(h56);
  });
});

// ==================== 事件解码 ====================

describe("decodeEventLog (Vault events)", () => {
  it("decodes Deposited", () => {
    const decoded = decodeEventLog({
      abi: vaultAbi,
      topics: [TOPIC_DEPOSITED, topicAddr(ANVIL_ADDR_0)],
      data: ("0x" + word(10n * 10n ** 18n) + word(1000n * 10n ** 18n)) as Hex,
    });
    expect(decoded.eventName).toBe("Deposited");
    const args = decoded.args as {
      user: Address;
      usdtAmount: bigint;
      goldAmount: bigint;
    };
    expect(args.user).toBe(ANVIL_ADDR_0);
    expect(args.usdtAmount).toBe(10n * 10n ** 18n);
    expect(args.goldAmount).toBe(1000n * 10n ** 18n);
  });

  it("decodes Withdrawn", () => {
    const decoded = decodeEventLog({
      abi: vaultAbi,
      topics: [TOPIC_WITHDRAWN, topicAddr(ANVIL_ADDR_0), topicAddr(RECIPIENT)],
      data: ("0x" +
        word(5000n * 10n ** 18n) +
        word(50n * 10n ** 18n) +
        word(25n * 10n ** 17n) +
        word(475n * 10n ** 17n)) as Hex,
    });
    expect(decoded.eventName).toBe("Withdrawn");
    const args = decoded.args as {
      user: Address;
      recipient: Address;
      goldAmount: bigint;
      usdtGross: bigint;
      usdtFee: bigint;
      usdtNet: bigint;
    };
    expect(args.user).toBe(ANVIL_ADDR_0);
    expect(args.recipient).toBe(RECIPIENT);
    expect(args.goldAmount).toBe(5000n * 10n ** 18n);
    expect(args.usdtGross).toBe(50n * 10n ** 18n);
    expect(args.usdtFee).toBe(25n * 10n ** 17n);
    expect(args.usdtNet).toBe(475n * 10n ** 17n);
  });

  it("decodes Subscribed (three indexed args)", () => {
    const decoded = decodeEventLog({
      abi: vaultAbi,
      topics: [
        TOPIC_SUBSCRIBED,
        topicAddr(ANVIL_ADDR_0),
        ("0x" + word(2)) as Hex,
        ("0x" + word(1)) as Hex,
      ],
      data: ("0x" + word(10_000n * 10n ** 18n) + word(1_900_000_000n)) as Hex,
    });
    expect(decoded.eventName).toBe("Subscribed");
    const args = decoded.args as {
      user: Address;
      plan: number;
      tier: number;
      price: bigint;
      expiresAt: bigint;
    };
    expect(args.user).toBe(ANVIL_ADDR_0);
    expect(args.plan).toBe(2);
    expect(args.tier).toBe(1);
    expect(args.price).toBe(10_000n * 10n ** 18n);
    expect(args.expiresAt).toBe(1_900_000_000n);
  });

  it("throws for a log that is not in the Vault ABI", () => {
    expect(() =>
      decodeEventLog({
        abi: vaultAbi,
        topics: [("0x" + "ab".repeat(32)) as Hex],
        data: "0x",
      })
    ).toThrow();
  });
});

// ==================== ABI 编码 ====================

describe("encodeFunctionData (by ABI)", () => {
  it("encodes depositWithSignature", () => {
    const r = ("0x" + "11".repeat(32)) as Hex;
    const s = ("0x" + "22".repeat(32)) as Hex;
    const data = encodeFunctionData({
      abi: vaultAbi,
      functionName: "depositWithSignature",
      args: [ANVIL_ADDR_0, 10n * 10n ** 18n, 2_000_000_000n, 27, r, s],
    });
    // selector(4) + 6 words
    expect((data.length - 2) / 2).toBe(4 + 6 * 32);
    expect(data.slice(10, 74)).toBe(
      ANVIL_ADDR_0.slice(2).toLowerCase().padStart(64, "0"),
    );
    expect(data.endsWith("22".repeat(32))).toBe(true);
  });

  it("encodes withdrawWithSignature and subscribeWithSignature with distinct selectors", () => {
    const r = ("0x" + "11".repeat(32)) as Hex;
    const s = ("0x" + "22".repeat(32)) as Hex;
    const w = encodeFunctionData({
      abi: vaultAbi,
      functionName: "withdrawWithSignature",
      args: [ANVIL_ADDR_0, 1000n, RECIPIENT, 2_000_000_000n, 28, r, s],
    });
    const sub = encodeFunctionData({
      abi: vaultAbi,
      functionName: "subscribeWithSignature",
      args: [ANVIL_ADDR_0, 3, 2_000_000_000n, 27, r, s],
    });
    expect(w.slice(0, 10)).not.toBe(sub.slice(0, 10));
    expect((w.length - 2) / 2).toBe(4 + 7 * 32);
    expect((sub.length - 2) / 2).toBe(4 + 6 * 32);
  });
});

// ==================== waitForTransaction 超时模式 ====================

type RpcHandler = (method: string, params: unknown[]) => unknown;

const TX_HASH: Hex = ("0x" + "cd".repeat(32)) as Hex;

function receiptJson(status: "0x1" | "0x0") {
  return {
    transactionHash: TX_HASH,
    transactionIndex: "0x0",
    blockHash: "0x" + "ab".repeat(32),
    blockNumber: "0x10",
    from: ANVIL_ADDR_0.toLowerCase(),
    to: VAULT,
    cumulativeGasUsed: "0x5208",
    gasUsed: "0x5208",
    contractAddress: null,
    logs: [],
    logsBloom: "0x" + "00".repeat(256),
    status,
    effectiveGasPrice: "0x1",
    type: "0x2",
  };
}

/** 本地 mock JSON-RPC（随机端口；node:http 在 Deno / Bun / Node 均可用） */
async function startMockRpc(handler: RpcHandler) {
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const respond = (
      call: { id: unknown; method: string; params?: unknown[] },
    ) => {
      const result = handler(call.method, call.params ?? []);
      if (result instanceof Error) {
        return {
          jsonrpc: "2.0",
          id: call.id,
          error: { code: -32000, message: result.message },
        };
      }
      return { jsonrpc: "2.0", id: call.id, result };
    };
    const payload = Array.isArray(body) ? body.map(respond) : respond(body);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(payload));
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

describe("Web3Client.waitForTransaction", () => {
  it("returns the receipt when the transaction is mined", async () => {
    const rpc = await startMockRpc((method) => {
      if (method === "eth_getTransactionReceipt") return receiptJson("0x1");
      if (method === "eth_blockNumber") return "0x10";
      if (method === "eth_chainId") return "0x61";
      return null;
    });
    try {
      const client = new Web3Client({ rpcUrl: rpc.url });
      const receipt = await client.waitForTransaction(TX_HASH, 1, {
        timeout: 5_000,
      });
      expect(receipt).not.toBe(null);
      expect(receipt!.success).toBe(true);
      expect(receipt!.transactionHash).toBe(TX_HASH);
    } finally {
      await rpc.close();
    }
  });

  it("keeps reverted status as success: false when mined but reverted", async () => {
    const rpc = await startMockRpc((method) => {
      if (method === "eth_getTransactionReceipt") return receiptJson("0x0");
      if (method === "eth_blockNumber") return "0x10";
      return null;
    });
    try {
      const client = new Web3Client({ rpcUrl: rpc.url });
      const receipt = await client.waitForTransaction(TX_HASH, 1, {
        timeout: 5_000,
      });
      expect(receipt).not.toBe(null);
      expect(receipt!.success).toBe(false);
      expect(receipt!.status).toBe("reverted");
    } finally {
      await rpc.close();
    }
  });

  it("timeout mode returns null (no fake success:false receipt) when no receipt exists", async () => {
    const rpc = await startMockRpc((method) => {
      if (method === "eth_blockNumber") return "0x10";
      if (method === "eth_chainId") return "0x61";
      // 回执与交易都不存在
      return null;
    });
    try {
      const client = new Web3Client({ rpcUrl: rpc.url });
      const started = Date.now();
      const receipt = await client.waitForTransaction(TX_HASH, 1, {
        timeout: 500,
      });
      expect(receipt).toBe(null);
      expect(Date.now() - started).toBeLessThan(10_000);
    } finally {
      await rpc.close();
    }
  });

  it("timeout mode re-checks the receipt once after the wait fails", async () => {
    let receiptCalls = 0;
    const rpc = await startMockRpc((method) => {
      if (method === "eth_getTransactionReceipt") {
        receiptCalls++;
        // 第一次查询（等待阶段）没有回执；之后（超时后的复查）出现回执
        return receiptCalls === 1 ? null : receiptJson("0x1");
      }
      if (method === "eth_blockNumber") return "0x10";
      return null;
    });
    try {
      const client = new Web3Client({ rpcUrl: rpc.url });
      const receipt = await client.waitForTransaction(TX_HASH, 1, {
        timeout: 300,
      });
      expect(receipt).not.toBe(null);
      expect(receipt!.success).toBe(true);
      expect(receiptCalls).toBeGreaterThanOrEqual(2);
    } finally {
      await rpc.close();
    }
  });
});
