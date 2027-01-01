// Never display arbitrary IPC payloads, paths, headers or provider error bodies.
export const nativeEnglish: Readonly<Record<string, string>> = {
  "旧版数据无法验证，请用原 Windows 账户检查旧版密钥库。":
    "Couldn’t verify the old vault. Check it with the original Windows account.",
  "请退出旧版管理器和 Codex 后重试。": "Close codex-tavily-pool and Codex, then try again.",
  "新版已有 Tavily 数据，未覆盖。": "Research Switch already has Tavily data. Nothing was overwritten.",
  "旧版文件或配置已变化，请刷新后重试。": "The old data or configuration has changed. Refresh and try again.",
  "旧版连接或 Skills 与安装记录不符，请检查原 Codex 配置。":
    "The old connection or skills don’t match their installation records. Check the original Codex profile.",
  "密钥库已变化，统计保存失败。请刷新后核对密钥。":
    "The vault changed but usage could not be saved. Refresh and check the keys.",
  "操作未完成，请刷新后重试。": "Couldn’t complete the operation. Refresh and try again.",
  "请先停止用量检测。": "Stop the usage check first.",
  "请选择 TXT 文本文件。": "Choose a TXT file.",
  "无法打开所选文件。": "Couldn’t open the selected file.",
  "无法读取所选文件。": "Couldn’t read the selected file.",
  "文件超过 256 KB，请检查是否选对了文件。":
    "This file exceeds 256 KB. Check that you selected the right file.",
  "请将文件保存为 UTF-8 编码后重试。": "Save the file as UTF-8 and try again.",
  "Exa 仅显示本机调用记录。": "Exa only shows local call history.",
  "已有用量检测正在运行。": "A usage check is already running.",
  "无法读取检测缓存，已停止发送请求。": "Couldn’t read the usage cache. Requests have stopped.",
  "正在处理另一项组件操作，请稍候。": "Wait for the current setup task to finish.",
  "这把密钥已经存在，请勿重复添加。": "This key is already in the vault.",
  "密钥库最多可保存 64 把密钥。": "The vault holds up to 64 keys.",
  "请输入完整的 Exa API Key。": "Enter a complete Exa API key.",
  "请输入以 tvly- 开头的完整 Tavily API Key。": "Enter the complete Tavily API key starting with tvly-.",
  "名称须为 1 至 28 个字符，请勿将密钥写入名称。":
    "Use 1–28 characters for the name and keep the API key out of it.",
  "无法识别本地数据格式，已保留原文件。请检查密钥库。":
    "Unrecognized local data format. The original file was kept. Check the vault.",
  "数据已在其他窗口变更。请刷新后重试，未覆盖原文件。":
    "Another window changed this data. The file was preserved. Refresh and try again.",
  "无法安全读写本地数据，请检查文件权限和磁盘空间。":
    "Can’t access local data safely. Check file permissions and free disk space.",
  "Windows 无法解密或保护本地数据，请使用创建密钥库的账户。":
    "Windows can’t encrypt or decrypt the data. Sign in with the account that created the vault.",
  "数据目录包含链接或无法访问，已停止操作。":
    "The data directory contains a link or can’t be accessed. Operation stopped.",
  "检测已停止。": "Usage check stopped.",
  "无法初始化系统网络组件。": "Couldn’t start the Windows network client.",
  "无法读取最新轮询统计。请关闭占用统计文件的程序后重试。":
    "Can’t read the rotation history. Close any apps using the file and try again.",
  "工具不可用或服务商正在冷却。": "This tool is unavailable or the provider is paused.",
  "请先启用密钥并等待冷却结束。": "Enable the key and wait for its cooldown to end.",
  "无法准备内置 MCP，请检查本地文件权限和剩余空间。":
    "Couldn’t prepare the bundled server. Check file permissions and free disk space.",
  "内置组件完整性校验未通过，未运行本地服务。":
    "The bundled components failed verification. The server did not start.",
  "本地组件未返回有效结果，请刷新状态后重试。":
    "The local component returned an invalid result. Refresh and try again.",
  "未知组件操作。": "Unknown setup operation.",
  "请先刷新接入信息。": "Refresh the connection status first.",
  "无法安全解析 MCP 配置。": "Couldn’t safely parse the MCP configuration.",
  "本机服务握手失败，未启用该版本。": "The local handshake failed. This server version was not enabled.",
  "接入信息已变化，请刷新后重新确认。": "Connection details changed. Refresh and confirm again.",
  "该连接由外部工具管理或已被修改，未覆盖。":
    "An external tool manages this connection or the entry changed. It was preserved.",
  "发现重复的 MCP 或插件，请先解决冲突。": "Resolve duplicate MCP servers or plugins first.",
  "没有可移除的托管连接。": "There is no managed connection to remove.",
  "检测到无关配置变化，未修改文件。": "Unrelated settings changed. No files were modified.",
  "Codex 正在使用 AGENTS.override.md，未写入搜索偏好。":
    "Codex is using AGENTS.override.md. No preference was written.",
  "技能依赖的本地 MCP 工具不完整，请先更新连接。":
    "Required local MCP tools are missing. Update the connection first.",
  "已存在用户搜索规则，未覆盖。": "The existing search instructions were kept.",
  "偏好规则已由外部修改，未删除。": "The preference was edited elsewhere and was kept.",
  "请先完成当前服务商的 MCP 接入。": "Connect this provider’s MCP server first.",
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
  "目标目录包含链接或不是本机绝对路径，请确认文件位置。":
    "Check for links in the target directory and use an absolute local path.",
  "目标文件异常大，已停止操作。": "The target file is unexpectedly large. Operation stopped.",
  "文件已被其他程序修改，请刷新后重试。": "Another program modified the file. Refresh and try again.",
  "回滚时遇到外部修改或文件占用，请检查配置后重试。":
    "A changed or locked file interrupted rollback. Check your settings before retrying.",
  "不兼容的 TOML 字段。": "Unsupported TOML field.",
  "无法安全解析 config.toml，请先检查 TOML 语法。":
    "Couldn’t read config.toml safely. Check the TOML syntax.",
  "保存前校验失败，未修改配置。": "Verification failed before saving. Settings are unchanged.",
  "无法读取加密记录，请使用原 Windows 账户。":
    "Couldn’t read the encrypted record. Use the original Windows account.",
  "记录属于另一处 Codex 配置或服务商，未更改任何文件。":
    "This record belongs to another Codex profile or provider. No files changed.",
  "内置技能包异常。": "The bundled skills archive is invalid.",
  "技能包不完整。": "The skills archive is incomplete.",
  "技能文件位置不正确。": "A skill file is in the wrong location.",
  "已存在同名技能，未覆盖已有文件。": "An existing skill uses the same name. Its files were kept.",
  "技能文件已被外部修改，未覆盖。": "Skill files were edited elsewhere. No files were overwritten.",
  "未发现由 Research Switch 安装的 Skills。": "No skills installed by Research Switch were found.",
  "技能文件已被外部修改，未删除。": "Skill files were edited elsewhere. No files were removed.",
};

const dynamic: [RegExp, (value: string) => string][] = [
  [
    /^第 (\d+) 行不是完整密钥，未导入任何内容。$/,
    (line) => `Incomplete key on line ${line}. Nothing was imported.`,
  ],
  [/^没有可新增的密钥。已跳过 (\d+) 个重复项。$/, (count) => `No new keys. Duplicates skipped: ${count}.`],
  [
    /^GitHub 返回 HTTP (\d{3})，未安装。请检查网络后重试。$/,
    (code) => `GitHub returned HTTP ${code}. Nothing was installed. Check the network and try again.`,
  ],
];

export function knownNotice(error: unknown): error is string {
  return (
    typeof error === "string" &&
    error.length <= 190 &&
    (Object.hasOwn(nativeEnglish, error) || dynamic.some(([re]) => re.test(error)))
  );
}

export function englishNotice(message: string) {
  if (Object.hasOwn(nativeEnglish, message)) return nativeEnglish[message];
  for (const [pattern, format] of dynamic) {
    const match = pattern.exec(message);
    if (match) return format(match[1]);
  }
  return nativeEnglish["操作未完成，请刷新后重试。"];
}
