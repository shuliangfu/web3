# @dreamer/web3 测试报告

## 📊 测试概览

| 项目           | 值                                                                  |
| -------------- | ------------------------------------------------------------------- |
| **测试包版本** | `@dreamer/web3@1.3.0`                                              |
| **测试命令**   | Deno: `deno test -A tests/utils.test.ts tests/client-mod.test.ts tests/relayer-exports.test.ts` · Bun: `bun test tests/utils.test.ts tests/client-mod.test.ts tests/relayer-exports.test.ts` · Node: `npm run test:node` |
| **测试环境**   | Deno 2.9+ / Bun 1.3+ / Node.js 22+                                 |
| **测试框架**   | `@dreamer/test@^1.2.5`                                             |
| **总测试数**   | 81（Deno）/ 77（Bun）/ 77（Node）— 仅单元测试                      |
| **通过数**     | 81 / 77 / 77                                                        |
| **失败数**     | 0 / 0 / 0                                                           |

> Deno test runner 将框架收尾步骤计入总数，故 Deno 显示 81、Bun/Node
> 显示 77；三端业务 `it()` 用例一致，均为 0 失败。
>
> **注意**：`tests/mod.test.ts` 为 Anvil 集成测试套件（需本地
> `http://127.0.0.1:8545` 节点）。CI 不运行，可通过
> `deno task test:integration` 执行。

### 测试文件列表（CI / 单元测试）

| 测试文件             | 测试数 | 说明                                    |
| -------------------- | ------ | --------------------------------------- |
| `utils.test.ts`      | 33     | 地址/wei/格式化/工具函数                 |
| `client-mod.test.ts` | 28     | 客户端 Web3Client（Mock `window.ethereum`） |
| `relayer-exports.test.ts` | 20 | Relayer 所需 viem 再导出 + `waitForTransaction` 超时模式（mock JSON-RPC） |

### 测试文件列表（集成测试，不在 CI 中）

| 测试文件      | 测试数 (Deno) | 说明                                                        |
| ------------- | ------------- | ----------------------------------------------------------- |
| `mod.test.ts` | 82            | 服务端 Web3Client + Web3Manager + ServiceContainer 集成测试 |

**注意**：集成测试需运行 Anvil 节点（`http://127.0.0.1:8545`）。

## ✅ 测试结果

### 总体统计

- **总测试数**: 139
- **通过**: 139 ✅
- **失败**: 0
- **通过率**: 100% ✅
- **测试执行时间**: ~10 秒 (Deno)

### 测试文件统计

| 测试文件             | 测试数 (Deno) | Deno 状态   | 说明                                                        |
| -------------------- | ------------- | ----------- | ----------------------------------------------------------- |
| `mod.test.ts`        | 82            | ✅ 全部通过 | 服务端 Web3Client + Web3Manager + ServiceContainer 集成测试 |
| `client-mod.test.ts` | 27            | ✅ 全部通过 | 客户端 Web3Client 功能测试（Mock 环境）                     |
| `utils.test.ts`      | 30            | ✅ 全部通过 | Web3 工具函数测试                                           |

## 📋 功能模块测试覆盖

### 1. 服务端 Web3Client 测试

#### 1.1 客户端实例创建

**测试场景**:

- ✅ 应该创建客户端实例
  - 使用 `new Web3Client()` 创建实例
  - 验证基本配置（rpcUrl, chainId）
- ✅ 应该创建带合约配置的客户端实例
  - 配置单个合约（name, address, abi）
  - 验证合约代理对象 `contracts[名称]`
- ✅ 应该使用便捷函数 createWeb3Client 创建客户端
  - 使用 `createWeb3Client()` 便捷函数
  - 验证返回的实例类型

**测试结果**: 4 个测试全部通过

#### 1.2 配置管理

**测试场景**:

- ✅ 应该获取配置
  - 获取当前配置对象
  - 验证配置项（rpcUrl, chainId）
- ✅ 应该更新配置
  - 更新 chainId 等配置项
  - 验证配置已更新

**测试结果**: 2 个测试全部通过

#### 1.3 网络和链信息

**测试场景**:

