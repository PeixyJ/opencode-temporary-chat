# OpenCode Temporary Chat

[English](README.md) · **简体中文**

OpenCode Temporary Chat 是一款 OpenCode Desktop 插件，让你无需选择项目就能提问。插件在新的原生标签中打开聊天，保留当前草稿，并禁用临时聊天中的工具。**发送第一条消息时才会创建独立工作目录**。关闭标签后，你仍可以从会话历史继续聊天。

## 快速安装

```sh
opencode plugin add github:PeixyJ/opencode-temporary-chat#main
```

在 OpenCode Desktop 的「临时聊天」授权提示中点击「启用」。首次加载可能需要几秒钟。点击标题栏的气泡图标，或按 **⌘⇧J**（macOS）或 **Ctrl+Shift+J**（Windows / Linux），即可开始聊天。

这条命令会全局安装桌面端和服务端组件。`#main` 让 OpenCode 跟踪主分支的更新。如果你已手动安装本地副本，请在 `plugins` 数组中只保留一个安装来源。

<details>
<summary>macOS 提示找不到 <code>opencode</code> 命令</summary>

如果 OpenCode Desktop 安装在「应用程序」目录，可以直接使用它自带的命令行工具：

```sh
"/Applications/OpenCode.app/Contents/Resources/opencode-cli" plugin add github:PeixyJ/opencode-temporary-chat#main
```

</details>

已在 macOS 的 OpenCode Desktop 2.7.0 上验证。插件使用实验性的 [GUI 插件接口](https://opencode.ai/docs/build/plugins/gui/)，并需要本机 OpenCode 服务。

## 使用

1. 点击标题栏右侧的气泡图标，使用上面的快捷键，或在命令面板选择「新建临时聊天」。
2. 在新标签里选择模型、调整推理强度，直接提问。原标签的草稿会保留。只打开、打字或关闭未发送的草稿都不会创建聊天文件夹。
3. 点击聊天页右上角的「关闭临时聊天」，或按 **⌘W**（macOS）或 **Ctrl+W**（Windows / Linux），选择是否保留文件夹。之后可以从左上角的「搜索会话」按标题找回聊天。

### 关闭临时聊天

临时聊天有了独立文件夹后，使用聊天页的关闭按钮或默认关闭快捷键，会先弹出「是否保存临时聊天文件夹？」。**选「是」或「否」后才会关闭标签**。两种选择都会保留 OpenCode 的聊天记录。

- **是，保留**：关闭标签，保留文件夹，继续聊天时沿用原目录。
- **否，删除**：关闭标签，将会话移回插件自带的 `Temporary-Chat` 草稿位置，再删除本次聊天的独立文件夹。查看历史不会创建文件夹，再次发送消息时会新建一个。
- **按 Esc 或点击弹窗外部**：取消关闭，标签、文件夹和未发送的追问都保留。

点击**标签栏的 ×** 也会弹出确认框。OpenCode Desktop 2.7.0 在移除标签后才会通知插件，插件会把同一会话恢复到原位，等待你选择。消息可能短暂重新加载。想让聊天页面始终留在原处，可以用聊天页的「关闭临时聊天」或快捷键。

关闭未发送的草稿或普通项目标签时不会弹出此提示。如果模型还在回复，插件会等回复结束再清理。插件只删除当前保存位置下由它创建且内容未变的独立文件夹。其他会话仍在使用、包含额外文件或配置被修改的文件夹都会保留。

**返回普通项目**：关闭临时聊天或切回原项目标签，再点「新建会话」。从临时聊天直接点「新建会话」时，OpenCode 可能沿用刚才的临时目录，该目录仍会禁用工具。发送前可在输入框下方确认或切换工作目录。

如果重启后「搜索会话」列表为空，可以从普通项目新建一个空白标签，再打开「搜索会话」。这个操作无需发送消息。

## 更新与卸载

插件加载完成后，可以手动检查并安装更新：

```sh
opencode plugin update github:PeixyJ/opencode-temporary-chat#main
```

从全局配置中卸载：

```sh
opencode plugin remove github:PeixyJ/opencode-temporary-chat#main
```

## 手动安装

如果想直接运行本地源码，可以按以下步骤安装。已经使用快速安装命令的用户可以跳过本节。

1. [下载源码压缩包](https://github.com/PeixyJ/opencode-temporary-chat/archive/refs/heads/main.zip)并解压，或克隆仓库。进入仓库根目录，将 `package.json`、`gui/` 和 `server/` 一起复制到 OpenCode 的全局配置目录下。macOS / Linux 示例：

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

要停用本地副本，从 `plugins` 中移除该条目。请保留已有聊天使用的工作目录，以便日后恢复历史。

## 保存位置

默认根目录为 `~/Documents/OpenCode-Temporary-Chat/`，第一次发送时自动创建。子目录以首次发送的本地时间和随机后缀命名，例如 `20261230-164005-YQ88kK`，同一秒发送多个聊天也能区分。

需要更换位置时，在 `~/.config/opencode/opencode.json` 或 `opencode.jsonc` 的 `plugins` 数组中将现有插件条目替换为下方对象：

```json
{
  "package": "github:PeixyJ/opencode-temporary-chat#main",
  "options": { "directory": "~/Documents/Quick-Chats" }
}
```

如果使用手动安装，请将 `package` 保持为 `./local-plugins/opencode-temporary-chat`。`directory` 支持绝对路径和 `~/` 开头的路径。建议选择项目仓库之外的独立目录。修改位置只影响新聊天，已有聊天仍使用原来的目录。

## 权限与数据

- 启用插件时，桌面端会请求 `server-rpc` 权限，用于获取草稿目录和管理临时文件夹。服务端插件在首次发送和删除独立文件夹前，通过 OpenCode 的 `session.move` 接口切换会话位置。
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

`gui/init.ts` 注册新建聊天按钮和快捷键；`gui/close.ts` 处理关闭请求和确认弹窗；`server/index.ts` 注册服务端方法及会话钩子；`server/workspace.ts` 负责目录创建、校验、清理和会话迁移。`server/Temporary-Chat/opencode.json` 是草稿目录的权限配置，打包时需要保留。

自动测试使用临时目录和模拟会话，无需模型密钥。修改桌面端行为后，请按照[手动验证清单](docs/testing.md)检查原生交互。
