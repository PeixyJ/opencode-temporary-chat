# OpenCode Temporary Chat

**English** · [简体中文](README.zh-CN.md)

OpenCode Temporary Chat lets you ask questions in a new OpenCode Desktop tab without choosing a project or losing your draft. The plugin disables tools for that chat and creates a separate workspace **when you send your first message**. You can resume the conversation from session history.

## Quick install

```sh
opencode plugin add github:PeixyJ/opencode-temporary-chat#main
```

In OpenCode Desktop, approve **临时聊天** (Temporary Chat) when prompted. The plugin may take a few seconds to load. Click the chat bubble in the title bar or press **⌘⇧J** on macOS or **Ctrl+Shift+J** on Windows and Linux.

The command installs both the desktop and server components globally. `#main` lets OpenCode check the branch for updates. If you already installed a local copy, keep just one entry in your `plugins` array.

<details>
<summary>macOS: <code>opencode</code> command not found</summary>

If OpenCode Desktop is in `/Applications`, use its bundled CLI:

```sh
"/Applications/OpenCode.app/Contents/Resources/opencode-cli" plugin add github:PeixyJ/opencode-temporary-chat#main
```

</details>

Tested with OpenCode Desktop 2.7.0 on macOS. The plugin uses the experimental [GUI plugin API](https://opencode.ai/docs/build/plugins/gui/) and requires a local OpenCode service.

## Usage

1. Click the chat bubble on the right side of the title bar, use the shortcut above, or choose **新建临时聊天** (New Temporary Chat) in the command palette.
2. Use the native composer to select a model, adjust reasoning effort, and ask your question. You can type a draft and close the tab without creating a folder.
3. To resume a chat, open **Search sessions** in the upper left and search by title. Follow-up messages use the same workspace.

Before the first message, the directory picker shows `Temporary-Chat`, a folder bundled with the plugin. When you send the message, OpenCode moves the session into its own folder. OpenCode saves the messages, and the plugin never automatically deletes chat history or workspace folders.

**Returning to a project:** Switch back to your project tab before starting a new session. If you start one from a temporary chat, OpenCode may reuse that chat's folder, where tools are disabled. You can check or change the directory below the composer before sending.

If session search is empty after a restart, open a blank tab from a regular project and try searching again. You can leave the draft empty.

## Update or remove

Once the plugin has loaded, you can check for and install updates manually:

```sh
opencode plugin update github:PeixyJ/opencode-temporary-chat#main
```

To remove it from the global configuration:

```sh
opencode plugin remove github:PeixyJ/opencode-temporary-chat#main
```

## Manual installation

Use this alternative if you want to run a local copy of the source code. Skip it if you used the quick install command.

1. [Download and extract the source archive](https://github.com/PeixyJ/opencode-temporary-chat/archive/refs/heads/main.zip) or clone the repository. From the repository root, copy `package.json`, `gui/`, and `server/` into the global OpenCode configuration directory. On macOS and Linux, run:

   ```sh
   config="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
   target="$config/local-plugins/opencode-temporary-chat"
   mkdir -p "$target"
   cp -R package.json gui server "$target/"
   ```

2. Register the plugin in `opencode.json` or `opencode.jsonc` in that configuration directory. If you already have a `plugins` array, append the path below and keep the other entries.

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["./local-plugins/opencode-temporary-chat"]
   }
   ```

3. When OpenCode Desktop asks for permission to enable **临时聊天** (Temporary Chat), approve the request. You may need to approve it again after an update.

To disable the local copy, remove its entry from `plugins`. Keep the workspace folders for any chats you want to resume.

## Workspace location

The first message creates the default root directory, `~/Documents/OpenCode-Temporary-Chat/`, if it doesn't already exist. Each chat folder uses the local date and time of its first message plus a random suffix, such as `20261230-164005-YQ88kK`. Chats started in the same second get separate folders.

To change the location, replace the existing entry in the `plugins` array in `~/.config/opencode/opencode.json` or `opencode.jsonc` with this object:

```json
{
  "package": "github:PeixyJ/opencode-temporary-chat#main",
  "options": { "directory": "~/Documents/Quick-Chats" }
}
```

For a manual installation, keep `./local-plugins/opencode-temporary-chat` as the `package` value. Set `directory` to an absolute path or one starting with `~/`. Choose a folder outside your project repositories. Existing chats keep their original folders.

## Permissions and data

- The desktop plugin requests `server-rpc` permission to locate the bundled draft folder. On the first message, the server plugin creates a workspace and calls `session.move` to move the session there.
- Each workspace contains a `.opencode/` directory with a marker file and permission rules that deny tool use. The plugin also removes tools from model requests in these workspaces. Regular projects keep their own settings.
- The plugin does not read messages, drafts, or files from your original project. OpenCode still uses your global configuration, system instructions, and model provider. Requests can include environment details such as the workspace path. Handle sensitive information as you would in a regular session.

## Development

Use Node.js 24 or 26 and npm. From the repository root, run:

```sh
npm ci --ignore-scripts
npm run check
npm test
npm pack --dry-run --ignore-scripts
```

`gui/init.ts` registers the button and keyboard shortcut. `server/index.ts` registers the RPC method and session hooks. `server/workspace.ts` creates workspaces and moves sessions. Include `server/Temporary-Chat/opencode.json` when packaging the plugin so the draft folder retains its permission rules.

The automated tests use temporary directories and mock sessions. They require no model API key. After changing desktop behavior, follow the [manual testing checklist](docs/testing.md) (in Chinese).