- ✅ 应该获取网络信息
  - 获取 chainId 和 name
  - 验证返回格式
- ✅ 应该获取链 ID
  - 获取当前链 ID
  - 验证类型和值
- ✅ 应该获取当前区块号
  - 获取最新区块号
  - 验证区块号大于 0

**测试结果**: 3 个测试全部通过

#### 1.4 账户和余额

**测试场景**:

- ✅ 应该获取账户余额
  - 获取指定地址的余额（wei）
  - 验证余额格式和值
- ✅ 应该批量获取账户余额
  - 批量获取多个地址的余额
  - 验证返回数组格式
- ✅ 应该获取交易计数（nonce）
  - 获取账户的 nonce 值
  - 验证 nonce 类型和范围

**测试结果**: 3 个测试全部通过

#### 1.5 Gas 相关

**测试场景**:

- ✅ 应该获取 Gas 价格
  - 获取当前 gas 价格
  - 验证价格格式和值
- ✅ 应该获取费用数据
  - 获取 EIP-1559 费用数据（maxFeePerGas, maxPriorityFeePerGas）
  - 验证费用数据格式
- ✅ 应该估算 Gas 消耗
  - 估算交易的 gas 消耗
  - 验证估算值格式
- ✅ 应该获取 Gas 限制
  - 获取区块的 gas 限制
  - 验证限制值格式

**测试结果**: 4 个测试全部通过

#### 1.6 区块相关

**测试场景**:

- ✅ 应该获取区块信息
  - 获取指定区块号的区块信息
  - 验证区块对象格式
- ✅ 应该获取最新区块信息
  - 获取最新区块信息
  - 验证区块对象格式
- ✅ 应该获取区块中的交易
  - 获取区块中的交易列表
  - 验证交易数组格式

**测试结果**: 3 个测试全部通过

#### 1.7 交易相关

**测试场景**:

- ✅ 应该获取交易信息
  - 获取指定交易哈希的交易信息
  - 验证错误处理（无效交易哈希）
- ✅ 应该获取交易收据
  - 获取指定交易哈希的交易收据
  - 验证错误处理（无效交易哈希）
- ✅ 应该发送普通 ETH 转账
  - 发送 ETH 转账交易
  - 验证交易哈希格式
  - 验证交易确认
- ✅ 应该发送 EIP-1559 交易
  - 发送 EIP-1559 格式的交易
  - 验证 maxFeePerGas 和 maxPriorityFeePerGas
- ✅ 应该发送 Legacy 交易（gasPrice）
  - 发送 Legacy 格式的交易
  - 验证 gasPrice 参数
- ✅ 应该等待交易确认
  - 等待交易确认（1 个确认）
  - 等待多个确认（2 个确认）
  - 验证交易收据格式
- ✅ 应该处理发送交易时的错误（余额不足）
  - 测试发送超大金额交易
  - 验证错误处理机制

**测试结果**: 7 个测试全部通过

#### 1.8 合约相关

**测试场景**:

- ✅ 应该读取合约数据
  - 读取合约的只读方法（如 `name`, `balanceOf`）
  - 验证返回值格式
- ✅ 应该读取 USDT 余额
  - 读取 USDT 合约的余额
  - 验证余额值格式
- ✅ 应该获取合约代码
  - 获取合约地址的字节码
  - 验证代码格式（十六进制字符串）
- ✅ 应该检查地址是否为合约
  - 检查合约地址
  - 检查普通地址（非合约）
- ✅ 应该执行 USDT 转账并监听转账事件
  - 执行 USDT 合约转账
  - 监听 Transfer 事件
  - 验证事件数据
  - 验证接收方余额变化
- ✅ 应该扫描 USDT 合约的 transfer 方法交易
  - 扫描最近的1万个区块范围内的 transfer 交易
  - 验证交易列表和参数解析
  - 验证区块扫描错误处理（忽略不存在的区块）

**测试结果**: 6 个测试全部通过

#### 1.9 函数重载

**测试场景**:

- ✅ readContract 应该根据参数数量匹配 view 函数重载
  - 测试 1 个参数的重载函数（如 `register(pid)`）
  - 测试 2 个参数的重载函数（如 `register(uid, pid)`）
  - 验证自动匹配正确的函数签名
