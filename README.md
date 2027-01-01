<p align="center">
  <img src="assets/mark.svg" alt="" width="64" height="64">
</p>
<h1 align="center">codex-tavily-pool</h1>
<p align="center">Rotate Tavily API keys in Codex through one local MCP server.</p>
<p align="center">
  <a href="https://github.com/Sraconni/codex-tavily-pool/releases/latest"><img alt="Latest Windows x64 release" src="https://img.shields.io/github/v/release/Sraconni/codex-tavily-pool?style=flat-square&amp;label=Windows%20x64&amp;color=4565D8&amp;logo=github&amp;logoColor=white"></a>
  <a href="LICENSE"><img alt="GPL-3.0" src="https://img.shields.io/badge/License-GPL--3.0-4565D8?style=flat-square"></a>
</p>

Each search uses the next enabled key. Check credits, see the rotation order and replace keys without restarting Codex.

![Key pool showing remaining credits, the next key for search, and calls by tool for the selected key](assets/screenshots/key-pool.png)

## Quick start

Download [`codex-tavily-pool.exe`](https://github.com/Sraconni/codex-tavily-pool/releases/latest/download/codex-tavily-pool.exe) for Windows 10 or 11 (x64). Install [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) if needed.

1. **Skills** — Install and update Tavily’s official skills from GitHub.
2. **MCP server** — Connect Codex to Tavily without editing configuration files.
3. **Key pool** — Add or import [Tavily API keys](https://app.tavily.com/) into an encrypted local vault.

Restart Codex once after setup. It starts the server on demand, so you can close the manager.

![Local MCP server enabled with five tools and all six official Tavily skills installed](assets/screenshots/mcp-and-skills.png)

<details>
<summary><b>Usage in dark mode</b></summary>

![Usage in dark mode showing call counts by tool and API key](assets/screenshots/usage-dark.png)

</details>

<details>
<summary><b>Import multiple keys</b></summary>

Use a UTF-8 text file with one key per line. Blank lines, duplicates and `#` comments are skipped.

```text
tvly-example-00000001
tvly-example-00000002
```

Use only keys authorized for the same workload. Keys on one account may share a credit limit.

The app encrypts keys with Windows DPAPI. Your TXT file stays in plain text. Keep it out of Git.

</details>

<details>
<summary><b>Build from source</b></summary>

Install Node.js 22.12+, Python 3.13, stable Rust (MSVC x64), Visual Studio C++ Build Tools and the Windows SDK. Run from the project root in PowerShell.

```powershell
npm ci --ignore-scripts
python build.py release
.\build\bin\codex-tavily-pool.exe --isolated
```

Omit `--isolated` to use your own vault and Codex profile.

**Other commands**

```powershell
# Live development
python build.py dev

# Offline tests (requires Chrome)
python build.py tests

# Windows UI tests (requires PowerShell 7)
npm run test:desktop -- .\build\bin\codex-tavily-pool.exe

# Check dependency licenses after building
python -B .github/scripts/licenses.py

# Package the EXE and SHA256SUMS in outputs/<version>/
python package.py
```

</details>

## License and credits

Read the licenses offline in **Settings → About** and **Settings → Credits**. The **Source code** downloads in each release contain the matching source and build instructions.

- **Code** · [GNU GPL v3.0](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.txt)
- **Skills** · [Tavily Skills](https://github.com/tavily-ai/skills) (MIT)
- **Icons** · [Kubai Icons](https://icons.kubai.design/) (MIT) · [GitHub](https://github.com/kubai087/kubai-icons)
