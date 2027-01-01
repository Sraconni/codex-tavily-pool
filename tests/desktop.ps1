param([string] $Executable)
$ErrorActionPreference = "Stop"
$project = (Get-Item -LiteralPath $PSScriptRoot).Parent.FullName
if (!$Executable) {
    $target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $project 'src-tauri\target' }
    $Executable = Join-Path $target 'release\research-switch.exe'
}
$binary = Get-Item -LiteralPath $Executable
if ($binary.Name -ne 'research-switch.exe' -or !$binary.FullName.StartsWith($project + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Expected a project build' }
$parent = Join-Path $project 'build\tests'
New-Item -ItemType Directory -Path $parent -Force | Out-Null
$profileName = 'desktop-中文-' + [guid]::NewGuid().ToString('N')
$profilePath = Join-Path $parent $profileName
$directory = New-Item -ItemType Directory -Path $profilePath
$sandbox = Join-Path $profilePath 'research-switch-sandbox'
$identifier = (Get-Content -LiteralPath (Join-Path $project 'src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json).identifier
$appDir = Join-Path $sandbox $identifier
$data = Join-Path $appDir 'data'
if ($identifier -cne 'io.github.sraconni.research-switch') { throw 'Unexpected product identity' }
$vault = Join-Path $data 'tavily\pool.dpapi'
$exaVault = Join-Path $data 'exa\pool.dpapi'
$old = Join-Path $sandbox 'io.github.sraconni.codex-tavily-pool\data'
$sentinel = Join-Path $old 'pool.dpapi'
New-Item -ItemType Directory -Path $old | Out-Null
[IO.File]::WriteAllText($sentinel, 'Previous product test data')
$sentinelHash = (Get-FileHash -LiteralPath $sentinel).Hash
$unrelated = Join-Path $profilePath 'unrelated-codex'
New-Item -ItemType Directory -Path $unrelated | Out-Null
$externalProfile = Join-Path $unrelated 'config.toml'
[IO.File]::WriteAllText($externalProfile, '# Existing Codex home')
$externalHash = (Get-FileHash -LiteralPath $externalProfile).Hash
$config = Join-Path $sandbox '.codex\config.toml'
$pref = Join-Path $sandbox '.codex\AGENTS.md'
$env:TMP = $profilePath
$env:TEMP = $profilePath
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
$descendants = [System.Windows.Automation.TreeScope]::Descendants
$all = [System.Windows.Automation.Condition]::TrueCondition

function Start-TestManager {
    $start = [System.Diagnostics.ProcessStartInfo]::new()
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WorkingDirectory = $profilePath
    $start.FileName = $binary.FullName
    $start.Arguments = '--isolated'
    $start.Environment.Clear()
    foreach ($entry in [Environment]::GetEnvironmentVariables().GetEnumerator()) {
        if ($entry.Key -match '^(SYSTEMROOT|WINDIR|PATH|COMSPEC|PROGRAMFILES(\(X86\))?|PROGRAMW6432|PATHEXT|SYSTEMDRIVE|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|COMMONPROGRAMFILES(\(X86\))?)$') {
            $start.Environment[$entry.Key] = $entry.Value
        }
    }
    foreach ($key in @('LOCALAPPDATA','USERPROFILE','HOME','TEMP','TMP')) { $start.Environment[$key] = $profilePath }
    $start.Environment['APPDATA'] = Join-Path $profilePath 'Roaming'
    $start.Environment['CODEX_HOME'] = $unrelated
    $start.Environment['WEBVIEW2_USER_DATA_FOLDER'] = Join-Path $profilePath 'webview'
    $start.Environment['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = '--force-renderer-accessibility --disable-background-networking --disable-sync --no-first-run'
    $script:app = [System.Diagnostics.Process]::Start($start)
    for ($i=0; $i -lt 120; $i++) {
        Start-Sleep -Milliseconds 250
        $app.Refresh()
        if ($app.HasExited) { throw "Unexpected exit $($app.ExitCode)" }
        $handle = [TestPicker]::ManagerWindow($app.Id)
        if ($handle -ne [IntPtr]::Zero) {
            $script:window = $ae::FromHandle($handle)
            if ($window.Current.ProcessId -ne $app.Id) { throw 'Unexpected window owner' }
            return
        }
    }
    throw 'No WebView2 window'
}

function Find-TestControl([string]$Name, [string]$Type='Button', [int]$Index=0, [int]$Wait=15000) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        if ($app.HasExited) { throw 'The app closed unexpectedly' }
        $n = 0
        try {
            try { $controls = $window.FindAll($descendants,$all) }
            catch {
                # WebView2 may replace the underlying subtree during navigation.
                if ($timer.ElapsedMilliseconds -gt 1200 -or $app.HasExited) { throw }
                Start-Sleep -Milliseconds 120
                continue
            }
            foreach ($element in $controls) {
                $info = $element.Current
                if ($Type -and $info.ControlType.ProgrammaticName -ne "ControlType.$Type") { continue }
                if ($info.Name -notlike $Name) { continue }
                if ($n++ -eq $Index) { return $element }
            }
        } catch [System.Windows.Automation.ElementNotAvailableException] { }
        Start-Sleep -Milliseconds 160
    } while ($timer.ElapsedMilliseconds -lt $Wait)
    throw "Missing $Type $Name"
}

function Invoke-TestButton([string]$Name, [int]$Index=0, [string]$Type='Button') {
    $invoke=$null
    for ($i=0; $i -lt 25; $i++) {
        $control = Find-TestControl $Name $Type $Index
        if ($control.Current.IsEnabled) {
            try {
                # WebView2 exposes buttons with aria-haspopup as expand/collapse controls.
                if ($control.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$invoke)) {
                    $invoke.Expand()
                } elseif ($control.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)) {
                    $invoke.Invoke()
                } elseif ($control.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$invoke)) {
                    $invoke.Toggle()
                } else {
                    throw 'No supported activation pattern'
                }
            } catch {
                throw "Cannot activate $Type $Name ($($control.GetSupportedPatterns().ProgrammaticName -join ', ')): $_"
            }
            Start-Sleep -Milliseconds 350
            return
        }
        Start-Sleep -Milliseconds 150
    }
    throw "Cannot invoke $Name ($($control.GetSupportedPatterns().ProgrammaticName -join ', '))"
}