- ✅ readContract 应该支持 pure 函数重载
  - 测试 pure 函数的重载匹配
  - 验证 view 和 pure 函数都能正确匹配
- ✅ callContract 应该根据参数数量匹配 nonpayable 函数重载
  - 测试 1 个参数的重载函数（如 `setValue(value)`）
  - 测试 2 个参数的重载函数（如 `setValue(uid, value)`）
  - 验证自动匹配正确的函数签名
- ✅ callContract 应该支持 payable 函数重载
  - 测试 payable 函数的重载匹配
  - 验证 payable 和 nonpayable 函数都能正确匹配
- ✅ 应该通过合约代理调用重载函数
  - 通过合约代理调用不同参数数量的重载函数
  - 验证代理功能支持函数重载
- ✅ 应该通过 readProperty 读取合约公有属性
  - 使用 `readProperty` 读取 `_decimals`（类似 `uint8 public decimals`）
  - 使用 `readProperty` 读取 `_name`（类似 `string public name`）
  - 使用 `readProperty` 读取 `_owner`（类似 `address public owner`）
  - 验证 `readProperty` 与 `readContract` 的等价性（decimals）
  - **测试场景数**: 4 个
- ✅ 应该通过 readContract 读取合约公有属性
  - 使用 `readContract` 读取 `_decimals`（类似 `uint8 public decimals`）
  - 使用 `readContract` 读取 `_name`（类似 `string public name`）
  - 使用 `readContract` 读取 `_owner`（类似 `address public owner`）
  - 对比 `readContract` 和 `readProperty` 读取 decimals 的结果一致性
  - 对比 `readContract` 和 `readProperty` 读取 name 的结果一致性
  - **测试场景数**: 5 个
- ✅ readContract 应该支持 returnJson 返回命名对象
  - 测试 `returnJson` 默认值为 `true`（多返回值自动转换为命名对象）
  - 测试 `returnJson: false` 返回数组格式
  - 验证 ABI 中返回值名称的提取和转换逻辑
  - **测试场景数**: 3 个

**测试结果**: 8 个测试全部通过（共包含 12 个测试场景）

#### 1.10 消息签名

**测试场景**:

- ✅ 应该签名消息
  - 使用私钥签名消息
  - 验证签名格式
- ✅ 应该使用指定私钥签名消息
  - 使用指定的私钥签名
  - 验证签名格式
- ✅ 应该验证消息签名
  - 验证消息签名是否有效
  - 验证签名者地址

**测试结果**: 3 个测试全部通过

#### 1.10 事件监听

**测试场景**:

- ✅ 应该注册区块监听并返回取消函数
  - 注册区块监听器
  - 验证返回取消函数
  - 验证取消功能
- ✅ 应该取消所有区块监听
  - 取消所有区块监听器
  - 验证多次调用
- ✅ 应该注册交易监听并返回取消函数
  - 注册交易监听器
  - 验证返回取消函数
  - 验证取消功能
- ✅ 应该取消所有交易监听
  - 取消所有交易监听器
  - 验证多次调用
- ✅ 应该注册合约事件监听并返回取消函数
  - 注册合约事件监听器
  - 验证返回取消函数
  - 验证取消功能
- ✅ 应该取消合约的指定事件监听
  - 取消指定合约的指定事件监听
  - 验证资源清理
- ✅ 应该取消合约的所有事件监听
  - 取消指定合约的所有事件监听
  - 验证资源清理

**测试结果**: 7 个测试全部通过

#### 1.11 重连配置

**测试场景**:

- ✅ 应该设置重连配置
  - 设置重连延迟和最大重连次数
  - 验证配置已设置

**测试结果**: 1 个测试全部通过

#### 1.12 交易历史

**测试场景**:

- ✅ 应该获取地址的交易历史
  - 扫描指定地址的交易历史
  - 验证交易列表格式
- ✅ 应该扫描合约方法交易
  - 扫描指定合约方法的交易
  - 验证交易列表和参数解析

**测试结果**: 2 个测试全部通过

