param(
    [Parameter(Mandatory = $true)][string]$InstallDir
)

$ErrorActionPreference = 'Stop'

$InstallDir = $InstallDir.TrimEnd('\')
$fwd = $InstallDir.Replace('\', '/')
$etc = Join-Path $InstallDir 'etc'

foreach ($dir in @('bin', 'etc', 'logs', 'data', 'run', 'admin', 'docs', 'scripts')) {
    $path = Join-Path $InstallDir $dir
    if (-not (Test-Path $path)) {
        New-Item -ItemType Directory -Force -Path $path | Out-Null
    }
}

# Render mosquitto.conf from the template with the real installation path.
$template = Join-Path $etc 'mosquitto.conf.template'
$config = Join-Path $etc 'mosquitto.conf'
if (Test-Path $template) {
    $content = [System.IO.File]::ReadAllText($template)
    $content = $content.Replace('__INSTALL_DIR__', $fwd)
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($config, $content, $utf8NoBom)
}

# Initialise the dynamic security plugin with a random admin password.
$dynsec = Join-Path $etc 'dynamic-security.json'
$passwordFile = Join-Path $etc 'initial-admin-password.txt'
if (-not (Test-Path $dynsec)) {
    $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'.ToCharArray()
    $bytes = New-Object byte[] 24
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $builder = New-Object System.Text.StringBuilder
    foreach ($b in $bytes) {
        [void]$builder.Append($chars[$b % $chars.Length])
    }
    $password = $builder.ToString()

    $ctrl = Join-Path $InstallDir 'bin\mosquitto_ctrl.exe'
    & $ctrl dynsec init $dynsec admin $password | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $dynsec)) {
        throw "初始化 dynamic-security.json 失败（mosquitto_ctrl 退出码 $LASTEXITCODE）"
    }
    # 让 LocalSystem 服务与管理员组可以读写动态安全配置
    & icacls.exe $dynsec /grant '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null

    $text = @"
Mosquitto 管理后台初始账号信息
登录地址: http://<服务器IP>:9883/
用户名:   admin
密码:     $password
WebSocket: ws://<服务器IP>:9001/mqtt
首次登录后请立即修改密码，并删除本文件。
"@
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($passwordFile, $text, $utf8NoBom)
    & icacls.exe $passwordFile /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
    Write-Output "初始管理员账号: admin"
    Write-Output "初始密码已保存至: $passwordFile"
}

exit 0