function Set-TestField([string]$Name, [string]$Value) {
    $field = Find-TestControl $Name 'Edit'
    $field.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Value)
    Start-Sleep -Milliseconds 150
}

function Toggle-TestSwitch([string]$Name) {
    $toggle = Find-TestControl $Name 'Button'
    $pattern = $null
    if ($toggle.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)) {
        $pattern.Toggle()
    } else {
        $toggle.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    }
    Start-Sleep -Milliseconds 350
}

function Assert-TestCondition([bool]$Condition, [string]$Description) {
    if (!$Condition) { throw $Description }
    "PASS $Description"
}

function Stop-TestManager([string]$CloseButton='关闭') {
    Invoke-TestButton $CloseButton
    if (!$app.WaitForExit(6000) -or $app.ExitCode -ne 0) { throw 'Application failed to close cleanly' }
}

function Open-TestManager {
    Start-TestManager
    [void](Find-TestControl '隔离环境' 'Text' 0 30000)
    if (!(Test-Path -LiteralPath $vault)) {
        [void](Find-TestControl '迁移数据')
        Invoke-TestButton '取消'
    }
    Invoke-TestButton '设置'
    [void](Find-TestControl $data 'Text')
    [void](Find-TestControl (Join-Path $sandbox '.codex') 'Text')
    Invoke-TestButton '密钥池'
}

