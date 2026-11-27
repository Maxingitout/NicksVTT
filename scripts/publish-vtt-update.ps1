param(
  [ValidateSet('check','patch','minor','major','custom','retry')][string]$Mode = 'check',
  [string]$RequestedVersion = ''
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$desktop = (Resolve-Path (Join-Path $repo '..\VTT App')).Path
$gitArgs = @('-c', "safe.directory=$($repo.Replace('\','/'))")

function Run([string]$Exe, [string[]]$Arguments, [string]$Directory) {
  Push-Location $Directory
  try {
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Exe $($Arguments -join ' ') failed with exit code $LASTEXITCODE" }
  } finally { Pop-Location }
}
function Git([string[]]$Arguments) { Run 'git.exe' ($gitArgs + $Arguments) $repo }
function Copy-Source([string]$Source, [string]$Destination) {
  New-Item -ItemType Directory -Path $Destination -Force | Out-Null
  Get-ChildItem -LiteralPath $Source -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $Destination -Recurse -Force }
}
function Feed-Version {
  $response = Invoke-WebRequest 'https://assets.nicks-vtt.com/app-updates/windows/latest.yml' -UseBasicParsing
  $content = if ($response.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($response.Content) } else { [string]$response.Content }
  if ($content -notmatch '(?m)^version:\s*(\d+\.\d+\.\d+)') { throw 'The public update feed has no valid version.' }
  return $Matches[1]
}

try {
  foreach ($name in @('git','node','npm','docker')) {
    if (-not (Get-Command $name -ErrorAction SilentlyContinue)) { throw "$name is not available on PATH." }
  }
  $remote = (& git.exe @gitArgs -C $repo remote get-url origin).Trim()
  if ($remote -ne 'https://github.com/Maxingitout/NicksVTT.git') { throw "Unexpected Git origin: $remote" }
  $branch = (& git.exe @gitArgs -C $repo branch --show-current).Trim()
  if ($branch -ne 'main') { throw "Switch to the main branch first. Current branch: $branch" }
  Git @('fetch','origin','main')
  $localHead = (& git.exe @gitArgs -C $repo rev-parse HEAD).Trim()
  $remoteHead = (& git.exe @gitArgs -C $repo rev-parse origin/main).Trim()
  $base = (& git.exe @gitArgs -C $repo merge-base HEAD origin/main).Trim()
  if ($base -ne $remoteHead) { throw 'GitHub has commits not present locally. Review and pull them before releasing.' }
  $current = (Get-Content (Join-Path $desktop 'package.json') -Raw | ConvertFrom-Json).version
  $published = Feed-Version
  Write-Host "Desktop source: $current; public feed: $published; Git: $branch ($($localHead.Substring(0,8)))."
  $webStatus = & curl.exe -sS -o NUL -w '%{http_code}' --max-time 15 'https://vtt.nicks-vtt.com/'
  Write-Host "Public VTT HTTP: $webStatus"
  if ($Mode -eq 'check') { exit 0 }
  if ($Mode -eq 'retry') {
    Run 'npm' @('run','release:r2','--','retry') $desktop
    if ((Feed-Version) -ne $current) { throw 'Public feed does not match the built desktop version.' }
    Write-Host "Published $current. Check the update from an installed older version."
    exit 0
  }
  if ($webStatus -ne '200') { throw 'The public VTT is unavailable. Release stopped.' }
  if ((& git.exe @gitArgs -C $repo diff --cached --name-only)) { throw 'There are already staged Git changes. Commit or unstage them before running this release.' }
  if ([version]$current -lt [version]$published) { throw 'Desktop source is older than the public update feed.' }
  $v = [version]$current
  switch ($Mode) {
    patch  { $next = '{0}.{1}.{2}' -f $v.Major,$v.Minor,($v.Build+1) }
    minor  { $next = '{0}.{1}.0' -f $v.Major,($v.Minor+1) }
    major  { $next = '{0}.0.0' -f ($v.Major+1) }
    custom { $next = $env:VTT_REQUESTED_VERSION }
  }
  if ($next -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$' -or [version]$next -le [version]$current -or [version]$next -le [version]$published) { throw "Choose a version greater than both $current and $published." }

  $source = Join-Path $desktop 'src'; $webSource = Join-Path $repo 'client\src'
  Get-ChildItem $webSource -Recurse -File | ForEach-Object {
    $relative = $_.FullName.Substring($webSource.Length+1)
    $other = Join-Path $source $relative
    if (-not (Test-Path $other) -or (Get-FileHash $_.FullName).Hash -ne (Get-FileHash $other).Hash) { throw "Client source differs from desktop source: $relative. Reconcile it before releasing." }
  }
  Write-Host 'Running backend tests and client checks...'
  Run 'npm' @('test') (Join-Path $repo 'server')
  Run 'npm' @('run','build') (Join-Path $repo 'client')
  Run 'npx' @('tsc','--noEmit') $desktop
  Run 'npm' @('version',$next,'--no-git-tag-version') $desktop
  Run 'npm' @('run','package:win') $desktop

  Copy-Source $source $webSource
  $trackedDesktop = Join-Path $repo 'desktop'
  foreach ($folder in @('src','electron','scripts','build')) { Copy-Source (Join-Path $desktop $folder) (Join-Path $trackedDesktop $folder) }
  foreach ($file in @('package.json','package-lock.json','index.html','tsconfig.json','vite.config.ts','README.md','Dockerfile','nginx.conf','Release-VTT-Update.bat','.gitignore','.dockerignore')) {
    $from = Join-Path $desktop $file
    if (Test-Path $from) { Copy-Item -LiteralPath $from -Destination (Join-Path $trackedDesktop $file) -Force }
  }
  Run 'npm' @('run','build') (Join-Path $repo 'client')
  Git @('add','-A','--','desktop','client/src','client/index.html','client/package.json','client/package-lock.json','client/tsconfig.json','client/vite.config.ts','client/Dockerfile','client/nginx.conf','server/*.js','server/package.json','server/package-lock.json','server/Dockerfile','server/.dockerignore','server/assets','docker-compose.yml','docker-compose.live.yml','scripts/publish-vtt-update.ps1','Publish-VTT-Update.bat','RELEASE_WORKFLOW.md')
  $staged = & git.exe @gitArgs -C $repo diff --cached --name-only
  if (-not $staged) { throw 'Nothing was staged for Git. Release stopped.' }
  Write-Host 'Files staged for Git:'; $staged | ForEach-Object { Write-Host "  $_" }
  Write-Host "Version $next is built. Git will be pushed, then the installer published."
  $answer = Read-Host 'Type RELEASE to continue'
  if ($answer -cne 'RELEASE') { throw 'Release cancelled; built files and staged changes remain for review.' }
  Git @('commit','-m',"Release VTT $next")
  Git @('push','origin','main')
  Run 'npm' @('run','release:r2','--','retry') $desktop
  if ((Feed-Version) -ne $next) { throw "Public update feed does not report $next." }
  Write-Host "Release $next is saved on GitHub and published to the app update feed."
} catch {
  Write-Error $_
  exit 1
}
