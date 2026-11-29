param([Parameter(Mandatory=$true)][string]$Database)
$ErrorActionPreference = 'Stop'
try {
  $dir = Split-Path -Parent $Database
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  if (Test-Path $Database) { Remove-Item -LiteralPath $Database -Force }
  $cat = New-Object -ComObject ADOX.Catalog
  $cat.Create("Provider=Microsoft.ACE.OLEDB.12.0;Data Source=$Database;Jet OLEDB:Engine Type=6")
  $cat = $null
  [Console]::Out.Write((ConvertTo-Json -InputObject @{ ok=$true; db=$Database; size=(Get-Item -LiteralPath $Database).Length } -Compress))
}
catch {
  [Console]::Out.Write((ConvertTo-Json -InputObject @{ ok=$false; error=$_.Exception.Message } -Compress))
}