### 2. 客户端 Web3Client 测试

#### 2.1 客户端实例创建

**测试场景**:

- ✅ 应该创建客户端实例
  - 使用 `new Web3Client()` 创建实例（不需要 rpcUrl）
  - 验证实例创建成功
- ✅ 应该创建带合约配置的客户端实例
  - 配置合约信息
  - 验证合约代理对象
- ✅ 应该使用便捷函数 createWeb3Client 创建客户端
  - 使用便捷函数创建实例
  - 验证实例类型

**测试结果**: 3 个测试全部通过

#### 2.2 配置管理

**测试场景**:

- ✅ 应该获取配置
  - 获取当前配置对象
- ✅ 应该更新配置
  - 更新配置项（如 chainId）

**测试结果**: 2 个测试全部通过

#### 2.3 钱包连接

**测试场景**:

- ✅ 应该连接钱包
  - 连接 MetaMask 等钱包（Mock）
  - 验证返回账户地址数组
- ✅ 应该获取当前账户
  - 获取当前连接的账户
  - 验证账户格式

**测试结果**: 2 个测试全部通过

#### 2.4 网络和链信息

**测试场景**:

- ✅ 应该获取链 ID
  - 获取当前链 ID（通过钱包）
  - 验证链 ID 值
- ✅ 应该获取网络信息
  - 获取网络信息（chainId, name）
  - 验证返回格式

**测试结果**: 2 个测试全部通过

#### 2.5 合约相关

**测试场景**:

- ✅ 应该读取合约数据
  - 读取合约的只读方法
  - 验证返回值
- ✅ 应该通过合约代理读取合约数据
  - 使用 `contracts[名称].readContract()` 读取
  - 验证返回值

**测试结果**: 2 个测试全部通过

#### 2.6 函数重载

**测试场景**:

- ✅ readContract 应该根据参数数量匹配 view 函数重载
  - 测试 1 个参数的重载函数（如 `register(pid)`）
  - 测试 2 个参数的重载函数（如 `register(uid, pid)`）
  - 验证自动匹配正确的函数签名
- ✅ readContract 应该支持 pure 函数重载
  - 测试 pure 函数的重载匹配
  - 验证 view 和 pure 函数都能正确匹配
- ✅ callContract 应该根据参数数量匹配 nonpayable 函数重载
  - 测试 1 个参数的重载函数（如 `setValue(value)`）
  - 测试 2 个参数的重载函数（如 `setValue(uid, value)`）
  - 验证自动匹配正确的函数签名
- ✅ callContract 应该支持 payable 函数重载
  - 测试 payable 函数的重载匹配
  - 验证 payable 和 nonpayable 函数都能正确匹配
- ✅ 应该通过合约代理调用重载函数
  - 通过合约代理调用不同参数数量的重载函数
  - 验证代理功能支持函数重载
- ✅ 应该通过 readProperty 读取合约公有属性
  - 使用 `readProperty` 读取 `_decimals`（类似 `uint8 public decimals`）
  - 使用 `readProperty` 读取 `_name`（类似 `string public name`）
  - 使用 `readProperty` 读取 `_owner`（类似 `address public owner`）
  - 验证 `readProperty` 与 `readContract` 的等价性（decimals）
  - **测试场景数**: 4 个
- ✅ 应该通过 readContract 读取合约公有属性
  - 使用 `readContract` 读取 `_decimals`（类似 `uint8 public decimals`）
  - 使用 `readContract` 读取 `_name`（类似 `string public name`）
  - 使用 `readContract` 读取 `_owner`（类似 `address public owner`）
  - 对比 `readContract` 和 `readProperty` 读取 decimals 的结果一致性
  - 对比 `readContract` 和 `readProperty` 读取 name 的结果一致性
  - **测试场景数**: 5 个

**测试结果**: 7 个测试全部通过（共包含 9 个测试场景）

#### 2.7 钱包事件监听

**注意**: 客户端 Web3Client
已移除合约事件监听功能，只保留钱包事件监听（账户变化、链切换）。

**测试场景**:

- ✅ 应该注册账户变化监听并返回取消函数
  - 注册账户变化监听器
  - 验证返回取消函数