# The shell can omit standard file name controls from its automation tree.
# Resolve the edit and Open button *inside our own dialog only*. Never send
# keystrokes to a foreground window or use the user's clipboard.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class TestPicker {
    delegate bool Visitor(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32")] static extern bool EnumWindows(Visitor cb, IntPtr val);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder name, int count);
    [DllImport("user32")] static extern bool EnumChildWindows(IntPtr root, Visitor cb, IntPtr val);
    [DllImport("user32")] static extern int GetDlgCtrlID(IntPtr hwnd);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int count);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, string text, uint flags, uint ms, out IntPtr result);
    [DllImport("user32")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    static string ClassName(IntPtr h) {
        var s=new StringBuilder(260);
        GetClassName(h,s,260);
        return s.ToString();
    }
    public static bool Owned(IntPtr h, int owner) {
        uint pid;
        GetWindowThreadProcessId(h,out pid);
        return pid==owner;
    }
    public static IntPtr ManagerWindow(int owner) {
        IntPtr window=IntPtr.Zero;
        EnumWindows((h,v)=>{
            if (!Owned(h,owner)) return true;
            var title=new StringBuilder(128);
            GetWindowText(h,title,128);
            if (title.ToString()!="Research Switch" || ClassName(h)=="#32770") return true;
            window=h;
            return false;
        },IntPtr.Zero);
        return window;
    }
    public static bool Select(IntPtr dialog, int owner, string file) {
        if (!Owned(dialog,owner) || ClassName(dialog)!="#32770") return false;
        IntPtr field=IntPtr.Zero, open=IntPtr.Zero, result;
        EnumChildWindows(dialog,(h,v)=>{
            if (!Owned(h,owner)) return true;
            int id=GetDlgCtrlID(h);
            if(id==1148 && ClassName(h)=="Edit") field=h;
            if(id==1 && ClassName(h)=="Button") open=h;
            return true;
        },IntPtr.Zero);
        if (field==IntPtr.Zero || open==IntPtr.Zero) return false;
        // Standard WM_SETTEXT and BM_CLICK on the verified controls.
        return SendMessageTimeout(field, 0x000C, IntPtr.Zero, file, 2, 2000, out result)!=IntPtr.Zero
            && result!=IntPtr.Zero && PostMessage(open, 0x00F5, IntPtr.Zero, IntPtr.Zero);
    }
}
'@
function Select-TestFile([string]$File, [string]$ImportButton='导入 TXT', [string]$TitleText='导入 Tavily 密钥') {
    if ((Get-Item -LiteralPath $File).DirectoryName -ne $profilePath) { throw 'Expected test input' }
    $title = [System.Windows.Automation.PropertyCondition]::new($ae::NameProperty,$TitleText)
    Invoke-TestButton $ImportButton
    for ($i=0; $i -lt 50; $i++) {
        Start-Sleep -Milliseconds 250
        $picker = $window.FindFirst($descendants,$title)
        if (!$picker -or $picker.Current.ProcessId -ne $app.Id) { continue }
        $handle = [IntPtr]$picker.Current.NativeWindowHandle
        if ([TestPicker]::Select($handle, $app.Id, $File)) {
            # BM_CLICK is asynchronous. Do not enumerate an accessibility tree
            # containing the native dialog while Windows is tearing it down.
            for ($j=0; $j -lt 50; $j++) {
                Start-Sleep -Milliseconds 100
                if (![TestPicker]::Owned($handle, $app.Id)) { return }
            }
            throw 'The test file picker remained open.'
        }
    }
    throw 'Cannot find the native file picker for this test process.'
}

function Test-Upgrade {
    # A separate WebView profile exercises first-run consent with a real DPAPI fixture.
    $profilePath = Join-Path $profilePath 'migration'
    $sandbox = Join-Path $profilePath 'research-switch-sandbox'
    $old = Join-Path $sandbox 'io.github.sraconni.codex-tavily-pool\data'
    $new = Join-Path $sandbox "$identifier\data\tavily"
    $source = Join-Path $old 'pool.dpapi'
    New-Item -ItemType Directory -Path $old | Out-Null
    $doc = @{
        id = 'a' * 24
        version = 1
        tokens = @('tvly-fixture-never-sent-AA01')
        manager = @(
            @{ rid='b' * 32; name='升级一'; disabled=$null },
            @{ rid='c' * 32; name='升级二'; disabled='tvly-fixture-never-sent-AA02'; held=@(4,2,1,0,0) }
        )
    }
    $bytes = [Text.Encoding]::UTF8.GetBytes(($doc | ConvertTo-Json -Compress -Depth 5))
    $encoded = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllBytes($source, $encoded)
    $sourceHash = (Get-FileHash -LiteralPath $source).Hash
    Start-TestManager
    [void](Find-TestControl '迁移数据' 'Button' 0 30000)
    Assert-TestCondition (!(Test-Path -LiteralPath (Join-Path $new 'pool.dpapi'))) 'no vault written before confirmation'
    Invoke-TestButton '迁移数据'
    [void](Find-TestControl '升级一，尾号 AA01')
    [void](Find-TestControl '升级二，尾号 AA02')
    [void](Find-TestControl '已停用' '')
    Assert-TestCondition ((Get-FileHash -LiteralPath $source).Hash -eq $sourceHash) 'original DPAPI file retained'
    Assert-TestCondition (Test-Path -LiteralPath (Join-Path $new 'upgrade-1.done')) 'migration completed once'
    Stop-TestManager
    Start-TestManager
    [void](Find-TestControl '升级二，尾号 AA02' 'Button' 0 30000)
    Invoke-TestButton '设置'
    [void](Find-TestControl (Split-Path -Parent $new) 'Text')
    Stop-TestManager
    'PASS previous Tavily keys and disabled status restored on first run and restart'
}

