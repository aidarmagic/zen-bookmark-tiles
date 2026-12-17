# Installs Sine (mod loader) and Zen Bookmark Tiles into Zen Browser on Windows.
#
#   1. Install Zen Browser, start it once, then close it.
#   2. Run this file from the mod folder:
#        powershell -ExecutionPolicy Bypass -File .\install.ps1
#
# Optional, if Zen is in a custom folder or you use several profiles:
#        ... -File .\install.ps1 -ZenDir "D:\Zen" -ProfileDir "C:\...\Profiles\xxxx"
#
# An existing Sine installation is left as it is. Running the script again
# only updates the mod files.

param(
    [string]$ZenDir,
    [string]$ProfileDir
)

$ErrorActionPreference = 'Stop'

$SineVersion       = 'v2.3.3'
$BootloaderVersion = 'v0.1.4'
$ModId             = 'zen-bookmark-tiles'
$ModDir            = $PSScriptRoot
$ModFiles          = 'theme.json', 'preferences.json', 'bookmark-tiles.uc.js', 'bookmark-tiles.css'

if (Get-Process zen -ErrorAction SilentlyContinue) {
    throw 'Zen is running. Close it and run this script again.'
}

# --- Zen folder ---
if (-not $ZenDir) {
    $ZenDir = @("$env:ProgramFiles\Zen Browser", "$env:LOCALAPPDATA\Programs\Zen Browser", "$env:LOCALAPPDATA\Zen Browser") |
        Where-Object { Test-Path -LiteralPath "$_\zen.exe" } | Select-Object -First 1
}
if (-not $ZenDir -or -not (Test-Path -LiteralPath "$ZenDir\zen.exe")) {
    throw 'Zen Browser was not found. Install it, or pass its folder with -ZenDir.'
}

# --- Profile: the default one from the [Install...] sections of profiles.ini ---
if (-not $ProfileDir) {
    $zenData = "$env:APPDATA\zen"
    if (-not (Test-Path -LiteralPath "$zenData\profiles.ini")) {
        throw 'No Zen profile yet. Start Zen once, close it and run this script again.'
    }
    $inInstall = $false
    $found = @()
    foreach ($line in [IO.File]::ReadAllLines("$zenData\profiles.ini")) {
        if ($line -match '^\[(.+)\]$') { $inInstall = $Matches[1] -like 'Install*' }
        elseif ($inInstall -and $line -match '^Default=(.+)$') {
            $path = $Matches[1] -replace '/', '\'
            if (-not [IO.Path]::IsPathRooted($path)) { $path = Join-Path $zenData $path }
            $found += $path
        }
    }
    $found = @($found | Select-Object -Unique | Where-Object { Test-Path -LiteralPath $_ })
    if ($found.Count -eq 0) { throw 'Could not find the Zen profile. Start Zen once and close it, or pass -ProfileDir.' }
    if ($found.Count -gt 1) { throw "Several Zen profiles found, choose one with -ProfileDir:$([Environment]::NewLine)$($found -join [Environment]::NewLine)" }
    $ProfileDir = $found[0]
}
if (-not (Test-Path -LiteralPath $ProfileDir)) { throw "Profile folder not found: $ProfileDir" }
$chromeDir = Join-Path $ProfileDir 'chrome'

"Zen:     $ZenDir"
"Profile: $ProfileDir"

# --- Sine: only the missing parts ---
$configJs = Join-Path $ZenDir 'config.js'
$needLoader = $true
if (Test-Path -LiteralPath $configJs) {
    if ([IO.File]::ReadAllText($configJs) -match 'userscripts/content/sine') { $needLoader = $false }
    else { throw "$configJs belongs to another mod loader. Install Sine manually, see README." }
}
$needEngine = -not (Test-Path -LiteralPath "$chromeDir\JS\engine.json") -or
              -not (Test-Path -LiteralPath "$chromeDir\utils\chrome.manifest")

if ($needLoader) {
    # Check write access before changing anything
    $probe = Join-Path $ZenDir "write-test-$([guid]::NewGuid().ToString('N'))"
    try { [IO.File]::WriteAllText($probe, ''); [IO.File]::Delete($probe) }
    catch { throw "No write access to $ZenDir. Run PowerShell as administrator." }
}