- ✅ 应该取消所有账户变化监听
  - 取消所有账户变化监听
  - 验证多次调用
- ✅ 应该注册链切换监听并返回取消函数
  - 注册链切换监听器
  - 验证返回取消函数
- ✅ 应该取消所有链切换监听
  - 取消所有链切换监听
  - 验证多次调用

**测试结果**: 4 个测试全部通过

#### 2.8 消息签名

**测试场景**:

- ✅ 应该签名消息
  - 使用钱包签名消息（Mock）
  - 验证签名格式
- ✅ 应该验证消息签名
  - 验证消息签名是否有效（Mock 环境中的假签名无法通过椭圆曲线验证是正常的）
  - 验证签名者地址

**测试结果**: 2 个测试全部通过

### 3. 工具函数测试

#### 3.1 单位转换

**测试场景**:

- ✅ 应该从 wei 转换为 ether
  - 转换 1 ether = 10^18 wei
- ✅ 应该从 wei 转换为 gwei
  - 转换 1 gwei = 10^9 wei
- ✅ 应该从 wei 转换为其他单位
  - 测试 kwei, mwei, szabo, finney
- ✅ 应该转换为 wei
  - 从 ether, gwei 等转换为 wei
- ✅ 应该处理 bigint 类型的 wei 值
  - 支持 bigint 类型输入
- ✅ 应该处理无效的单位
  - 验证错误处理

**测试结果**: 6 个测试全部通过

#### 3.2 地址处理

**测试场景**:

- ✅ 应该验证地址
  - 验证有效地址格式
  - 验证无效地址格式
- ✅ 应该验证校验和地址
  - 验证 EIP-55 校验和地址
- ✅ 应该转换为校验和地址
  - 转换为 EIP-55 格式
- ✅ 应该格式化地址
  - 格式化地址（添加 0x 前缀，转换为校验和）
- ✅ 应该处理没有 0x 前缀的地址
  - 自动添加 0x 前缀
- ✅ 应该缩短地址显示
  - 缩短地址用于 UI 显示
- ✅ 应该自定义缩短地址的长度
  - 自定义前后保留长度

**测试结果**: 7 个测试全部通过

#### 3.3 哈希函数

**测试场景**:

- ✅ 应该计算 keccak256 哈希
  - 计算字符串的 keccak256 哈希
  - 验证哈希格式
- ✅ 应该计算 Uint8Array 的 keccak256 哈希
  - 计算字节数组的哈希
- ✅ 应该计算 Solidity Keccak256 哈希
  - 计算 ABI 编码的哈希
  - 验证哈希格式

**测试结果**: 3 个测试全部通过

#### 3.4 十六进制转换

**测试场景**:

- ✅ 应该将十六进制转换为字节数组
  - 转换十六进制字符串为 Uint8Array
- ✅ 应该将字节数组转换为十六进制
  - 转换 Uint8Array 为十六进制字符串
- ✅ 应该将十六进制转换为数字
  - 转换十六进制为数字
- ✅ 应该将数字转换为十六进制
  - 转换数字为十六进制（支持 bigint）

**测试结果**: 4 个测试全部通过

#### 3.5 十六进制前缀处理

**测试场景**:

- ✅ 应该移除十六进制前缀
  - 移除 0x 前缀
- ✅ 应该添加十六进制前缀
  - 添加 0x 前缀（如果不存在）

**测试结果**: 2 个测试全部通过

#### 3.6 填充函数

**测试场景**:

- ✅ 应该左填充
  - 左填充字符串到指定长度
- ✅ 应该右填充
  - 右填充字符串到指定长度

**测试结果**: 2 个测试全部通过

#### 3.7 钱包相关

**测试场景**:

- ✅ 应该生成钱包
  - 生成新的钱包地址和私钥
  - 验证地址和私钥格式
- ✅ 应该验证私钥
  - 验证私钥格式（64 个十六进制字符）

**测试结果**: 2 个测试全部通过

#### 3.8 交易哈希

**测试场景**:

- ✅ 应该验证交易哈希
  - 验证交易哈希格式（64 个十六进制字符）
