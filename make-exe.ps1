# Builds release\BadCharactersStudio.exe: one file, nothing to install (double-click "Make EXE.cmd").
# An open copy of the app can stay open: it is moved aside and the new build takes its place.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$release = Join-Path $root 'release'
$stage = Join-Path $root 'src\BadCharacters.Studio\obj\make-exe'
$exe = Join-Path $release 'BadCharactersStudio.exe'
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'

foreach ($d in 'core', 'web') {
    if (-not (Test-Path (Join-Path $root "$d\node_modules"))) {
        npm --prefix (Join-Path $root $d) install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed in $d" }
    }
}

# always from the current sources, types checked
npm --prefix (Join-Path $root 'web') run build
if ($LASTEXITCODE -ne 0) { throw 'The web build failed; the old EXE is untouched.' }

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
dotnet publish (Join-Path $root 'src\BadCharacters.Studio\BadCharacters.Studio.csproj') -c Release -r win-x64 -p:PublishSingleFile=true "-p:BuildStamp=$stamp" -o $stage --nologo
if ($LASTEXITCODE -ne 0) { throw 'The app build failed; the old EXE is untouched.' }

New-Item -ItemType Directory -Force $release | Out-Null
# Windows lets a running EXE be renamed but not overwritten; leftovers go once they are closed
Get-ChildItem $release -Filter '*.old' | ForEach-Object { try { Remove-Item $_.FullName -Force -ErrorAction Stop } catch {} }
if (Test-Path $exe) {
    try { Remove-Item $exe -Force -ErrorAction Stop }
    catch { Rename-Item $exe ('BadCharactersStudio.{0}.old' -f (Get-Date -Format 'yyyyMMdd-HHmmss')) }
}
Copy-Item (Join-Path $stage 'BadCharactersStudio.exe') $exe

# every build unpacks itself (~126 MB) to this folder on first start: clear the old ones, but never
# while a copy of the app is running from there
$unpacked = Join-Path ([IO.Path]::GetTempPath()) '.net\BadCharactersStudio'
if ((Test-Path $unpacked) -and -not (Get-Process BadCharactersStudio -ErrorAction SilentlyContinue)) {
    try { Remove-Item $unpacked -Recurse -Force -ErrorAction Stop } catch { Write-Host "Could not clear $unpacked (harmless)" }
}

$mb = [math]::Round((Get-Item $exe).Length / 1MB)
Write-Host "Ready: $exe  ($mb MB, build $stamp)"
