$ErrorActionPreference = "Stop"
$ExtensionId = Read-Host "Paste the ScouterBird extension ID from chrome://extensions"
if (-not $ExtensionId) { throw "Extension ID is required" }
$Target = Join-Path $env:LOCALAPPDATA "ScouterBird"
New-Item -ItemType Directory -Force -Path $Target | Out-Null
Copy-Item (Join-Path $PSScriptRoot "scouterbird-native-host.exe") (Join-Path $Target "scouterbird-native-host.exe") -Force
$Manifest = Join-Path $Target "app.scouterbird.bridge.json"
$HostPath = (Join-Path $Target "scouterbird-native-host.exe").Replace("\\","\\\\")
$ManifestJson = @{ name="app.scouterbird.bridge"; description="ScouterBird desktop context bridge"; path=$HostPath; type="stdio"; allowed_origins=@("chrome-extension://$ExtensionId/") } | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($Manifest, $ManifestJson, [System.Text.UTF8Encoding]::new($false))
$Reg = "HKCU:\\Software\\Google\\Chrome\\NativeMessagingHosts\\app.scouterbird.bridge"
New-Item -Force -Path $Reg | Out-Null
Set-Item -Path $Reg -Value $Manifest
Write-Host "Native messaging host registered. Restart Chrome and ScouterBird."
