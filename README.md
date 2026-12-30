# OpenCode Temporary Chat

在 OpenCode Desktop 里随手问个问题，无需先选择项目。插件使用原生输入框和模型选择器，**第一次发送时才创建独立工作目录**。关闭标签后仍能从会话历史继续追问。

## 使用

1. 点击标题栏右侧的气泡图标，或按 **⌘⇧J**（Windows / Linux：**Ctrl+Shift+J**）。也可以在命令面板选择「新建临时聊天」。
2. 在新标签里选择模型、调整推理强度，直接提问。原标签的草稿会保留。只打开、打字或关闭未发送的草稿都不会创建聊天文件夹。
3. 从左上角的「搜索会话」按标题找回聊天。追问会沿用原来的工作目录。

发送前，工作目录栏显示插件自带的 `Temporary-Chat`。发送后，OpenCode 会将会话移到新目录。消息由 OpenCode 保存，插件不会自动清理历史和文件夹。

**返回普通项目**：关闭临时聊天或切回原项目标签，再点「新建会话」。从临时聊天直接点「新建会话」时，OpenCode 可能沿用刚才的临时目录，该目录仍会禁用工具。发送前可在输入框下方确认或切换工作目录。

如果重启后「搜索会话」列表为空，可以从普通项目新建一个空白标签，再打开「搜索会话」。这个操作无需发送消息。

## 安装

已在 macOS 的 OpenCode Desktop 2.7.0 上验证。插件使用实验性的 [GUI 插件接口](https://opencode.ai/docs/build/plugins/gui/)，并需要本机 OpenCode 服务。

1. 下载仓库源码并解压，或克隆后进入仓库根目录。将 `package.json`、`gui/` 和 `server/` 一起复制到 OpenCode 的全局配置目录下。macOS / Linux 示例：

   ```sh
   config="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
   target="$config/local-plugins/opencode-temporary-chat"
   mkdir -p "$target"
   cp -R package.json gui server "$target/"
   ```

2. 在该配置目录的 `opencode.json` 或 `opencode.jsonc` 里添加插件。已有 `plugins` 数组时，只需追加下方的路径，保留其他配置。

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["./local-plugins/opencode-temporary-chat"]
   }
   ```

3. 在 OpenCode Desktop 的「临时聊天」授权提示中确认启用。更新插件后，应用可能再次请求授权。

要停用插件，从 `plugins` 中移除该条目。请保留已有聊天使用的工作目录，以便日后恢复历史。

## 保存位置

默认根目录为 `~/Documents/OpenCode-Temporary-Chat/`，第一次发送时自动创建。子目录以首次发送的本地时间和随机后缀命名，例如 `20261230-164005-YQ88kK`，同一秒发送多个聊天也能区分。

需要更换位置时，在 `plugins` 数组中将插件路径替换为下方对象：

```json
{
  "package": "./local-plugins/opencode-temporary-chat",
  "options": { "directory": "~/Documents/Quick-Chats" }
}
```

支持绝对路径和 `~/` 开头的路径。建议选择项目仓库之外的独立目录。修改位置只影响之后新建的空间，已有历史仍使用原来的目录。

## 权限与数据

- 启用插件时，桌面端会请求 `server-rpc` 权限，用于获取本机已有的草稿目录。收到第一条消息后，服务端插件在配置的根目录下创建独立文件夹，并通过 OpenCode 的 `session.move` 接口切换会话位置。
- 新目录的 `.opencode/` 内包含仅对该空间生效的权限配置和识别标记。按纯聊天用途，插件从这些空间的模型请求中移除工具，并通过目录权限规则禁止工具操作。普通项目保持原设置。
- 插件不读取原会话的消息、草稿或项目内容。原生会话仍使用 OpenCode 的全局配置、系统提示和模型服务商，可能包含新目录路径等环境信息。请按普通会话处理敏感信息。

## 开发

建议使用 Node.js 24 或 26 和 npm。在仓库根目录运行：

```sh
npm ci --ignore-scripts
npm run check
npm test
npm pack --dry-run --ignore-scripts
```

`gui/init.ts` 注册按钮和快捷键；`server/index.ts` 注册服务端方法及会话钩子；`server/workspace.ts` 负责目录创建和会话迁移。`server/Temporary-Chat/opencode.json` 是草稿目录的权限配置，打包时需要保留。

自动测试使用临时目录和模拟会话，无需模型密钥。修改桌面端行为后，请按照[手动验证清单](docs/testing.md)检查原生交互。
