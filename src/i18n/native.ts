// The embedded manager also runs independently. Its existing messages and
// DPAPI fields must stay compatible with older clients. Translate only the
// protocol's known messages, never user names, paths, keys or raw exceptions.
export const nativeEnglish: Readonly<Record<string, string>> = {
  "操作未完成，请刷新后重试。": "Couldn’t complete the operation. Refresh and try again.",
  "请先停止用量检测。": "Stop the usage check first.",
  "请选择 TXT 文本文件。": "Choose a TXT file.",
  "无法打开所选文件。": "Couldn’t open the selected file.",
  "无法读取所选文件。": "Couldn’t read the selected file.",
  "文件超过 256 KB，请检查是否选对了文件。":
    "This file exceeds 256 KB. Check that you selected the right file.",
  "请将文件保存为 UTF-8 编码后重试。": "Save the file as UTF-8 and try again.",
  "已有用量检测正在运行。": "A usage check is already running.",
  "无法读取检测缓存，已停止发送请求。": "Couldn’t read the usage cache. Requests have stopped.",
  "正在处理另一项组件操作，请稍候。": "Wait for the current setup task to finish.",
  "这把密钥已经存在，请勿重复添加。": "This key is already in the vault.",
  "密钥库最多可保存 64 把密钥。": "The vault holds up to 64 keys.",
  "请输入以 tvly- 开头的完整 Tavily API Key。": "Enter the complete Tavily API key starting with tvly-.",
  "名称须为 1 至 28 个字符，请勿将密钥写入名称。":
    "Use 1–28 characters for the name and keep the API key out of it.",
  "检测已停止。": "Usage check stopped.",
  "无法初始化系统网络组件。": "Couldn’t start the Windows network client.",
  "无法准备内置 MCP，请检查本地文件权限和剩余空间。":
    "Couldn’t prepare the bundled server. Check file permissions and free disk space.",
  "内置组件完整性校验未通过，未运行本地服务。":
    "The bundled components failed verification. The server did not start.",
  "本地组件未返回有效结果，请刷新状态后重试。":
    "The local component returned an invalid result. Refresh and try again.",
  "未知组件操作。": "Unknown setup operation.",
  "隔离开发环境不会卸载 Codex 的实际插件。":
    "Isolated mode cannot remove plugins from your real Codex account.",
  "无法读取最新轮询统计。请关闭占用统计文件的程序后重试。":
    "Can’t read the rotation history. Close any apps using the file and try again.",
  "无法识别本地数据格式，已保留原文件。请检查密钥库或使用原版管理器。":
    "Unknown local data format. The file was preserved. Check the vault or use the original manager.",
  "数据已在其他窗口变更。请刷新后重试，未覆盖原文件。":
    "Another window changed this data. The file was preserved. Refresh and try again.",
  "无法安全读写本地数据，请检查文件权限和磁盘空间。":
    "Can’t access local data safely. Check file permissions and free disk space.",
  "Windows 无法解密或保护本地数据，请使用创建密钥库的账户。":
    "Windows can’t encrypt or decrypt the data. Sign in with the account that created the vault.",
  "数据目录包含链接或无法访问，已停止操作。":
    "The data directory contains a link or can’t be accessed. Operation stopped.",
  "旧备份目录已改为链接，已停止。": "The legacy backup directory is now a link. Operation stopped.",
  "目标是链接，请先确认实际文件位置。": "The destination is a link. Check where it points before continuing.",
  "目标文件异常大，已停止操作。": "The target file is unexpectedly large. Operation stopped.",
  "文件已被其他程序修改，请重新打开 MCP 管理。":
    "Another program changed the file. Reopen the MCP server page.",
  "文件已变更，请刷新后再试。": "The file changed. Refresh and try again.",
  "配置文件有不兼容的字段，未写入。":
    "The configuration contains unsupported fields. No settings were written.",
  "无法安全解析 config.toml，请先检查 TOML 语法。":
    "Couldn’t read config.toml safely. Check the TOML syntax.",
  "保存前校验失败，未修改配置。": "Verification failed before saving. Settings are unchanged.",
  "本机服务握手失败，未启用该版本。": "The local handshake failed. This server version was not enabled.",
  "服务无法读取启用的密钥，请先添加或启用密钥。":
    "The server can’t read active keys. Add or enable one first.",
  "密钥库中的格式异常，未启用。": "Invalid vault format. The server was not enabled.",
  "内置技能包异常。": "The bundled skills archive is invalid.",
  "技能包不完整。": "The skills archive is incomplete.",
  "技能文件位置不正确。": "A skill file is in the wrong location.",
  "发现技能目录链接，请手动确认。": "A skill directory contains a link. Check it before continuing.",
  "回滚时遇到外部修改或文件占用，请检查配置后重试。":
    "A changed or locked file interrupted rollback. Check your settings before retrying.",
  "无法读取加密记录，请使用原 Windows 账户。":
    "Couldn’t read the encrypted record. Use the original Windows account.",
  "记录属于另一处 Codex 配置，请使用原 CODEX_HOME。":
    "This record belongs to another Codex profile. Use the original CODEX_HOME.",
  "没有待清理的迁移。": "No migration needs cleanup.",
  "已迁移到 GitHub，市场版插件及专属缓存和设置已清理。请重启 Codex。":
    "Switched to GitHub. The marketplace plugin, its cache and its settings were removed. Restart Codex.",
  "检测到市场插件，需明确确认卸载后再迁移。":
    "Marketplace plugin detected. Confirm its removal before migrating.",
  "请先完成市场版清理。": "Finish marketplace cleanup first.",
  "没有可更新的 GitHub Skills。": "No GitHub skills are available to update.",
  "已有手工安装的 Tavily Skills，未覆盖。": "Manually installed Tavily skills were found and left untouched.",
  "已安装 GitHub 版本，请使用检查更新。": "GitHub skills are installed. Select Check for updates.",
  "有手工修改的技能文件，本次未覆盖。": "Manually edited skill files were left untouched.",
  "技能文件被其他程序修改，未执行市场版卸载。":
    "Another program changed a skill file. The marketplace plugin was not removed.",
  "Codex 未确认卸载。已撤销本次 Skills 安装，请检查登录和团队权限。":
    "Codex did not confirm removal. Skill installation was rolled back. Check sign-in and team permissions.",
  "Codex 卸载响应超时或无法核对。已保留 GitHub Skills，未强删缓存。请刷新后确认插件状态。":
    "Codex removal timed out or could not be verified. GitHub skills and cache were kept. Refresh to check plugin status.",
  "GitHub Skills 已安装。请关闭其他 Codex 窗口后刷新，点击「完成清理」。":
    "GitHub skills installed. Close other Codex windows, refresh and select Finish cleanup.",
  "未发现管理器安装的 Skills。": "No skills installed by the manager were found.",
  "请先完成迁移清理。": "Finish migration cleanup first.",
  "部分 Skills 被手动修改，未移除任何文件。": "Some skills were edited manually. No files were removed.",
  "已移除本工具安装的 Skills。请重新打开 Codex。": "Managed skills removed. Restart Codex.",
  "发现两份安装记录，请检查是否同时使用了其他版本的管理器。":
    "Two installation records found. Check for another version of the manager.",
  "旧安装记录未指向管理器内置服务，已停止。":
    "The legacy record points to a different server. Operation stopped.",
  "本地 MCP 启动项与安装记录不符，未覆盖。":
    "The MCP startup entry differs from the installation record. It was left unchanged.",
  "偏好记录无法核对，未修改配置。": "Couldn’t verify the preference record. Settings are unchanged.",
  "旧备份目录指向其他位置，已停止迁移。": "The old backup directory points elsewhere. Migration stopped.",
  "配置变更未能通过复核，请刷新后再试。": "Couldn’t verify the settings after saving. Refresh and try again.",
  "旧缓存目录包含链接，已保留。": "The old cache directory contains a link and was kept.",
  "旧缓存含链接，已保留。": "A link was found in the old cache. The cache was kept.",
  "旧缓存含未知目录，已保留。": "The old cache contains an unknown directory and was kept.",
  "旧缓存含额外文件，已保留。": "The old cache contains extra files and was kept.",
  "旧缓存与发布版不一致，已保留。": "The old cache differs from the original release and was kept.",
  "旧缓存中含有额外的目录，已保留。": "The old cache contains extra directories and was kept.",
  "旧运行环境已被使用，请刷新状态。": "The legacy runtime is in use. Refresh its status.",
  "tavily_local 名称被自定义服务占用，未覆盖。":
    "A custom server already uses tavily_local. It was left unchanged.",
  "检测到其他 Tavily MCP 配置，请先停用重复服务。":
    "Another Tavily MCP configuration was found. Disable the duplicate server first.",
  "本地 MCP 迁移完成，密钥库、轮询和统计已保留。请重启 Codex。":
    "Local MCP migrated. Vault, rotation and statistics were preserved. Restart Codex.",
  "服务和配置已通过检查，无需重复安装。": "Server and settings verified. Everything is up to date.",
  "本地 MCP 已配置，5 个工具通过握手。请完全退出并重新打开 Codex。":
    "Local MCP configured. All 5 tools verified. Quit and reopen Codex.",
  "没有可卸载的托管 MCP，未修改自定义或调试版服务。":
    "No managed server found. Custom and development servers were left unchanged.",
  "已保留手动编辑的搜索偏好。": "Your edited search preference was kept.",
  "本地 MCP 已卸载。": "Local MCP uninstalled.",
  "请完全退出并重新打开 Codex。": "Quit and reopen Codex.",
  "请先安装或更新本地 MCP。": "Install or update the local MCP server first.",
  "本地服务与安装记录不符，请先检查配置。":
    "The server differs from its installation record. Check your settings.",
  "搜索偏好已存在或由用户维护，未覆盖。": "An existing or manually managed search preference was kept.",
  "搜索偏好已被手动修改或由用户维护，未删除。": "A manually edited search preference was kept.",
  "已更新搜索偏好，请在新会话中使用。": "Search preference updated. Start a new Codex thread to use it.",
  "请使用本地绝对路径作为 CODEX_HOME。": "Use an absolute local path for CODEX_HOME.",
  "发现缺失或修改的 Skills，可修复缺失文件。手工修改不会被覆盖。":
    "Missing or edited skills found. Missing files can be restored. Manual changes will be preserved.",
  "当前 6 个 Skills 与 GitHub 主分支一致。": "All six skills match the default branch on GitHub.",
  "旧缓存仍在使用，请完全退出 Codex 后再清理。": "The old cache is still in use. Quit Codex before cleanup.",
  "已清理未使用的旧版运行环境。": "Unused legacy runtime removed.",
  "内置服务握手成功，工具 5/5。": "Local handshake successful. 5/5 tools verified.",
  "尚无启用的密钥。": "No keys are enabled.",
  "未知操作。": "Unknown operation.",
  "旧缓存暂时保留，请退出 Codex 后清理。": "Previous cache retained. Quit Codex before cleanup.",
  "没有配置目录读写权限，请检查当前 Windows 账户。":
    "Access to the configuration directory was denied. Check your Windows account.",
  "本地服务未及时响应，配置未切换。": "Local server timed out. The current configuration was kept.",
  "操作失败，请检查配置语法、可用空间和文件权限。":
    "Operation failed. Check configuration syntax, free space and file permissions.",
  "GitHub 响应超出大小限制，未安装。": "The GitHub response exceeded the size limit. Nothing was installed.",
  "GitHub 限制了本次请求。请稍后再试，首次安装也可使用离线包。":
    "GitHub rate limit reached. Try later or use the offline bundle for a first install.",
  "GitHub 证书验证失败。请检查系统时间和网络环境。":
    "GitHub certificate verification failed. Check the system clock and network.",
  "无法连接 GitHub 或响应异常。可稍后重试，首次安装也可以使用离线包。":
    "GitHub is unavailable or sent an invalid response. Try again later or use the offline bundle for a first install.",
  "GitHub 提交格式无效。": "Invalid GitHub commit ID.",
  "无法确认官方提交，未修改本机 Skills。": "Couldn’t verify the official commit. Local skills are unchanged.",
  "官方技能包结构或校验结果不符，未修改现有文件。":
    "The official skills archive failed verification. Existing files are unchanged.",
  "Tavily 插件目录包含链接，已停止迁移。": "The Tavily plugin folder contains links. Migration stopped.",
  "插件路径不匹配，已停止迁移。": "Unexpected plugin path. Migration stopped.",
  "插件目录中有链接，无法安全清理。": "Links in the plugin directory prevent safe cleanup.",
  "Tavily 插件安装标识不符。": "The Tavily plugin installation ID does not match.",
  "缓存含有未识别的目录，已保留。": "Unrecognized directory found. The cache was kept.",
  "Tavily 缓存中有未知文件，已停止清理。": "The Tavily cache contains unknown files. Cleanup stopped.",
  "插件缓存的所有者不符。": "The plugin cache belongs to another plugin.",
  "迁移旧插件需要 Codex CLI。请检查 Codex 安装。":
    "Migration requires the Codex CLI. Check your Codex installation.",
  "插件缓存被占用，请退出其他 Codex 窗口后重试。":
    "The plugin cache is in use. Close other Codex windows and try again.",
};