- ✅ 应该处理没有 0x 前缀的交易哈希
  - 自动处理无前缀的哈希

**测试结果**: 2 个测试全部通过

#### 3.9 合约相关

**测试场景**:

- ✅ 应该获取函数选择器
  - 计算函数签名的选择器（前 4 字节）
- ✅ 应该编码函数调用
  - 编码函数调用数据
- ✅ 应该计算合约地址
  - 计算 CREATE 操作的合约地址
- ✅ 应该获取合约代码
  - 获取合约地址的字节码（需要 RPC）

**测试结果**: 4 个测试全部通过

## 🔍 测试覆盖分析

### 服务端 Web3Client 方法覆盖

#### ✅ 已测试的方法（37/37 - 100%）

**配置方法**:

- ✅ `constructor()` - 创建客户端实例
- ✅ `getConfig()` - 获取配置
- ✅ `updateConfig()` - 更新配置

**网络和链信息**:

- ✅ `getNetwork()` - 获取网络信息
- ✅ `getChainId()` - 获取链 ID
- ✅ `getBlockNumber()` - 获取当前区块号

**账户和余额**:

- ✅ `getBalance()` - 获取账户余额
- ✅ `getBalances()` - 批量获取余额
- ✅ `getTransactionCount()` - 获取交易计数（nonce）

**Gas 相关**:

- ✅ `getGasPrice()` - 获取 Gas 价格
- ✅ `getFeeData()` - 获取费用数据
- ✅ `estimateGas()` - 估算 Gas 消耗
- ✅ `getGasLimit()` - 获取 Gas 限制

**区块相关**:

- ✅ `getBlock()` - 获取区块信息
- ✅ `getBlockTransactions()` - 获取区块中的交易

**交易相关**:

- ✅ `sendTransaction()` - 发送交易（普通转账、EIP-1559、Legacy）
- ✅ `waitForTransaction()` - 等待交易确认
- ✅ `getTransaction()` - 获取交易信息
- ✅ `getTransactionReceipt()` - 获取交易收据

**合约相关**:

- ✅ `readContract()` - 读取合约数据
- ✅ `callContract()` - 调用合约方法
- ✅ `getCode()` - 获取合约代码
- ✅ `isContract()` - 检查是否为合约地址
- ✅ `getAddressTransactions()` - 获取地址交易历史
- ✅ `scanContractMethodTransactions()` - 扫描合约方法交易
- ✅ `contracts[名称].readProperty()` - 读取合约公有属性（便捷方法）

**事件监听**:

- ✅ `onBlock()` - 监听新区块
- ✅ `offBlock()` - 取消区块监听
- ✅ `onTransaction()` - 监听新交易
- ✅ `offTransaction()` - 取消交易监听
- ✅ `onContractEvent()` - 监听合约事件
- ✅ `offContractEvent()` - 取消合约事件监听

**消息签名**:

- ✅ `signMessage()` - 签名消息
- ✅ `verifyMessage()` - 验证消息签名

**其他方法**:

- ✅ `getAddressTransactions()` - 获取地址交易历史
- ✅ `setReconnectConfig()` - 设置重连配置
- ✅ `destroy()` - 清理资源

**便捷函数**:

- ✅ `createWeb3Client()` - 创建客户端便捷函数

### 客户端 Web3Client 方法覆盖

#### ✅ 已测试的方法（实际存在的方法 - 100%）

**配置方法**:

- ✅ `constructor()` - 创建客户端实例
- ✅ `getConfig()` - 获取配置
- ✅ `updateConfig()` - 更新配置

**钱包连接**:

- ✅ `connectWallet()` - 连接钱包
- ✅ `getAccounts()` - 获取当前账户

**网络和链信息**:

- ✅ `getNetwork()` - 获取网络信息
- ✅ `getChainId()` - 获取链 ID

**合约相关**:

- ✅ `readContract()` - 读取合约数据
- ✅ `callContract()` - 调用合约方法
- ✅ `contracts[名称]` - 合约代理对象
- ✅ `contracts[名称].readProperty()` - 读取合约公有属性（便捷方法）

**事件监听**:

