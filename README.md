<p align="center">
  <img src="assets/mark.svg" alt="" width="64" height="64">
</p>
<h1 align="center">Research Switch</h1>
<p align="center">Manage search API keys, MCP servers and skills for AI agents.</p>
<p align="center">
  <a href="https://github.com/Sraconni/research-switch/releases/latest"><img alt="Latest Windows x64 release" src="https://img.shields.io/github/v/release/Sraconni/research-switch?style=flat-square&amp;label=Windows%20x64&amp;color=4565D8&amp;logo=github&amp;logoColor=white"></a>
  <a href="LICENSE"><img alt="GPL-3.0" src="https://img.shields.io/badge/License-GPL--3.0-4565D8?style=flat-square"></a>
</p>

Each search uses the next enabled key. Check credits, see the rotation order and replace keys without restarting your client.

![Tavily key pool showing remaining credits, usage and the next key for search](assets/screenshots/key-pool.png)

## Quick start

Download the [Windows x64 release](https://github.com/Sraconni/research-switch/releases/latest) for Windows 10 or 11. Install [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) if needed.

1. **Key pool** — Choose a provider and add or import API keys.
2. **MCP server** — Connect the local MCP server to your client.
3. **Skills** — Install the skills you need.

Restart your client after setup. You can set a default search provider under **Clients**.

![Clients showing MCP connections, installed skills and search preferences](assets/screenshots/mcp-and-skills.png)

<details>
<summary><b>Upgrading from codex-tavily-pool</b></summary>

Close the old app and Codex, then open `research-switch.exe` and confirm the migration. You can also start it later in **Settings**.

Research Switch copies your Tavily keys, rotation and usage to `%LOCALAPPDATA%\io.github.sraconni.research-switch\data\tavily`. The original data stays in place. Existing pools are never merged automatically.

The managed `tavily_local` connection keeps its name. Migration leaves your existing skills, reference files and personal search rules unchanged.

</details>

<details>
<summary><b>Usage in dark mode</b></summary>

![Tavily usage in dark mode showing call counts by tool and API key](assets/screenshots/usage-dark.png)

</details>

<details>
<summary><b>Import multiple keys</b></summary>

Use one UTF-8 text file per provider with one key per line. Blank lines, duplicates and `#` comments are skipped.

```text
tvly-example-key-00000001
tvly-example-key-00000002
```

Use only keys authorized for the same workload. Keys on the same account or team may share limits.

The app encrypts keys with Windows DPAPI. Your TXT file stays in plain text. Keep it out of Git.

</details>

<details>
<summary><b>Build from source</b></summary>

Install Node.js 22.12+, Python 3.13, stable Rust (MSVC x64), Visual Studio C++ Build Tools and the Windows SDK. Run from the project root in PowerShell.

```powershell
npm ci --ignore-scripts
python build.py release
.\build\bin\research-switch.exe --isolated
```

Omit `--isolated` to use your own vault and client settings.

**Other commands**

```powershell
# Live development
python build.py dev

# Offline tests (requires Chrome)
python build.py tests

# Windows UI tests (requires PowerShell 7)
npm run test:desktop -- .\build\bin\research-switch.exe

# Check dependency licenses after building
python -B .github/scripts/licenses.py

# Package the EXE and SHA256SUMS in outputs/<version>/
python package.py
```

</details>

## License and credits

Read the licenses offline in **Settings → About** and **Settings → Credits**. The **Source code** downloads in each release contain the matching source and build instructions.

- **Code** · [GNU GPL v3.0](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.txt)
- **Skill sources** · [Tavily Skills](https://github.com/tavily-ai/skills) (MIT) · [Exa MCP Server](https://github.com/exa-labs/exa-mcp-server) (MIT)
- **Icons** · [Kubai Icons](https://icons.kubai.design/) (MIT) · [GitHub](https://github.com/kubai087/kubai-icons)