const entries = Object.entries(nativeEnglish).sort(([a], [b]) => b.length - a.length);
const dynamic: [RegExp, (value: string) => string][] = [
  [
    /^第 (\d+) 行不是完整密钥，未导入任何内容。/,
    (line) => `Incomplete key on line ${line}. Nothing was imported.`,
  ],
  [/^没有可新增的密钥。已跳过 (\d+) 个重复项。/, (count) => `No new keys. Duplicates skipped: ${count}.`],
  [
    /^GitHub 返回 HTTP (\d{3})，未安装。请检查网络后重试。/,
    (code) => `GitHub returned HTTP ${code}. Nothing was installed. Check the network and try again.`,
  ],
  [
    /^已安装 6 个官方 Skills（([a-zA-Z0-9._+-]{1,64})）。请重新打开 Codex 以加载。/,
    (version) => `Installed all 6 official skills (${version}). Restart Codex to load them.`,
  ],
  [
    /^GitHub 有新提交 ([a-f0-9]{8})。请确认版本后更新。/,
    (sha) => `New GitHub commit ${sha}. Review the version before updating.`,
  ],
  [/^可读取 (\d+) 把启用密钥。/, (count) => `${count} enabled ${count === "1" ? "key" : "keys"} accessible.`],
];

// A successful update can include a separate cleanup or preference notice.
export function englishNotice(message: string) {
  const parts: string[] = [];
  while (message) {
    const fixed = entries.find(([source]) => message.startsWith(source));
    if (fixed) {
      parts.push(fixed[1]);
      message = message.slice(fixed[0].length);
      continue;
    }
    const match = dynamic.find(([pattern]) => pattern.test(message));
    if (!match) {
      parts.push(
        parts.length ? "Refresh to check the final status." : nativeEnglish["操作未完成，请刷新后重试。"],
      );
      break;
    }
    const [pattern, format] = match;
    const [source, value] = pattern.exec(message)!;
    parts.push(format(value));
    message = message.slice(source.length);
  }
  return parts.join(" ");
}