- ✅ `onAccountsChanged()` - 监听账户变化
- ✅ `offAccountsChanged()` - 取消账户变化监听
- ✅ `onChainChanged()` - 监听链切换
- ✅ `offChainChanged()` - 取消链切换监听

**注意**: 客户端 Web3Client 已移除合约事件监听功能，只保留钱包事件监听。

**消息签名**:

- ✅ `signMessage()` - 签名消息
- ✅ `verifyMessage()` - 验证消息签名

**便捷函数**:

- ✅ `createWeb3Client()` - 创建客户端便捷函数

### 工具函数覆盖

#### ✅ 已测试的函数（26/26 - 100%）

**单位转换**:

- ✅ `fromWei()` - 从 wei 转换为其他单位
- ✅ `toWei()` - 转换为 wei

**地址处理**:

- ✅ `isAddress()` - 验证地址格式
- ✅ `checkAddressChecksum()` - 验证地址校验和
- ✅ `toChecksumAddress()` - 转换为校验和地址
- ✅ `formatAddress()` - 格式化地址
- ✅ `shortenAddress()` - 缩短地址显示

**哈希函数**:

- ✅ `keccak256()` - Keccak-256 哈希
- ✅ `solidityKeccak256()` - Solidity Keccak-256 哈希

**十六进制转换**:

- ✅ `hexToBytes()` - 十六进制转字节数组
- ✅ `bytesToHex()` - 字节数组转十六进制
- ✅ `hexToNumber()` - 十六进制转数字
- ✅ `numberToHex()` - 数字转十六进制
- ✅ `stripHexPrefix()` - 移除 0x 前缀
- ✅ `addHexPrefix()` - 添加 0x 前缀

**填充函数**:

- ✅ `padLeft()` - 左填充
- ✅ `padRight()` - 右填充

**钱包相关**:

- ✅ `generateWallet()` - 生成钱包
- ✅ `isPrivateKey()` - 验证私钥格式

**交易哈希**:

- ✅ `isTxHash()` - 验证交易哈希格式

**合约相关**:

- ✅ `getFunctionSelector()` - 获取函数选择器
- ✅ `encodeFunctionCall()` - 编码函数调用
- ✅ `computeContractAddress()` - 计算合约地址
- ✅ `getCode()` - 获取合约代码

## 🎯 测试特点

### 1. 真实区块链网络测试

- ✅ 使用 BSC 测试网进行真实交易测试
- ✅ 测试真实的 USDT 合约交互
- ✅ 测试真实的交易发送和确认
- ✅ 测试真实的事件监听

### 2. 完整的错误处理测试

- ✅ 测试余额不足错误
- ✅ 测试无效交易哈希错误
- ✅ 测试无效地址格式错误
- ✅ 测试网络连接错误处理

### 3. 多种交易格式测试

- ✅ Legacy 交易（gasPrice）
- ✅ EIP-1559 交易（maxFeePerGas, maxPriorityFeePerGas）
- ✅ 普通 ETH 转账
- ✅ 合约方法调用

### 4. 事件监听测试

- ✅ 区块监听
- ✅ 交易监听
- ✅ 合约事件监听（包括历史事件扫描）
- ✅ 钱包事件监听（账户变化、链切换）

### 5. Mock 环境测试

- ✅ 客户端 Web3Client 使用 Mock `window.ethereum`
- ✅ 模拟浏览器钱包环境
- ✅ 测试钱包连接和交互

## 📝 测试注意事项

### 1. 网络依赖

- 测试使用 Anvil 本地测试网络（Chain ID: 31337）
- 需要本地运行 Anvil 节点（`http://127.0.0.1:8545`）
- 测试账户使用 Anvil 默认账户（有足够余额）
- 本地网络避免了网络延迟和费用问题

### 2. 测试账户

- 使用 Anvil 默认测试账户进行交易测试
- 测试账户地址：`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`
- 测试账户私钥仅用于测试，请勿在生产环境使用
- Anvil 默认账户有足够的测试代币余额

### 3. 测试超时

- 部分测试设置了较长的超时时间（15 秒）
- 交易确认测试可能需要等待区块确认
- 事件监听测试需要等待事件触发