try {
    Test-Upgrade
    Open-TestManager
    [void](Find-TestControl '添加第一把 Tavily 密钥' 'Text')
    Assert-TestCondition (!(Test-Path -LiteralPath $config) -and !(Test-Path -LiteralPath $pref) -and !(Test-Path -LiteralPath $vault)) 'fresh start without user data'
    $sample = 'tvly-desktop-fixture-never-sent-B4D0'
    $changed = 'tvly-desktop-replacement-never-sent-9CE1'
    Invoke-TestButton '添加密钥'
    Set-TestField '密钥名称' '示例项目'
    Set-TestField 'API Key' $sample
    Invoke-TestButton '保存密钥'
    [void](Find-TestControl '示例项目，尾号 B4D0')
    Assert-TestCondition (-not [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($vault)).Contains($sample)) 'no plaintext key in DPAPI storage'
    Invoke-TestButton '添加密钥'
    Set-TestField 'API Key' $sample
    Invoke-TestButton '保存密钥'
    [void](Find-TestControl '*密钥已经存在*' 'Text')
    Invoke-TestButton '取消'
    Invoke-TestButton '示例项目，尾号 B4D0'
    Invoke-TestButton '编辑'
    Set-TestField '密钥名称' '文档查询'
    Set-TestField 'API Key' $changed
    Invoke-TestButton '保存修改'
    Invoke-TestButton '确认修改'
    [void](Find-TestControl '文档查询，尾号 9CE1')
    Invoke-TestButton '关闭详情*'
    Toggle-TestSwitch '启用 文档查询'
    Invoke-TestButton '确认停用'
    [void](Find-TestControl '已停用' '')
    Toggle-TestSwitch '启用 文档查询'
    [void](Find-TestControl '未检测' '')
    'PASS duplicate refusal, replacement, last-key confirmation and reactivation'
    Stop-TestManager
    $encrypted = (Get-FileHash -LiteralPath $vault).Hash
    Open-TestManager
    [void](Find-TestControl '文档查询，尾号 9CE1')
    Assert-TestCondition ((Get-FileHash -LiteralPath $vault).Hash -eq $encrypted -and (Get-FileHash -LiteralPath $sentinel).Hash -eq $sentinelHash) 'restore only the new encrypted vault, leave the old profile untouched'
    Invoke-TestButton 'MCP 服务'
    Invoke-TestButton '安装并启用'
    Invoke-TestButton '确认安装'
    [void](Find-TestControl '*已写入连接*' 'Text')
    Assert-TestCondition (([IO.File]::ReadAllText($config)).Contains('tavily_local') -and !(Test-Path -LiteralPath $pref)) 'MCP registration does not set a default search provider'
    Assert-TestCondition (([IO.File]::ReadAllText($config)).Contains("$identifier/runtime/")) 'MCP runs from the new application runtime'
    Invoke-TestButton '测试内置服务'
    [void](Find-TestControl '*已识别 5/5*' 'Text')
    Invoke-TestButton 'Skills'
    Invoke-TestButton '离线安装'
    Invoke-TestButton '确认安装'
    [void](Find-TestControl '已安装 6 / 6' 'Text')
    $installed = @(Get-ChildItem -LiteralPath (Join-Path $sandbox '.codex\skills') -Directory -Filter 'tavily-*')
    Assert-TestCondition ($installed.Count -eq 6) 'install six official Tavily skills'
    $references = @($installed | ForEach-Object {
        Get-ChildItem -LiteralPath $_.FullName -Recurse -File -Filter '*.md' | Where-Object { $_.Directory.Name -eq 'references' }
    })
    Assert-TestCondition ($references.Count -eq 11) 'retain all eleven upstream reference files'
    $beforeSwitch = (Get-FileHash -LiteralPath $config).Hash
    Invoke-TestButton '服务商 · Tavily'
    Invoke-TestButton 'Exa' 0 'ListItem'
    Invoke-TestButton '密钥池'
    [void](Find-TestControl '添加第一把 Exa 密钥' 'Text')
    $exaSample = 'desktop-test-never-sent-19FE'
    Invoke-TestButton '添加密钥'
    Set-TestField '密钥名称' '独立团队'
    Set-TestField 'API Key' $exaSample
    Set-TestField '团队分组*' '研究组'
    Invoke-TestButton '保存密钥'
    [void](Find-TestControl '独立团队，尾号 19FE')
    Assert-TestCondition ((Test-Path -LiteralPath $exaVault) -and ![Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($exaVault)).Contains($exaSample)) 'separate DPAPI vault for Exa'
    Assert-TestCondition ((Get-FileHash -LiteralPath $config).Hash -eq $beforeSwitch -and (Get-FileHash -LiteralPath $vault).Hash -eq $encrypted) 'switching providers and editing Exa never alters the Tavily vault or Codex registration'
    Invoke-TestButton 'MCP 服务'
    Invoke-TestButton '安装并启用'
    Invoke-TestButton '确认安装'
    [void](Find-TestControl '*已写入连接*' 'Text')
    Invoke-TestButton '测试内置服务'
    [void](Find-TestControl '*已识别 2/2*' 'Text')
    Invoke-TestButton 'Skills'
    Invoke-TestButton '离线安装'
    Invoke-TestButton '确认安装'
    [void](Find-TestControl '已安装 1 / 1' 'Text')
    $exaGuide = Join-Path $sandbox '.codex\skills\rs-exa-search\SKILL.md'
    Assert-TestCondition ((Test-Path -LiteralPath $exaGuide) -and ([IO.File]::ReadAllText($exaGuide)).Contains('exa_local')) 'Exa skill calls the managed local tools'
    Invoke-TestButton '客户端'
    $claudeTab = Find-TestControl 'Claude Code' 'TabItem'
    $claudeTab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
    [void](Find-TestControl '开发中…' 'Text')
    $debugOne = Find-TestControl '调试'
    $debugTwo = Find-TestControl '调试' 'Button' 1
    Assert-TestCondition (!$debugOne.Current.IsEnabled -and !$debugTwo.Current.IsEnabled -and !(Test-Path -LiteralPath $pref)) 'Claude Code is a preview with disabled actions and no preference writes'
    (Find-TestControl 'Codex' 'TabItem').GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
    Invoke-TestButton '优先使用 Exa'
    Invoke-TestButton '写入偏好'
    [void](Find-TestControl '移除偏好')
    Assert-TestCondition (([IO.File]::ReadAllText($pref)).Contains('exa_local')) 'explicit Exa search preference'
    Invoke-TestButton '优先使用 Tavily'
    Invoke-TestButton '写入偏好'
    [void](Find-TestControl '*搜索偏好已更新*' 'Text')
    Assert-TestCondition (([IO.File]::ReadAllText($pref)).Contains('tavily_local') -and !([IO.File]::ReadAllText($pref)).Contains('exa_local')) 'only one managed search preference'
    Invoke-TestButton '移除偏好'
    Invoke-TestButton '移除偏好'
    [void](Find-TestControl '沿用 Codex 设置')
    Assert-TestCondition (!(Test-Path -LiteralPath $pref)) 'remove managed preference'
    Invoke-TestButton '优先使用 Tavily'
    Invoke-TestButton '写入偏好'
    [void](Find-TestControl '移除偏好')
    Invoke-TestButton '服务商 · Exa'
    Invoke-TestButton 'Tavily' 0 'ListItem'
    'PASS real offline MCP handshakes for both providers'
    Invoke-TestButton '设置'
    $version = (Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw | ConvertFrom-Json).version
    Assert-TestCondition ($binary.VersionInfo.ProductVersion -eq $version) 'Windows product version matches package'
    Assert-TestCondition ($version -cmatch '^[0-9]+\.[0-9]+\.[0-9]+$') 'App version uses three numeric components'
    [void](Find-TestControl "版本 $version*" 'Text')
    [void](Find-TestControl '*Windows x64' 'Text')
    [void](Find-TestControl '已加密' 'Text')
    Invoke-TestButton 'GPL-3.0 协议'
    [void](Find-TestControl '*GNU GENERAL PUBLIC LICENSE*' 'Text')
    Invoke-TestButton '关闭对话框'
    [void](Find-TestControl '使用帮助' 'Button')
    [void](Find-TestControl 'Research Switch · GitHub' 'Hyperlink')
    [void](Find-TestControl '致谢' 'Text')
    [void](Find-TestControl 'Kubai Icons · GitHub' 'Hyperlink')
    [void](Find-TestControl 'Kubai Icons · 官方网站' 'Hyperlink')
    [void](Find-TestControl 'Kubai Icons' 'Text')
    [void](Find-TestControl 'MIT 协议' 'Text')
    Invoke-TestButton '第三方开源许可'
    [void](Find-TestControl '*WebView2LoaderStatic.lib*' 'Text')
    Invoke-TestButton '关闭对话框'
    'PASS About and Credits, offline licenses and three independent project links'
    Invoke-TestButton '深色'
    $beforeLanguage = @($vault,$config,$pref) | ForEach-Object { (Get-FileHash -LiteralPath $_).Hash }
    Invoke-TestButton 'English'
    Invoke-TestButton 'Key pool'
    [void](Find-TestControl '文档查询, ending in 9CE1')
    Stop-TestManager 'Close'

    Start-TestManager
    [void](Find-TestControl 'Isolated mode' 'Text' 0 30000)
    [void](Find-TestControl '文档查询, ending in 9CE1')
    $afterLanguage = @($vault,$config,$pref) | ForEach-Object { (Get-FileHash -LiteralPath $_).Hash }
    Assert-TestCondition (($beforeLanguage -join ',') -eq ($afterLanguage -join ',')) 'remember English after restart without changing vault, key names, MCP or search preferences'
    Invoke-TestButton 'Add key'
    Set-TestField 'API Key' $changed
    Invoke-TestButton 'Save key'
    [void](Find-TestControl '*already in the vault*' 'Text')
    Invoke-TestButton 'Cancel'
    Invoke-TestButton 'MCP server'
    Invoke-TestButton 'Test local server'
    [void](Find-TestControl '*5/5 tools found*' 'Text')
    'PASS English duplicate warning and local server test'
    Invoke-TestButton 'Settings'
    [void](Find-TestControl 'GPL-3.0 License')
    [void](Find-TestControl "Version $version*" 'Text')
    [void](Find-TestControl '*Windows x64' 'Text')
    [void](Find-TestControl 'Encrypted' 'Text')
    Invoke-TestButton 'Third-party licenses'
    [void](Find-TestControl '*libmpdec*' 'Text')
    Invoke-TestButton 'Close dialog'
    [void](Find-TestControl 'Credits' 'Text')
    [void](Find-TestControl 'Kubai Icons · Website' 'Hyperlink')
    [void](Find-TestControl 'MIT License' 'Text')
    Invoke-TestButton '简体中文'
    $theme = Find-TestControl '深色'
    $dark = $theme.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState
    Assert-TestCondition ($dark -eq 'On') 'restore encrypted data and appearance after restart'
    Invoke-TestButton '调用统计'
    [void](Find-TestControl '密钥调用明细' 'Text')
    Invoke-TestButton '文档查询，尾号 9CE1'
    [void](Find-TestControl '调用分布' 'Text')
    Invoke-TestButton '关闭对话框'
    'PASS open and close the per-key usage details'
    Invoke-TestButton 'Skills'
    Invoke-TestButton '更多操作'
    Invoke-TestButton '移除 Skills' 0 'MenuItem'
    Invoke-TestButton '确认移除'
    [void](Find-TestControl '离线安装*')
    Assert-TestCondition (@($installed | Where-Object { Test-Path -LiteralPath $_.FullName }).Count -eq 0) 'remove only the app-created Tavily folders'
    Invoke-TestButton 'MCP 服务'
    Invoke-TestButton '更多操作'
    Invoke-TestButton '移除连接' 0 'MenuItem'
    Invoke-TestButton '确认移除'
    [void](Find-TestControl '安装并启用')
    Assert-TestCondition (([IO.File]::ReadAllText($config)).Contains('exa_local') -and !([IO.File]::ReadAllText($config)).Contains('tavily_local') -and !(Test-Path -LiteralPath $pref) -and (Test-Path -LiteralPath $vault) -and (Test-Path -LiteralPath $exaGuide)) 'remove Tavily without touching Exa or the vault'
    Invoke-TestButton '密钥池'
    Invoke-TestButton '文档查询，尾号 9CE1'
    Invoke-TestButton '删除'
    Invoke-TestButton '确认删除'
    [void](Find-TestControl '添加第一把 Tavily 密钥' 'Text')
    'PASS separate Skills removal and deletion of last key'
    $file=Join-Path $profilePath '导入 测试.txt'
    [IO.File]::WriteAllLines($file,[string[]]@('# local fixtures only', $sample, $changed, '', $sample),[Text.UTF8Encoding]::new($true))
    Select-TestFile $file
    [void](Find-TestControl '*新增并启用 2 把密钥，跳过 1 个重复项*' 'Text')
    Invoke-TestButton '取消'
    [void](Find-TestControl '添加第一把 Tavily 密钥' 'Text')
    Select-TestFile $file
    Invoke-TestButton '确认导入'
    [void](Find-TestControl '*，尾号 B4D0')
    [void](Find-TestControl '*，尾号 9CE1')
    Assert-TestCondition ((Test-Path -LiteralPath $file) -and ((Get-Content -LiteralPath $file).Length -eq 5)) 'native TXT file picker, preview, cancel, import, deduplication and source file retained'
    Invoke-TestButton '设置'
    Invoke-TestButton 'English'
    Invoke-TestButton 'Key pool'
    $extra = 'tvly-desktop-extra-never-sent-EE04'
    [IO.File]::WriteAllLines($file,[string[]]@($changed, $extra),[Text.UTF8Encoding]::new($true))
    Select-TestFile $file 'Import TXT' 'Import Tavily keys'
    [void](Find-TestControl '*Add and enable 1 new key*' 'Text')
    Invoke-TestButton 'Import keys'
    [void](Find-TestControl 'Key 01, ending in EE04')
    [void](Find-TestControl '密钥 01, ending in B4D0')
    Invoke-TestButton 'Settings'
    Invoke-TestButton '简体中文'
    Invoke-TestButton '密钥池'
    [void](Find-TestControl 'Key 01，尾号 EE04')
    'PASS localized native file dialog, import and round-trip preservation of names'
    Assert-TestCondition ((Get-FileHash -LiteralPath $sentinel).Hash -eq $sentinelHash) 'previous product data preserved across all desktop actions'
    Assert-TestCondition ((Get-FileHash -LiteralPath $externalProfile).Hash -eq $externalHash -and @(Get-ChildItem -LiteralPath $unrelated -Force).Count -eq 1) 'isolated mode ignores the supplied external CODEX_HOME'
    Stop-TestManager
}
catch {
    if ($window -and $app -and !$app.HasExited) {
        $window.FindAll($descendants,$all) | ForEach-Object {
            $info=$_.Current
            if ($info.Name -and !$info.IsPassword -and $info.Name -notmatch 'tvly-|never-sent') {
                "$($info.ControlType.ProgrammaticName) $($info.Name)"
            }
        } | Select-Object -Last 28
    }
    throw
}
finally {
    if ($app -and !$app.HasExited) {
        [void] $app.CloseMainWindow()
        if (!$app.WaitForExit(8000)) { $app.Kill(); $app.WaitForExit() }
    }
    $item = Get-Item -Force -LiteralPath $profilePath
    foreach ($entry in @($item, $item.Parent, $item.Parent.Parent)) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
    }
    if ($item.FullName -ne (Join-Path $project "build\tests\$profileName") -or $item.Parent.FullName -ne $parent -or $item.Name -notmatch '^desktop-中文-[a-f0-9]{32}$') { throw 'Unexpected test directory' }
    for ($i=0;$i -lt 20;$i++) {
        Start-Sleep -Milliseconds 450
        try { Remove-Item -LiteralPath $item.FullName -Force -Recurse; break }
        catch { if ($i -eq 19) { throw } }
    }
}
