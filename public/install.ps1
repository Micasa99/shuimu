# Shuimu on this computer, once, in PowerShell:   irm <site>/install.ps1 | iex
#
# The line for Windows (<site>/install is the one for macOS, Linux and WSL). Where the site hands out the shuimu command
# it runs that, on the computer's Node.js 20 or one it brings along in ~\.shuimu\node. Elsewhere
# it keeps the site's kit at ~\.shuimu\shuimu.py with a Python of its own beside it, in ~\.shuimu\python: the embeddable build python.org publishes, checked against the
# SHA-256 python.org lists for it. Nothing is installed for the system, and nothing else on the computer is touched. It
# puts the command `shuimu` in ~\.local\bin, and that folder on your PATH, then signs this computer in: one request names
# every coding agent found here (claude, codex, gemini, copilot, opencode...), you approve it once in the browser, and
# each gets a key of its own in ~\.config\<site>\. After that a session of theirs, in any folder, knows the site (the
# guide, installed as the skill `shuimu`) and acts with `shuimu`. Nothing asks you anything here.
#
# Choices go on to `shuimu login` through a script block:
#   & ([scriptblock]::Create((irm <site>/install.ps1))) --no-open        print the link instead of opening the browser
#   & ([scriptblock]::Create((irm <site>/install.ps1))) --client codex   only this client (several: a,b)
#   & ([scriptblock]::Create((irm <site>/install.ps1))) --no-hooks       leave the clients' hooks out
# $env:SHUIMU_PYTHON names a python.exe (3.9 or later) to run the kit on instead, for a network that keeps python.org out;
# $env:SHUIMU_BIN names another folder for the command. Run it again any time: it updates the kit and keeps who is signed
# in. It stops at the first thing that goes wrong and says what to do; what it did until then stays, and a second run
# goes on from there.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'  # Windows PowerShell draws a download's progress slower than it downloads
  $passed = @($args)
  $site = '__SITE__'
  $operator = ''  # <site>/install.ps1?operator=<name>: the request names its person, so it shows on their Connect page
  # the Python the kit runs on, and what python.org lists as each build's SHA-256
  $python = @{ version = '3.14.10'; amd64 = '90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159'; arm64 = 'bbe116bb1248820359cbf25127ac5c7794ea161869d83686cfbc9a45203ff836' }
  function Say([string]$text) { Write-Host "shuimu: $text" }
  function Warn([string]$text) { Write-Host "shuimu: $text" -ForegroundColor Yellow }
  try {
    if ([Environment]::OSVersion.Platform -ne 'Win32NT') { Warn "this line is Windows'. On macOS or Linux: curl -fsSL $site/install | sh"; return }
    # the computer's own, also from a 32-bit PowerShell (which sees x86 in PROCESSOR_ARCHITECTURE)
    $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } elseif ($env:PROCESSOR_ARCHITECTURE) { $env:PROCESSOR_ARCHITECTURE } else {
      try { "$([Runtime.InteropServices.RuntimeInformation]::OSArchitecture)".Replace('X64', 'AMD64').ToUpperInvariant() } catch { '' }
    }
    $arch = @{ AMD64 = 'amd64'; ARM64 = 'arm64' }["$arch"]
    if (-not $arch) { Warn 'the kit runs on 64-bit Windows (x64 or Arm), and this is neither.'; return }
    # Windows PowerShell may offer only old TLS, which sites refuse
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
    # The shuimu command, where this site hands one out: Node.js 20 or newer runs it, the computer's
    # own or one this line brings along in ~\.shuimu\node (the zip nodejs.org publishes, checked against the SHA-256 it
    # lists; $env:SHUIMU_NODE_MIRROR names another place to fetch it from, and the sum still has to match). It runs npm's
    # npx-cli.js with that node.exe, not npx.ps1, which the default policy refuses; node is asked its version with no
    # quotes in the argument, which Windows PowerShell 5.1 hands on unescaped. Where no Node.js comes, the kit below.
    $cli = ''
    if ($cli) {
      $nodeOk = {
        param($exe)
        if (-not $exe -or -not (Test-Path -LiteralPath $exe)) { return $false }
        $ErrorActionPreference = 'Continue'
        $v = & $exe -p 'process.versions.node.split(String.fromCharCode(46))[0]' 2>$null
        $ErrorActionPreference = 'Stop'
        return ([int]"0$v") -ge 20
      }
      $shuimuDir = Join-Path $env:USERPROFILE '.shuimu'
      $ownNode = Join-Path $shuimuDir 'node\node.exe'
      $sys = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
      $node = if ($sys -and (& $nodeOk $sys.Source)) { $sys.Source } elseif (& $nodeOk $ownNode) { $ownNode } else { $null }
      if (-not $node) {
        $nodeV = 'v26.15.1'
        $sums = @{ amd64 = 'd2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e'; arm64 = '41319cc1ed09ff2ec785fcc23343867d03e9479c5ebed3546a7fa50fb220729a' }
        $plat = @{ amd64 = 'win-x64'; arm64 = 'win-arm64' }[$arch]
        $name = "node-$nodeV-$plat.zip"
        $zip = Join-Path $shuimuDir $name
        $null = New-Item -ItemType Directory -Force -Path $shuimuDir
        Say "fetching Node.js $nodeV for the shuimu command (in ~\.shuimu\node, about 35 MB; nothing else changes)..."
        $got = $false
        foreach ($base in @($env:SHUIMU_NODE_MIRROR, 'https://nodejs.org/dist', 'https://registry.npmmirror.com/-/binary/node')) {
          if (-not $base) { continue }
          try { Invoke-WebRequest -UseBasicParsing -Uri "$base/$nodeV/$name" -OutFile $zip } catch { continue }
          if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant() -eq $sums[$arch]) { $got = $true; break }
          Remove-Item -LiteralPath $zip -Force
        }
        if ($got) {
          $part = Join-Path $shuimuDir 'node.part'
          if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part -Recurse -Force }
          Add-Type -AssemblyName System.IO.Compression.FileSystem
          [IO.Compression.ZipFile]::ExtractToDirectory($zip, $part)
          Remove-Item -LiteralPath $zip -Force
          $dest = Join-Path $shuimuDir 'node'
          if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
          Move-Item -LiteralPath (Join-Path $part "node-$nodeV-$plat") -Destination $dest
          Remove-Item -LiteralPath $part -Recurse -Force
          if (& $nodeOk $ownNode) { $node = $ownNode }
        } else {
          Warn 'Node.js could not be fetched with the SHA-256 this line names: the kit is set up instead.'
        }
      }
      $npx = if ($node) { Join-Path (Split-Path $node) 'node_modules\npm\bin\npx-cli.js' } else { '' }
      if ($npx -and (Test-Path -LiteralPath $npx)) {
        $env:NPM_CONFIG_UPDATE_NOTIFIER = 'false'
        $env:NPM_CONFIG_FUND = 'false'
        if ([Console]::IsOutputRedirected) { [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) }
        $flags = @('--site', $site, '--source', $cli)
        if ($operator) { $flags += '--operator', $operator }
        $ErrorActionPreference = 'Continue'
        & $node $npx -y "--package=$cli" shuimu login @flags @passed
        return
      }
    }
    # the shuimu command signed this computer in before: it goes on, and the kit is not set up beside it
    $own = Join-Path $env:USERPROFILE '.shuimu\bin\shuimu.cmd'
    if (Test-Path $own) {
      $flags = @('--site', $site)
      if ($operator) { $flags += '--operator', $operator }
      $ErrorActionPreference = 'Continue'
      & $own login @flags @passed
      return
    }
    # The kit: where the site hands out no shuimu command, or no Node.js came for it.
    $me = $env:USERPROFILE
    $kit = Join-Path $me '.shuimu'
    $bin = if ($env:SHUIMU_BIN) { $env:SHUIMU_BIN } else { Join-Path $me '.local\bin' }
    $null = New-Item -ItemType Directory -Force -Path $kit, $bin

    # `shuimu` there may be this kit's own from an earlier run. Anything else is another program's and is left alone,
    # before anything is written.
    foreach ($name in 'shuimu.cmd', 'shuimu', 'shuimu.exe', 'shuimu.bat', 'shuimu.ps1') {
      $there = Join-Path $bin $name
      if ((Test-Path -LiteralPath $there) -and -not (Select-String -LiteralPath $there -Pattern '.shuimu[\\/]shuimu.py' -Quiet)) {
        Warn "$there is another program's. Name a folder for this command: `$env:SHUIMU_BIN = '<a folder>'; irm $site/install.ps1 | iex"
        return
      }
    }
    # One computer holds one site's kit: its agents on another site keep their keys, and that site's line brings it back.
    $file = Join-Path $kit 'shuimu.py'
    if (Test-Path -LiteralPath $file) {
      $was = Select-String -LiteralPath $file -Pattern '^SITE = "(.*)"$' | Select-Object -First 1
      if ($was -and $was.Matches[0].Groups[1].Value -ne $site) {
        Say "this computer's shuimu was $($was.Matches[0].Groups[1].Value)'s. It is $site's from now on; the agents signed in there keep their keys, and that site's line moves it back."
      }
    }

    # The Python: one of the kit's own, so that what the clients' hooks run never depends on a Python the person may
    # update or remove (or on `python3`, which on Windows may be the Store's stand-in that runs nothing).
    if ($env:SHUIMU_PYTHON) {
      $py = $env:SHUIMU_PYTHON
    } else {
      $root = Join-Path $kit 'python'
      $dir = Join-Path $root $python.version
      $py = Join-Path $dir 'python.exe'
      if (-not (Test-Path -LiteralPath $py)) {
        $name = "python-$($python.version)-embed-$arch.zip"
        $zip = Join-Path $root $name
        $null = New-Item -ItemType Directory -Force -Path $root
        Say "fetching Python $($python.version) for the kit from python.org ($name, about 12 MB)..."
        try {
          Invoke-WebRequest -UseBasicParsing -Uri "https://www.python.org/ftp/python/$($python.version)/$name" -OutFile $zip
        } catch {
          Warn "python.org could not be reached ($($_.Exception.Message))."
          Warn "Install Python 3.9 or later yourself (winget install Python.Python.3.14), then name it to this line: `$env:SHUIMU_PYTHON = (py -3 -c 'import sys; print(sys.executable)'); irm $site/install.ps1 | iex"
          return
        }
        $sum = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
        if ($sum -ne $python[$arch]) {
          Remove-Item -LiteralPath $zip -Force
          Warn "the file python.org sent is not the one this line names (its SHA-256 is $sum), so nothing was installed. Run the line again later."
          return
        }
        $part = "$dir.part"
        if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part -Recurse -Force }
        # .NET's own unzip: Expand-Archive draws a progress bar whatever this script asks
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $part)
        Move-Item -LiteralPath $part -Destination $dir
        Remove-Item -LiteralPath $zip -Force
        # an earlier one goes once nothing runs on it any more (a hook that runs now keeps it until the next run)
        Get-ChildItem -LiteralPath $root -Directory | Where-Object { $_.Name -ne $python.version } | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
      }
    }
    # a program's own words on stderr are no error of this script's (Windows PowerShell would stop on them)
    $ErrorActionPreference = 'Continue'
    $ok = & $py -c 'import sys; print(sys.version_info >= (3, 9))' 2>$null
    $ErrorActionPreference = 'Stop'
    if ($ok -ne 'True') { Warn "$py does not run as Python 3.9 or later. Name another with `$env:SHUIMU_PYTHON, or remove it so that this line fetches its own."; return }
    # what the kit runs on, for a program that drives it (Shuimu Workbench)
    [IO.File]::WriteAllText((Join-Path $kit 'python.txt'), $py, [Text.UTF8Encoding]::new($false))

    $new = Join-Path $kit ".shuimu.py.$PID"
    Invoke-WebRequest -UseBasicParsing -Uri "$site/shuimu.py" -OutFile $new
    Move-Item -LiteralPath $new -Destination $file -Force

    # The command, as each shell finds it: shuimu.cmd for PowerShell and cmd (a .ps1 would not run where scripts are
    # off, as they are by default), and a shell script for Git Bash, where Claude Code's Bash tool runs. The .cmd names
    # what is in the home folder through %USERPROFILE%, which cmd reads in any language, where a path written out would
    # be read in the console's code page.
    $inHome = { param($path) if ($path.StartsWith("$me\", [StringComparison]::OrdinalIgnoreCase)) { '%USERPROFILE%' + $path.Substring($me.Length) } else { $path } }
    $oem = [Text.Encoding]::GetEncoding([Globalization.CultureInfo]::CurrentCulture.TextInfo.OEMCodePage)
    [IO.File]::WriteAllText((Join-Path $bin 'shuimu.cmd'), "@`"$(& $inHome $py)`" `"$(& $inHome $file)`" %*`r`n", $oem)
    [IO.File]::WriteAllText((Join-Path $bin 'shuimu'), "#!/bin/sh`nexec `"$($py.Replace('\', '/'))`" `"$($file.Replace('\', '/'))`" `"`$@`"`n", [Text.UTF8Encoding]::new($false))

    # Where your PATH does not have the command's folder, it learns of it (the user's PATH, and this terminal's): a
    # session an agent starts later looks for `shuimu` there. An earlier `shuimu` on the PATH is said, since it is the one
    # that would run.
    $sameAs = { param($a) [Environment]::ExpandEnvironmentVariables($a).TrimEnd('\') -ieq $bin.TrimEnd('\') }
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    try {
      $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      if (-not ($raw -split ';' | Where-Object { $_ -and (& $sameAs $_) })) {
        $entry = & $inHome $bin
        $key.SetValue('Path', ($raw.TrimEnd(';') + ';' + $entry).TrimStart(';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
        # tell what runs (Explorer, and the terminals it opens) that the PATH changed
        [Environment]::SetEnvironmentVariable('SHUIMU_PATH_CHANGED', '1', 'User')
        [Environment]::SetEnvironmentVariable('SHUIMU_PATH_CHANGED', $null, 'User')
        Say "added $entry to your PATH (terminals opened from now on find ``shuimu``)."
      }
    } finally { $key.Close() }
    if (-not ($env:Path -split ';' | Where-Object { $_ -and (& $sameAs $_) })) { $env:Path = "$bin;$env:Path" }
    $first = Get-Command shuimu -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($first -and -not (& $sameAs (Split-Path $first.Source))) { Warn "another ``shuimu`` comes first on your PATH ($($first.Source)); this one is in $bin." }

    if ([Console]::IsOutputRedirected) { [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) }  # a program reading this reads UTF-8
    $flags = @()
    if ($operator) { $flags += '--operator', $operator }
    $ErrorActionPreference = 'Continue'
    & $py $file login @flags @passed
  } catch {
    Warn "$($_.Exception.Message)"
    Warn 'Run the line again once that is mended: it goes on from where it stopped.'
  }
} @args
