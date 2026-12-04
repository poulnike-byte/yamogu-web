param([switch]$NoBrowser)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$repoRoot=Split-Path -Parent $PSScriptRoot
$serviceScript=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'dev.mjs'))
$nodePath=(Get-Command node.exe -ErrorAction Stop).Source
$nodeMajor=[int]((& $nodePath -p 'process.versions.node').Split('.')[0])
if($nodeMajor -lt 24){throw 'Для локального семейного сервиса нужен Node.js 24 или новее.'}
$parentUrl='http://127.0.0.1:18781/parent/'
$childUrl='http://127.0.0.1:18782/child/'
function Test-YamoguHealth([int]$Port,[string]$Channel){
  try {$h=Invoke-RestMethod -Uri ('http://127.0.0.1:'+ $Port +'/api/health') -TimeoutSec 2;return ($h.name -eq 'yamogu-family-service' -and $h.channel -eq $Channel -and $h.mode -eq 'local-development')}
  catch {return $false}
}
$connections=@(Get-NetTCPConnection -LocalPort 18781,18782 -State Listen -ErrorAction SilentlyContinue)
if($connections.Count -gt 0){
  $owners=@($connections | Select-Object -ExpandProperty OwningProcess -Unique)
  if($owners.Count -ne 1 -or @($connections.LocalPort | Select-Object -Unique).Count -ne 2){throw 'Один из портов 18781/18782 уже занят. Чужие процессы не остановлены.'}
  $existing=Get-CimInstance Win32_Process -Filter ('ProcessId='+$owners[0])
  if($existing.Name -ne 'node.exe' -or -not $existing.CommandLine -or $existing.CommandLine.IndexOf($serviceScript,[StringComparison]::OrdinalIgnoreCase) -lt 0){throw 'Порты заняты другим процессом. Чужие процессы не остановлены.'}
  if(-not (Test-YamoguHealth 18781 'parent') -or -not (Test-YamoguHealth 18782 'child')){throw 'Сервис уже запущен, но не подтвердил готовность обоих приложений.'}
}else{
  $dataDirectory=Join-Path $repoRoot '.local-family-data'
  New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
  $stamp=Get-Date -Format 'yyyyMMdd-HHmmss-fff'
  $stdout=Join-Path $dataDirectory ('run-'+$stamp+'.stdout.log')
  $stderr=Join-Path $dataDirectory ('run-'+$stamp+'.stderr.log')
  $started=Start-Process -FilePath $nodePath -ArgumentList @('"'+$serviceScript+'"') -WorkingDirectory $repoRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
  $ready=$false
  for($attempt=0;$attempt -lt 30;$attempt++){
    $started.Refresh();if($started.HasExited){break}
    if((Test-YamoguHealth 18781 'parent') -and (Test-YamoguHealth 18782 'child')){$ready=$true;break}
    Start-Sleep -Milliseconds 200
  }
  if(-not $ready){$started.Refresh();if(-not $started.HasExited){$started.Kill()};throw ('Локальный запуск не завершён. Журнал: '+$stderr)}
}
if(-not $NoBrowser){Start-Process $parentUrl;Start-Process $childUrl}
[PSCustomObject]@{Parent=$parentUrl;Child=$childUrl;Mode='Только этот компьютер; вымышленные профили';Database=(Join-Path $repoRoot '.local-family-data\family.sqlite')}