New-Item -ItemType Directory -Force $chromeDir | Out-Null

if ($needLoader -or $needEngine) {
    $tmp = Join-Path $env:TEMP "sine-install-$([guid]::NewGuid().ToString('N'))"
    New-Item -ItemType Directory -Force $tmp | Out-Null
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $ProgressPreference = 'SilentlyContinue'
        $loaderUrl = "https://github.com/sineorg/bootloader/releases/download/$BootloaderVersion"
        $engineUrl = "https://github.com/CosmoCreeper/Sine/releases/download/$SineVersion"
        $archives = @()
        if ($needLoader) { $archives += , @('program.zip', $loaderUrl, $ZenDir) }
        if ($needEngine) {
            $archives += , @('profile.zip', $loaderUrl, $chromeDir)
            $archives += , @('engine.zip', $engineUrl, $chromeDir)
        }
        # Download everything first, unpack after
        foreach ($a in $archives) {
            "Downloading $($a[0])"
            Invoke-WebRequest -Uri "$($a[1])/$($a[0])" -OutFile (Join-Path $tmp $a[0]) -UseBasicParsing
        }
        foreach ($a in $archives) {
            Expand-Archive -LiteralPath (Join-Path $tmp $a[0]) -DestinationPath $a[2] -Force
        }
    } finally {
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
} else {
    'Sine is already installed, leaving it as is.'
}

# --- The mod ---
$modsDir   = Join-Path $chromeDir 'sine-mods'
$modTarget = Join-Path $modsDir $ModId
New-Item -ItemType Directory -Force $modTarget | Out-Null
foreach ($file in $ModFiles) {
    Copy-Item -LiteralPath (Join-Path $ModDir $file) -Destination $modTarget -Force
}

# --- Register it in mods.json, keeping the other mods ---
$utf8 = New-Object System.Text.UTF8Encoding($false)
$modsFile = Join-Path $modsDir 'mods.json'
$mods = $null
if (Test-Path -LiteralPath $modsFile) {
    $mods = [IO.File]::ReadAllText($modsFile, $utf8) | ConvertFrom-Json
}
if (-not $mods) { $mods = New-Object PSObject }
$theme = [IO.File]::ReadAllText((Join-Path $ModDir 'theme.json'), $utf8) | ConvertFrom-Json
$entry = [ordered]@{
    id           = $ModId
    name         = $theme.name
    description  = $theme.description
    version      = $theme.version
    enabled      = $true
    'no-updates' = $true
    style        = $theme.style
    preferences  = $theme.preferences
    scripts      = $theme.scripts
    updatedAt    = (Get-Date).ToUniversalTime().ToString('o')
}
$mods | Add-Member -NotePropertyName $ModId -NotePropertyValue $entry -Force
[IO.File]::WriteAllText($modsFile, ($mods | ConvertTo-Json -Depth 20), $utf8)

# --- Sine runs scripts of mods from outside its store only with this pref ---
$userJs = Join-Path $ProfileDir 'user.js'
$existing = if (Test-Path -LiteralPath $userJs) { [IO.File]::ReadAllText($userJs, $utf8) } else { '' }
if ($existing -notmatch 'sine\.allow-unsafe-js"\s*,\s*true') {
    $break = if ($existing -and -not $existing.EndsWith([string][char]10)) { [Environment]::NewLine } else { '' }
    [IO.File]::AppendAllText($userJs, $break + 'user_pref("sine.allow-unsafe-js", true);' + [Environment]::NewLine, $utf8)
}

# --- Startup cache: otherwise Zen may not pick up the loader ---
$cache = Join-Path "$env:LOCALAPPDATA\zen\Profiles" (Split-Path $ProfileDir -Leaf)
Remove-Item -LiteralPath (Join-Path $cache 'startupCache') -Recurse -Force -ErrorAction SilentlyContinue

''
"Done. Start Zen: $($theme.name) $($theme.version) is enabled."