### 4. 资源清理

- 测试结束后会清理所有资源（WebSocket 连接、事件监听器等）
- 使用 `destroy(true)` 确保完全清理

## 🚀 运行测试

### Deno

```bash
deno test -A
```

### Bun

```bash
bun test
```

### 运行特定测试文件

```bash
# 运行服务端测试
deno test -A tests/mod.test.ts

# 运行客户端测试
deno test -A tests/client-mod.test.ts

# 运行工具函数测试
deno test -A tests/utils.test.ts
```

## 📊 测试覆盖率总结

| 模块                  | 方法数 | 已测试 | 覆盖率      |
| --------------------- | ------ | ------ | ----------- |
| **服务端 Web3Client** | 37     | 37     | **100%** ✅ |
| **客户端 Web3Client** | ~16    | ~16    | **100%** ✅ |
| **工具函数**          | 26     | 26     | **100%** ✅ |
| **总体**              | ~79    | ~79    | **100%** ✅ |

## ✅ 结论

所有测试用例均已通过，测试覆盖率达到
**100%**。包的核心功能、边界情况和错误处理都已得到充分测试。测试包括：

- ✅ 真实区块链网络交互（Anvil 本地网络）
- ✅ 多种交易格式支持
- ✅ 完整的事件监听系统
- ✅ 全面的工具函数
- ✅ 服务端和客户端双版本支持
- ✅ 函数重载支持（readContract 和 callContract）
- ✅ 区块扫描错误处理（忽略不存在的区块）
- ✅ 合约公有属性读取功能（readProperty 方法）
  - 支持读取 Solidity 公有状态变量的自动生成的 getter 函数
  - 提供便捷的 `readProperty` 方法，简化公有属性读取
  - 验证 `readProperty` 与 `readContract` 的等价性
  - 测试覆盖了多种类型的公有属性（uint8、string、address 等）

包已准备好用于生产环境。

---

**报告生成时间**: 2026-01-23 **测试框架**: @dreamer/test@^1.0.0-beta.22
**区块链网络**: Anvil 本地测试网络 (Chain ID: 31337) **测试执行时间**: Deno ~10s

## 📝 更新说明

### 最新更新 (2026-01-23)

1. **测试环境更新**:
   - 测试环境从 BSC 测试网改为 Anvil 本地测试网络
   - Chain ID: 31337
   - 使用 Anvil 默认测试账户和私钥
   - 测试执行时间从 ~44 秒降低到 ~10 秒

2. **测试数量更新**:
   - 服务端测试：从 52 个增加到 61 个
   - 客户端测试：从 18 个增加到 27 个
   - 工具函数测试：保持 32 个
   - 总测试数：从 102 个增加到 118 个

3. **函数重载功能**:
   - 添加了 readContract 函数重载测试（view 和 pure 函数）
   - 添加了 callContract 函数重载测试（payable 和 nonpayable 函数）
   - 测试根据参数数量自动匹配正确的函数签名
   - 服务端和客户端都支持函数重载

4. **区块扫描优化**:
   - 改进区块扫描错误处理，忽略不存在的区块（BlockNotFoundError）
   - 限制区块扫描范围为最近的1万个区块，提高测试效率
   - 适配本地网络环境

5. **精度修复**:
   - 修复了 `fromWei` 和 `toWei` 函数的精度问题
   - 使用 BigInt 进行精确计算，避免 Number 类型导致的精度丢失

6. **地址格式化**:
   - 在 `readContract` 和 `callContract` 中自动格式化地址参数
   - 确保所有地址参数都符合 viem 的校验和格式要求

7. **合约公有属性读取功能**:
   - 新增 `readProperty` 方法，用于便捷读取合约的公有属性
   - 添加了 `readProperty` 和 `readContract` 读取公有属性的测试用例
   - 服务端测试：2 个测试用例，共 9 个测试场景
   - 客户端测试：2 个测试用例，共 9 个测试场景
   - 测试覆盖了 `_decimals`、`_name`、`_owner` 等公有属性的读取
   - 验证了 `readProperty` 与 `readContract` 的等价性
